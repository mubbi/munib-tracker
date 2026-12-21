import { getRepositoryToken } from "@nestjs/typeorm";
import type { Request, Response } from "express";
import type { Repository } from "typeorm";
import { describe, expect, it } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { AuthSessionEntity } from "../database/entities";
import { AuthService } from "./auth.service";
import {
  ClientAppInfoMiddleware,
  currentClientAppInfo,
  parseClientAppInfo,
  runWithClientAppInfo,
  sessionClientStamp,
} from "./client-app-info";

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
});
