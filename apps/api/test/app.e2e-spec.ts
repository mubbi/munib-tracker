process.env.DATABASE_TYPE = "sqlite";
process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_TTL = "15m";

import { type INestApplication, RequestMethod, ValidationPipe } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { OAuthProviderService } from "../src/auth/oauth-provider.service";
import { StubOAuthProviderService } from "./support/oauth-stub";

describe("API (e2e)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OAuthProviderService)
      .useClass(StubOAuthProviderService)
      .compile();

    app = moduleFixture.createNestApplication();

    app.setGlobalPrefix("api/v1", {
      exclude: [{ path: "/", method: RequestMethod.GET }],
    });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: {
          enableImplicitConversion: true,
        },
      }),
    );

    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  it("GET /", async () => {
    const response = await http().get("/").expect(200);

    expect(response.body).toEqual({ status: "ok" });
  });

  it("GET /api/v1/health", async () => {
    const response = await http().get("/api/v1/health").expect(200);

    // No Redis / uptime telemetry for unauthenticated callers.
    expect(response.body).toEqual({ status: "ok" });
  });

  it("POST /api/v1/auth/guest issues a signed JWT session", async () => {
    const response = await http()
      .post("/api/v1/auth/guest")
      .send({ deviceId: "e2e-device-xxxxxxxx" })
      .expect(201);

    expect(response.body.accountType).toBe("guest");
    // Guest user ids are server-minted UUIDs — never the client deviceId.
    expect(response.body.userId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(response.body.userId).not.toBe("e2e-device-xxxxxxxx");
    expect(String(response.body.accessToken).split(".")).toHaveLength(3);
    expect(response.body.accessTokenExpiresIn).toBeGreaterThan(0);
  });

  it("POST /api/v1/auth/refresh rotates the refresh token", async () => {
    const guest = await http().post("/api/v1/auth/guest").send({ deviceId: "e2e-refresh-xxxxxxx" });
    const refreshed = await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: guest.body.refreshToken })
      .expect(201);

    expect(refreshed.body.refreshToken).not.toBe(guest.body.refreshToken);
    expect(refreshed.body.accessToken).toBeTruthy();

    // An immediate retry with the rotated-out token (a refresh whose response
    // was lost) gets the same rotated token again - no second rotation and no
    // sign-out. Reuse after the grace window revokes the session; that path is
    // covered in src/auth/auth.service.security.spec.ts.
    const retried = await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: guest.body.refreshToken })
      .expect(201);
    expect(retried.body.refreshToken).toBe(refreshed.body.refreshToken);

    // A token the server never issued is still a 401.
    await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: `${guest.body.refreshToken}x` })
      .expect(401);
  });

  it("POST /api/v1/auth/logout-all revokes every session of the account", async () => {
    const first = await http().post("/api/v1/auth/oauth/google").send({ code: "all-1" });
    const second = await http().post("/api/v1/auth/oauth/google").send({ code: "all-2" });

    await http().post("/api/v1/auth/logout-all").expect(401);
    await http()
      .post("/api/v1/auth/logout-all")
      .set("Authorization", `Bearer ${first.body.accessToken}`)
      .expect(204);

    for (const session of [first, second]) {
      await http()
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${session.body.accessToken}`)
        .expect(401);
      await http()
        .post("/api/v1/auth/refresh")
        .send({ refreshToken: session.body.refreshToken })
        .expect(401);
    }
  });

  it("TV pairing: the on-screen code alone cannot collect a secret-protected session", async () => {
    const phone = await http().post("/api/v1/auth/oauth/google").send({ code: "tv-phone" });
    const created = await http()
      .post("/api/v1/auth/tv/pairing")
      .send({ pollSecret: true })
      .expect(201);
    expect(created.body.pollSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.body.claimUrl).not.toContain(created.body.pollSecret);

    await http()
      .post("/api/v1/auth/tv/pairing/claim")
      .set("Authorization", `Bearer ${phone.body.accessToken}`)
      .send({ code: created.body.code })
      .expect(204);

    // Poll without the secret (legacy route), with a wrong one, and with none.
    const byCode = await http().get(`/api/v1/auth/tv/pairing/${created.body.code}`).expect(200);
    expect(byCode.body).toEqual({ status: "expired" });
    const wrong = await http()
      .post("/api/v1/auth/tv/pairing/poll")
      .send({ code: created.body.code, pollSecret: "not-the-secret" })
      .expect(200);
    expect(wrong.body).toEqual({ status: "expired" });
    await http().post("/api/v1/auth/tv/pairing/poll").send({ code: created.body.code }).expect(400);

    const ready = await http()
      .post("/api/v1/auth/tv/pairing/poll")
      .send({ code: created.body.code, pollSecret: created.body.pollSecret })
      .expect(200);
    expect(ready.body.status).toBe("ready");
    expect(ready.body.session.userId).toBe(phone.body.userId);
  });

  it("TV pairing: the legacy code-only flow is refused cleanly for older TV builds", async () => {
    // What a TV build that predates poll secrets sends: no body at all. It
    // treats any failed create as "couldn't start TV sign-in / Try again".
    const refused = await http().post("/api/v1/auth/tv/pairing").expect(410);
    expect(refused.body).not.toHaveProperty("code");
    await http().post("/api/v1/auth/tv/pairing").send({}).expect(410);
    await http().post("/api/v1/auth/tv/pairing").send({ pollSecret: false }).expect(410);

    // Its poll (for a code it got before the change) answers the `expired`
    // state it already handles - 200, never a session.
    const poll = await http().get("/api/v1/auth/tv/pairing/ABCD2345").expect(200);
    expect(poll.body).toEqual({ status: "expired" });
  });

  it("generic OAuth gives web clients HttpOnly cookies instead of tokens in the body", async () => {
    const web = await http()
      .post("/api/v1/auth/oauth/facebook")
      .set("x-munib-tracker-client", "web")
      .send({ code: "fb-web" })
      .expect(201);
    expect(web.body).not.toHaveProperty("accessToken");
    expect(web.body).not.toHaveProperty("refreshToken");
    expect(web.body.user.accountType).toBe("user");
    const cookies = ([] as string[]).concat(web.headers["set-cookie"] ?? []);
    expect(cookies.some((c) => c.startsWith("mt_access_token=") && /HttpOnly/i.test(c))).toBe(true);
    expect(cookies.some((c) => c.startsWith("mt_refresh_token=") && /HttpOnly/i.test(c))).toBe(
      true,
    );

    // Native clients keep the JSON token response.
    const native = await http()
      .post("/api/v1/auth/oauth/facebook")
      .send({ code: "fb-native" })
      .expect(201);
    expect(native.body.accessToken).toBeTruthy();
    expect(native.body.refreshToken).toBeTruthy();
    expect(native.headers["set-cookie"]).toBeUndefined();
  });

  it("bounds OAuth string fields and display names", async () => {
    await http()
      .post("/api/v1/auth/oauth/google")
      .send({ code: "c", displayName: "n".repeat(121) })
      .expect(400);
    await http()
      .post("/api/v1/auth/oauth/google")
      .send({ code: "c".repeat(4097) })
      .expect(400);
    await http()
      .post("/api/v1/auth/apple")
      .send({ identityToken: "t".repeat(8193) })
      .expect(400);
    await http()
      .post("/api/v1/auth/oauth/google")
      .send({ code: "c", displayName: "n".repeat(120) })
      .expect(201);
  });

  it("validates auth bodies but strips unknown fields (LenientBody)", async () => {
    // Wrong type on a declared field is rejected…
    await http().post("/api/v1/auth/guest").send({ deviceId: 12345 }).expect(400);
    await http()
      .post("/api/v1/auth/guest")
      .send({ deviceId: "x".repeat(129) })
      .expect(400);
    await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: { $ne: "" } })
      .expect(400);
    await http().post("/api/v1/auth/oauth/google").send({ code: 42 }).expect(400);

    // …while extra fields older app builds send are dropped, not a 400.
    const guest = await http()
      .post("/api/v1/auth/guest")
      .send({ deviceId: "e2e-lenient-xxxxxxx", platform: "ios" })
      .expect(201);
    const signIn = await http()
      .post("/api/v1/auth/oauth/google")
      .send({ code: "e2e-code-lenient", identityToken: "legacy", email: "x@example.com" })
      .expect(201);
    expect(signIn.body.accountType).toBe("user");
    await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: guest.body.refreshToken, extra: true })
      .expect(201);
  });

  it("blocks guests from cloud sync with 403", async () => {
    const guest = await http().post("/api/v1/auth/guest").send({ deviceId: "e2e-guest-sync-xxxx" });

    await http()
      .get("/api/v1/sync/pull")
      .set("Authorization", `Bearer ${guest.body.accessToken}`)
      .expect(403);
  });

  it("round-trips changes through push and pull for an authenticated user", async () => {
    const signIn = await http().post("/api/v1/auth/oauth/google").send({ code: "e2e-code" });
    const token = signIn.body.accessToken as string;
    expect(signIn.body.accountType).toBe("user");

    // Second "device" for the same account, to prove pull sees pushed data.
    const bearer = { Authorization: `Bearer ${token}` };

    await http()
      .post("/api/v1/sync/push")
      .set(bearer)
      .send({
        changes: [
          {
            entity: "prayer_logs",
            id: "fajr-2026-01-01",
            data: { status: "completed" },
            updatedAt: "2026-01-01T05:00:00.000Z",
          },
        ],
      })
      .expect(({ body }) => {
        expect(body.accepted).toBe(1);
        expect(body.conflicts).toHaveLength(0);
      });

    const pulled = await http().get("/api/v1/sync/pull").set(bearer).expect(200);
    expect(pulled.body.changes).toHaveLength(1);
    expect(pulled.body.changes[0].id).toBe("fajr-2026-01-01");
    expect(pulled.body.changes[0].data.status).toBe("completed");

    // An older change loses to the stored one (last-write-wins conflict).
    const conflict = await http()
      .post("/api/v1/sync/push")
      .set(bearer)
      .send({
        changes: [
          {
            entity: "prayer_logs",
            id: "fajr-2026-01-01",
            data: { status: "missed" },
            updatedAt: "2025-12-31T00:00:00.000Z",
          },
        ],
      })
      .expect(200);

    expect(conflict.body.accepted).toBe(0);
    expect(conflict.body.conflicts).toHaveLength(1);
    expect(conflict.body.conflicts[0].data.status).toBe("completed");
  });

  it("accepts the Qur'an practice blob entities and still rejects unknown ones", async () => {
    const signIn = await http().post("/api/v1/auth/oauth/google").send({ code: "e2e-practice" });
    const bearer = { Authorization: `Bearer ${signIn.body.accessToken as string}` };
    const updatedAt = "2026-11-17T09:00:00.000Z";

    await http()
      .post("/api/v1/sync/push")
      .set(bearer)
      .send({
        changes: [
          {
            entity: "quran_companion_prefs",
            id: "quran_companion_prefs",
            data: { value: { schemaVersion: 1 } },
            updatedAt,
          },
          {
            entity: "quran_practice_sessions",
            id: "quran_practice_sessions",
            data: { value: { schemaVersion: 1, items: [] } },
            updatedAt,
          },
          {
            entity: "quran_memorization",
            id: "quran_memorization",
            data: { value: { schemaVersion: 1, records: {} } },
            updatedAt,
          },
        ],
      })
      .expect(200)
      .expect(({ body }) => expect(body.accepted).toBe(3));

    await http()
      .post("/api/v1/sync/push")
      .set(bearer)
      .send({ changes: [{ entity: "not_an_entity", id: "x", data: {}, updatedAt }] })
      .expect(400);
  });

  it("permanently deletes the account and all its synced data", async () => {
    // A distinct identity (apple) so this test's deletion never disturbs the
    // google account the round-trip test above relies on.
    const signIn = await http().post("/api/v1/auth/oauth/apple").send({ code: "e2e-delete" });
    const bearer = { Authorization: `Bearer ${signIn.body.accessToken}` };

    await http()
      .post("/api/v1/sync/push")
      .set(bearer)
      .send({
        changes: [
          {
            entity: "prayer_logs",
            id: "isha-2026-02-02",
            data: { status: "completed" },
            updatedAt: "2026-02-02T20:00:00.000Z",
          },
        ],
      })
      .expect(({ body }) => {
        expect(body.accepted).toBe(1);
      });

    await http()
      .post("/api/v1/auth/delete-account")
      .set(bearer)
      .send({
        confirmation: "DELETE",
        primaryReason: "not_using",
      })
      .expect(204);

    // The session is revoked — the same token no longer authenticates.
    await http().get("/api/v1/sync/pull").set(bearer).expect(401);

    // Signing back in with the same identity starts from a fresh, empty account —
    // the deleted data does not repopulate.
    const again = await http().post("/api/v1/auth/oauth/apple").send({ code: "e2e-delete-2" });
    const pulled = await http()
      .get("/api/v1/sync/pull")
      .set({ Authorization: `Bearer ${again.body.accessToken}` })
      .expect(200);
    expect(pulled.body.changes).toHaveLength(0);
  });
});
