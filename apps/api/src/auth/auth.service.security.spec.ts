import { randomUUID } from "node:crypto";
import { Logger, UnauthorizedException } from "@nestjs/common";
import { getRepositoryToken } from "@nestjs/typeorm";
import type { ObjectLiteral, Repository } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { AuthSessionEntity, DeletedAccountEntity, UserEntity } from "../database/entities";
import {
  AuthService,
  hashDeviceId,
  hashRefreshToken,
  openRotatedToken,
  REFRESH_REUSE_GRACE_MS,
  sealRotatedToken,
} from "./auth.service";
import { isAuthGuestRateLimited, resetAuthRateLimits } from "./auth-rate-limit";
import { AuthProvider } from "./dto/auth.dto";
import { type OAuthProfile, OAuthProviderService } from "./oauth-provider.service";
import { FIRST_PARTY_APP_REDIRECT_URI } from "./oauth-redirect-allowlist";
import {
  generateTvPairingCode,
  loadTvPairing,
  resetTvPairingMemory,
  saveTvPairing,
} from "./tv-pairing-store";

vi.mock("./tv-pairing-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./tv-pairing-store")>();
  return { ...actual, generateTvPairingCode: vi.fn(actual.generateTvPairingCode) };
});

vi.mock("./auth-rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./auth-rate-limit")>();
  return { ...actual, isAuthGuestRateLimited: vi.fn(actual.isAuthGuestRateLimited) };
});

/** Real AuthService over in-memory SQLite with a stubbed OAuth provider. */
async function setup() {
  const module = await createAuthTestingModule();
  const service = module.get(AuthService);
  const repo = <T extends ObjectLiteral>(entity: new () => T) =>
    module.get<Repository<T>>(getRepositoryToken(entity));
  const exchange = vi.spyOn(module.get(OAuthProviderService), "exchange");
  const signIn = (profile?: OAuthProfile) => {
    if (profile) exchange.mockResolvedValueOnce(profile);
    return service.completeOAuth(AuthProvider.Google, { code: "auth-code" });
  };
  const guest = (deviceId = `device-${randomUUID()}`) => service.createGuestSession({ deviceId });
  return { module, service, repo, exchange, signIn, guest };
}

/** Moves the clock past the refresh retry grace window (Date only; I/O stays real). */
function passGraceWindow(): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + REFRESH_REUSE_GRACE_MS + 1000);
}

