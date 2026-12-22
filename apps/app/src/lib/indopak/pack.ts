import type { PackLayout, PackLayoutId, PackScriptId, PackText } from "@munib-tracker/shared/types";
import * as Font from "expo-font";

import { indoPakPackUrl, PACK_FACE_FAMILY, type UnicodePackScript } from "@/lib/indopak/config";
import { type ImlaeiText, parseTanzilText } from "@/lib/indopak/imlaei";
import {
  dropStoredPackFile,
  packFontUri,
  readPackJson,
  readPackText,
} from "@/lib/indopak/pack-store";

type PackFile = { path: string };

/** Formats the QPC V4 color page fonts may be hosted in (see `tajweedFontFormat`). */
export type QpcV4FontFormat = "colrv1" | "ot-svg";

/** `manifest.json` (version 2) written by `scripts/build-indopak-pack.mjs`. */
export type IndoPakManifest = {
  version: number;
  files: {
    /** Word texts by script (Unicode text or glyph codes). */
    texts: Partial<Record<PackScriptId, PackFile>>;
    /** Faces of the Unicode scripts. */
    fonts: Partial<Record<UnicodePackScript, PackFile>>;
    layouts: Partial<Record<PackLayoutId, PackFile>>;
    /** QPC V4 page fonts, `<dir>/p<page>.ttf`, per format. */
    qpcV4Fonts?: Partial<Record<QpcV4FontFormat, { dir: string; pageCount: number }>>;
    /** Tanzil "Simple" text, verbatim (Imla'i script). */
    imlaei?: PackFile;
  };
  credits?: Record<string, string>;
};

class IndoPakUnavailableError extends Error {
  constructor(what: string) {
    super(`Indo-Pak pack: ${what}`);
    this.name = "IndoPakUnavailableError";
  }
}

function baseUrl(): string {
  const url = indoPakPackUrl();
  if (!url) throw new IndoPakUnavailableError("EXPO_PUBLIC_INDOPAK_PACK_URL is not set");
  return url;
}

/**
 * One in-flight / settled load per key; a failed load is forgotten so the next
 * call (a Retry) starts over.
 */
const loads = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  const existing = loads.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const task = load().catch((error: unknown) => {
    loads.delete(key);
    throw error;
  });
  loads.set(key, task);
  return task;
}

/**
 * Forget every loaded pack file (after Offline data deletes the stored pack), so
 * the next use downloads again. A registered face stays registered for the session.
 */
export function forgetIndoPakPack(): void {
  loads.clear();
}

/** @internal Jest: forget loaded pack files and registered faces. */
export function __resetIndoPakPackForTests(): void {
  loads.clear();
  loadedFaces.clear();
}

/** The pack's base URL (for page-font paths the manifest names). */
export function packBaseUrl(): string {
  return baseUrl();
}

export function loadIndoPakManifest(): Promise<IndoPakManifest> {
  return once("manifest", async () => {
    const manifest = await readPackJson<IndoPakManifest>(baseUrl(), "manifest.json");
    if (manifest.version !== 2 || !manifest.files?.texts) {
      throw new IndoPakUnavailableError(
        `manifest version ${manifest.version} — rebuild the pack with this app's builder`,
      );
    }
    return manifest;
  });
}

/**
 * Parses a pack file and checks its shape, so a file from another pack version
 * (or a wrong file under the right name) fails here, is dropped from the device,
 * and never reaches a renderer.
 */
function parseChecked<T>(what: string, valid: (value: T) => boolean): (raw: string) => T {
  return (raw) => {
    const value = JSON.parse(raw) as T;
    if (!value || !valid(value)) throw new IndoPakUnavailableError(`${what} is malformed`);
    return value;
  };
}

/** A script's word text (Unicode words or glyph codes, by global word id). */
export function loadPackText(script: PackScriptId): Promise<PackText> {
  return once(`text:${script}`, async () => {
    const manifest = await loadIndoPakManifest();
    const file = manifest.files.texts[script];
    if (!file) throw new IndoPakUnavailableError(`the hosted pack has no ${script} text`);
    return readPackText(
      baseUrl(),
      file.path,
      parseChecked<PackText>(
        `the ${script} text`,
        (text) =>
          Array.isArray(text.words) &&
          text.words.length > 0 &&
          Array.isArray(text.ayahs) &&
          text.ayahs.length > 0,
      ),
    );
  });
}

export function loadPackLayout(id: PackLayoutId): Promise<PackLayout> {
  return once(`layout:${id}`, async () => {
    const manifest = await loadIndoPakManifest();
    const file = manifest.files.layouts[id];
    if (!file) throw new IndoPakUnavailableError(`the hosted pack has no ${id} layout`);
    return readPackText(
      baseUrl(),
      file.path,
      parseChecked<PackLayout>(
        `the ${id} layout`,
        (layout) =>
          layout.id === id &&
          Array.isArray(layout.pages) &&
          layout.pages.length === layout.pageCount &&
          layout.pageCount > 0,
      ),
    );
  });
}

/** The Imla'i (Tanzil Simple) text, parsed from the pack's verbatim file. */
export function loadImlaeiText(): Promise<ImlaeiText> {
  return once("imlaei", async () => {
    const manifest = await loadIndoPakManifest();
    const file = manifest.files.imlaei;
    if (!file) throw new IndoPakUnavailableError("the hosted pack has no Imla'i text");
    // An incomplete / wrong file fails parsing and is dropped, so a Retry downloads again.
    return readPackText(baseUrl(), file.path, parseTanzilText);
  });
}

const loadedFaces = new Set<UnicodePackScript>();

export function isPackFaceLoaded(script: UnicodePackScript): boolean {
  return loadedFaces.has(script);
}

/** Download (once) and register a Unicode script's face. */
export function ensurePackFace(script: UnicodePackScript): Promise<void> {
  if (loadedFaces.has(script)) return Promise.resolve();
  return once(`face:${script}`, async () => {
    const manifest = await loadIndoPakManifest();
    const file = manifest.files.fonts[script];
    if (!file) throw new IndoPakUnavailableError(`the hosted pack has no ${script} face`);
    const uri = await packFontUri(baseUrl(), file.path);
    try {
      await Font.loadAsync({ [PACK_FACE_FAMILY[script]]: uri });
    } catch (error) {
      // Bytes the font loader rejects must not stick on the device: a Retry downloads again.
      await dropStoredPackFile(baseUrl(), file.path).catch(() => undefined);
      throw error;
    }
    loadedFaces.add(script);
  });
}
