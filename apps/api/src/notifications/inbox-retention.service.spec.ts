import {
  CRON_RUN_RETENTION_DAYS,
  INBOX_READ_RETENTION_DAYS,
  INBOX_UNREAD_RETENTION_DAYS,
} from "@munib-tracker/shared/admin-ops";
import { getRepositoryToken } from "@nestjs/typeorm";
import type { Repository } from "typeorm";
import { describe, expect, it, vi } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { AuthService } from "../auth/auth.service";
import type { CronRunRecorder } from "../cron-runs/cron-run-recorder.service";
import { CronRunEntity, InAppNotificationEntity } from "../database/entities";
import {
  INBOX_PURGE_BATCH_SIZE,
  INBOX_RETENTION_INTERVAL_MS,
  InboxRetentionService,
} from "./inbox-retention.service";

const NOW = new Date("2026-12-22T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

async function setup() {
  const module = await createAuthTestingModule();
  const inbox = module.get<Repository<InAppNotificationEntity>>(
    getRepositoryToken(InAppNotificationEntity),
  );
  const cronRuns = module.get<Repository<CronRunEntity>>(getRepositoryToken(CronRunEntity));
  const guest = await module.get(AuthService).createGuestSession({});
  const seed = (title: string, createdAt: Date, readAt: Date | null = null) =>
    inbox.save(
      inbox.create({
        userId: guest.userId,
        kind: "admin_broadcast",
        title,
        body: "b",
        createdAt,
        readAt,
      }),
    );
  /** `count` unread rows past the unread window, inserted in chunks. */
  const seedExpired = async (count: number) => {
    const createdAt = daysAgo(INBOX_UNREAD_RETENTION_DAYS + 1);
    for (let start = 0; start < count; start += 200) {
      const size = Math.min(200, count - start);
      await inbox.insert(
        Array.from({ length: size }, (_, i) => ({
          userId: guest.userId,
          kind: "admin_broadcast",
          title: `expired-${start + i}`,
          body: "b",
          createdAt,
        })),
      );
    }
  };
  return { inbox, cronRuns, seed, seedExpired };
}

/** Spy on the service's private logger. */
function spyLogger(service: InboxRetentionService, level: "log" | "warn") {
  return vi
    .spyOn(
      (service as unknown as { logger: Record<typeof level, (m: string) => void> }).logger,
      level,
    )
    .mockImplementation(() => undefined);
}

describe("InboxRetentionService (D81)", () => {
  it("deletes read rows past the read window and every row past the unread window", async () => {
    const { inbox, cronRuns, seed } = await setup();
    await seed(
      "read-old",
      daysAgo(INBOX_READ_RETENTION_DAYS + 1),
      daysAgo(INBOX_READ_RETENTION_DAYS),
    );
    await seed("read-recent", daysAgo(INBOX_READ_RETENTION_DAYS - 1), daysAgo(1));
    await seed("unread-mid", daysAgo(INBOX_READ_RETENTION_DAYS + 30));
    await seed("unread-old", daysAgo(INBOX_UNREAD_RETENTION_DAYS + 1));
    await cronRuns.insert([
      {
        bucketId: "api:guest-retention",
        status: "ok",
        startedAt: daysAgo(CRON_RUN_RETENTION_DAYS + 1),
      },
      { bucketId: "process-broadcasts", status: "ok", startedAt: daysAgo(1) },
    ]);

    const service = new InboxRetentionService(inbox, cronRuns);
    await expect(service.run(NOW)).resolves.toEqual({ inboxDeleted: 2, cronRunsDeleted: 1 });

    const left = (await inbox.find()).map((row) => row.title).sort();
    expect(left).toEqual(["read-recent", "unread-mid"]);
    expect(await cronRuns.count()).toBe(1);
  });

  it("is throttled per process and logs only the runs that happen", async () => {
    const { inbox, cronRuns } = await setup();
    const recorder = { record: vi.fn((_id: string, fn: () => Promise<unknown>) => fn()) };
    const service = new InboxRetentionService(
      inbox,
      cronRuns,
      recorder as unknown as CronRunRecorder,
    );

    await service.maybeRun(NOW);
    await service.maybeRun(new Date(NOW.getTime() + INBOX_RETENTION_INTERVAL_MS - 1));
    expect(recorder.record).toHaveBeenCalledTimes(1);
    expect(recorder.record).toHaveBeenCalledWith("api:inbox-retention", expect.any(Function));
    await service.maybeRun(new Date(NOW.getTime() + INBOX_RETENTION_INTERVAL_MS));
    expect(recorder.record).toHaveBeenCalledTimes(2);
  });

  it("never throws from the cron entry point", async () => {
    const { cronRuns } = await setup();
    const broken = {
      createQueryBuilder: () => {
        throw new Error("db down");
      },
    } as unknown as Repository<InAppNotificationEntity>;
    const service = new InboxRetentionService(broken, cronRuns);
    const warn = spyLogger(service, "warn");
    await expect(service.maybeRun(NOW)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("inbox retention sweep failed: Error");
  });

  it("logs a generic label for a non-Error failure", async () => {
    const { inbox, cronRuns } = await setup();
    const service = new InboxRetentionService(inbox, cronRuns);
    vi.spyOn(service, "run").mockRejectedValueOnce("connection reset");
    const warn = spyLogger(service, "warn");
    await service.maybeRun(NOW);
    expect(warn).toHaveBeenCalledWith("inbox retention sweep failed: error");
  });

  it("logs what a cron tick deleted, and stays quiet when nothing went", async () => {
    const { inbox, cronRuns, seed } = await setup();
    const service = new InboxRetentionService(inbox, cronRuns);
    const log = spyLogger(service, "log");

    await service.maybeRun(NOW);
    expect(log).not.toHaveBeenCalled();

    await seed("unread-old", daysAgo(INBOX_UNREAD_RETENTION_DAYS + 1));
    await service.maybeRun(new Date(NOW.getTime() + INBOX_RETENTION_INTERVAL_MS));
    expect(log).toHaveBeenLastCalledWith("deleted 1 inbox row(s) and 0 cron run row(s)");

    await cronRuns.insert({
      bucketId: "api:guest-retention",
      status: "ok",
      startedAt: daysAgo(CRON_RUN_RETENTION_DAYS + 1),
    });
    await service.maybeRun(new Date(NOW.getTime() + 2 * INBOX_RETENTION_INTERVAL_MS));
    expect(log).toHaveBeenLastCalledWith("deleted 0 inbox row(s) and 1 cron run row(s)");
    expect(log).toHaveBeenCalledTimes(2);
  });

  it("keeps deleting in batches until one comes back short", async () => {
    const { inbox, cronRuns, seedExpired } = await setup();
    await seedExpired(INBOX_PURGE_BATCH_SIZE + 5);
    const service = new InboxRetentionService(inbox, cronRuns);
    const remove = vi.spyOn(inbox, "delete");
    await expect(service.run(NOW)).resolves.toEqual({
      inboxDeleted: INBOX_PURGE_BATCH_SIZE + 5,
      cronRunsDeleted: 0,
    });
    expect(remove).toHaveBeenCalledTimes(2);
    expect(await inbox.count()).toBe(0);
  });

  it("counts the selected rows when the driver reports no affected count", async () => {
    const { inbox, cronRuns, seed } = await setup();
    await seed("unread-old", daysAgo(INBOX_UNREAD_RETENTION_DAYS + 1));
    vi.spyOn(inbox, "delete").mockResolvedValueOnce({ raw: [] });
    vi.spyOn(cronRuns, "delete").mockResolvedValueOnce({ raw: [] });
    const service = new InboxRetentionService(inbox, cronRuns);
    await expect(service.run(NOW)).resolves.toEqual({ inboxDeleted: 1, cronRunsDeleted: 0 });
  });
});
