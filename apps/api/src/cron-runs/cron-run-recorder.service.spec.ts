import { CRON_RUN_ERROR_MAX_LENGTH } from "@munib-tracker/shared/admin-ops";
import type { Repository } from "typeorm";
import { describe, expect, it, vi } from "vitest";
import type { CronRunEntity } from "../database/entities";
import { CronRunRecorder, cronRunErrorMessage, recordCronRun } from "./cron-run-recorder.service";

function recorder(insert = vi.fn().mockResolvedValue(undefined)) {
  const service = new CronRunRecorder({ insert } as unknown as Repository<CronRunEntity>);
  const warn = vi
    .spyOn((service as unknown as { logger: { warn: (m: string) => void } }).logger, "warn")
    .mockImplementation(() => undefined);
  return { service, insert, warn };
}

describe("CronRunRecorder", () => {
  it("records a successful run and returns its result", async () => {
    const { service, insert } = recorder();
    await expect(service.record("api:guest-retention", async () => 7)).resolves.toBe(7);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        bucketId: "api:guest-retention",
        status: "ok",
        jobIds: [],
        errorMessage: null,
        startedAt: expect.any(Date),
        finishedAt: expect.any(Date),
      }),
    );
    expect(insert.mock.calls[0]?.[0].durationMs).toBeGreaterThanOrEqual(0);
  });

  it("records a failed run with a truncated message and rethrows", async () => {
    const { service, insert } = recorder();
    const failure = new Error("x".repeat(1000));
    await expect(
      service.record("api:inbox-retention", async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    const row = insert.mock.calls[0]?.[0];
    expect(row.status).toBe("error");
    expect(row.errorMessage).toHaveLength(CRON_RUN_ERROR_MAX_LENGTH);
    expect(row.errorMessage.startsWith("Error: xxx")).toBe(true);
  });

  it("never lets a logging failure change the job's outcome", async () => {
    const { service, warn } = recorder(vi.fn().mockRejectedValue(new Error("db down")));
    await expect(service.record("api:family-digest", async () => "done")).resolves.toBe("done");
    expect(warn).toHaveBeenCalledWith("could not record api:family-digest run: Error");
  });

  it("warns with a generic label when the insert rejects with a non-Error", async () => {
    const { service, warn } = recorder(vi.fn().mockRejectedValue("timeout"));
    const failure = new Error("job failed");
    await expect(
      service.record("api:inbox-retention", async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(warn).toHaveBeenCalledWith("could not record api:inbox-retention run: error");
  });

  it("runs directly when no recorder is wired", async () => {
    await expect(recordCronRun(undefined, "api:circle-retention", async () => 1)).resolves.toBe(1);
  });

  it("goes through the recorder when one is wired", async () => {
    const { service, insert } = recorder();
    await expect(recordCronRun(service, "api:circle-retention", async () => 2)).resolves.toBe(2);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ bucketId: "api:circle-retention", status: "ok" }),
    );
  });

  it("formats non-Error throwables", () => {
    expect(cronRunErrorMessage("boom")).toBe("boom");
    expect(cronRunErrorMessage(null)).toBe("error");
    expect(cronRunErrorMessage(undefined)).toBe("error");
    expect(cronRunErrorMessage(42)).toBe("42");
    expect(cronRunErrorMessage(new TypeError("bad"))).toBe("TypeError: bad");
  });
});
