import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordCronRun } from "@/lib/cron/recordCronRun";
import { processDueBroadcasts } from "@/lib/notifications/broadcastCron";
import { tryAcquireCronLock } from "@/lib/redis/redisCronLock";
import { runProcessBroadcastsCron } from "./runProcessBroadcastsCron";

vi.mock("@/lib/notifications/broadcastCron", () => ({ processDueBroadcasts: vi.fn() }));
vi.mock("@/lib/redis/redisCronLock", () => ({ tryAcquireCronLock: vi.fn() }));
vi.mock("@/lib/cron/recordCronRun", () => ({
  recordCronRun: vi.fn((_bucket: string, _jobs: string[], task: () => Promise<unknown>) => task()),
}));
// getAdminEnv() memoises outside development; read the flag live so each case can
// stub it. The real `CRON_DISABLED` parsing is covered in lib/env.test.ts.
vi.mock("@/lib/env", () => ({
  getAdminEnv: () => ({ CRON_DISABLED: ["1", "true"].includes(process.env.CRON_DISABLED ?? "") }),
}));

describe("runProcessBroadcastsCron", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tryAcquireCronLock).mockResolvedValue(true);
    vi.mocked(processDueBroadcasts).mockResolvedValue([4, 5]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["1", "true"])("does nothing while CRON_DISABLED=%s", async (flag) => {
    vi.stubEnv("CRON_DISABLED", flag);
    await expect(runProcessBroadcastsCron()).resolves.toEqual({
      ok: true,
      processed: [],
      skipped: true,
      disabled: true,
    });
    expect(processDueBroadcasts).not.toHaveBeenCalled();
    expect(tryAcquireCronLock).not.toHaveBeenCalled();
    expect(recordCronRun).not.toHaveBeenCalled();
  });

  it("processes due broadcasts when the kill switch is off", async () => {
    vi.stubEnv("CRON_DISABLED", "");
    await expect(runProcessBroadcastsCron()).resolves.toEqual({ ok: true, processed: [4, 5] });
    expect(processDueBroadcasts).toHaveBeenCalledOnce();
  });

  it("skips without processing when another instance holds the lock", async () => {
    vi.stubEnv("CRON_DISABLED", "0");
    vi.mocked(tryAcquireCronLock).mockResolvedValue(false);
    await expect(runProcessBroadcastsCron()).resolves.toEqual({
      ok: true,
      processed: [],
      skipped: true,
    });
    expect(processDueBroadcasts).not.toHaveBeenCalled();
  });
});
