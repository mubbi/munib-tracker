import type { PracticeErrorCode } from "@/lib/quran-companion/types";

import type { NoFitReason, StudyWordVerdict } from "./types";

/**
 * State machine for one "Check pronunciation" take (pure):
 *
 *   idle → preparing → listening → assessing → result | no-fit
 *                 ↘ error (any step)        reset → idle
 *
 * While listening the screen shows live word states (`live.ts`, kept by the
 * hook, not here); `assessing` is the final pass over the whole take.
 *
 * The verdicts live in memory only. What is persisted is decided by the screen
 * (`summary.ts`): word states, never audio, GOP values or transcripts.
 */

export type CheckStatus =
  | "idle"
  | "preparing"
  | "listening"
  | "assessing"
  | "result"
  | "no-fit"
  | "error";

export type CheckState = {
  status: CheckStatus;
  /** Wall-clock start of the take (ms). */
  startedAt: number | null;
  verdicts: StudyWordVerdict[] | null;
  noFit: NoFitReason | null;
  error: PracticeErrorCode | null;
  /** The take hit the length cap and was stopped for the person. */
  capped: boolean;
  /** The take ended on its own: every word read, then a pause (D77). */
  auto: boolean;
  /** The reciter stopped before the end of the ayah; words past `verdicts` were not read. */
  partial: boolean;
  /** Most of the words read were flagged (shown, with its own heading — D77). */
  mostlyUnclear: boolean;
};

export type CheckEvent =
  | { type: "prepare" }
  | { type: "listening"; at: number }
  | { type: "stop"; capped?: boolean; auto?: boolean }
  | {
      type: "assessed";
      verdicts: StudyWordVerdict[];
      partial?: boolean;
      mostlyUnclear?: boolean;
    }
  | { type: "no-fit"; reason: NoFitReason }
  | { type: "failed"; code: PracticeErrorCode }
  | { type: "reset" };

export const INITIAL_CHECK: CheckState = {
  status: "idle",
  startedAt: null,
  verdicts: null,
  noFit: null,
  error: null,
  capped: false,
  auto: false,
  partial: false,
  mostlyUnclear: false,
};

/** Longest take we keep (an ayah of up to ~30 s plus a margin). Memory only. */
export const MAX_TAKE_MS = 40_000;
/** Shorter than this is not a take (a tap on Start then Stop). */
export const MIN_TAKE_MS = 600;

export function reduceCheck(state: CheckState, event: CheckEvent): CheckState {
  switch (event.type) {
    case "prepare":
      if (state.status === "preparing" || state.status === "listening") return state;
      return { ...INITIAL_CHECK, status: "preparing" };
    case "listening":
      if (state.status !== "preparing") return state;
      return { ...state, status: "listening", startedAt: event.at };
    case "stop":
      if (state.status === "preparing") return { ...INITIAL_CHECK };
      if (state.status !== "listening") return state;
      return { ...state, status: "assessing", capped: !!event.capped, auto: !!event.auto };
    case "assessed":
      if (state.status !== "assessing") return state;
      return {
        ...state,
        status: "result",
        verdicts: event.verdicts,
        partial: !!event.partial,
        mostlyUnclear: !!event.mostlyUnclear,
      };
    case "no-fit":
      if (state.status !== "assessing") return state;
      return { ...state, status: "no-fit", noFit: event.reason };
    case "failed":
      return { ...state, status: "error", error: event.code };
    case "reset":
      return { ...INITIAL_CHECK };
    default:
      return state;
  }
}

export function isBusy(state: CheckState): boolean {
  return (
    state.status === "preparing" || state.status === "listening" || state.status === "assessing"
  );
}
