import { PRESETS, TASSEL_COLORS, THREAD_COLORS } from "@/lib/tasbeeh/materials";
import { preferencesStore } from "@/stores/preferences-store";
import { tasbeehVoiceTemplatesStore } from "@/stores/tasbeeh-voice-templates-store";
import { defined } from "@/test-support/assert";
import { resetSettingsStores } from "@/test-support/settings";

import { getSettingsSnapshot } from "../snapshot";
import type { AnySettingDef, SettingsSnapshot } from "../types";
import { TASBEEH_SETTINGS } from "./tasbeeh";

const t = ((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}:${JSON.stringify(opts)}` : key) as never;

function def(id: string): AnySettingDef {
  return defined(
    TASBEEH_SETTINGS.find((d) => d.id === id),
    id,
  );
}

const appearance = () => preferencesStore.getState().prefs.tasbeehAppearance;
const read = (id: string) => def(id).read(getSettingsSnapshot());
const defaultOf = (id: string) => {
  const value = def(id).defaultValue;
  return typeof value === "function" ? value(getSettingsSnapshot()) : value;
};

beforeEach(resetSettingsStores);

describe("counter style rows", () => {
  it("the section editor reads/writes the whole appearance and summarises the design", async () => {
    const editorRow = def("content.tasbeeh.appearance");
    expect(editorRow.read(getSettingsSnapshot())).toBeUndefined();
    await editorRow.write({ design: "clicker" });
    expect(appearance()).toEqual({ design: "clicker" });
    expect(editorRow.summary?.(undefined, t)).toBe("tasbeehDesigns.designs.ring.name");
    expect(editorRow.summary?.({ design: "clicker" }, t)).toMatch(/^tasbeehDesigns\.designs\./);
  });

  it("design writes through the shared appearance path; the default follows what's stored", async () => {
    expect(defaultOf("content.tasbeeh.design")).toBe("ring");
    await def("content.tasbeeh.design").write("misbaha");
    expect(read("content.tasbeeh.design")).toBe("misbaha");
    expect(defaultOf("content.tasbeeh.design")).toBe("misbaha");
  });

  it("summaries use the option label, or the raw value for an unknown option", () => {
    const design = def("content.tasbeeh.design");
    expect(design.summary?.("ring", t)).toBe("tasbeehDesigns.designs.ring.name");
    expect(design.summary?.("not-a-design", t)).toBe("not-a-design");
  });

  it("misbaha rows only apply to the misbaha design", async () => {
    const shape = def("content.tasbeeh.misbaha.shape");
    expect(shape.enabledWhen?.(getSettingsSnapshot())).toBe(false);
    await def("content.tasbeeh.design").write("misbaha");
    expect(shape.enabledWhen?.(getSettingsSnapshot())).toBe(true);
  });

  it("a preset replaces the bead look; an unknown preset changes nothing", async () => {
    await def("content.tasbeeh.design").write("misbaha");
    const preset = def("content.tasbeeh.misbaha.preset");
    const target = defined(PRESETS[1], "preset");
    await preset.write(target.id);
    expect(read("content.tasbeeh.misbaha.preset")).toBe(target.id);
    expect(read("content.tasbeeh.misbaha.material")).toBe(target.material);
    const before = appearance();
    await preset.write("no-such-preset");
    expect(appearance()).toEqual(before);
  });

  it.each([
    ["content.tasbeeh.misbaha.shape", "olive"],
    ["content.tasbeeh.misbaha.material", "sandalwood"],
    ["content.tasbeeh.misbaha.spacer", "silver"],
    ["content.tasbeeh.misbaha.tassel", "silk"],
    ["content.tasbeeh.misbaha.strand", 99],
    ["content.tasbeeh.misbaha.background", "velvet"],
  ])("%s writes %s into the misbaha", async (id, value) => {
    await def(id).write(value);
    expect(read(id)).toBe(value);
  });

  it("tassel colour applies only to a silk tassel and reads empty when unset", async () => {
    const color = def("content.tasbeeh.misbaha.tasselColor");
    await def("content.tasbeeh.design").write("misbaha");
    await def("content.tasbeeh.misbaha.tassel").write("silk");
    expect(color.enabledWhen?.(getSettingsSnapshot())).toBe(true);
    await color.write(TASSEL_COLORS[1]);
    expect(read("content.tasbeeh.misbaha.tasselColor")).toBe(TASSEL_COLORS[1]);
    await def("content.tasbeeh.misbaha.tassel").write("none");
    expect(color.enabledWhen?.(getSettingsSnapshot())).toBe(false);
    // Not misbaha at all ⇒ disabled regardless of the tassel.
    await def("content.tasbeeh.design").write("ring");
    expect(color.enabledWhen?.(getSettingsSnapshot())).toBe(false);
    expect(color.read({ prefs: { tasbeehAppearance: { misbaha: { tassel: {} } } } } as never)).toBe(
      "",
    );
  });

  it("thread: a colour, the theme colour, or hidden", async () => {
    const thread = def("content.tasbeeh.misbaha.thread");
    await thread.write(THREAD_COLORS[2]);
    expect(read("content.tasbeeh.misbaha.thread")).toBe(THREAD_COLORS[2]);
    await thread.write("hidden");
    expect(read("content.tasbeeh.misbaha.thread")).toBe("hidden");
    expect(appearance()?.misbaha?.thread).toEqual({ hidden: true });
    await thread.write("theme");
    expect(read("content.tasbeeh.misbaha.thread")).toBe("theme");
    expect(appearance()?.misbaha?.thread).toEqual({});
  });

  it("layout: auto clears the stored layout; others are stored; hidden on TV", async () => {
    const layout = def("content.tasbeeh.misbaha.layout");
    await layout.write("arc");
    expect(read("content.tasbeeh.misbaha.layout")).toBe("arc");
    await layout.write("auto");
    expect(appearance()?.misbaha?.layout).toBeUndefined();
    expect(read("content.tasbeeh.misbaha.layout")).toBe("auto");
    expect(layout.available?.({ tv: true } as never)).toBe(false);
  });

  it("background reads surface when unset", () => {
    expect(
      def("content.tasbeeh.misbaha.background").read({
        prefs: { tasbeehAppearance: { misbaha: { background: undefined } } },
      } as never),
    ).toBe("surface");
  });

  it.each([
    ["content.tasbeeh.clicker.backlight", "clicker", "amber"],
    ["content.tasbeeh.pebbles.item", "pebbles", undefined],
    ["content.tasbeeh.fingers.layout", "fingers", undefined],
  ])("%s applies to the %s design and stores its value", async (id, design, explicit) => {
    const row = def(id);
    if (row.control.kind !== "choice") throw new Error("expected a choice");
    const value =
      explicit ?? defined(row.control.options[row.control.options.length - 1], "option").value;
    expect(row.enabledWhen?.(getSettingsSnapshot())).toBe(false);
    await def("content.tasbeeh.design").write(design);
    expect(row.enabledWhen?.(getSettingsSnapshot())).toBe(true);
    await row.write(value);
    expect(read(id)).toBe(value);
  });

  it("haptics level is stored", async () => {
    await def("content.tasbeeh.haptics").write("rich");
    expect(read("content.tasbeeh.haptics")).toBe("rich");
    expect(def("content.tasbeeh.haptics").available?.({ native: false } as never)).toBe(false);
  });
});

describe("counter sound rows", () => {
  it("sound is off by default on phones, then stays as flipped", async () => {
    const sound = def("content.tasbeeh.sound.enabled");
    expect(defaultOf("content.tasbeeh.sound.enabled")).toBe(false);
    expect(read("content.tasbeeh.sound.enabled")).toBe(false);
    await sound.write(true);
    expect(read("content.tasbeeh.sound.enabled")).toBe(true);
    expect(appearance()?.sound).toMatchObject({ enabled: true });
  });

  it("pack and volume are only enabled with sound on", async () => {
    const pack = def("content.tasbeeh.sound.pack");
    const volume = def("content.tasbeeh.sound.volume");
    expect(pack.enabledWhen?.(getSettingsSnapshot())).toBe(false);
    expect(volume.enabledWhen?.(getSettingsSnapshot())).toBe(false);
    await def("content.tasbeeh.sound.enabled").write(true);
    expect(pack.enabledWhen?.(getSettingsSnapshot())).toBe(true);
    expect(volume.enabledWhen?.(getSettingsSnapshot())).toBe(true);
    await pack.write("auto");
    expect(read("content.tasbeeh.sound.pack")).toBe("auto");
  });

  it("volume is a clamped percentage", async () => {
    const volume = def("content.tasbeeh.sound.volume");
    await volume.write(40);
    expect(read("content.tasbeeh.sound.volume")).toBe(40);
    expect(defaultOf("content.tasbeeh.sound.volume")).toBe(40);
    await volume.write(250);
    expect(read("content.tasbeeh.sound.volume")).toBe(100);
    await volume.write(-5);
    expect(read("content.tasbeeh.sound.volume")).toBe(0);
    expect(volume.summary?.(30, t)).toBe("30%");
    if (volume.control.kind !== "stepper") throw new Error("expected a stepper");
    expect(volume.control.format?.(70)).toBe("70%");
  });
});

describe("hands-free counting rows", () => {
  it("sensitivity defaults to strict, is stored and summarised", async () => {
    const sensitivity = def("content.tasbeeh.voice.sensitivity");
    expect(read("content.tasbeeh.voice.sensitivity")).toBe("strict");
    await sensitivity.write("balanced");
    expect(read("content.tasbeeh.voice.sensitivity")).toBe("balanced");
    expect(sensitivity.summary?.("balanced", t)).toBe("tasbeehVoice.settings.balanced");
  });

  it("silence stop is stored and summarised in seconds", async () => {
    const silence = def("content.tasbeeh.voice.silenceStop");
    await silence.write(120);
    expect(read("content.tasbeeh.voice.silenceStop")).toBe(120);
    expect(silence.summary?.(30, t)).toBe('tasbeehVoice.settings.silenceSeconds:{"seconds":30}');
  });

  it("forget taught patterns clears this device's templates", async () => {
    const forget = jest.spyOn(tasbeehVoiceTemplatesStore.getState(), "forget");
    forget.mockResolvedValue(undefined);
    const row = def("content.tasbeeh.voice.forgetTaught");
    if (row.control.kind !== "action") throw new Error("expected an action");
    await row.control.run();
    expect(forget).toHaveBeenCalledTimes(1);
    forget.mockRestore();
  });

  it("model-only rows stay hidden while the counter doesn't use the model", () => {
    const phone = { tv: false } as never;
    expect(def("content.tasbeeh.voice.calibration").available?.(phone)).toBe(false);
    expect(def("content.tasbeeh.voice.modelStorage").available?.(phone)).toBe(false);
  });
});

it("rows that read the snapshot don't need anything but prefs", () => {
  const snapshot = { prefs: { tasbeehAppearance: undefined } } as unknown as SettingsSnapshot;
  expect(def("content.tasbeeh.design").read(snapshot)).toBe("ring");
});
