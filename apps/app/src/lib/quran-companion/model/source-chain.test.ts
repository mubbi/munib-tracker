import { PracticeError } from "../error-codes";

import { fetchFromSources } from "./source-chain";
import { STALLED_MESSAGE } from "./stall-watchdog";

const A = "https://a.example/f";
const B = "https://b.example/f";

const gone = (status = 404) => new PracticeError("download-failed", `HTTP ${status}`, status);
const offline = () => new PracticeError("no-connection", "offline");

/** fetchOne that throws the queued failure per URL, else resolves the URL. */
function sources(failures: Record<string, Error | undefined>) {
  return jest.fn(async (url: string) => {
    const failure = failures[url];
    if (failure) throw failure;
    return url;
  });
}

describe("fetchFromSources", () => {
  it("returns the first source that works and stops there", async () => {
    const fetchOne = sources({ [A]: gone() });
    await expect(fetchFromSources([A, B], fetchOne)).resolves.toBe(B);
    expect(fetchOne).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["cancelled", new PracticeError("download-cancelled")],
    ["out of space", new PracticeError("not-enough-space")],
  ])("stops at once when %s", async (_label, error) => {
    const fetchOne = sources({ [A]: error });
    await expect(fetchFromSources([A, B], fetchOne)).rejects.toBe(error);
    expect(fetchOne).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["every source gone", [gone(404), gone(410)], "model-unavailable"],
    ["offline everywhere", [offline(), offline()], "no-connection"],
    ["gone here, offline there", [gone(), offline()], "no-connection"],
    ["bad bytes and gone", [new PracticeError("checksum-mismatch"), gone()], "checksum-mismatch"],
    ["a server error", [gone(503), gone()], "download-failed"],
    ["an unknown throw", [new Error("boom"), gone()], "download-failed"],
  ])("sums up %s as %s", async (_label, [first, second], code) => {
    await expect(fetchFromSources([A, B], sources({ [A]: first, [B]: second }))).rejects.toEqual(
      expect.objectContaining({ code }),
    );
  });

  it("lists each host and outcome for diagnostics, never a path", async () => {
    await expect(
      fetchFromSources(["/m/f", A], sources({ "/m/f": gone(), [A]: offline() })),
    ).rejects.toMatchObject({ message: "sources: same-origin 404; a.example no-connection" });
  });

  it("moves past a stalled host and names it in the diagnostics", async () => {
    const stalled = new PracticeError("no-connection", STALLED_MESSAGE);
    const fetchOne = sources({ [A]: stalled });
    await expect(fetchFromSources([A, B], fetchOne)).resolves.toBe(B);
    await expect(
      fetchFromSources([A, B], sources({ [A]: stalled, [B]: gone() })),
    ).rejects.toMatchObject({
      code: "no-connection",
      message: "sources: a.example stalled; b.example 404",
    });
  });

  it("reports model-unavailable with no sources at all", async () => {
    await expect(fetchFromSources([], jest.fn())).rejects.toMatchObject({
      code: "model-unavailable",
    });
  });
});