describe("AuthService security regressions", () => {
  afterEach(() => {
    resetAuthRateLimits();
    resetTvPairingMemory();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe("refresh-token reuse detection (API-SEC-5)", () => {
    it("revokes the session when an already-rotated refresh token is presented again", async () => {
      const { service, repo, signIn } = await setup();
      const stolen = await signIn();
      // The attacker uses the stolen token first and now holds the session.
      const attacker = await service.refreshSession(stolen.refreshToken);
      passGraceWindow();

      // The real client presents the token it still has: reuse.
      await expect(service.refreshSession(stolen.refreshToken)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      await expect(repo(AuthSessionEntity).count()).resolves.toBe(0);
      // The attacker's rotated tokens died with the session.
      await expect(service.refreshSession(attacker.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(service.getCurrentUser(attacker.accessToken)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it("still detects reuse of a token that was rotated out several refreshes ago", async () => {
      const { service, repo, signIn } = await setup();
      const first = await signIn();
      // The attacker refreshes twice so the stolen token is no longer the
      // session's immediate predecessor.
      const second = await service.refreshSession(first.refreshToken);
      const third = await service.refreshSession(second.refreshToken);
      passGraceWindow();

      await expect(service.refreshSession(first.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(0);
      await expect(service.refreshSession(third.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
    });

    it("only revokes the reused session, not the account's other sessions", async () => {
      const { service, repo, signIn } = await setup();
      const phone = await signIn();
      const tablet = await signIn();
      await service.refreshSession(phone.refreshToken);
      passGraceWindow();
      await expect(service.refreshSession(phone.refreshToken)).rejects.toThrow();

      await expect(repo(AuthSessionEntity).count()).resolves.toBe(1);
      await expect(service.getCurrentUser(tablet.accessToken)).resolves.toMatchObject({
        userId: tablet.userId,
      });
    });

    it("gives a retry inside the grace window the same rotated token (lost response)", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      const lost = await service.refreshSession(session.refreshToken);

      // The response never arrived; the client retries with the old token.
      const retried = await service.refreshSession(session.refreshToken);

      expect(retried.refreshToken).toBe(lost.refreshToken);
      expect(retried.userId).toBe(session.userId);
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(1);
      // Whichever response the client kept, its token keeps working.
      await expect(service.refreshSession(retried.refreshToken)).resolves.toMatchObject({
        userId: session.userId,
      });
    });

    it("does not treat a forged session-bound token as reuse", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      const [row] = await repo(AuthSessionEntity).find();
      // Right session id, attacker-chosen secret and MAC: must not revoke anything.
      const forged = `${row?.id}.${"A".repeat(43)}.${"B".repeat(43)}`;

      await expect(service.refreshSession(forged)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(1);
      await expect(service.refreshSession(session.refreshToken)).resolves.toBeTruthy();
    });

    it("keeps an expired current token a plain 401 (no reuse log, row cleaned up)", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      await repo(AuthSessionEntity).update(
        { userId: session.userId },
        { refreshExpiresAt: new Date(Date.now() - 1000) },
      );
      await expect(service.refreshSession(session.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(0);
    });

    it("stores the rotated token only sealed under the previous token", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      const refreshed = await service.refreshSession(session.refreshToken);
      const [row] = await repo(AuthSessionEntity).find();

      expect(row?.previousRefreshToken).toBe(hashRefreshToken(session.refreshToken));
      expect(row?.rotatedTokenSealed).not.toContain(refreshed.refreshToken);
      expect(openRotatedToken(session.refreshToken, row?.rotatedTokenSealed ?? "")).toBe(
        refreshed.refreshToken,
      );
      // A database reader (who has only hashes) cannot open it.
      expect(openRotatedToken(row?.previousRefreshToken ?? "", row?.rotatedTokenSealed ?? "")).toBe(
        null,
      );
    });

    it("rejects malformed sealed values", () => {
      expect(openRotatedToken("prev", "not-sealed")).toBeNull();
      expect(openRotatedToken("other", sealRotatedToken("prev", "next"))).toBeNull();
      expect(openRotatedToken("prev", sealRotatedToken("prev", "next"))).toBe("next");
    });
  });

  describe("logout-all (API-SEC-5)", () => {
    it("revokes every session of the account and leaves other accounts alone", async () => {
      const { service, repo, signIn } = await setup();
      const phone = await signIn();
      const tablet = await signIn();
      const other = await signIn({ providerAccountId: "someone-else" });

      await expect(service.revokeAllSessions(phone.accessToken)).resolves.toBe(2);

      for (const session of [phone, tablet]) {
        await expect(service.getCurrentUser(session.accessToken)).rejects.toThrow(
          UnauthorizedException,
        );
        await expect(service.refreshSession(session.refreshToken)).rejects.toThrow(
          "Invalid or expired refresh token",
        );
      }
      await expect(service.getCurrentUser(other.accessToken)).resolves.toBeTruthy();
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(1);
    });

    it("requires a valid session", async () => {
      const { service } = await setup();
      await expect(service.revokeAllSessions("not-a-jwt")).rejects.toThrow(UnauthorizedException);
    });
  });

  describe("guest device id at rest (API-SEC-10)", () => {
    const DEVICE_ID = "dev_0b0f6a50-aaaa-bbbb-cccc-1234567890ab";

    it("stores only the SHA-256 of the device id for new guests", async () => {
      const { repo, guest } = await setup();
      const session = await guest(DEVICE_ID);
      const row = await repo(UserEntity).findOneByOrFail({ id: session.userId });
      expect(row.deviceId).toBeNull();
      expect(row.deviceIdHash).toBe(hashDeviceId(DEVICE_ID));
      expect(JSON.stringify(row)).not.toContain(DEVICE_ID);
    });

    it("resumes a guest by hash", async () => {
      const { guest } = await setup();
      const first = await guest(DEVICE_ID);
      const second = await guest(`  ${DEVICE_ID}  `);
      expect(second.userId).toBe(first.userId);
    });

    it("never reads the legacy plaintext column", async () => {
      const { service, repo } = await setup();
      const users = repo(UserEntity);
      // A row that (impossibly, after the erase migration) still has only the
      // plaintext id must not be resumable by presenting that id.
      const legacy = await users.save(
        users.create({ id: randomUUID(), accountType: "guest", deviceId: DEVICE_ID }),
      );
      const find = vi.spyOn(users, "findOne");

      const session = await service.createGuestSession({ deviceId: DEVICE_ID });

      expect(session.userId).not.toBe(legacy.id);
      for (const [options] of find.mock.calls) {
        expect(Object.keys((options as { where: object }).where)).not.toContain("deviceId");
      }
    });

    it("resumes a guest whose plaintext id was erased (hash only, as after the migration)", async () => {
      const { service, repo } = await setup();
      const users = repo(UserEntity);
      const migrated = await users.save(
        users.create({
          id: randomUUID(),
          accountType: "guest",
          deviceId: null,
          deviceIdHash: hashDeviceId(DEVICE_ID),
        }),
      );
      const session = await service.createGuestSession({ deviceId: DEVICE_ID });
      expect(session.userId).toBe(migrated.id);
      await expect(users.count()).resolves.toBe(1);
    });

    it("never resumes a linked account by device id", async () => {
      const { service, repo } = await setup();
      const users = repo(UserEntity);
      await users.save(
        users.create({
          id: randomUUID(),
          accountType: "user",
          deviceId: DEVICE_ID,
          deviceIdHash: hashDeviceId(DEVICE_ID),
        }),
      );
      const session = await service.createGuestSession({ deviceId: DEVICE_ID });
      expect(session.accountType).toBe("guest");
      await expect(users.count()).resolves.toBe(2);
    });

    it("keys the rate limiter on the hash, not the credential", async () => {
      const { guest } = await setup();
      await guest(DEVICE_ID);
      expect(isAuthGuestRateLimited).toHaveBeenCalledWith(`device:${hashDeviceId(DEVICE_ID)}`);
    });

    it("clears the hash when the account is closed", async () => {
      const { service, repo, guest } = await setup();
      const session = await guest(DEVICE_ID);
      await service.deleteAccount(session.accessToken, {
        confirmation: "DELETE",
        primaryReason: "other" as never,
      });
      const row = await repo(UserEntity).findOneByOrFail({ id: session.userId });
      expect(row.deviceIdHash).toBeNull();
    });
  });

  describe("TV pairing poll secret (API-SEC-1)", () => {
    it("returns a TV-only poll secret and stores only its hash", async () => {
      const { service } = await setup();
      const created = await service.createTvPairing("1.1.1.1", { pollSecret: true });
      expect(created.pollSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      // Never part of what the TV displays.
      expect(created.claimUrl).not.toContain(created.pollSecret);
      expect(created.code).not.toContain(created.pollSecret);
      const record = await loadTvPairing(created.code);
      expect(JSON.stringify(record)).not.toContain(created.pollSecret);
      expect(record?.pollSecretHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it("does not hand the session to a poll that only knows the on-screen code", async () => {
      const { service, signIn } = await setup();
      const phone = await signIn();
      const { code, pollSecret } = await service.createTvPairing("1.1.1.1", { pollSecret: true });
      await service.claimTvPairing(phone.accessToken, code);

      // Legacy code-only poll, a wrong secret, and a blank one: all refused...
      await expect(service.pollTvPairing(code)).resolves.toEqual({ status: "expired" });
      await expect(service.pollTvPairing(code, "9.9.9.9", "wrong-secret")).resolves.toEqual({
        status: "expired",
      });
      await expect(service.pollTvPairing(code, "9.9.9.9", "  ")).resolves.toEqual({
        status: "expired",
      });

      // ...and none of them burned the pairing: the TV still collects it.
      const ready = await service.pollTvPairing(code, "1.1.1.1", pollSecret);
      expect(ready.status).toBe("ready");
      expect(ready.session?.userId).toBe(phone.userId);
    });

    it("hides a pending secret-protected pairing from code-only polls", async () => {
      const { service } = await setup();
      const { code, pollSecret } = await service.createTvPairing("1.1.1.1", { pollSecret: true });
      await expect(service.pollTvPairing(code)).resolves.toEqual({ status: "expired" });
      await expect(service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toEqual({
        status: "pending",
      });
    });

    it("hands a ready session to exactly one of two concurrent polls", async () => {
      const { service, signIn } = await setup();
      const phone = await signIn();
      const { code, pollSecret } = await service.createTvPairing("1.1.1.1", { pollSecret: true });
      await service.claimTvPairing(phone.accessToken, code);

      const results = await Promise.all([
        service.pollTvPairing(code, "1.1.1.1", pollSecret),
        service.pollTvPairing(code, "1.1.1.1", pollSecret),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(["expired", "ready"]);
    });

    it("keeps a claimed session in the store only briefly", async () => {
      const { service, signIn } = await setup();
      const phone = await signIn();
      const { code, pollSecret } = await service.createTvPairing("1.1.1.1", { pollSecret: true });
      await service.claimTvPairing(phone.accessToken, code);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() + 2 * 60 * 1000 + 1000);
      await expect(service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toEqual({
        status: "expired",
      });
    });
  });

  describe("legacy code-only TV pairing is disabled by default (API-SEC-1)", () => {
    it("refuses to create a pairing without a poll secret (410) and stores nothing", async () => {
      const { service } = await setup();
      vi.mocked(generateTvPairingCode).mockReturnValue("NEVR2345");
      for (const options of [undefined, {}, { pollSecret: false }]) {
        await expect(service.createTvPairing("1.1.1.1", options)).rejects.toMatchObject({
          status: 410,
        });
      }
      await expect(loadTvPairing("NEVR2345")).resolves.toBeNull();
    });

    it("answers the code-only poll with `expired` without touching the store", async () => {
      const { service, signIn } = await setup();
      // A legacy record already in the store (created before the flow was
      // disabled, or while the flag was on) and even claimed...
      const session = await signIn();
      await saveTvPairing("LGCY2345", { status: "ready", createdAt: Date.now(), session });

      // ...is neither collected nor consumed by the code-only route.
      await expect(service.pollTvPairing("LGCY2345")).resolves.toEqual({ status: "expired" });
      await expect(loadTvPairing("LGCY2345")).resolves.toMatchObject({ status: "ready" });
      // The secret route cannot read a pairing that has no secret either.
      await expect(service.pollTvPairing("LGCY2345", "1.1.1.1", "anything")).resolves.toEqual({
        status: "expired",
      });
    });

    it("refuses to confirm (claim) a pairing that was created without a secret", async () => {
      const { service, repo, signIn } = await setup();
      const phone = await signIn();
      await saveTvPairing("LGCY2345", { status: "pending", createdAt: Date.now() });
      const sessionsBefore = await repo(AuthSessionEntity).count();

      await expect(service.claimTvPairing(phone.accessToken, "LGCY2345")).rejects.toMatchObject({
        status: 400,
        message: "This TV needs an app update before it can be paired",
      });

      // No session was minted for it and the record stays unclaimed.
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(sessionsBefore);
      await expect(loadTvPairing("LGCY2345")).resolves.toMatchObject({ status: "pending" });
    });
  });

  describe("legacy code-only TV pairing with AUTH_TV_LEGACY_PAIRING=true", () => {
    const setupLegacy = () => {
      vi.stubEnv("AUTH_TV_LEGACY_PAIRING", "true");
      return setup();
    };

    it("creates a code-only pairing without a poll secret", async () => {
      const { service } = await setupLegacy();
      const legacy = await service.createTvPairing();
      expect(legacy).not.toHaveProperty("pollSecret");
      await expect(service.pollTvPairing(legacy.code)).resolves.toEqual({ status: "pending" });
    });

    it("lets the code-only poll collect a claimed pairing, once", async () => {
      const { service, signIn } = await setupLegacy();
      const phone = await signIn();
      const { code } = await service.createTvPairing();
      await service.claimTvPairing(phone.accessToken, code);
      // A secret-route poll must not read a pairing that has no secret.
      await expect(service.pollTvPairing(code, "1.1.1.1", "anything")).resolves.toEqual({
        status: "expired",
      });
      const ready = await service.pollTvPairing(code);
      expect(ready.status).toBe("ready");
      expect(ready.session?.userId).toBe(phone.userId);
      await expect(service.pollTvPairing(code)).resolves.toEqual({ status: "expired" });
    });

    it("still hides secret-protected pairings from the code-only poll", async () => {
      const { service, signIn } = await setupLegacy();
      const phone = await signIn();
      const { code, pollSecret } = await service.createTvPairing("1.1.1.1", { pollSecret: true });
      await service.claimTvPairing(phone.accessToken, code);
      await expect(service.pollTvPairing(code)).resolves.toEqual({ status: "expired" });
      await expect(service.pollTvPairing(code, "1.1.1.1", pollSecret)).resolves.toMatchObject({
        status: "ready",
      });
    });

    it.each([["false"], ["1"], ["yes"], [""]])(
      "stays off for AUTH_TV_LEGACY_PAIRING=%j (only `true` enables it)",
      async (value) => {
        vi.stubEnv("AUTH_TV_LEGACY_PAIRING", value);
        const { service } = await setup();
        await expect(service.createTvPairing()).rejects.toMatchObject({ status: 410 });
      },
    );
  });

  describe("redirect-URI allowlist on the generic routes (API-SEC-7)", () => {
    const ALLOWED = "https://app.example/cb";

    it("rejects a redirect URI outside the allowlist on /auth/oauth/:provider", async () => {
      vi.stubEnv("OAUTH_REDIRECT_URI_ALLOWLIST", ALLOWED);
      const { service, exchange } = await setup();
      await expect(
        service.completeOAuth(AuthProvider.Facebook, {
          code: "c",
          redirectUri: "https://evil.example/cb",
        }),
      ).rejects.toThrow("Invalid redirect URI");
      expect(exchange).not.toHaveBeenCalled();
    });

    it("rejects a redirect URI outside the allowlist on /auth/link", async () => {
      vi.stubEnv("OAUTH_REDIRECT_URI_ALLOWLIST", ALLOWED);
      const { service, exchange, guest } = await setup();
      const session = await guest();
      await expect(
        service.linkGuestAccount(session.accessToken, {
          provider: AuthProvider.Facebook,
          code: "c",
          redirectUri: "https://evil.example/cb",
        }),
      ).rejects.toThrow("Invalid redirect URI");
      expect(exchange).not.toHaveBeenCalled();
    });

    it.each([
      ["an allowlisted URI", ALLOWED],
      ["the shipped native app redirect", FIRST_PARTY_APP_REDIRECT_URI],
    ])("accepts %s", async (_label, redirectUri) => {
      vi.stubEnv("OAUTH_REDIRECT_URI_ALLOWLIST", ALLOWED);
      const { service } = await setup();
      await expect(
        service.completeOAuth(AuthProvider.Facebook, { code: "c", redirectUri }),
      ).resolves.toMatchObject({ accountType: "user" });
    });

    it("does not require a redirect URI for token-based sign-in", async () => {
      vi.stubEnv("OAUTH_REDIRECT_URI_ALLOWLIST", ALLOWED);
      const { service } = await setup();
      await expect(
        service.completeOAuth(AuthProvider.Apple, { idToken: "token" }),
      ).resolves.toMatchObject({ accountType: "user" });
    });
  });

  describe("display name length (API-SEC-15)", () => {
    it("clamps a provider-supplied name to the column length instead of failing sign-in", async () => {
      const { repo, signIn } = await setup();
      const session = await signIn({ providerAccountId: "long", displayName: "n".repeat(300) });
      const row = await repo(UserEntity).findOneByOrFail({ id: session.userId });
      expect(row.displayName).toHaveLength(120);
    });
  });

  describe("refresh rotation edge cases (API-SEC-5)", () => {
    const T0 = new Date("2026-06-01T12:00:00.000Z").getTime();

    /** Pins `Date` (only) so rotatedAt / grace arithmetic is exact. */
    function freezeAt(ms: number): void {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(ms);
    }

    it("honours a retry exactly at the end of the grace window, not one ms later", async () => {
      freezeAt(T0);
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      const rotated = await service.refreshSession(session.refreshToken);

      vi.setSystemTime(T0 + REFRESH_REUSE_GRACE_MS);
      await expect(service.refreshSession(session.refreshToken)).resolves.toMatchObject({
        refreshToken: rotated.refreshToken,
      });

      vi.setSystemTime(T0 + REFRESH_REUSE_GRACE_MS + 1);
      await expect(service.refreshSession(session.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(0);
    });

    it("revokes on a token two rotations old even inside the grace window", async () => {
      const { service, repo, signIn } = await setup();
      const first = await signIn();
      const second = await service.refreshSession(first.refreshToken);
      const third = await service.refreshSession(second.refreshToken);

      // `first` is no longer the immediate predecessor: only its MAC ties it to
      // the session, and that alone means someone else kept refreshing.
      await expect(service.refreshSession(first.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(0);
      await expect(service.getCurrentUser(third.accessToken)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it("revokes a grace-window retry once the rotated token itself has expired", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      await service.refreshSession(session.refreshToken);
      await repo(AuthSessionEntity).update(
        { userId: session.userId },
        { refreshExpiresAt: new Date(Date.now() - 1000) },
      );

      await expect(service.refreshSession(session.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(0);
    });

    it.each([
      ["a tampered sealed value", "AAAA.BBBB.CCCC"],
      ["a truncated sealed value", "only-one-part"],
      ["no sealed value", null],
    ])("revokes a grace-window retry when the row holds %s", async (_label, sealed) => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      await service.refreshSession(session.refreshToken);
      await repo(AuthSessionEntity).update(
        { userId: session.userId },
        { rotatedTokenSealed: sealed as string },
      );

      await expect(service.refreshSession(session.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(0);
    });

    it("treats a rotated row without rotatedAt as outside the grace window", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      await service.refreshSession(session.refreshToken);
      await repo(AuthSessionEntity).update(
        { userId: session.userId },
        { rotatedAt: null as unknown as Date },
      );

      await expect(service.refreshSession(session.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(0);
    });

    it("upgrades an opaque pre-session-bound token to the session-bound format", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      const sessions = repo(AuthSessionEntity);
      const [row] = await sessions.find();
      // Hashed at rest but without the `<session id>.` prefix / MAC.
      const opaque = "o".repeat(43);
      await sessions.update({ id: row?.id }, { refreshToken: hashRefreshToken(opaque) });

      const refreshed = await service.refreshSession(opaque);

      expect(refreshed.userId).toBe(session.userId);
      expect(refreshed.refreshToken).toMatch(
        new RegExp(`^${row?.id}\\.[A-Za-z0-9_-]{43}\\.[A-Za-z0-9_-]{43}$`),
      );
      await expect(sessions.findOneByOrFail({ id: row?.id })).resolves.toMatchObject({
        refreshToken: hashRefreshToken(refreshed.refreshToken),
        previousRefreshToken: hashRefreshToken(opaque),
      });
      // The upgraded token keeps rotating normally.
      await expect(service.refreshSession(refreshed.refreshToken)).resolves.toMatchObject({
        userId: session.userId,
      });
    });

    it("detects reuse of an opaque old-format token after the grace window", async () => {
      freezeAt(T0);
      const { service, repo, signIn } = await setup();
      await signIn();
      const sessions = repo(AuthSessionEntity);
      const [row] = await sessions.find();
      const opaque = "p".repeat(43);
      await sessions.update({ id: row?.id }, { refreshToken: hashRefreshToken(opaque) });
      await service.refreshSession(opaque);

      vi.setSystemTime(T0 + REFRESH_REUSE_GRACE_MS + 1000);
      await expect(service.refreshSession(opaque)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(sessions.count()).resolves.toBe(0);
    });

    it("gives a legacy UUID token retried inside the grace window the same rotated token", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      const legacy = randomUUID();
      await repo(AuthSessionEntity).update({ userId: session.userId }, { refreshToken: legacy });

      const first = await service.refreshSession(legacy);
      const retried = await service.refreshSession(legacy);

      expect(retried.refreshToken).toBe(first.refreshToken);
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(1);
    });

    it("answers a genuine token of an already-revoked session with a plain 401", async () => {
      const { service, repo, signIn } = await setup();
      const loggedOut = await signIn();
      const other = await signIn();
      await service.revokeSession(loggedOut.accessToken);

      await expect(service.refreshSession(loggedOut.refreshToken)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      // Nothing else is touched.
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(1);
      await expect(service.getCurrentUser(other.accessToken)).resolves.toBeTruthy();
    });

    it("neither refreshes nor revokes a session named by a re-labelled token", async () => {
      const { service, repo, signIn } = await setup();
      const attacker = await signIn({ providerAccountId: "attacker" });
      const victim = await signIn({ providerAccountId: "victim" });
      const victimRow = await repo(AuthSessionEntity).findOneByOrFail({ userId: victim.userId });
      // The attacker's own genuine secret + MAC, re-labelled with the victim's session id.
      const [, secret, mac] = attacker.refreshToken.split(".");
      const relabelled = `${victimRow.id}.${secret}.${mac}`;

      await expect(service.refreshSession(relabelled)).rejects.toThrow(
        "Invalid or expired refresh token",
      );
      await expect(repo(AuthSessionEntity).count()).resolves.toBe(2);
      await expect(service.refreshSession(victim.refreshToken)).resolves.toMatchObject({
        userId: victim.userId,
      });
    });

    it("logs only ids when it revokes a reused session", async () => {
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const { service, signIn } = await setup();
      const session = await signIn();
      await service.refreshSession(session.refreshToken);
      passGraceWindow();
      await expect(service.refreshSession(session.refreshToken)).rejects.toThrow(
        UnauthorizedException,
      );

      const lines = warn.mock.calls.map(([line]) => String(line));
      expect(lines.some((line) => line.includes("Refresh token reuse detected"))).toBe(true);
      expect(lines.join("\n")).not.toContain(session.refreshToken);
    });
  });

  describe("logout-all edge cases", () => {
    it("reports 0 when the driver does not say how many rows it deleted", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      vi.spyOn(repo(AuthSessionEntity), "delete").mockResolvedValueOnce({ raw: [] });
      await expect(service.revokeAllSessions(session.accessToken)).resolves.toBe(0);
    });
  });

  describe("profile fields on link / re-sign-in", () => {
    it("links a nameless guest to a profile without email or name as nulls", async () => {
      const { service, repo, guest, exchange } = await setup();
      const session = await guest();
      exchange.mockResolvedValueOnce({ providerAccountId: "link-bare" });

      await service.linkGuestAccount(session.accessToken, {
        provider: AuthProvider.Google,
        code: "c",
      });

      await expect(repo(UserEntity).findOneByOrFail({ id: session.userId })).resolves.toMatchObject(
        { accountType: "user", email: null, displayName: null },
      );
    });

    it("keeps email and name null when a returning profile still has neither", async () => {
      const { repo, signIn } = await setup();
      const first = await signIn({ providerAccountId: "bare-returning" });
      const again = await signIn({ providerAccountId: "bare-returning", displayName: "   " });

      expect(again.userId).toBe(first.userId);
      await expect(repo(UserEntity).findOneByOrFail({ id: first.userId })).resolves.toMatchObject({
        email: null,
        displayName: null,
      });
    });

    it("keeps a guest's stored display name when the linked profile has none", async () => {
      const { service, repo, guest, exchange } = await setup();
      const session = await guest();
      await repo(UserEntity).update({ id: session.userId }, { displayName: "Guest Name" });
      exchange.mockResolvedValueOnce({ providerAccountId: "link-keep-name" });

      const linked = await service.linkGuestAccount(session.accessToken, {
        provider: AuthProvider.Google,
        code: "c",
      });

      await expect(service.getCurrentUser(linked.accessToken)).resolves.toMatchObject({
        displayName: "Guest Name",
        email: undefined,
      });
    });

    it("refreshes an owned identity's email and name from a newer profile", async () => {
      const { service, signIn, guest, exchange } = await setup();
      await signIn({ providerAccountId: "owner-2", email: "old@example.com", displayName: "Old" });
      const session = await guest();
      exchange.mockResolvedValueOnce({
        providerAccountId: "owner-2",
        email: "new@example.com",
        displayName: "  New Name  ",
      });

      const linked = await service.linkGuestAccount(session.accessToken, {
        provider: AuthProvider.Google,
        code: "c",
      });

      await expect(service.getCurrentUser(linked.accessToken)).resolves.toMatchObject({
        email: "new@example.com",
        displayName: "New Name",
      });
    });
  });

  describe("account closure metadata", () => {
    it("records a null account creation date when the user row has none", async () => {
      const { service, repo, signIn } = await setup();
      const session = await signIn();
      const sessions = repo(AuthSessionEntity);
      const row = await sessions.findOneOrFail({
        where: { userId: session.userId },
        relations: { user: true },
      });
      vi.spyOn(sessions, "findOne").mockResolvedValueOnce({
        ...row,
        user: { ...row.user, createdAt: undefined as unknown as Date },
      } as AuthSessionEntity);

      await service.deleteAccount(session.accessToken, {
        confirmation: "DELETE",
        primaryReason: "other" as never,
      });

      const [closed] = await repo(DeletedAccountEntity).find();
      expect(closed?.formerUserId).toBe(session.userId);
      expect(closed?.accountCreatedAt).toBeNull();
    });
  });
});
