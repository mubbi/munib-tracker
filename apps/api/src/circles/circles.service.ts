import { randomUUID } from "node:crypto";
import {
  CIRCLE_LIMITS,
  type CircleRole,
  type CircleType,
  canBePublic,
  childAgeBand,
  circleJoinPath,
  INVITE_DEFAULT_MAX_USES,
  isValidInviteCode,
} from "@munib-tracker/shared/circles";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, type EntityManager, In, IsNull, MoreThan } from "typeorm";
import { assertWithinRateLimit } from "../common/durable-rate-limit";
import {
  ChildProfileEntity,
  CircleEntity,
  CircleInviteEntity,
  CircleJoinRequestEntity,
  CircleMemberEntity,
  CircleOwnershipTransferEntity,
} from "../database/entities";
import { isUniqueViolation } from "../database/unique-violation";
import {
  CircleAccessService,
  requireLinkedAccount,
  requireUserActor,
} from "./circle-access.service";
import { actorMemberId, type CircleActor } from "./circle-auth";
import { CircleEventsService } from "./circle-events.service";
import {
  dissolveCircle,
  handOverOrDissolve,
  lockCircleRow,
  lockUserRow,
  releaseMemberParts,
  transferChildrenConsentedBy,
  voidPendingOwnershipTransfers,
} from "./circle-lifecycle";
import {
  canInviteRole,
  isManager,
  isParentRole,
  PARENT_INVITE_MAX_TTL_HOURS,
} from "./circle-policy";
import { generateInviteCode, hashInviteCode, publicMemberId } from "./circle-tokens";
import type {
  CircleDetailDto,
  CircleListDto,
  CircleMemberDto,
  CircleSummaryDto,
  CreateCircleDto,
  CreateInviteDto,
  CreateOwnershipTransferDto,
  InviteCreatedDto,
  InviteDto,
  InviteListDto,
  InvitePreviewDto,
  JoinCircleDto,
  PendingOwnershipTransferDto,
  UpdateCircleDto,
  UpdateMemberRoleDto,
  UpdateMyMembershipDto,
} from "./dto/circles.dto";
import { GroupKhatmService } from "./group-khatm.service";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** Join / preview attempts per user per hour (codes are 50-bit, but don't let anyone enumerate). */
const JOIN_ATTEMPTS_PER_HOUR = 30;

/** An ownership offer lapses after this long (applied lazily on read / answer). */
export const OWNERSHIP_TRANSFER_TTL_MS = 7 * DAY_MS;
/** Ownership offers a user may create per rolling day (each one notifies the target). */
export const OWNERSHIP_TRANSFERS_PER_DAY = 10;
/**
 * The role the previous owner keeps after a transfer: the highest non-owner
 * role of the circle type (a family owner stays a parent, keeping the consent
 * they gave for their children).
 */
export const FORMER_OWNER_ROLE: Record<CircleType, CircleRole> = {
  family: "parent",
  khatm_group: "admin",
  partner: "member",
};

type CodedStatus = 400 | 403 | 404 | 409 | 410;
const STATUS_ERROR: Record<CodedStatus, string> = {
  400: "Bad Request",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  410: "Gone",
};

/** The API's coded-error shape: Nest's default body plus a stable `code`. */
function codedError(status: CodedStatus, message: string, code: string): HttpException {
  return new HttpException(
    { statusCode: status, message, error: STATUS_ERROR[status], code },
    status,
  );
}

const noPendingTransfer = () =>
  codedError(404, "No pending ownership transfer", "NO_PENDING_TRANSFER");

/** Active members (children included) a circle may hold. */
export const MAX_MEMBERS: Record<CircleType, number> = {
  family: 2 * CIRCLE_LIMITS.familyMaxChildren,
  partner: CIRCLE_LIMITS.partnerMaxMembers,
  khatm_group: CIRCLE_LIMITS.khatmGroupMaxMembers,
};

@Injectable()
export class CirclesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly access: CircleAccessService,
    private readonly khatms: GroupKhatmService,
    private readonly events: CircleEventsService,
  ) {}

  // -------------------------------------------------------------------------
  // Circles
  // -------------------------------------------------------------------------

  async list(actor: CircleActor): Promise<CircleListDto> {
    // Retention runs only from the surface-push cron (A4, `CircleRetentionService`)
    // — never inside a user's request.
    const memberships = await this.dataSource.getRepository(CircleMemberEntity).find({
      where: { memberId: actorMemberId(actor), leftAt: IsNull() },
    });
    if (!memberships.length) return { items: [] };
    const circles = await this.dataSource.getRepository(CircleEntity).find({
      where: { id: In(memberships.map((m) => m.circleId)), deletedAt: IsNull() },
      order: { createdAt: "ASC" },
    });
    const counts = await this.memberCounts(circles.map((c) => c.id));
    const roleByCircle = new Map(memberships.map((m) => [m.circleId, m.role]));
    return {
      items: circles.map((circle) =>
        toSummary(
          circle,
          roleByCircle.get(circle.id) ?? "member",
          actor,
          counts.get(circle.id) ?? 0,
        ),
      ),
    };
  }

  async create(actor: CircleActor, dto: CreateCircleDto): Promise<CircleDetailDto> {
    const user = requireUserActor(actor);
    if (dto.type !== "khatm_group") requireLinkedAccount(user);
    if (dto.masjidOsmRef && dto.type !== "khatm_group") {
      throw new BadRequestException("Only khatm groups can be tagged with a masjid");
    }
    assertPublicSettingsAllowed(dto.type, dto);
    // D90: a public listing outlives a throwaway guest session — accounts only.
    if (dto.visibility === "public") requireLinkedAccount(user);
    const circleId = randomUUID();
    await this.dataSource.transaction(async (manager) => {
      // Count under the user-row lock (same lock as admissions) so parallel
      // creates / joins can't push the user past the circle limit.
      await lockUserRow(manager, user.userId);
      const active = await manager.count(CircleMemberEntity, {
        where: { memberId: user.userId, leftAt: IsNull() },
      });
      if (active >= CIRCLE_LIMITS.maxActiveCirclesPerUser) {
        throw new ConflictException("Too many circles");
      }
      await manager.save(
        manager.create(CircleEntity, {
          id: circleId,
          type: dto.type,
          name: dto.name,
          ownerId: user.userId,
          settings: dto.masjidOsmRef ? { masjidOsmRef: dto.masjidOsmRef } : {},
          visibility: dto.visibility ?? "private",
          joinMode: dto.joinMode ?? "instant",
        }),
      );
      await manager.save(
        manager.create(CircleMemberEntity, {
          circleId,
          memberId: user.userId,
          memberKind: "user",
          role: "owner",
          displayName: dto.displayName ?? null,
          shareScope: {},
        }),
      );
    });
    return this.detail(actor, circleId);
  }

  async detail(actor: CircleActor, circleId: string): Promise<CircleDetailDto> {
    const { circle, member } = await this.access.requireMembership(actor, circleId);
    const members = await this.access.activeMembers(circleId);
    const childIds = members.filter((m) => m.memberKind === "child").map((m) => m.memberId);
    const children = childIds.length
      ? await this.dataSource
          .getRepository(ChildProfileEntity)
          .find({ where: { id: In(childIds) } })
      : [];
    const childById = new Map(children.map((child) => [child.id, child]));
    const me = actorMemberId(actor);
    // A child session sees itself and the adults, never sibling profiles.
    const visible =
      actor.kind === "child"
        ? members.filter((m) => m.memberKind === "user" || m.memberId === me)
        : members;
    // API-SEC-16: child details (birth year, age band, avatar, consent state)
    // go to the child's parents only — the same rule that lets a member edit
    // child profiles (`isParentRole`: owner / parent of the family). Other
    // adults see that a child exists and its nickname. A child session still
    // sees its own full profile (siblings are filtered out above).
    const parentView = actor.kind === "user" && isParentRole(member.role);
    const pendingOwnershipTransfer =
      actor.kind === "user"
        ? await this.pendingTransferFor(circle.id, member.role === "owner", actor.userId)
        : undefined;
    // D90: managers see how many "Ask to join" requests wait for them.
    const pendingJoinRequests =
      actor.kind === "user" && canBePublic(circle.type) && isManager(circle.type, member.role)
        ? await this.dataSource
            .getRepository(CircleJoinRequestEntity)
            .count({ where: { circleId: circle.id, status: "pending" } })
        : undefined;
    return {
      ...toSummary(circle, member.role, actor, members.length),
      members: visible.map((m) =>
        toMemberDto(circle.id, m, me, childById.get(m.memberId), parentView || m.memberId === me),
      ),
      ...(pendingOwnershipTransfer ? { pendingOwnershipTransfer } : {}),
      ...(pendingJoinRequests === undefined ? {} : { pendingJoinRequests }),
    };
  }

  /** The unexpired pending offer, for the owner and the offered member only. */
  private async pendingTransferFor(
    circleId: string,
    isOwner: boolean,
    userId: string,
  ): Promise<PendingOwnershipTransferDto | undefined> {
    const pending = await this.dataSource
      .getRepository(CircleOwnershipTransferEntity)
      .findOne({ where: { circleId, status: "pending" } });
    if (!pending || pending.expiresAt.getTime() <= Date.now()) return undefined;
    if (!isOwner && pending.toMemberId !== userId) return undefined;
    return {
      toMemberId: publicMemberId(circleId, pending.toMemberId),
      createdAt: pending.createdAt.toISOString(),
      expiresAt: pending.expiresAt.toISOString(),
    };
  }

  async update(actor: CircleActor, circleId: string, dto: UpdateCircleDto) {
    const user = requireUserActor(actor);
    const { circle, member } = await this.access.requireManager(user, circleId);
    if (dto.visibility === "public") requireLinkedAccount(user);
    if (dto.masjidOsmRef !== undefined && circle.type !== "khatm_group") {
      throw new BadRequestException("Only khatm groups can be tagged with a masjid");
    }
    assertPublicSettingsAllowed(circle.type, dto);
    // D90: who may see the group outside it is the owner's call.
    if (
      dto.visibility !== undefined &&
      dto.visibility !== circle.visibility &&
      member.role !== "owner"
    ) {
      throw new ForbiddenException("Only the owner can change who can find this group");
    }
    const settings = { ...circle.settings };
    if (dto.masjidOsmRef === null) delete settings.masjidOsmRef;
    else if (dto.masjidOsmRef) settings.masjidOsmRef = dto.masjidOsmRef;
    await this.dataSource.transaction(async (manager) => {
      await manager.update(
        CircleEntity,
        { id: circleId },
        {
          name: dto.name ?? circle.name,
          settings,
          visibility: dto.visibility ?? circle.visibility,
          joinMode: dto.joinMode ?? circle.joinMode,
        },
      );
      // Going private closes the door: open "Ask to join" requests lapse.
      if (dto.visibility === "private") {
        await manager.update(
          CircleJoinRequestEntity,
          { circleId, status: "pending" },
          { status: "cancelled", decidedAt: new Date() },
        );
      }
    });
    return this.detail(actor, circleId);
  }

  /** Owner only: deletes all circle data now and leaves a content-free tombstone. */
  async remove(actor: CircleActor, circleId: string): Promise<void> {
    const { circle, member } = await this.access.requireMembership(
      requireUserActor(actor),
      circleId,
    );
    if (member.role !== "owner") throw new ForbiddenException("Only the owner can delete");
    await this.dataSource.transaction((manager) => dissolveCircle(manager, circle.id, new Date()));
  }

  // -------------------------------------------------------------------------
  // Members
  // -------------------------------------------------------------------------

  async updateMyMembership(actor: CircleActor, circleId: string, dto: UpdateMyMembershipDto) {
    const { circle, member } = await this.access.requireMembership(
      requireUserActor(actor),
      circleId,
    );
    if (dto.paused !== undefined && circle.type !== "partner") {
      throw new BadRequestException("Pausing applies to partner circles");
    }
    if (
      dto.shareFardStatus !== undefined &&
      (circle.type !== "family" || member.role !== "member")
    ) {
      throw new BadRequestException("Only adult family members can share fard status");
    }
    const shareScope = { ...member.shareScope };
    if (dto.paused !== undefined) shareScope.paused = dto.paused;
    if (dto.shareFardStatus !== undefined) shareScope.shareFardStatus = dto.shareFardStatus;
    await this.dataSource.getRepository(CircleMemberEntity).update(
      { circleId, memberId: member.memberId },
      {
        shareScope,
        displayName: dto.displayName === undefined ? member.displayName : dto.displayName || null,
      },
    );
    return this.detail(actor, circleId);
  }

  /**
   * Leave silently. Unfinished khatm parts return to the pool; the owner hands
   * the circle over (or it dissolves). Signals are purged 30 days later.
   */
  async leave(actor: CircleActor, circleId: string): Promise<void> {
    const { circle: before } = await this.access.requireMembership(
      requireUserActor(actor),
      circleId,
    );
    const newOwnerId = await this.dataSource.transaction(async (manager) => {
      const now = new Date();
      await lockCircleRow(manager, circleId);
      // Re-read under the lock: an ownership transfer (or hand-over) may have
      // committed since the membership check, and acting on the stale owner
      // would hand the circle to a second owner.
      const circle = await manager.findOne(CircleEntity, {
        where: { id: circleId, deletedAt: IsNull() },
      });
      const member = await manager.findOne(CircleMemberEntity, {
        where: { circleId, memberId: requireUserActor(actor).userId, leftAt: IsNull() },
      });
      if (!circle || !member) return null;
      // The owner can't walk away from an open offer: exactly one owner at all
      // times means the offer must be cancelled (or answered) first.
      const pending = await manager.findOne(CircleOwnershipTransferEntity, {
        where: { circleId, status: "pending" },
      });
      if (pending && pending.fromMemberId === member.memberId) {
        if (pending.expiresAt.getTime() > now.getTime()) {
          throw codedError(
            409,
            "Cancel the pending ownership transfer before leaving",
            "OWNERSHIP_TRANSFER_PENDING",
          );
        }
        await manager.update(
          CircleOwnershipTransferEntity,
          { id: pending.id, status: "pending" },
          { status: "expired", respondedAt: now },
        );
      }
      // The offered member leaving voids the offer.
      await voidPendingOwnershipTransfers(manager, { circleId, memberId: member.memberId }, now);
      await releaseMemberParts(manager, member.memberId, now, circleId);
      await revokeInvitesCreatedBy(manager, circleId, member.memberId, now);
      const outcome = await handOverOrDissolve(manager, circle, member.memberId, now);
      if (outcome === "dissolved") return null;
      // D34: children this parent consented to pass to a remaining parent
      // (consent pending) or are deleted when none is left.
      if (circle.type === "family") {
        await transferChildrenConsentedBy(manager, circleId, member.memberId, now);
      }
      await manager.update(
        CircleMemberEntity,
        { circleId, memberId: member.memberId },
        { leftAt: now, role: member.role === "owner" ? "member" : member.role },
      );
      if (outcome !== "transferred") return null;
      const after = await manager.findOne(CircleEntity, { where: { id: circleId } });
      return after?.ownerId ?? null;
    });
    // The successor learns they now own the circle (the leaver gets nothing).
    if (newOwnerId) {
      await this.events.emitMembership(
        {
          type: "circle_ownership_changed",
          circleId,
          circleType: before.type,
          circleName: before.name,
          dedupeKey: `circle:ownership-changed:${circleId}:leave:${Date.now()}`,
        },
        [newOwnerId],
      );
    }
  }

  async removeMember(actor: CircleActor, circleId: string, publicId: string): Promise<void> {
    const context = await this.access.requireManager(requireUserActor(actor), circleId);
    const target = await this.access.findActiveMemberByPublicId(circleId, publicId);
    const memberId = target.memberId;
    // Fail fast on the snapshot, then decide again under the lock below.
    assertMayRemoveMember(context.circle.type, context.member, target);
    const now = new Date();
    await this.dataSource.transaction(async (manager) => {
      await lockCircleRow(manager, circleId);
      // Re-run every rule on fresh rows under the lock: roles may have changed
      // since the checks above (the target accepted ownership or was promoted,
      // the actor was demoted or left) — exactly one owner at all times.
      const actorNow = await manager.findOne(CircleMemberEntity, {
        where: { circleId, memberId: context.member.memberId, leftAt: IsNull() },
      });
      if (!actorNow || !isManager(context.circle.type, actorNow.role)) {
        throw new ForbiddenException("Only circle managers can do this");
      }
      const fresh = await manager.findOne(CircleMemberEntity, {
        where: { circleId, memberId, leftAt: IsNull() },
      });
      if (!fresh) throw new NotFoundException("Member not found");
      assertMayRemoveMember(context.circle.type, actorNow, fresh);
      // A removed member can no longer accept an ownership offer.
      await voidPendingOwnershipTransfers(manager, { circleId, memberId }, now);
      await releaseMemberParts(manager, memberId, now, circleId);
      await revokeInvitesCreatedBy(manager, circleId, memberId, now);
      if (context.circle.type === "family") {
        await transferChildrenConsentedBy(manager, circleId, memberId, now);
      }
      await manager.update(CircleMemberEntity, { circleId, memberId }, { leftAt: now });
    });
    await this.events.emitMembership(
      {
        type: "circle_removed",
        circleId,
        circleType: context.circle.type,
        circleName: context.circle.name,
        dedupeKey: `circle:removed:${circleId}:${now.getTime()}`,
      },
      [memberId],
    );
  }

  async updateMemberRole(
    actor: CircleActor,
    circleId: string,
    publicId: string,
    dto: UpdateMemberRoleDto,
  ) {
    const { circle, member } = await this.access.requireMembership(
      requireUserActor(actor),
      circleId,
    );
    if (member.role !== "owner") throw new ForbiddenException("Only the owner can change roles");
    const target = await this.access.findActiveMemberByPublicId(circleId, publicId);
    const memberId = target.memberId;
    if (target.memberKind !== "user" || target.role === "owner") {
      throw new BadRequestException("Role can't be changed for this member");
    }
    const allowed: Record<CircleType, CircleRole[]> = {
      family: ["parent", "member"],
      partner: ["member"],
      khatm_group: ["admin", "member"],
    };
    if (!allowed[circle.type].includes(dto.role)) {
      throw new BadRequestException("Role not available in this circle");
    }
    await this.dataSource.transaction(async (manager) => {
      await lockCircleRow(manager, circleId);
      // Re-check under the lock: ownership may have changed hands since the
      // checks above, and the owner's role must never be overwritten.
      const [actorNow, targetNow] = await Promise.all([
        manager.findOne(CircleMemberEntity, {
          where: { circleId, memberId: member.memberId, leftAt: IsNull() },
        }),
        manager.findOne(CircleMemberEntity, { where: { circleId, memberId, leftAt: IsNull() } }),
      ]);
      if (actorNow?.role !== "owner") {
        throw new ForbiddenException("Only the owner can change roles");
      }
      if (!targetNow || targetNow.role === "owner") {
        throw new BadRequestException("Role can't be changed for this member");
      }
      await manager.update(CircleMemberEntity, { circleId, memberId }, { role: dto.role });
      // D34: a demoted parent no longer holds consent for the children.
      if (circle.type === "family" && isParentRole(target.role) && !isParentRole(dto.role)) {
        await transferChildrenConsentedBy(manager, circleId, memberId, new Date());
      }
    });
    if (target.role !== dto.role) {
      await this.events.emitMembership(
        {
          type: "circle_role_changed",
          circleId,
          circleType: circle.type,
          circleName: circle.name,
          role: dto.role,
          dedupeKey: `circle:role:${circleId}:${dto.role}:${Date.now()}`,
        },
        [memberId],
      );
    }
    return this.detail(actor, circleId);
  }

  // -------------------------------------------------------------------------
  // Ownership transfer
  // -------------------------------------------------------------------------

  /**
   * Owner offers ownership to an active adult member. Replaces any pending
   * offer; lapses after {@link OWNERSHIP_TRANSFER_TTL_MS}. The row is kept as
   * the record of the offer (who / when).
   */
  async offerOwnership(
    actor: CircleActor,
    circleId: string,
    dto: CreateOwnershipTransferDto,
  ): Promise<CircleDetailDto> {
    const user = requireUserActor(actor);
    const { circle, member } = await this.access.requireMembership(user, circleId);
    if (member.role !== "owner") {
      throw codedError(403, "Only the owner can transfer ownership", "NOT_CIRCLE_OWNER");
    }
    const target = await this.access.findActiveMemberByPublicId(circleId, dto.memberId);
    if (target.memberKind !== "user" || target.memberId === user.userId) {
      throw codedError(
        400,
        "Ownership can only go to another adult member",
        "INVALID_TRANSFER_TARGET",
      );
    }
    await assertWithinRateLimit(
      {
        key: `circles:ownership-transfer:${user.userId}`,
        limit: OWNERSHIP_TRANSFERS_PER_DAY,
        windowMs: DAY_MS,
      },
      "Too many ownership transfers",
    );
    const now = new Date();
    const transferId = randomUUID();
    await this.dataSource.transaction(async (manager) => {
      await lockCircleRow(manager, circleId);
      const current = await manager.findOne(CircleEntity, { where: { id: circleId } });
      if (current?.ownerId !== user.userId) {
        throw codedError(403, "Only the owner can transfer ownership", "NOT_CIRCLE_OWNER");
      }
      const previous = await manager.findOne(CircleOwnershipTransferEntity, {
        where: { circleId, status: "pending" },
      });
      if (previous) {
        await manager.update(
          CircleOwnershipTransferEntity,
          { id: previous.id, status: "pending" },
          {
            status: previous.expiresAt.getTime() <= now.getTime() ? "expired" : "cancelled",
            respondedAt: now,
          },
        );
      }
      await manager.insert(CircleOwnershipTransferEntity, {
        id: transferId,
        circleId,
        fromMemberId: user.userId,
        toMemberId: target.memberId,
        status: "pending",
        createdAt: now,
        expiresAt: new Date(now.getTime() + OWNERSHIP_TRANSFER_TTL_MS),
      });
    });
    await this.events.emitMembership(
      {
        type: "circle_ownership_offer",
        circleId,
        circleType: circle.type,
        circleName: circle.name,
        dedupeKey: `circle:ownership-offer:${transferId}`,
      },
      [target.memberId],
    );
    return this.detail(actor, circleId);
  }

  /** Owner withdraws the pending offer. */
  async cancelOwnershipTransfer(actor: CircleActor, circleId: string): Promise<void> {
    const user = requireUserActor(actor);
    const { member } = await this.access.requireMembership(user, circleId);
    if (member.role !== "owner") {
      throw codedError(403, "Only the owner can transfer ownership", "NOT_CIRCLE_OWNER");
    }
    const cancelled = await this.dataSource.transaction(async (manager) => {
      await lockCircleRow(manager, circleId);
      const result = await manager.update(
        CircleOwnershipTransferEntity,
        { circleId, status: "pending" },
        { status: "cancelled", respondedAt: new Date() },
      );
      return result.affected ?? 0;
    });
    if (!cancelled) throw noPendingTransfer();
  }

  /**
   * The offered member accepts: in one transaction (circle row locked, the
   * offer claimed with a conditional UPDATE) they become owner and the previous
   * owner keeps {@link FORMER_OWNER_ROLE}. For a family this acceptance is the
   * new owner's consent step for parent-level access to the children's data;
   * the accepted row records who and when.
   */
  async acceptOwnershipTransfer(actor: CircleActor, circleId: string): Promise<CircleDetailDto> {
    const user = requireUserActor(actor);
    const { circle } = await this.access.requireMembership(user, circleId);
    const now = new Date();
    const outcome = await this.dataSource.transaction(async (manager) => {
      await lockCircleRow(manager, circleId);
      const transfer = await this.answerablePending(manager, circleId, user.userId, now);
      if (typeof transfer === "string") return { kind: transfer } as const;
      const claimed = await manager.update(
        CircleOwnershipTransferEntity,
        { id: transfer.id, status: "pending" },
        { status: "accepted", respondedAt: now },
      );
      if ((claimed.affected ?? 0) !== 1) return { kind: "lost" } as const;

      const current = await manager.findOne(CircleEntity, {
        where: { id: circleId, deletedAt: IsNull() },
      });
      const oldOwner = await manager.findOne(CircleMemberEntity, {
        where: { circleId, memberId: transfer.fromMemberId, leftAt: IsNull() },
      });
      const newOwner = await manager.findOne(CircleMemberEntity, {
        where: { circleId, memberId: user.userId, memberKind: "user", leftAt: IsNull() },
      });
      if (
        !current ||
        current.ownerId !== transfer.fromMemberId ||
        oldOwner?.role !== "owner" ||
        !newOwner
      ) {
        await manager.update(
          CircleOwnershipTransferEntity,
          { id: transfer.id },
          { status: "voided", respondedAt: now },
        );
        return { kind: "voided" } as const;
      }
      await manager.update(
        CircleMemberEntity,
        { circleId, memberId: transfer.fromMemberId },
        { role: FORMER_OWNER_ROLE[current.type] },
      );
      await manager.update(
        CircleMemberEntity,
        { circleId, memberId: user.userId },
        { role: "owner" },
      );
      await manager.update(CircleEntity, { id: circleId }, { ownerId: user.userId });
      return { kind: "accepted", transfer } as const;
    });
    switch (outcome.kind) {
      case "none":
        throw noPendingTransfer();
      case "not_target":
        throw codedError(
          403,
          "Only the member offered ownership can answer",
          "NOT_TRANSFER_TARGET",
        );
      case "expired":
        throw codedError(410, "Ownership transfer expired", "TRANSFER_EXPIRED");
      case "lost":
      case "voided":
        throw codedError(409, "Ownership transfer is no longer pending", "TRANSFER_NOT_PENDING");
    }
    await this.events.emitMembership(
      {
        type: "circle_ownership_changed",
        circleId,
        circleType: circle.type,
        circleName: circle.name,
        dedupeKey: `circle:ownership-changed:${outcome.transfer.id}`,
      },
      [outcome.transfer.fromMemberId, user.userId],
    );
    return this.detail(actor, circleId);
  }

  /** The offered member declines; the owner stays owner. */
  async declineOwnershipTransfer(actor: CircleActor, circleId: string): Promise<void> {
    const user = requireUserActor(actor);
    await this.access.requireMembership(user, circleId);
    const now = new Date();
    const outcome = await this.dataSource.transaction(async (manager) => {
      await lockCircleRow(manager, circleId);
      const transfer = await this.answerablePending(manager, circleId, user.userId, now);
      if (typeof transfer === "string") return transfer;
      const claimed = await manager.update(
        CircleOwnershipTransferEntity,
        { id: transfer.id, status: "pending" },
        { status: "declined", respondedAt: now },
      );
      return (claimed.affected ?? 0) === 1 ? "declined" : "lost";
    });
    switch (outcome) {
      case "none":
        throw noPendingTransfer();
      case "not_target":
        throw codedError(
          403,
          "Only the member offered ownership can answer",
          "NOT_TRANSFER_TARGET",
        );
      case "expired":
        throw codedError(410, "Ownership transfer expired", "TRANSFER_EXPIRED");
      case "lost":
        throw codedError(409, "Ownership transfer is no longer pending", "TRANSFER_NOT_PENDING");
    }
  }

  /**
   * The pending offer the caller may answer, or why not. An offer past its
   * expiry is marked `expired` here (lazy expiry — there is no cron).
   */
  private async answerablePending(
    manager: EntityManager,
    circleId: string,
    userId: string,
    now: Date,
  ): Promise<CircleOwnershipTransferEntity | "none" | "not_target" | "expired"> {
    const transfer = await manager.findOne(CircleOwnershipTransferEntity, {
      where: { circleId, status: "pending" },
    });
    if (!transfer) return "none";
    if (transfer.toMemberId !== userId) return "not_target";
    if (transfer.expiresAt.getTime() <= now.getTime()) {
      await manager.update(
        CircleOwnershipTransferEntity,
        { id: transfer.id, status: "pending" },
        { status: "expired", respondedAt: now },
      );
      return "expired";
    }
    return transfer;
  }

  // -------------------------------------------------------------------------
  // Invites
  // -------------------------------------------------------------------------

  async createInvite(
    actor: CircleActor,
    circleId: string,
    dto: CreateInviteDto,
  ): Promise<InviteCreatedDto> {
    const user = requireUserActor(actor);
    const { circle, member } = await this.access.requireMembership(user, circleId);
    const role = dto.role ?? "member";
    if (!canInviteRole(circle.type, member.role, role)) {
      throw new ForbiddenException("You can't invite with this role");
    }
    const invites = this.dataSource.getRepository(CircleInviteEntity);
    const recent = await invites.count({
      where: { createdBy: user.userId, createdAt: MoreThan(new Date(Date.now() - DAY_MS)) },
    });
    if (recent >= CIRCLE_LIMITS.invitesPerUserPerDay) {
      throw new HttpException("Too many invites today", HttpStatus.TOO_MANY_REQUESTS);
    }
    // A parent invite grants access to the children's data: owner-only
    // (`canInviteRole`), always single-use and short-lived.
    const isParentInvite = role === "parent";
    if (isParentInvite && (dto.expiresInHours ?? 0) > PARENT_INVITE_MAX_TTL_HOURS) {
      throw new BadRequestException(
        `A parent invite can last at most ${PARENT_INVITE_MAX_TTL_HOURS} hours`,
      );
    }
    const maxUses = isParentInvite
      ? 1
      : Math.min(dto.maxUses ?? INVITE_DEFAULT_MAX_USES[circle.type], MAX_MEMBERS[circle.type]);
    const ttlHours =
      dto.expiresInHours ??
      (isParentInvite ? PARENT_INVITE_MAX_TTL_HOURS : CIRCLE_LIMITS.inviteDefaultTtlHours);
    const code = generateInviteCode();
    const invite = await invites.save(
      invites.create({
        id: randomUUID(),
        circleId,
        codeHash: hashInviteCode(code),
        role,
        maxUses,
        uses: 0,
        expiresAt: new Date(Date.now() + ttlHours * HOUR_MS),
        createdBy: user.userId,
      }),
    );
    return { ...toInviteDto(invite), code, joinPath: circleJoinPath(code) };
  }

  async listInvites(actor: CircleActor, circleId: string): Promise<InviteListDto> {
    const { circle, member } = await this.access.requireMembership(
      requireUserActor(actor),
      circleId,
    );
    const where = {
      circleId,
      revokedAt: IsNull(),
      expiresAt: MoreThan(new Date()),
      // Managers see every live invite; others only their own.
      ...(isManager(circle.type, member.role) ? {} : { createdBy: member.memberId }),
    };
    const rows = await this.dataSource
      .getRepository(CircleInviteEntity)
      .find({ where, order: { createdAt: "DESC" } });
    return { items: rows.filter((row) => row.uses < row.maxUses).map(toInviteDto) };
  }

  async revokeInvite(actor: CircleActor, circleId: string, inviteId: string): Promise<void> {
    const { circle, member } = await this.access.requireMembership(
      requireUserActor(actor),
      circleId,
    );
    const invite = await this.dataSource
      .getRepository(CircleInviteEntity)
      .findOne({ where: { id: inviteId, circleId } });
    if (!invite) throw new NotFoundException("Invite not found");
    if (invite.createdBy !== member.memberId && !isManager(circle.type, member.role)) {
      throw new ForbiddenException("You can't revoke this invite");
    }
    await this.dataSource
      .getRepository(CircleInviteEntity)
      .update({ id: inviteId }, { revokedAt: new Date() });
  }

  async previewInvite(actor: CircleActor, code: string): Promise<InvitePreviewDto> {
    const user = requireUserActor(actor);
    await this.throttleJoin(user.userId);
    const { invite, circle } = await this.findUsableInvite(code);
    const memberCount = (await this.memberCounts([circle.id])).get(circle.id) ?? 0;
    const existing = await this.dataSource.getRepository(CircleMemberEntity).findOne({
      where: { circleId: circle.id, memberId: user.userId, leftAt: IsNull() },
    });
    return {
      circleType: circle.type,
      circleName: circle.name ?? "",
      memberCount,
      role: invite.role,
      expiresAt: invite.expiresAt.toISOString(),
      alreadyMember: Boolean(existing),
    };
  }

  /**
   * Redeem an invite. The use counter is incremented with a conditional UPDATE
   * (`uses < maxUses`, not revoked, not expired) so concurrent joins can never
   * overshoot `max_uses`.
   */
  async join(actor: CircleActor, dto: JoinCircleDto): Promise<CircleDetailDto> {
    const user = requireUserActor(actor);
    await this.throttleJoin(user.userId);
    const { invite, circle } = await this.findUsableInvite(dto.code);
    await this.admitMember(circle, user, invite.role, dto.displayName, async (manager) => {
      // The inviter's right to issue this role is re-checked at redemption,
      // under the admission lock: leaving, removal, demotion or handing over
      // ownership must end every invite they minted.
      const inviter = await manager.findOne(CircleMemberEntity, {
        where: { circleId: circle.id, memberId: invite.createdBy, leftAt: IsNull() },
      });
      if (!inviter || !canInviteRole(circle.type, inviter.role, invite.role)) {
        throw new GoneException("Invite expired");
      }
      const claimed = await manager
        .createQueryBuilder()
        .update(CircleInviteEntity)
        .set({ uses: () => `"uses" + 1` })
        .where("id = :id", { id: invite.id })
        .andWhere(`"uses" < "maxUses"`)
        .andWhere(`"revokedAt" IS NULL`)
        .andWhere(`"expiresAt" > :now`, { now: new Date() })
        .execute();
      if ((claimed.affected ?? 0) !== 1) throw new GoneException("Invite expired or used up");
    });
    return this.detail(actor, circle.id);
  }

  /**
   * The one membership-creation path shared by invite joins and approved nearby
   * requests (NF-3.25): linked-account rule, then — inside one transaction —
   * the member / circle caps, the caller's `claim` (a conditional UPDATE that
   * consumes the invite use or the request) and the member row. Returns
   * `false` when the user is already an active member (nothing is claimed).
   *
   * DB-7: on Postgres the circle row and then the joining user's row are
   * locked (`SELECT … FOR UPDATE`, always in that order) before counting, so
   * concurrent joins through different invites / nearby approvals serialize
   * and can never push a circle past `MAX_MEMBERS` or a user past the circle
   * limit. A racing double-join by the same user sees the committed member row
   * after the lock (or, without one, hits the primary key) and is reported as
   * already a member instead of a 500.
   */
  async admitMember(
    circle: CircleEntity,
    user: Extract<CircleActor, { kind: "user" }>,
    role: CircleRole,
    displayName: string | null | undefined,
    claim: (manager: EntityManager) => Promise<void>,
  ): Promise<boolean> {
    if (circle.type !== "khatm_group") requireLinkedAccount(user);

    let admitted: boolean;
    try {
      admitted = await this.dataSource.transaction(async (manager) => {
        await this.lockForAdmission(manager, circle.id, user.userId);
        const members = manager.getRepository(CircleMemberEntity);
        const existing = await members.findOne({
          where: { circleId: circle.id, memberId: user.userId },
        });
        if (existing && !existing.leftAt) return false;

        const activeCount = await members.count({
          where: { circleId: circle.id, leftAt: IsNull() },
        });
        if (activeCount >= MAX_MEMBERS[circle.type]) {
          throw new ConflictException("This circle is full");
        }
        const myCircles = await members.count({
          where: { memberId: user.userId, leftAt: IsNull() },
        });
        if (myCircles >= CIRCLE_LIMITS.maxActiveCirclesPerUser) {
          throw new ConflictException("Too many circles");
        }

        await claim(manager);
        await manager.save(
          manager.create(CircleMemberEntity, {
            circleId: circle.id,
            memberId: user.userId,
            memberKind: "user",
            role,
            displayName: displayName ?? existing?.displayName ?? null,
            shareScope: {},
            joinedAt: new Date(),
            leftAt: null,
          }),
        );
        return true;
      });
    } catch (error) {
      // Same user joining twice at once without a row lock (the transaction,
      // including the claim, rolled back): already a member, not a 500.
      if (isUniqueViolation(error)) return false;
      throw error;
    }
    if (!admitted) return false;
    // NF-3.18: a round-robin khatm deals its not-started parts to the newcomer too.
    if (circle.type === "khatm_group") await this.khatms.onMemberJoined(circle.id);
    return true;
  }

  /**
   * Serialize admissions per circle and per user (DB-7). Postgres only:
   * SQLite (tests) has no row locks and already runs one write transaction at
   * a time.
   */
  private async lockForAdmission(
    manager: EntityManager,
    circleId: string,
    userId: string,
  ): Promise<void> {
    await lockCircleRow(manager, circleId);
    await lockUserRow(manager, userId);
  }

  /** Active member count of one circle (NF-3.25 nearby preview). */
  async memberCount(circleId: string): Promise<number> {
    return (await this.memberCounts([circleId])).get(circleId) ?? 0;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async findUsableInvite(rawCode: string) {
    if (!isValidInviteCode(rawCode)) throw new NotFoundException("Invite not found");
    const invite = await this.dataSource
      .getRepository(CircleInviteEntity)
      .findOne({ where: { codeHash: hashInviteCode(rawCode) } });
    const circle = invite
      ? await this.dataSource
          .getRepository(CircleEntity)
          .findOne({ where: { id: invite.circleId, deletedAt: IsNull() } })
      : null;
    if (!invite || !circle) throw new NotFoundException("Invite not found");
    if (invite.revokedAt || invite.expiresAt.getTime() <= Date.now()) {
      throw new GoneException("Invite expired");
    }
    if (invite.uses >= invite.maxUses) throw new GoneException("Invite already used");
    return { invite, circle };
  }

  private async throttleJoin(userId: string): Promise<void> {
    await assertWithinRateLimit({
      key: `circles:join:${userId}`,
      limit: JOIN_ATTEMPTS_PER_HOUR,
      windowMs: HOUR_MS,
    });
  }

  private async memberCounts(circleIds: string[]): Promise<Map<string, number>> {
    if (!circleIds.length) return new Map();
    const rows = await this.dataSource
      .getRepository(CircleMemberEntity)
      .createQueryBuilder("m")
      .select("m.circleId", "circleId")
      .addSelect("COUNT(*)", "count")
      .where("m.circleId IN (:...ids)", { ids: circleIds })
      .andWhere("m.leftAt IS NULL")
      .groupBy("m.circleId")
      .getRawMany<{ circleId: string; count: string | number }>();
    return new Map(rows.map((row) => [row.circleId, Number(row.count)]));
  }
}

