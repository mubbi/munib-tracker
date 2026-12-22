import { randomUUID } from "node:crypto";
import { GUEST_RETAINED_DATA_COLUMNS } from "@munib-tracker/shared/guest-retention";
import { Logger } from "@nestjs/common";
import { DataSource, type DataSourceOptions, DeleteQueryBuilder } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CronRunRecorder } from "../cron-runs/cron-run-recorder.service";
import {
  AppFeedbackEntity,
  AuthSessionEntity,
  CircleEntity,
  CircleMemberEntity,
  GroupKhatmEntity,
  OssContentDownloadFailureEntity,
  PushTokenEntity,
  UserEntity,
} from "../database/entities";
import { createInMemorySqliteOptions } from "../database/in-memory-sqlite.options";
import { buildConfigService } from "../test-support/push";
import {
  GUEST_PURGE_BATCH_SIZE,
  GUEST_PURGE_MAX_BATCHES,
  GUEST_RETENTION_INTERVAL_MS,
  GuestRetentionService,
  purgeCandidatesQuery,
  purgeUnverifiedGuests,
} from "./guest-retention.service";

const DAY_MS = 86_400_000;
const NOW = new Date("2026-12-21T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

let dataSource: DataSource;

/** A user row (createdAt set explicitly) plus its auth sessions. */
async function seedUser({
  accountType = "guest",
  createdDaysAgo = 60,
  sessions = [{}],
}: {
  accountType?: "guest" | "user";
  createdDaysAgo?: number;
  sessions?: { createdDaysAgo?: number; rotated?: boolean; expiresInDays?: number }[];
} = {}): Promise<string> {
  const id = randomUUID();
  const createdAt = daysAgo(createdDaysAgo);
  await dataSource
    .getRepository(UserEntity)
    .insert({ id, accountType, createdAt, updatedAt: createdAt });
  for (const session of sessions) {
    const sessionCreated = daysAgo(session.createdDaysAgo ?? createdDaysAgo);
    await dataSource.getRepository(AuthSessionEntity).insert({
      id: randomUUID(),
      userId: id,
      refreshToken: randomUUID(),
      // Refresh tokens live 30 days by default: long expired for a 60-day-old session.
      refreshExpiresAt: new Date(
        session.expiresInDays === undefined
          ? sessionCreated.getTime() + 30 * DAY_MS
          : NOW.getTime() + session.expiresInDays * DAY_MS,
      ),
      rotatedAt: session.rotated ? new Date(sessionCreated.getTime() + 20 * 60_000) : null,
      createdAt: sessionCreated,
    });
  }
  return id;
}

const userExists = async (id: string) =>
  (await dataSource.getRepository(UserEntity).countBy({ id })) === 1;

const purge = (olderThanDays = 30, batchSize?: number) =>
  purgeUnverifiedGuests(dataSource.manager, NOW, { olderThanDays, batchSize });

beforeEach(async () => {
  dataSource = new DataSource(createInMemorySqliteOptions() as DataSourceOptions);
  await dataSource.initialize();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await dataSource.destroy();
});

describe("purgeUnverifiedGuests", () => {
  it("deletes an old guest with one expired, never-refreshed session and no data", async () => {
    const id = await seedUser();
    await expect(purge()).resolves.toBe(1);
    expect(await userExists(id)).toBe(false);
    // The session cascades with the user.
    expect(await dataSource.getRepository(AuthSessionEntity).countBy({ userId: id })).toBe(0);
  });

  it("also deletes an old guest that never got a session row", async () => {
    const id = await seedUser({ sessions: [] });
    await expect(purge()).resolves.toBe(1);
    expect(await userExists(id)).toBe(false);
  });

  it.each([
    ["a linked account", { accountType: "user" as const }],
    ["a guest younger than the retention window", { createdDaysAgo: 10 }],
    ["a guest that came back (two sessions)", { sessions: [{}, { createdDaysAgo: 50 }] }],
    ["a guest that stayed past a token refresh", { sessions: [{ rotated: true }] }],
    ["a guest whose session can still be refreshed", { sessions: [{ expiresInDays: 3 }] }],
    ["a guest whose only session is recent", { sessions: [{ createdDaysAgo: 2 }] }],
  ])("keeps %s", async (_label, seed) => {
    const id = await seedUser(seed);
    await expect(purge()).resolves.toBe(0);
    expect(await userExists(id)).toBe(true);
  });

  it("keeps guests that own data — evidence of a person or ops history", async () => {
    const withPush = await seedUser();
    await dataSource
      .getRepository(PushTokenEntity)
      .insert({ userId: withPush, token: "ExponentPushToken[x]", platform: "expo" });

    const withFeedback = await seedUser();
    await dataSource.getRepository(AppFeedbackEntity).insert({
      id: randomUUID(),
      userId: withFeedback,
      deviceId: "dev_1",
      rating: 2,
      source: "settings",
      appVersion: "1.0.0",
      platform: "ios",
    });

    const inCircle = await seedUser();
    const circleId = randomUUID();
    await dataSource
      .getRepository(CircleEntity)
      .insert({ id: circleId, type: "partner", name: "Duo" });
    await dataSource.getRepository(CircleMemberEntity).insert({
      circleId,
      memberId: inCircle,
      memberKind: "user",
      role: "member",
      shareScope: {},
    });

    const withOssReport = await seedUser();
    await dataSource.getRepository(OssContentDownloadFailureEntity).insert({
      id: randomUUID(),
      userId: withOssReport,
      contentKind: "qcf_font",
      contentKey: "p1",
      sourceProvider: "jsdelivr",
      sourceUrl: "https://cdn.example/p1",
      contentMeta: {},
      errorCode: "http",
      errorMessage: "404",
      appVersion: "1.0.0",
      platform: "web",
    });

    // Left the khatm group (no membership row) but still its creator: no FK, so
    // deleting the user directly would leave a dangling `createdBy`.
    const khatmCreator = await seedUser();
    await dataSource.getRepository(GroupKhatmEntity).insert({
      id: randomUUID(),
      circleId,
      title: "Ramadan khatm",
      unit: "juz",
      partCount: 30,
      createdBy: khatmCreator,
    });

    const bot = await seedUser();
    await expect(purge()).resolves.toBe(1);
    expect(await userExists(bot)).toBe(false);
    for (const id of [withPush, withFeedback, inCircle, withOssReport, khatmCreator]) {
      expect(await userExists(id)).toBe(true);
    }
  });

  it("lists only tables and columns that exist", () => {
    for (const { table, column } of GUEST_RETAINED_DATA_COLUMNS) {
      const meta = dataSource.entityMetadatas.find((m) => m.tableName === table);
      expect(meta, table).toBeDefined();
      expect(
        meta?.columns.map((c) => c.databaseName),
        table,
      ).toContain(column);
    }
  });

  it("guards every retained-data table", () => {
    const sql = purgeCandidatesQuery(dataSource.manager).getQuery();
    for (const { table, column } of GUEST_RETAINED_DATA_COLUMNS) {
      expect(sql).toContain(
        `NOT EXISTS (SELECT 1 FROM "${table}" WHERE "${table}"."${column}" = "u"."id")`,
      );
    }
  });

  it("reads a driver that reports no affected count as nothing deleted", async () => {
    vi.spyOn(DeleteQueryBuilder.prototype, "execute").mockResolvedValue({ raw: [] });
    await expect(purge()).resolves.toBe(0);
  });

  it("deletes oldest first, one bounded batch per call", async () => {
    const oldest = await seedUser({ createdDaysAgo: 90 });
    const middle = await seedUser({ createdDaysAgo: 70 });
    const newest = await seedUser({ createdDaysAgo: 40 });
    await expect(purge(30, 2)).resolves.toBe(2);
    expect(await userExists(oldest)).toBe(false);
    expect(await userExists(middle)).toBe(false);
    expect(await userExists(newest)).toBe(true);
    await expect(purge(30, 2)).resolves.toBe(1);
  });
});

describe("GuestRetentionService", () => {
  const service = (days = "30") =>
    new GuestRetentionService(dataSource, buildConfigService({ GUEST_PURGE_AFTER_DAYS: days }));

  it("sweeps until a batch comes back short", async () => {
    for (let i = 0; i < 3; i++) await seedUser();
    await expect(service().run(NOW)).resolves.toBe(3);
    expect(GUEST_PURGE_BATCH_SIZE).toBeGreaterThan(3);
  });

  it("stops after GUEST_PURGE_MAX_BATCHES full batches in one sweep", async () => {
    const execute = vi
      .spyOn(DeleteQueryBuilder.prototype, "execute")
      .mockResolvedValue({ raw: [], affected: GUEST_PURGE_BATCH_SIZE });
    await expect(service().run(NOW)).resolves.toBe(
      GUEST_PURGE_BATCH_SIZE * GUEST_PURGE_MAX_BATCHES,
    );
    expect(execute).toHaveBeenCalledTimes(GUEST_PURGE_MAX_BATCHES);
  });

  it.each(["0", "-5", "soon"])("is off when GUEST_PURGE_AFTER_DAYS is %s", async (days) => {
    const id = await seedUser();
    await expect(service(days).run(NOW)).resolves.toBe(0);
    expect(await userExists(id)).toBe(true);
  });

  it("logs how many guests a cron tick deleted", async () => {
    const log = vi.spyOn(Logger.prototype, "log");
    const id = await seedUser();
    await service().maybeRun(NOW);
    expect(await userExists(id)).toBe(false);
    expect(log).toHaveBeenCalledWith("deleted 1 unverified guest account(s)");
  });

  it("stays quiet when a cron tick finds nothing to delete", async () => {
    const log = vi.spyOn(Logger.prototype, "log");
    await service().maybeRun(NOW);
    expect(log).not.toHaveBeenCalled();
  });

  it("logs only the error class of a failed tick (never the message)", async () => {
    const warn = vi.spyOn(Logger.prototype, "warn");
    const svc = service();
    vi.spyOn(svc, "run")
      .mockRejectedValueOnce(new TypeError("secret detail"))
      .mockRejectedValueOnce("plain string");
    await svc.maybeRun(NOW);
    await svc.maybeRun(new Date(NOW.getTime() + GUEST_RETENTION_INTERVAL_MS));
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      "guest retention sweep failed: TypeError",
      "guest retention sweep failed: error",
    ]);
  });

  it("throttles the cron tick to once an hour per process", async () => {
    const svc = service();
    const run = vi.spyOn(svc, "run");
    await svc.maybeRun(NOW);
    await svc.maybeRun(new Date(NOW.getTime() + 60_000));
    expect(run).toHaveBeenCalledTimes(1);
    await svc.maybeRun(new Date(NOW.getTime() + GUEST_RETENTION_INTERVAL_MS));
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("never throws from the cron tick", async () => {
    const svc = service();
    vi.spyOn(svc, "run").mockRejectedValueOnce(new Error("db down"));
    await expect(svc.maybeRun(NOW)).resolves.toBeUndefined();
  });

  it("logs a cron run (D86) only for ticks that sweep, including failures", async () => {
    const record = vi.fn((_id: string, fn: () => Promise<unknown>) => fn());
    const svc = new GuestRetentionService(
      dataSource,
      buildConfigService({ GUEST_PURGE_AFTER_DAYS: "30" }),
      { record } as unknown as CronRunRecorder,
    );
    vi.spyOn(svc, "run").mockRejectedValueOnce(new Error("db down"));
    await svc.maybeRun(NOW);
    await svc.maybeRun(new Date(NOW.getTime() + 60_000));
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("api:guest-retention", expect.any(Function));
  });
});
