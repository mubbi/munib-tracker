import "server-only";
import type {
  AdminBroadcastInternalScreen,
  AdminBroadcastLinkType,
} from "@munib-tracker/shared/admin-broadcasts";
import { NOTIFICATION_OPEN_EXTERNAL_ACTION } from "@munib-tracker/shared/admin-broadcasts";

// Schedule parsing (true UTC for `fixed_utc`, no `Date` rollover) and link
// validation (internal-screen allowlist) live in shared so every writer agrees.
export {
  parseScheduledWallClock,
  validateBroadcastLink,
} from "@munib-tracker/shared/admin-broadcasts";

export function buildBroadcastRouteData(input: {
  broadcastId: number;
  linkType: AdminBroadcastLinkType;
  internalScreen?: AdminBroadcastInternalScreen;
  externalUrl?: string;
}): Record<string, unknown> | null {
  const base: Record<string, unknown> = { broadcastId: input.broadcastId };

  if (input.linkType === "external" && input.externalUrl) {
    return {
      ...base,
      action: NOTIFICATION_OPEN_EXTERNAL_ACTION,
      externalUrl: input.externalUrl.trim(),
    };
  }

  if (input.linkType === "internal" && input.internalScreen) {
    if (input.internalScreen === "/") {
      return base;
    }
    return { ...base, href: input.internalScreen };
  }

  return base;
}
