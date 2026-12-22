import { getRepositoryToken } from "@nestjs/typeorm";
import type { Request, Response } from "express";
import type { Repository } from "typeorm";
import { describe, expect, it } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { AuthSessionEntity } from "../database/entities";
import { AuthService } from "./auth.service";
import { resetAuthRateLimits } from "./auth-rate-limit";
import {
  ClientAppInfoMiddleware,
  currentClientAppInfo,
  NO_CLIENT_APP_INFO,
  parseClientAppInfo,
  runWithClientAppInfo,
  sessionClientStamp,
} from "./client-app-info";
import { AuthProvider } from "./dto/auth.dto";
import { resetTvPairingMemory } from "./tv-pairing-store";

const headers = (version?: string, platform?: string) =>
  ({
    ...(version !== undefined ? { "x-app-version": version } : {}),
    ...(platform !== undefined ? { "x-app-platform": platform } : {}),
  }) as Request["headers"];

describe("parseClientAppInfo", () => {
  it("accepts semver-ish versions and known platforms", () => {
    expect(parseClientAppInfo(headers(" 1.5.0 ", "IOS"))).toEqual({
      appVersion: "1.5.0",
      appPlatform: "ios",
    });
    expect(parseClientAppInfo(headers("2.0.0-beta.1", "android-tv"))).toEqual({
      appVersion: "2.0.0-beta.1",
      appPlatform: "android-tv",
    });
  });

  it("drops junk, oversize and unknown values", () => {
    for (const bad of ["", "latest", "1.2.3; drop table", "1".repeat(40), "v1.2.3"]) {
      expect(parseClientAppInfo(headers(bad, "ios")).appVersion).toBeNull();
    }
    expect(parseClientAppInfo(headers("1.0.0", "symbian")).appPlatform).toBeNull();
    expect(parseClientAppInfo(headers())).toEqual({ appVersion: null, appPlatform: null });
  });

  it("reads the first value of a repeated header", () => {
    expect(
      parseClientAppInfo({
        "x-app-version": ["1.6.0", "9.9.9"],
        "x-app-platform": ["android", "ios"],
      } as unknown as Request["headers"]),
    ).toEqual({ appVersion: "1.6.0", appPlatform: "android" });
  });
});

describe("sessionClientStamp", () => {
  const now = new Date("2026-12-22T10:00:00Z");

  it("stamps only lastSeenAt outside a request", () => {
    expect(currentClientAppInfo()).toEqual({ appVersion: null, appPlatform: null });
    expect(sessionClientStamp(now)).toEqual({ lastSeenAt: now });
  });

  it("adds the version and platform bound by the middleware", () => {
    const middleware = new ClientAppInfoMiddleware();
    let stamp: ReturnType<typeof sessionClientStamp> | undefined;
    middleware.use({ headers: headers("1.5.0", "web") } as Request, {} as Response, () => {
      stamp = sessionClientStamp(now);
    });
    expect(stamp).toEqual({ lastSeenAt: now, appVersion: "1.5.0", appPlatform: "web" });
  });

  it("stamps only lastSeenAt when told the session is for another device", () => {
    const stamp = runWithClientAppInfo({ appVersion: "1.5.0", appPlatform: "ios" }, () =>
      sessionClientStamp(now, NO_CLIENT_APP_INFO),
    );
    expect(stamp).toEqual({ lastSeenAt: now });
  });
});

describe("session version stamps (D82)", () => {
  async function setup() {
    const module = await createAuthTestingModule();
    return {
      auth: module.get(AuthService),
      sessions: module.get<Repository<AuthSessionEntity>>(getRepositoryToken(AuthSessionEntity)),
    };
  }

  it("records the client build when a session is issued and when it rotates", async () => {
    const { auth, sessions } = await setup();
    const guest = await runWithClientAppInfo({ appVersion: "1.4.0", appPlatform: "ios" }, () =>
      auth.createGuestSession({}),
    );
    const issued = await sessions.findOneOrFail({ where: { userId: guest.userId } });
    expect(issued).toMatchObject({ appVersion: "1.4.0", appPlatform: "ios" });
    expect(issued.lastSeenAt).toBeInstanceOf(Date);

    await runWithClientAppInfo({ appVersion: "1.5.0", appPlatform: "ios" }, () =>
      auth.refreshSession(guest.refreshToken),
    );
    const rotated = await sessions.findOneOrFail({ where: { id: issued.id } });
    expect(rotated.appVersion).toBe("1.5.0");
  });

  it("keeps the recorded build when a rotation carries no headers", async () => {
    const { auth, sessions } = await setup();
    const guest = await runWithClientAppInfo({ appVersion: "1.4.0", appPlatform: "android" }, () =>
      auth.createGuestSession({}),
    );
    await auth.refreshSession(guest.refreshToken);
    const row = await sessions.findOneOrFail({ where: { userId: guest.userId } });
    expect(row).toMatchObject({ appVersion: "1.4.0", appPlatform: "android" });
    expect(row.lastSeenAt).toBeInstanceOf(Date);
  });

  it("never records the phone's build on the session it mints for a paired TV", async () => {
    resetAuthRateLimits();
    resetTvPairingMemory();
    const { auth, sessions } = await setup();
    const phoneBuild = { appVersion: "1.5.0", appPlatform: "ios" } as const;
    const phone = await runWithClientAppInfo(phoneBuild, () =>
      auth.completeOAuth(AuthProvider.Google, { code: "tv-stamp" }),
    );
    const pairing = await auth.createTvPairing("1.1.1.1", { pollSecret: true });
    await runWithClientAppInfo(phoneBuild, () =>
      auth.claimTvPairing(phone.accessToken, pairing.code),
    );

    const rows = await sessions.find({ where: { userId: phone.userId } });
    expect(rows).toHaveLength(2);
    const tv = rows.find((row) => row.appVersion == null);
    expect(tv).toMatchObject({ appVersion: null, appPlatform: null });
    expect(tv?.lastSeenAt).toBeInstanceOf(Date);
    expect(rows.filter((row) => row.appVersion === "1.5.0")).toHaveLength(1);
  });
});
