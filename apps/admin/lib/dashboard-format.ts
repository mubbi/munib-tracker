import type { DatePreset } from "./filter-options";
import { formatNumber } from "./utils";

const PRESET_LABEL: Record<Exclude<DatePreset, "custom">, string> = {
  "7d": "in the last 7 days",
  "30d": "in the last 30 days",
  "90d": "in the last 90 days",
  "365d": "in the last 365 days",
};

function shortDate(value: Date): string {
  return value.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

/**
 * Secondary line for the dashboard's all-time "Total users" card: how many
 * joined in the selected period ("+N in the last 30 days"), or in the last 30
 * days when no period is selected.
 */
export function totalUsersHint(input: {
  periodSignups?: number;
  signups30d: number;
  preset?: DatePreset;
  from?: Date;
  to?: Date;
}): string {
  if (input.periodSignups === undefined) {
    return `+${formatNumber(input.signups30d)} in the last 30 days`;
  }
  const count = `+${formatNumber(input.periodSignups)}`;
  if (input.preset && input.preset !== "custom") return `${count} ${PRESET_LABEL[input.preset]}`;
  if (input.from && input.to)
    return `${count} from ${shortDate(input.from)} to ${shortDate(input.to)}`;
  if (input.from) return `${count} since ${shortDate(input.from)}`;
  if (input.to) return `${count} until ${shortDate(input.to)}`;
  return `${count} in the selected period`;
}
