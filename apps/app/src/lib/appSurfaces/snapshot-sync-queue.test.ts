import { deferred } from "@/test-support/async";

import { runLatestSnapshotSync } from "./snapshot-sync-queue";

/** Lets an enqueued sync start (it runs after the previous one, a microtask later). */
const started = async () => {
  for (let i = 0; i < 3; i += 1) await Promise.resolve();
};

describe("runLatestSnapshotSync (MOB-Q-10)", () => {
  it("never overlaps two syncs", async () => {
    const gate = deferred<void>();
    const log: string[] = [];
    const first = runLatestSnapshotSync(async () => {
      log.push("first:start");
      await gate.promise;
      log.push("first:end");
    });
    await started();
    const second = runLatestSnapshotSync(async () => {
      log.push("second");
    });

    gate.resolve();
    await Promise.all([first, second]);

    expect(log).toEqual(["first:start", "first:end", "second"]);
  });

  it("tells a running sync once a newer one is requested, so it can stop before writing", async () => {
    const gate = deferred<void>();
    const writes: string[] = [];
    const older = runLatestSnapshotSync(async (isCurrent) => {
      await gate.promise; // e.g. the cold-start content chunks
      if (isCurrent()) writes.push("older");
    });
    await started();
    const newer = runLatestSnapshotSync(async (isCurrent) => {
      if (isCurrent()) writes.push("newer");
    });

    gate.resolve();
    await Promise.all([older, newer]);

    expect(writes).toEqual(["newer"]);
  });

  it("skips a queued sync that a newer request superseded", async () => {
    const gate = deferred<void>();
    const ran: string[] = [];
    const running = runLatestSnapshotSync(async () => {
      await gate.promise;
      ran.push("running");
    });
    await started();
    const superseded = runLatestSnapshotSync(async () => {
      ran.push("superseded");
    });
    const latest = runLatestSnapshotSync(async () => {
      ran.push("latest");
    });

    gate.resolve();
    await Promise.all([running, superseded, latest]);

    expect(ran).toEqual(["running", "latest"]);
  });

  it("keeps the queue moving after a sync fails", async () => {
    const failed = runLatestSnapshotSync(async () => {
      throw new Error("App Group write failed");
    });
    await expect(failed).rejects.toThrow("App Group write failed");

    const next = jest.fn(async () => undefined);
    await runLatestSnapshotSync(next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
