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

/** Cloud sync over HTTP: the request shapes of old and current app builds. */
describe("Sync (e2e)", () => {
  let app: INestApplication;
  let bearer: { Authorization: string };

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
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();

    const session = await request(app.getHttpServer())
      .post("/api/v1/auth/oauth/google")
      .send({ code: "sync-e2e" })
      .expect(201);
    bearer = { Authorization: `Bearer ${session.body.accessToken}` };

    await request(app.getHttpServer())
      .post("/api/v1/sync/push")
      .set(bearer)
      .send({
        changes: Array.from({ length: 7 }, (_, index) => ({
          entity: "zikr_progress",
          id: `z${index}`,
          data: { count: index },
          // Edited long ago on the device; the server writes it now.
          updatedAt: "2026-01-01T00:00:00.000Z",
        })),
      })
      .expect(200);
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  it("old builds: a since-only pull returns everything the server wrote since, in one response", async () => {
    const since = new Date(Date.now() - 60 * 60_000).toISOString();

    const pulled = await http().get("/api/v1/sync/pull").query({ since }).set(bearer).expect(200);

    expect(Object.keys(pulled.body).sort()).toEqual(["changes", "serverTime"]);
    // All seven have updatedAt months before `since`; the old filter returned none.
    expect(pulled.body.changes).toHaveLength(7);

    // The old push shape and response are unchanged.
    const pushed = await http()
      .post("/api/v1/sync/push")
      .set(bearer)
      .send({
        changes: [
          {
            entity: "zikr_progress",
            id: "z0",
            data: { count: 0 },
            updatedAt: "2025-01-01T00:00:00.000Z",
          },
        ],
      })
      .expect(200);
    expect(pushed.body).toMatchObject({ accepted: 0 });
    expect(pushed.body.conflicts).toEqual([
      {
        entity: "zikr_progress",
        id: "z0",
        data: { count: 0 },
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ]);
    expect(typeof pushed.body.serverTime).toBe("string");
  });

  it("current builds: limit + cursor page through the same records", async () => {
    const ids: string[] = [];
    const serverTimes = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await http()
        .get("/api/v1/sync/pull")
        .query(cursor ? { limit: 3, cursor } : { limit: 3 })
        .set(bearer)
        .expect(200);
      ids.push(...page.body.changes.map((change: { id: string }) => change.id));
      serverTimes.add(page.body.serverTime);
      cursor = page.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect([...ids].sort()).toEqual(["z0", "z1", "z2", "z3", "z4", "z5", "z6"]);
    expect(serverTimes.size).toBe(1);
  });

  it("validates the paging query", async () => {
    await http().get("/api/v1/sync/pull").query({ limit: 0 }).set(bearer).expect(400);
    await http().get("/api/v1/sync/pull").query({ limit: 1001 }).set(bearer).expect(400);
    await http().get("/api/v1/sync/pull").query({ limit: "many" }).set(bearer).expect(400);
    await http().get("/api/v1/sync/pull").query({ cursor: "garbage" }).set(bearer).expect(400);
    await http().get("/api/v1/sync/pull").query({ since: "yesterday" }).set(bearer).expect(400);
  });
});
