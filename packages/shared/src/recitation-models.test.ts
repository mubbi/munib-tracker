import { describe, expect, it } from "vitest";
import {
  listRecitationModelFiles,
  RECITATION_ENGINE_IDS,
  RECITATION_MODEL_CATALOG,
} from "./recitation-models";

const HEX64 = /^[0-9a-f]{64}$/;
const HEX32 = /^[0-9a-f]{32}$/;

/**
 * A source pinned to an immutable revision: a release tag, a commit, an exact npm
 * version, or a versioned tilawa.dev/v3 path (upstream gives every new model or
 * reference a new path) — never a branch, a semver range or `latest`.
 */
function isPinnedSource(url: string): boolean {
  return (
    /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+$/.test(url) ||
    /^https:\/\/(cdn\.jsdelivr\.net\/npm|unpkg\.com)\/@[^/]+\/[^/@]+@\d+\.\d+\.\d+\/[^?#]+$/.test(
      url,
    ) ||
    /^https:\/\/tilawa\.dev\/v3\/(models\/[^/]+\/\d+\/model\.onnx|reference\/ref-v\d+\.json)$/.test(
      url,
    ) ||
    /^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\//.test(url) ||
    /^https:\/\/cdn\.jsdelivr\.net\/gh\/[^/]+\/[^@]+@[0-9a-f]{40}\//.test(url) ||
    /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[0-9a-f]{40}\//.test(url)
  );
}

describe("recitation model catalog", () => {
  it("lists every engine's files with their engine", () => {
    const files = listRecitationModelFiles();
    const expected = RECITATION_ENGINE_IDS.reduce(
      (sum, id) => sum + RECITATION_MODEL_CATALOG.engines[id].files.length,
      0,
    );
    expect(files).toHaveLength(expected);
    expect(new Set(files.map((f) => f.engine))).toEqual(new Set(RECITATION_ENGINE_IDS));
  });

  it("pins every file by digest and every source to an immutable revision", () => {
    const shas = new Set<string>();
    for (const file of listRecitationModelFiles()) {
      expect(file.sha256).toMatch(HEX64);
      expect(file.md5).toMatch(HEX32);
      expect(file.bytes).toBeGreaterThan(0);
      shas.add(file.sha256);
      for (const url of [file.url, ...file.mirrors, ...(file.webUrl ? [file.webUrl] : [])]) {
        expect(isPinnedSource(url), url).toBe(true);
      }
      expect(new Set(file.mirrors).size).toBe(file.mirrors.length);
      expect(file.mirrors).not.toContain(file.url);
    }
    // The SHA-256 keys admin model sources, so it must name exactly one file.
    expect(shas.size).toBe(listRecitationModelFiles().length);
  });
});
