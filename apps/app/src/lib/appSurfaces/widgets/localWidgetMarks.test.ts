import type { ExternalCommand } from "@/lib/external-commands/types";

import {
  clearLocalWidgetMarks,
  recentLocalWidgetMarks,
  rememberLocalWidgetMark,
} from "./localWidgetMarks";

const CURRENT: ExternalCommand = { type: "mark-current-obligatory", source: "widget" };
const ASR: ExternalCommand = {
  type: "mark-prayer",
  prayerId: "asr",
  date: "2026-11-30",
  source: "widget",
};

beforeEach(() => {
  clearLocalWidgetMarks();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("local widget marks", () => {
  it("returns marks remembered within the last 15 seconds, oldest first", () => {
    rememberLocalWidgetMark(CURRENT, 1_000);
    rememberLocalWidgetMark(ASR, 5_000);
    expect(recentLocalWidgetMarks(10_000)).toEqual([CURRENT, ASR]);
  });

  it("expires a mark once its 15 second window has passed", () => {
    rememberLocalWidgetMark(CURRENT, 1_000);
    rememberLocalWidgetMark(ASR, 5_000);
    expect(recentLocalWidgetMarks(16_000)).toEqual([ASR]);
    expect(recentLocalWidgetMarks(20_000)).toEqual([]);
  });

  it("prunes expired marks when a new one is remembered", () => {
    rememberLocalWidgetMark(CURRENT, 0);
    rememberLocalWidgetMark(ASR, 20_000);
    // Looking back in time shows the first mark was dropped, not just hidden.
    expect(recentLocalWidgetMarks(1_000)).toEqual([ASR]);
  });

  it("defaults to the current time", () => {
    jest.useFakeTimers({ now: 100_000 });
    rememberLocalWidgetMark(CURRENT);
    jest.setSystemTime(110_000);
    expect(recentLocalWidgetMarks()).toEqual([CURRENT]);
    jest.setSystemTime(115_000);
    expect(recentLocalWidgetMarks()).toEqual([]);
  });

  it("forgets everything when cleared", () => {
    rememberLocalWidgetMark(CURRENT, 1_000);
    clearLocalWidgetMarks();
    expect(recentLocalWidgetMarks(1_000)).toEqual([]);
  });
});
