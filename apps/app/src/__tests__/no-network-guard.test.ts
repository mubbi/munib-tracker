import child_process, { execSync, spawnSync } from "node:child_process";
import { Worker } from "node:worker_threads";

import { allowTestWorkerScript, NetworkBlockedError } from "@/test-support/no-network";

/** The violation list `jest.setup.ts`'s guard fails the test with (see no-network.ts). */
const GUARD = Symbol.for("munib-tracker.no-network");

/** Read and clear what the guard recorded, so these deliberate attempts don't fail the test. */
function takeViolations(): string[] {
  const state = (process as unknown as { [GUARD]?: { violations: string[] } })[GUARD];
  const seen = [...(state?.violations ?? [])];
  if (state) state.violations.length = 0;
  return seen;
}

afterEach(() => {
  takeViolations();
});

describe("no-network guard: child_process", () => {
  it("refuses a shelled-out curl before anything is spawned", () => {
    expect(() => execSync("curl -s https://example.com")).toThrow(NetworkBlockedError);
    expect(takeViolations()).toEqual(["child_process.execSync curl -s https://example.com"]);
  });

  it("refuses network tools through spawn / execFile and shells", () => {
    expect(() => spawnSync("wget", ["https://example.com"])).toThrow(NetworkBlockedError);
    expect(() => child_process.execFileSync("git", ["fetch", "origin"])).toThrow(
      NetworkBlockedError,
    );
    expect(() => child_process.spawn("bash", ["-c", "echo x && nc evil.example 1"])).toThrow(
      NetworkBlockedError,
    );
    expect(takeViolations()).toHaveLength(3);
  });

  it("still runs ordinary launches such as a node script", () => {
    const result = spawnSync(process.execPath, ["-e", "process.stdout.write('ok')"], {
      encoding: "utf8",
    });
    expect(result.stdout).toBe("ok");
    expect(takeViolations()).toEqual([]);
  });
});

describe("no-network guard: worker_threads", () => {
  it("refuses a worker whose script was not allowed", () => {
    expect(() => new Worker("process.exit(0)", { eval: true })).toThrow(NetworkBlockedError);
    expect(takeViolations()[0]).toMatch(/worker_threads\.Worker <eval>/);
  });

  it("starts an allowed worker", async () => {
    const undo = allowTestWorkerScript("<eval>");
    try {
      const worker = new Worker("require('node:worker_threads').parentPort.postMessage(42)", {
        eval: true,
      });
      const message = await new Promise((resolve, reject) => {
        worker.once("message", resolve);
        worker.once("error", reject);
      });
      expect(message).toBe(42);
      await worker.terminate();
    } finally {
      undo();
    }
    expect(takeViolations()).toEqual([]);
  });
});
