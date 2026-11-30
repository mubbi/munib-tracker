import { describe, expect, it, vi } from "vitest";
import { createCachedProbe } from "./cached-probe";

/** A probe whose runs are resolved / rejected by the test. */
function controlledProbe() {
  const pending: { resolve: (v: number) => void; reject: (e: Error) => void }[] = [];
  const probe = vi.fn(
    () =>
      new Promise<number>((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
  );
  return { probe, pending };
}

describe("createCachedProbe edge cases", () => {
  it("stamps the cache when the probe finishes, not when it starts", async () => {
    let clock = 0;
    const { probe, pending } = controlledProbe();
    const cached = createCachedProbe(probe, 1_000, () => clock);
    const first = cached();
    clock = 5_000; // a slow probe
    pending[0]?.resolve(1);
    await expect(first).resolves.toBe(1);
    clock = 5_999;
    await expect(cached()).resolves.toBe(1);
    expect(probe).toHaveBeenCalledTimes(1);
    clock = 6_000;
    void cached();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("shares a failure with every concurrent caller, then retries on the next call", async () => {
    const { probe, pending } = controlledProbe();
    const cached = createCachedProbe(probe, 1_000, () => 0);
    const a = cached();
    const b = cached();
    expect(a).toBe(b);
    pending[0]?.reject(new Error("db down"));
    await expect(a).rejects.toThrow("db down");
    await expect(b).rejects.toThrow("db down");

    const c = cached();
    expect(probe).toHaveBeenCalledTimes(2);
    pending[1]?.resolve(7);
    await expect(c).resolves.toBe(7);
  });

  it("joins callers to one refresh after the TTL expires", async () => {
    let clock = 0;
    const { probe, pending } = controlledProbe();
    const cached = createCachedProbe(probe, 1_000, () => clock);
    const first = cached();
    pending[0]?.resolve(1);
    await first;
    clock = 2_000; // expired
    const refresh = cached();
    const joined = cached();
    expect(joined).toBe(refresh);
    expect(probe).toHaveBeenCalledTimes(2);
    pending[1]?.resolve(2);
    await expect(joined).resolves.toBe(2);
  });

  it("never serves from cache with a zero TTL", async () => {
    const probe = vi.fn(async () => "ok");
    const cached = createCachedProbe(probe, 0, () => 0);
    await cached();
    await cached();
    expect(probe).toHaveBeenCalledTimes(2);
  });
});
