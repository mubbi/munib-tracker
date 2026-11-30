process.env.DATABASE_TYPE = "sqlite";
process.env.NODE_ENV = "test";
process.env.CORS_ORIGINS = "https://app.example.test";

import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Request, Response } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RateLimitExceededException } from "../src/common/durable-rate-limit";
import { SafeExceptionFilter } from "../src/common/safe-exception.filter";
import { createApp } from "../src/create-app";

/**
 * Boots the real production bootstrap (`createApp`) rather than a hand-built
 * testing app, so body-parser / rawBody / global-prefix wiring is covered.
 */
describe("createApp bootstrap (e2e)", () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = (await createApp({ enableSwagger: false })) as NestExpressApplication;
    // Registered after createApp's parsers, so it observes what real routes see.
    app
      .getHttpAdapter()
      .getInstance()
      .post("/__test/raw-body", (req: Request & { rawBody?: Buffer }, res: Response) => {
        res.json({ body: req.body, hasRawBody: Buffer.isBuffer(req.rawBody) });
      });
    // A handler refused by the shared limiter, answered by the real global filter.
    app
      .getHttpAdapter()
      .getInstance()
      .get("/__test/rate-limited", (req: Request, res: Response) => {
        const host = {
          getType: () => "http",
          switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
        };
        new SafeExceptionFilter().catch(
          new RateLimitExceededException("Too many sync requests", 37),
          host as never,
        );
      });
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  it("parses JSON bodies outside the sync routes", async () => {
    const response = await http()
      .post("/api/v1/auth/guest")
      .send({ deviceId: "bootstrap-device-xxxx" })
      .expect(201);
    expect(response.body.accountType).toBe("guest");
  });

  it("captures rawBody for JSON requests (QStash signature verification)", async () => {
    const response = await http().post("/__test/raw-body").send({ hello: "world" }).expect(200);
    expect(response.body).toEqual({ body: { hello: "world" }, hasRawBody: true });
  });

  it("parses urlencoded bodies", async () => {
    const response = await http()
      .post("/__test/raw-body")
      .type("form")
      .send("a=1&b=two")
      .expect(200);
    expect(response.body.body).toEqual({ a: "1", b: "two" });
  });

  describe("CSRF: state-changing requests authenticated by cookie (API-SEC-9)", () => {
    const WEB = { "x-munib-tracker-client": "web" };

    /** A signed-in web session: the Cookie header a browser would send. */
    async function webSessionCookies(deviceId: string): Promise<string> {
      const guest = await http().post("/api/v1/auth/guest").send({ deviceId }).expect(201);
      const refreshed = await http()
        .post("/api/v1/auth/refresh")
        .set(WEB)
        .send({ refreshToken: guest.body.refreshToken })
        .expect(201);
      expect(refreshed.body).not.toHaveProperty("accessToken");
      return ([] as string[])
        .concat(refreshed.headers["set-cookie"] ?? [])
        .map((cookie) => cookie.split(";")[0])
        .join("; ");
    }

    it("blocks a cross-origin cookie POST (form submitted from another site)", async () => {
      const cookie = await webSessionCookies("csrf-device-aaaaaaaa");
      const attack = await http()
        .post("/api/v1/auth/delete-account")
        .set("Cookie", cookie)
        .set("Origin", "https://evil.example")
        .type("form")
        .send("confirmation=DELETE&primaryReason=other")
        .expect(403);
      expect(attack.body.message).toBe("Cross-origin request blocked");

      // The account is untouched: the same cookies still authenticate.
      await http().get("/api/v1/auth/me").set("Cookie", cookie).expect(200);
    });

    it("blocks a same-site sibling origin that is not on the CORS allowlist", async () => {
      const cookie = await webSessionCookies("csrf-device-bbbbbbbb");
      await http()
        .post("/api/v1/auth/logout-all")
        .set("Cookie", cookie)
        .set("Origin", "https://blog.example.test")
        .expect(403);
      await http()
        .post("/api/v1/auth/refresh")
        .set("Cookie", cookie)
        .set("Sec-Fetch-Site", "cross-site")
        .expect(403);
    });

    it("lets the allowlisted web app use its cookie session", async () => {
      const cookie = await webSessionCookies("csrf-device-cccccccc");
      await http()
        .post("/api/v1/auth/refresh")
        .set(WEB)
        .set("Cookie", cookie)
        .set("Origin", "https://app.example.test")
        .send({})
        .expect(201);
    });

    it("does not affect bearer-token requests from any origin", async () => {
      const guest = await http()
        .post("/api/v1/auth/guest")
        .send({ deviceId: "csrf-device-dddddddd" })
        .expect(201);
      await http()
        .post("/api/v1/auth/logout")
        .set("Authorization", `Bearer ${guest.body.accessToken}`)
        .set("Origin", "https://evil.example")
        .expect(204);
    });

    it("keeps the Apple form_post callback reachable from appleid.apple.com", async () => {
      const cookie = await webSessionCookies("csrf-device-eeeeeeee");
      const callback = await http()
        .post("/api/v1/auth/apple/oauth/callback")
        .set("Cookie", cookie)
        .set("Origin", "https://appleid.apple.com")
        .type("form")
        .send("code=abc");
      // Reaches the handler (which rejects the missing PKCE session), not the CSRF block.
      expect(callback.status).toBe(400);
      expect(callback.body.message).toContain("Apple sign-in session expired");
    });
  });

  it("sends Retry-After on a rate-limit 429 and lets the web app read it cross-origin", async () => {
    const response = await http()
      .get("/__test/rate-limited")
      .set("Origin", "https://app.example.test")
      .expect(429);
    expect(response.headers["retry-after"]).toBe("37");
    expect(response.body).toEqual({ statusCode: 429, message: "Too many sync requests" });
    expect(String(response.headers["access-control-expose-headers"]).toLowerCase()).toContain(
      "retry-after",
    );
  });

  it("answers the public probes with status only", async () => {
    const root = await http().get("/").expect(200);
    const health = await http().get("/api/v1/health").expect(200);
    expect(root.body).toEqual({ status: "ok" });
    expect(health.body).toEqual({ status: "ok" });
  });

  it("accepts sync payloads above the 100 KB default limit", async () => {
    const big = "x".repeat(300 * 1024);
    // Unauthenticated, so the handler rejects — but not with 413 from the parser.
    const response = await http().post("/api/v1/sync/push").send({ changes: [], pad: big });
    expect(response.status).not.toBe(413);
  });
});
