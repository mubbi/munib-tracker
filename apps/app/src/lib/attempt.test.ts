import { attempt, attemptSync } from "./attempt";

describe("attempt", () => {
  it("returns the resolved value", async () => {
    await expect(attempt(async () => 42)).resolves.toEqual({ ok: true, value: 42 });
  });

  it("returns a rejection as an error value", async () => {
    const error = new Error("offline");
    await expect(attempt(() => Promise.reject(error))).resolves.toEqual({ ok: false, error });
  });

  it("captures a synchronous throw from the work function", async () => {
    const error = new Error("boom");
    const result = await attempt(() => {
      throw error;
    });
    expect(result).toEqual({ ok: false, error });
  });
});

describe("attemptSync", () => {
  it("returns the value or the thrown error", () => {
    expect(attemptSync(() => "x")).toEqual({ ok: true, value: "x" });
    const error = new Error("bad json");
    expect(
      attemptSync(() => {
        throw error;
      }),
    ).toEqual({ ok: false, error });
  });
});
