import type { ZikrItem } from "@munib-tracker/shared/types";
import { act, fireEvent, screen, within } from "@testing-library/react-native";

import { VoiceZikrPicker } from "@/components/tasbeeh/voice/voice-zikr-picker";
import type { StoredPattern } from "@/lib/tasbeeh-voice/template-store";
import { SOMETHING_ELSE, type VoiceZikr } from "@/lib/tasbeeh-voice/voice-zikr";
import { customTasbeehStore } from "@/stores/custom-tasbeeh-store";
import { tasbeehVoiceTemplatesStore } from "@/stores/tasbeeh-voice-templates-store";
import { deferred } from "@/test-support/async";
import { buildCustomTasbeeh, buildZikrItem } from "@/test-support/fixtures/zikr";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

let mockCorpus: () => Promise<ZikrItem[]> = async () => [];
jest.mock("@/lib/zikr", () => ({
  ...jest.requireActual("@/lib/zikr"),
  ensureZikrCorpus: () => mockCorpus(),
}));

const TASBIH = buildZikrItem({
  id: "after_prayer-tasbih",
  categoryId: "after_prayer",
  title: "SubhanAllah",
  arabic: "سُبْحَانَ اللَّهِ",
});
const TAHMID = buildZikrItem({
  id: "after_prayer-tahmid",
  categoryId: "after_prayer",
  title: "Alhamdulillah",
  arabic: "الْحَمْدُ لِلَّهِ",
});
/** The same words in another category: listed once. */
const TASBIH_MORNING = buildZikrItem({
  id: "morning-tasbih",
  title: "SubhanAllah morning",
  arabic: "سُبْحَانَ اللَّهِ",
});
/** Longer than one breath: never offered hands-free. */
const LONG = buildZikrItem({
  id: "morning-longremembrance",
  title: "Longremembrance",
  arabic: Array.from({ length: 20 }, () => "كَلِمَة").join(" "),
});
const CORPUS = [TASBIH, TAHMID, TASBIH_MORNING, LONG];

const OWN = buildCustomTasbeeh({ id: "tasbeeh-1", title: "My evening tasbeeh" });
const OTHER_OWN = buildCustomTasbeeh({ id: "tasbeeh-2", title: "Second counter" });

function pattern(at: string): StoredPattern {
  return { templates: [], threshold: 0, at };
}

function seedTaught(keys: Record<string, string>) {
  tasbeehVoiceTemplatesStore.setState({
    isReady: true,
    patterns: Object.fromEntries(Object.entries(keys).map(([k, at]) => [k, pattern(at)])),
  });
}

async function renderPicker(selected: VoiceZikr | null = null) {
  const onSelect = jest.fn();
  const view = await renderWithTheme(<VoiceZikrPicker selected={selected} onSelect={onSelect} />);
  await act(async () => {});
  return { onSelect, view };
}

function radioNames(): string[] {
  return screen.getAllByRole("radio").map((node) => node.props.accessibilityLabel as string);
}

beforeEach(() => {
  mockCorpus = async () => CORPUS;
  customTasbeehStore.setState({ items: [], isReady: true });
  seedTaught({});
});

