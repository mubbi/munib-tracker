/**
 * Zod schemas for creating an admin broadcast — the one place the input shape and
 * limits are checked. Lives beside the plain contracts in `./admin-broadcasts`
 * (kept zod-free there because the Expo app imports that module) and is imported
 * via `@munib-tracker/shared/admin-broadcast-schema` by the admin console. The
 * Nest API never accepts broadcast input (admin writes through Drizzle), so it
 * has nothing to validate.
 *
 * Cross-field rules stay in the plain validators: `validateBroadcastLink` (link
 * fields + internal-screen allowlist) and `parseScheduledWallClock` (schedule).
 */
import { z } from "zod";

import {
  ADMIN_BROADCAST_BODY_MAX,
  ADMIN_BROADCAST_CATEGORIES,
  ADMIN_BROADCAST_INTERNAL_SCREENS,
  ADMIN_BROADCAST_LINK_TYPES,
  ADMIN_BROADCAST_PLATFORMS,
  ADMIN_BROADCAST_SCHEDULE_MODES,
  ADMIN_BROADCAST_SUBTITLE_MAX,
  ADMIN_BROADCAST_TITLE_MAX,
} from "./admin-broadcasts";
import { APP_LOCALE_CODES } from "./i18n/app-locale";

/** Audience filters (`AdminBroadcastFilters`) as sent by the wizard / audience preview. */
export const adminBroadcastFiltersSchema = z.object({
  locales: z
    .array(z.string().trim().min(2).max(10))
    .optional()
    .refine(
      (values) =>
        !values || values.every((v) => (APP_LOCALE_CODES as readonly string[]).includes(v)),
      "Invalid locale code",
    ),
  activeWithinDays: z.number().int().min(1).max(365).optional(),
  inactiveForDays: z.number().int().min(1).max(365).optional(),
  platforms: z.array(z.enum(ADMIN_BROADCAST_PLATFORMS)).optional(),
});

/** Payload of the admin "create broadcast" action. */
export const createAdminBroadcastSchema = z.object({
  /** Client-generated per wizard session; makes a repeated submit idempotent. */
  requestId: z.uuid("Missing send request id — reload the page"),
  title: z.string().trim().min(1, "Title is required").max(ADMIN_BROADCAST_TITLE_MAX),
  body: z.string().trim().min(1, "Body is required").max(ADMIN_BROADCAST_BODY_MAX),
  subtitle: z.string().trim().max(ADMIN_BROADCAST_SUBTITLE_MAX).optional(),
  category: z.enum(ADMIN_BROADCAST_CATEGORIES),
  sendInApp: z.boolean(),
  sendPush: z.boolean(),
  scheduleMode: z.enum(ADMIN_BROADCAST_SCHEDULE_MODES),
  scheduleDate: z.string().optional(),
  scheduleTime: z.string().optional(),
  linkType: z.enum(ADMIN_BROADCAST_LINK_TYPES),
  internalScreen: z.enum(ADMIN_BROADCAST_INTERNAL_SCREENS).optional(),
  externalUrl: z.string().trim().optional(),
  filters: adminBroadcastFiltersSchema.optional(),
  /** Audience size the sender typed (required above the large-broadcast threshold). */
  confirmedAudience: z.number().int().nonnegative().optional(),
});

export type CreateAdminBroadcastInput = z.infer<typeof createAdminBroadcastSchema>;
export type AdminBroadcastFiltersInput = z.infer<typeof adminBroadcastFiltersSchema>;
