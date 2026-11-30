import { describe, expect, it, vi } from "vitest";
import { createCachedProbe } from "./cached-probe";

describe("createCachedProbe", () => {
  it("serves repeated calls from cache within the TTL", async () => {
    let clock = 0;
    const probe = vi.fn(async () => ({ ok: true, at: clock }));
    const cached = createCachedProbe(probe, 30_000, () => clock);
    await cached();
    clock = 29_999;
    await cached();
    expect(probe).toHaveBeenCalledTimes(1);
    clock = 30_000;
    await cached();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("shares one in-flight probe across a burst of concurrent callers", async () => {
    const probe = vi.fn(async () => ({ ok: true }));
    const cached = createCachedProbe(probe, 30_000);
    await Promise.all(Array.from({ length: 50 }, () => cached()));
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("does not cache a failure", async () => {
    const probe = vi
      .fn<() => Promise<{ ok: boolean }>>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({ ok: true });
    const cached = createCachedProbe(probe, 30_000);
    await expect(cached()).rejects.toThrow("down");
    await expect(cached()).resolves.toEqual({ ok: true });
  });
});