describe("VoiceZikrPicker", () => {
  it("lists the common adhkar (short only, each once) and “Something else”", async () => {
    await renderPicker();
    expect(screen.getByText("Which Zikr are you saying?")).toBeTruthy();
    expect(radioNames()).toEqual(["SubhanAllah", "Alhamdulillah", "Something else"]);
    expect(screen.getByText("سُبْحَانَ اللَّهِ")).toBeTruthy();
    expect(screen.getByText("Any other Zikr. You can teach it for this session.")).toBeTruthy();
    expect(screen.queryByText("Taught")).toBeNull();
  });

  it("puts taught Zikr first, then your tasbeehs, skipping patterns it cannot find", async () => {
    customTasbeehStore.setState({ items: [OWN, OTHER_OWN] });
    seedTaught({
      "zikr:after_prayer-tahmid": "2026-11-03T00:00:00.000Z",
      "custom:tasbeeh-1": "2026-11-02T00:00:00.000Z",
      "zikr:gone-zikr": "2026-11-01T00:00:00.000Z",
      "dua:some-dua": "2026-10-31T00:00:00.000Z",
    });
    await renderPicker();
    expect(radioNames()).toEqual([
      "Alhamdulillah, Taught",
      "My evening tasbeeh, Taught",
      "Second counter",
      "SubhanAllah",
      "Something else",
    ]);
    expect(screen.getAllByText("Taught")).toHaveLength(2);
  });

  it("marks the selected Zikr and reports a new choice", async () => {
    const selected: VoiceZikr = {
      key: "zikr:after_prayer-tasbih",
      label: "SubhanAllah",
      entry: null,
      phrase: "subhanallah",
    };
    const { onSelect } = await renderPicker(selected);
    expect(screen.getByRole("radio", { name: "SubhanAllah" }).props.accessibilityState).toEqual({
      selected: true,
      checked: true,
    });
    expect(
      screen.getByRole("radio", { name: "Something else" }).props.accessibilityState.selected,
    ).toBe(false);
    await fireEvent.press(screen.getByRole("radio", { name: "Alhamdulillah" }));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ key: "zikr:after_prayer-tahmid", label: "Alhamdulillah" }),
    );
  });

  it("selects “Something else” for an unnamed choice", async () => {
    const { onSelect } = await renderPicker(SOMETHING_ELSE);
    const other = screen.getByRole("radio", { name: "Something else" });
    expect(other.props.accessibilityState.selected).toBe(true);
    await fireEvent.press(other);
    expect(onSelect).toHaveBeenCalledWith(SOMETHING_ELSE);
  });

  it("searches your tasbeehs and the adhkar library", async () => {
    customTasbeehStore.setState({ items: [OWN] });
    await renderPicker();
    const search = screen.getByPlaceholderText("Search adhkar or your tasbeehs");
    await fireEvent.changeText(search, "evening");
    expect(radioNames()).toEqual(["My evening tasbeeh", "Something else"]);
    // The same Arabic in two categories is listed once.
    await fireEvent.changeText(search, "SubhanAllah");
    expect(radioNames().filter((name) => name.startsWith("SubhanAllah"))).toHaveLength(1);
  });

  it("says nothing matched when only long adhkar match", async () => {
    await renderPicker();
    await fireEvent.changeText(
      screen.getByPlaceholderText("Search adhkar or your tasbeehs"),
      "Longremembrance",
    );
    expect(
      screen.getByText("No Zikr found. Choose “Something else” to count it anyway."),
    ).toBeTruthy();
    expect(radioNames()).toEqual(["Something else"]);
  });

  it("ignores one-letter queries", async () => {
    await renderPicker();
    await fireEvent.changeText(screen.getByPlaceholderText("Search adhkar or your tasbeehs"), "z");
    expect(radioNames()).toEqual(["SubhanAllah", "Alhamdulillah", "Something else"]);
    expect(screen.queryByText(/No Zikr found/)).toBeNull();
  });

  it("keeps your tasbeehs usable when the adhkar corpus fails to load", async () => {
    mockCorpus = async () => {
      throw new Error("chunk failed");
    };
    customTasbeehStore.setState({ items: [OWN] });
    await renderPicker();
    expect(radioNames()).toEqual(["My evening tasbeeh", "Something else"]);
    const row = screen.getByRole("radio", { name: "My evening tasbeeh" });
    // A custom tasbeeh has no dataset Arabic and no hint.
    expect(within(row).getAllByText(/.+/)).toHaveLength(1);
  });

  it("drops a corpus that arrives after the picker closed", async () => {
    const pending = deferred<ZikrItem[]>();
    mockCorpus = () => pending.promise;
    const errors = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { view } = await renderPicker();
      expect(radioNames()).toEqual(["Something else"]);
      await view.unmount();
      await act(async () => {
        pending.resolve(CORPUS);
        await pending.promise;
      });
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });
});