export function toSummary(
  circle: CircleEntity,
  role: CircleRole,
  actor: CircleActor,
  memberCount: number,
): CircleSummaryDto {
  return {
    id: circle.id,
    type: circle.type,
    name: circle.name ?? "",
    myRole: role,
    myMemberId: publicMemberId(
      circle.id,
      actorMemberId(actor),
      actor.kind === "child" ? "child" : "user",
    ),
    memberCount,
    masjidOsmRef: circle.settings?.masjidOsmRef ?? null,
    visibility: circle.visibility ?? "private",
    joinMode: circle.joinMode ?? "instant",
    createdAt: circle.createdAt.toISOString(),
  };
}

/** D90: only khatm groups take public settings (family / partner hold private signals). */
function assertPublicSettingsAllowed(
  type: CircleType,
  dto: Pick<CreateCircleDto, "visibility" | "joinMode">,
): void {
  if (canBePublic(type)) return;
  if ((dto.visibility && dto.visibility !== "private") || dto.joinMode) {
    throw new BadRequestException("Only khatm groups can be public");
  }
}

function toMemberDto(
  circleId: string,
  member: CircleMemberEntity,
  me: string,
  child: ChildProfileEntity | undefined,
  childDetails: boolean,
): CircleMemberDto {
  return {
    // L11: never the global users.id — an opaque per-circle id.
    memberId: publicMemberId(circleId, member.memberId, member.memberKind),
    memberKind: member.memberKind,
    role: member.role,
    displayName: member.displayName ?? null,
    joinedAt: member.joinedAt.toISOString(),
    isMe: member.memberId === me,
    paused: member.shareScope?.paused === true,
    shareFardStatus: member.shareScope?.shareFardStatus === true,
    child: child
      ? childDetails
        ? {
            nickname: child.nickname,
            birthYear: child.birthYear,
            avatar: child.avatar ?? null,
            ageBand: childAgeBand(child.birthYear),
            consentPending: child.consentTransferredAt != null,
          }
        : // Non-parent adults: existence + nickname only. Restricted fields are
          // omitted (avatar nulled, its type is already nullable) so shipped
          // builds that only read `nickname` keep working.
          { nickname: child.nickname, avatar: null }
      : null,
  };
}

