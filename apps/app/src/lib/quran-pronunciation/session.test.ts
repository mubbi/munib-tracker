import { INITIAL_CHECK, isBusy, reduceCheck } from "./session";

describe("reduceCheck (pronunciation take state machine)", () => {
  it("runs idle → preparing → listening → assessing → result", () => {
    let s = reduceCheck(INITIAL_CHECK, { type: "prepare" });
    expect(s.status).toBe("preparing");
    s = reduceCheck(s, { type: "listening", at: 5 });
    expect(s).toMatchObject({ status: "listening", startedAt: 5 });
    expect(isBusy(s)).toBe(true);
    s = reduceCheck(s, { type: "stop", capped: true });
    expect(s).toMatchObject({ status: "assessing", capped: true });
    s = reduceCheck(s, { type: "assessed", verdicts: [{ index: 0, state: "clear" }] });
    expect(s.status).toBe("result");
    expect(isBusy(s)).toBe(false);
  });

  it("ends in no-fit instead of marks when the take doesn't fit", () => {
    let s = reduceCheck(INITIAL_CHECK, { type: "prepare" });
    s = reduceCheck(s, { type: "listening", at: 1 });
    s = reduceCheck(s, { type: "stop" });
    s = reduceCheck(s, { type: "no-fit", reason: "different-passage" });
    expect(s).toMatchObject({ status: "no-fit", noFit: "different-passage", verdicts: null });
  });

  it("stopping while preparing goes back to idle", () => {
    const s = reduceCheck(reduceCheck(INITIAL_CHECK, { type: "prepare" }), { type: "stop" });
    expect(s).toEqual(INITIAL_CHECK);
  });

  it("ignores out-of-order events and records failures", () => {
    expect(reduceCheck(INITIAL_CHECK, { type: "assessed", verdicts: [] })).toBe(INITIAL_CHECK);
    expect(reduceCheck(INITIAL_CHECK, { type: "stop" })).toBe(INITIAL_CHECK);
    const failed = reduceCheck(INITIAL_CHECK, { type: "failed", code: "mic-denied" });
    expect(failed).toMatchObject({ status: "error", error: "mic-denied" });
    expect(reduceCheck(failed, { type: "reset" })).toEqual(INITIAL_CHECK);
  });
});

describe("reduceCheck guards", () => {
  const preparing = reduceCheck(INITIAL_CHECK, { type: "prepare" });
  const listening = reduceCheck(preparing, { type: "listening", at: 1 });

  it("ignores prepare while a take is already preparing or listening", () => {
    expect(reduceCheck(preparing, { type: "prepare" })).toBe(preparing);
    expect(reduceCheck(listening, { type: "prepare" })).toBe(listening);
  });

  it("ignores listening unless preparing", () => {
    expect(reduceCheck(INITIAL_CHECK, { type: "listening", at: 2 })).toBe(INITIAL_CHECK);
    expect(reduceCheck(listening, { type: "listening", at: 2 })).toBe(listening);
  });

  it("ignores no-fit unless assessing", () => {
    expect(reduceCheck(listening, { type: "no-fit", reason: "too-short" })).toBe(listening);
  });

  it("records auto stops and partial / mostly-unclear results", () => {
    const assessing = reduceCheck(listening, { type: "stop", auto: true });
    expect(assessing).toMatchObject({ status: "assessing", auto: true, capped: false });
    const result = reduceCheck(assessing, {
      type: "assessed",
      verdicts: [],
      partial: true,
      mostlyUnclear: true,
    });
    expect(result).toMatchObject({ status: "result", partial: true, mostlyUnclear: true });
  });

  it("returns the state unchanged for an unknown event", () => {
    expect(
      reduceCheck(listening, { type: "bogus" } as unknown as Parameters<typeof reduceCheck>[1]),
    ).toBe(listening);
  });
});
