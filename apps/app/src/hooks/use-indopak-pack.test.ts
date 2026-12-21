import type { PackLayoutId } from "@munib-tracker/shared/types";
import { act, waitFor } from "@testing-library/react-native";

import { useImlaeiText, useIndoPakPack } from "@/hooks/use-indopak-pack";
import { parseTanzilText } from "@/lib/indopak/imlaei";
import { ensurePackFace, loadImlaeiText, loadPackLayout, loadPackText } from "@/lib/indopak/pack";
import { buildIndoPakPack, buildTanzilText } from "@/test-support/fixtures/quran";
import { settleQueries } from "@/test-support/query-client";
import { renderHookWithQueryClient } from "@/test-support/render";

jest.mock("@/lib/indopak/pack", () => ({
  ensurePackFace: jest.fn(),
  loadImlaeiText: jest.fn(),
  loadPackLayout: jest.fn(),
  loadPackText: jest.fn(),
}));

const loadLayout = jest.mocked(loadPackLayout);
const loadText = jest.mocked(loadPackText);
const loadFace = jest.mocked(ensurePackFace);
const loadImlaei = jest.mocked(loadImlaeiText);

const PACK_URL = process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
const nastaleeq = buildIndoPakPack();
const glyph = buildIndoPakPack({ id: "madani-v1", script: "qpc-v1" });
const IMLAEI = parseTanzilText(buildTanzilText());

/** Serves each print's layout, and each script's text, from the fixture pack. */
function hostPack() {
  loadLayout.mockImplementation(async (id) => (id === "madani-v1" ? glyph : nastaleeq).layout);
  loadText.mockImplementation(async (script) => (script === "qpc-v1" ? glyph : nastaleeq).text);
  loadFace.mockResolvedValue(undefined);
  loadImlaei.mockResolvedValue(IMLAEI);
}

async function renderPack(layoutId: PackLayoutId | null, enabled?: boolean) {
  const view = await renderHookWithQueryClient(() => useIndoPakPack(layoutId, enabled));
  // The text and face queries start only once the layout names their script.
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  await settleQueries(view.client);
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  hostPack();
  process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = "https://cdn.jsdelivr.net/gh/o/pack@v1";
});

afterAll(() => {
  if (PACK_URL === undefined) delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
  else process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = PACK_URL;
});

describe("useIndoPakPack", () => {
  it("loads the Nastaleeq text and face for the ayah view (no layout)", async () => {
    const { result } = await renderPack(null);
    expect(result.current).toMatchObject({
      available: true,
      script: "nastaleeq",
      text: nastaleeq.text,
      layout: undefined,
      fontReady: true,
      loading: false,
      failed: false,
    });
    expect(loadLayout).not.toHaveBeenCalled();
    expect(loadText).toHaveBeenCalledWith("nastaleeq");
    expect(loadFace).toHaveBeenCalledWith("nastaleeq");
  });

  it("is loading, with no script yet, until a print's layout arrives", async () => {
    let finish: () => void = () => {};
    loadLayout.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve(nastaleeq.layout))),
    );
    const { result, client } = await renderHookWithQueryClient(() => useIndoPakPack("indopak-15"));
    expect(result.current).toMatchObject({ script: null, fontReady: false, loading: true });
    expect(loadText).not.toHaveBeenCalled();
    await act(async () => finish());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await settleQueries(client);
    expect(result.current).toMatchObject({
      script: "nastaleeq",
      layout: nastaleeq.layout,
      text: nastaleeq.text,
      fontReady: true,
      loading: false,
    });
  });

  it("loads a glyph print's text but no face (its renderer loads a font per page)", async () => {
    const { result } = await renderPack("madani-v1");
    expect(result.current).toMatchObject({
      script: "qpc-v1",
      text: glyph.text,
      layout: glyph.layout,
      fontReady: true,
      failed: false,
    });
    expect(loadText).toHaveBeenCalledWith("qpc-v1");
    expect(loadFace).not.toHaveBeenCalled();
  });

  it.each([
    ["switched off", true, false],
    ["in a build without a pack", false, true],
  ])("fetches nothing when %s", async (_label, hasPack, enabled) => {
    if (!hasPack) delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
    const { result } = await renderPack("indopak-15", enabled);
    expect(result.current).toMatchObject({
      available: hasPack,
      loading: false,
      failed: false,
      layout: undefined,
    });
    expect(loadLayout).not.toHaveBeenCalled();
    expect(loadText).not.toHaveBeenCalled();
    expect(loadFace).not.toHaveBeenCalled();
  });

  it("reports a download that failed (after its one retry), and retries only what failed", async () => {
    loadText
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    const { result, client } = await renderPack("indopak-15");
    expect(result.current).toMatchObject({ failed: true, loading: false, text: undefined });
    expect(loadText).toHaveBeenCalledTimes(2);

    await act(async () => result.current.retry());
    await waitFor(() => expect(result.current.text).toBe(nastaleeq.text));
    await settleQueries(client);
    expect(result.current).toMatchObject({ failed: false, fontReady: true });
    expect(loadText).toHaveBeenCalledTimes(3);
    // The layout and face had arrived: the retry left them alone.
    expect(loadLayout).toHaveBeenCalledTimes(1);
    expect(loadFace).toHaveBeenCalledTimes(1);
  });

  it("keeps the face not ready while it fails to register", async () => {
    loadFace.mockRejectedValue(new Error("bad font"));
    const { result } = await renderPack(null);
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current).toMatchObject({ text: nastaleeq.text, fontReady: false });
  });
});

describe("useImlaeiText", () => {
  async function renderImlaei(enabled: boolean) {
    const view = await renderHookWithQueryClient(() => useImlaeiText(enabled));
    await settleQueries(view.client);
    return view;
  }

  it("loads the Tanzil Simple text from the pack", async () => {
    const { result } = await renderImlaei(true);
    expect(result.current).toMatchObject({ text: IMLAEI, loading: false, failed: false });
    expect(loadImlaei).toHaveBeenCalledTimes(1);
  });

  it("fetches nothing when off", async () => {
    const { result } = await renderImlaei(false);
    expect(result.current).toMatchObject({ text: undefined, loading: false, failed: false });
    expect(loadImlaei).not.toHaveBeenCalled();
  });

  it("reports a failed download and fetches again on retry", async () => {
    loadImlaei
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    const { result, client } = await renderImlaei(true);
    expect(result.current).toMatchObject({ failed: true, loading: false, text: undefined });
    await act(async () => result.current.retry());
    await settleQueries(client);
    expect(result.current).toMatchObject({ failed: false, text: IMLAEI });
    expect(loadImlaei).toHaveBeenCalledTimes(3);
  });

  it("does not refetch on retry when nothing failed", async () => {
    const { result, client } = await renderImlaei(true);
    await act(async () => result.current.retry());
    await settleQueries(client);
    expect(loadImlaei).toHaveBeenCalledTimes(1);
  });
});