function toInviteDto(invite: CircleInviteEntity): InviteDto {
  return {
    id: invite.id,
    role: invite.role,
    maxUses: invite.maxUses,
    uses: invite.uses,
    expiresAt: invite.expiresAt.toISOString(),
    createdAt: invite.createdAt.toISOString(),
  };
}

/**
 * Who may remove `target` (docs/CIRCLES.md › Removing members). `actor` must
 * already be a manager. Throws the documented 400 / 403; returns when allowed.
 * Pure, so it runs on the snapshot and again on fresh rows under the lock.
 */
export function assertMayRemoveMember(
  type: CircleType,
  actor: Pick<CircleMemberEntity, "memberId" | "role">,
  target: Pick<CircleMemberEntity, "memberId" | "memberKind" | "role">,
): void {
  if (target.role === "owner") throw new ForbiddenException("The owner can't be removed");
  if (target.memberKind === "child") {
    throw new BadRequestException("Delete the child profile instead");
  }
  if (target.memberId === actor.memberId) {
    throw new BadRequestException("Use leave to remove yourself");
  }
  // A co-parent can't remove another parent — that would take the consent
  // holder's ability to erase their child's data away from them (D34).
  if (type === "family" && isParentRole(target.role) && actor.role !== "owner") {
    throw new ForbiddenException("Only the owner can remove a parent");
  }
  // Partner circles are flat (every partner manages invites), but removing
  // someone else is the owner's call alone.
  if (type === "partner" && actor.role !== "owner") {
    throw new ForbiddenException("Only the owner can remove a member");
  }
  // Group khatm: an admin may remove ordinary members, never another admin
  // (mirrors the family parent rule).
  if (type === "khatm_group" && target.role === "admin" && actor.role !== "owner") {
    throw new ForbiddenException("Only the owner can remove an admin");
  }
}

/** Revoke every still-live invite `memberId` minted for `circleId`. */
async function revokeInvitesCreatedBy(
  manager: EntityManager,
  circleId: string,
  memberId: string,
  now: Date,
): Promise<void> {
  await manager.update(
    CircleInviteEntity,
    { circleId, createdBy: memberId, revokedAt: IsNull() },
    { revokedAt: now },
  );
}
