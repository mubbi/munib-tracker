import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Fresh copy of `./ci`, so `ciReporting` is evaluated against the stubbed env. */
async function loadCi() {
  vi.resetModules();
  return import("./ci");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("ciReporting", () => {
  it("adds the GitHub Actions and JSON reporters when running in GitHub Actions", async () => {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    const { ciReporting, CI_TEST_RESULTS_FILE } = await loadCi();
    expect(ciReporting).toEqual({
      reporters: [
        "default",
        ["github-actions", { jobSummary: { enabled: false } }],
        ["json", { outputFile: CI_TEST_RESULTS_FILE }],
      ],
    });
    expect(CI_TEST_RESULTS_FILE).toBe("coverage/test-results.json");
  });

  it.each([undefined, "false", "1"])(
    "keeps Vitest's defaults when GITHUB_ACTIONS=%j",
    async (value) => {
      vi.stubEnv("GITHUB_ACTIONS", value);
      const { ciReporting } = await loadCi();
      expect(ciReporting).toEqual({});
    },
  );
});

describe("COVERAGE_REPORTERS", () => {
  it("writes lcov relative to the repo root alongside text and html", async () => {
    const { COVERAGE_REPORTERS } = await loadCi();
    const repoRoot = path.resolve(import.meta.dirname, "../../..");
    expect(COVERAGE_REPORTERS).toEqual(["text", "html", ["lcovonly", { projectRoot: repoRoot }]]);
  });
});
