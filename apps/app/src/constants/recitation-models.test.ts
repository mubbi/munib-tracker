import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { RECITATION_MODEL_CATALOG as catalog } from "@munib-tracker/shared/recitation-models";

import { TILAWA_V3_REFERENCE_FILE } from "@/lib/quran-companion/engine/tilawa-v3";

import {
  appHostedModelUrl,
  engineDownloadBytes,
  engineDownloadMb,
  modelDownloadSources,
  modelSourceHosts,
  ORT_WEB_BASE,
  ORT_WEB_VERSION,
  RECITATION_MODELS,
  TILAWA_V3_MODEL_ID,
  WEB_MODEL_BASE,
  webModelUrl,
  webSourceUrl,
} from "./recitation-models";

/** An installed package's folder (hoisted node_modules), as scripts/copy-ort-wasm.mjs looks it up. */
function packageDir(name: string): string {
  let dir = join(__dirname, "..", "..");
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, "node_modules", name, "package.json");
    if (existsSync(candidate)) return dirname(candidate);
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`${name} is not installed`);
}

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const versionOf = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;

const HF_MIRROR =
  "https://huggingface.co/acibZ/tilawa-quran-onnx/resolve/0cd79471524bc9cfa1c9296055242a935a1873e4/";

describe("recitation models", () => {
  it("sums an engine's pinned file sizes", () => {
    const files = RECITATION_MODELS["tilawa-zipformer"].files;
    expect(engineDownloadBytes("tilawa-zipformer")).toBe(files.reduce((s, f) => s + f.bytes, 0));
  });

  it("rounds the download size to whole megabytes", () => {
    expect(engineDownloadMb("tilawa-zipformer")).toBe(
      Math.round(engineDownloadBytes("tilawa-zipformer") / (1024 * 1024)),
    );
  });

  it("versions same-origin web URLs by the file digest", () => {
    const [file] = RECITATION_MODELS["tilawa-fastconformer"].files;
    if (!file) throw new Error("expected a pinned file");
    expect(webModelUrl("tilawa-fastconformer", file)).toBe(
      `${WEB_MODEL_BASE}tilawa-fastconformer/${file.sha256.slice(0, 12)}/${file.fileName}`,
    );
  });

  it("serves FastConformer on the web from the pinned Hugging Face mirror (D18)", () => {
    const spec = RECITATION_MODELS["tilawa-fastconformer"];
    expect(spec.webHosted).toBe(true);
    for (const file of spec.files) {
      expect(file.webUrl).toBe(`${HF_MIRROR}${file.fileName}`);
      expect(webSourceUrl("tilawa-fastconformer", file)).toBe(file.webUrl);
    }
  });

  it("keeps Zipformer on the same-origin copy", () => {
    for (const file of RECITATION_MODELS["tilawa-zipformer"].files) {
      expect(file.webUrl).toBeUndefined();
      expect(webSourceUrl("tilawa-zipformer", file)).toBe(webModelUrl("tilawa-zipformer", file));
    }
  });

  describe("download sources (D91)", () => {
    const [model] = RECITATION_MODELS["tilawa-zipformer"].files;
    if (!model) throw new Error("expected a pinned file");
    const admin = { [model.sha256]: ["https://admin.example.org/m.onnx", model.url] };

    it("orders admin sources, the bundled source, pinned mirrors, then the app's own copy", () => {
      expect(modelDownloadSources("tilawa-zipformer", model, admin, "native")).toEqual([
        "https://admin.example.org/m.onnx",
        model.url,
        ...model.mirrors,
        `https://my.munibtracker.app${webModelUrl("tilawa-zipformer", model)}`,
      ]);
      expect(modelDownloadSources("tilawa-zipformer", model, {}, "native")[0]).toBe(model.url);
    });

    it("offers the web app's own copy to native only for files the web app hosts", () => {
      const [fastConformer] = RECITATION_MODELS["tilawa-fastconformer"].files;
      if (!fastConformer) throw new Error("expected a pinned file");
      expect(appHostedModelUrl("tilawa-fastconformer", fastConformer)).toBeNull();
      expect(modelDownloadSources("tilawa-zipformer", model, {}, "web")).not.toContain(
        appHostedModelUrl("tilawa-zipformer", model),
      );
    });

    it("never leaves a file with a single source where a second exists", () => {
      for (const engine of ["tilawa-zipformer", "tilawa-fastconformer"] as const) {
        for (const file of RECITATION_MODELS[engine].files) {
          const native = modelDownloadSources(engine, file, {}, "native");
          // The file name in the assertion says which file lost its fallback.
          expect([file.fileName, native.length >= 2]).toEqual([file.fileName, true]);
          // FastConformer on the web has only its CORS mirror (D18); admins add more.
          if (engine === "tilawa-zipformer") {
            expect(modelDownloadSources(engine, file, {}, "web").length).toBeGreaterThanOrEqual(2);
          }
        }
      }
      // The model no longer depends on upstream hosts alone.
      const hosts = modelDownloadSources("tilawa-zipformer", model, {}, "native").map(
        (url) => new URL(url).host,
      );
      expect(hosts).toEqual(expect.arrayContaining(["huggingface.co", "my.munibtracker.app"]));
    });

    it("uses the same-origin copy instead of the CORS-less release asset on the web", () => {
      const web = modelDownloadSources("tilawa-zipformer", model, {}, "web");
      expect(web[0]).toBe(webModelUrl("tilawa-zipformer", model));
      expect(web).not.toContain(model.url);
    });

    it("gives every Zipformer text file a pinned mirror", () => {
      for (const file of RECITATION_MODELS["tilawa-zipformer"].files) {
        if (file.kind !== "model") expect(file.mirrors.length).toBeGreaterThan(0);
      }
    });

    it("names every host the privacy card discloses, admin ones included", () => {
      const hosts = modelSourceHosts("tilawa-zipformer", admin, "native");
      expect(hosts).toEqual(expect.arrayContaining(["admin.example.org", "github.com"]));
      expect(modelSourceHosts("tilawa-zipformer", {}, "web")).not.toContain("github.com");
    });
  });

  describe("@tilawa/core pins (D92)", () => {
    const core = packageDir("@tilawa/core");
    const files = RECITATION_MODELS["tilawa-zipformer"].files;
    const byName = (name: string) => {
      const file = files.find((f) => f.fileName === name);
      if (!file) throw new Error(`${name} is not pinned`);
      return file;
    };

    it("pins the installed engine and the legacy alias FastConformer still runs on", () => {
      expect(versionOf(core)).toBe(catalog.tilawaCoreVersion);
      expect(versionOf(packageDir("@tilawa/core-legacy"))).toBe(catalog.tilawaLegacyCoreVersion);
      expect(
        RECITATION_MODELS["tilawa-zipformer"].version.startsWith(`${catalog.tilawaCoreVersion}+`),
      ).toBe(true);
    });

    it("pins the model the installed registry describes for the v3 tier", () => {
      const registry = JSON.parse(readFileSync(join(core, "dist", "models-v3.json"), "utf8"));
      const tier = registry.tiers.find((t: { id: string }) => t.id === TILAWA_V3_MODEL_ID);
      const model = files.find((f) => f.kind === "model");
      expect(model).toMatchObject({ sha256: tier.sha256, bytes: tier.bytes });
      expect(tier.manifest.sha256).toBe(tier.sha256);
      expect(model?.url).toContain(`${TILAWA_V3_MODEL_ID}-${tier.version}.onnx`);
    });

    it("pins the exact reference, licence and notice bytes the package ships", () => {
      for (const [name, path] of [
        [TILAWA_V3_REFERENCE_FILE, join(core, "assets", TILAWA_V3_REFERENCE_FILE)],
        ["tilawa-LICENSE.txt", join(core, "LICENSE")],
        ["tilawa-NOTICE.md", join(core, "NOTICE.md")],
      ] as const) {
        expect({ name, sha256: sha256(path) }).toEqual({ name, sha256: byName(name).sha256 });
      }
    });
  });

  describe("ONNX Runtime Web pin", () => {
    /** Same lookup as scripts/copy-ort-wasm.mjs (hoisted node_modules). */
    function ortWebPackageDir(): string | null {
      try {
        return packageDir("onnxruntime-web");
      } catch {
        return null;
      }
    }

    it("matches the installed onnxruntime-web, which still ships the files the web loader needs", () => {
      const pkgDir = ortWebPackageDir();
      if (!pkgDir) throw new Error("onnxruntime-web is not installed");
      const { version } = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
      expect(ORT_WEB_VERSION).toBe(version);
      for (const name of [
        "ort.wasm.min.js",
        "ort-wasm-simd-threaded.mjs",
        "ort-wasm-simd-threaded.wasm",
      ]) {
        expect(existsSync(join(pkgDir, "dist", name))).toBe(true);
      }
    });

    it("serves the runtime from a version folder that the copy script writes", () => {
      // /ort/* is cached as immutable (vercel.json), so the URL must change with the version.
      expect(ORT_WEB_BASE).toBe(`/ort/${ORT_WEB_VERSION}/`);
      const script = readFileSync(
        join(__dirname, "..", "..", "scripts", "copy-ort-wasm.mjs"),
        "utf8",
      );
      expect(script).toContain("recitation-models.json");
      expect(script).toContain(".ortWebVersion");
      expect(script).toMatch(/join\(base, version\)/);
    });
  });
});
