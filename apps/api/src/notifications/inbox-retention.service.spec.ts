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
import { INBOX_RETENTION_INTERVAL_MS, InboxRetentionService } from "./inbox-retention.service";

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
  return { inbox, cronRuns, seed };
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
    const warn = vi
      .spyOn((service as unknown as { logger: { warn: (m: string) => void } }).logger, "warn")
      .mockImplementation(() => undefined);
    await expect(service.maybeRun(NOW)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("inbox retention sweep failed: Error");
  });
});
