import { AdminActionForbiddenError } from "../action-errors";
import {
  canManageAdmins,
  canModerateReports,
  canPerformSupportActions,
  canSendBroadcasts,
  canViewUserData,
} from "../permissions";
import type { AdminSessionPayload } from "./session";

export type ActionContext = AdminSessionPayload & { ipAddress?: string };

export {
  AdminActionForbiddenError,
  AdminActionValidationError,
  formatActionError,
} from "../action-errors";

export function assertAuthenticated(ctx: ActionContext): void {
  if (!ctx.adminUserId || !ctx.email || !ctx.role) {
    throw new AdminActionForbiddenError("Unauthorized");
  }
}

export function assertSupportActions(ctx: ActionContext): void {
  assertAuthenticated(ctx);
  if (!canPerformSupportActions(ctx.role)) {
    throw new AdminActionForbiddenError("Support actions require super_admin or support role");
  }
}

/** User-level data (Users module, user detail, user actions): support + super_admin. */
export function assertUserDataAccess(role: ActionContext["role"]): void {
  if (!canViewUserData(role)) {
    throw new AdminActionForbiddenError("User data requires super_admin or support role");
  }
}

export function assertManageAdmins(ctx: ActionContext): void {
  assertAuthenticated(ctx);
  if (!canManageAdmins(ctx.role)) {
    throw new AdminActionForbiddenError("Admin management requires super_admin role");
  }
}

/** Release / platform management (app versions, etc.). */
export function assertOpsActions(ctx: ActionContext): void {
  assertAuthenticated(ctx);
  if (ctx.role !== "super_admin" && ctx.role !== "ops") {
    throw new AdminActionForbiddenError("This action requires super_admin or ops role");
  }
}

export function assertModerateReports(ctx: ActionContext): void {
  assertAuthenticated(ctx);
  if (!canModerateReports(ctx.role)) {
    throw new AdminActionForbiddenError(
      "Report moderation requires super_admin, support, or content role",
    );
  }
}

export function assertBroadcastActions(ctx: ActionContext): void {
  assertAuthenticated(ctx);
  if (!canSendBroadcasts(ctx.role)) {
    throw new AdminActionForbiddenError("Broadcasts require super_admin, ops, or content role");
  }
}
