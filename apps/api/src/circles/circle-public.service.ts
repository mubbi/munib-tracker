import { randomUUID } from "node:crypto";
import { CIRCLE_LIMITS } from "@munib-tracker/shared/circles";
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, type EntityManager, In, IsNull } from "typeorm";
import { assertWithinRateLimit } from "../common/durable-rate-limit";
import {
  CircleEntity,
  CircleJoinRequestEntity,
  CircleMemberEntity,
  GroupKhatmEntity,
  KhatmPartEntity,
} from "../database/entities";
import { isUniqueViolation } from "../database/unique-violation";
import {
  CircleAccessService,
  requireLinkedAccount,
  requireUserActor,
} from "./circle-access.service";
import type { CircleActor } from "./circle-auth";
import { CirclesService, MAX_MEMBERS } from "./circles.service";
import type {
  JoinRequestDto,
  JoinRequestListDto,
  PublicJoinDto,
  PublicJoinResultDto,
  PublicJoinState,
  PublicKhatmDto,
  PublicKhatmListDto,
  PublicKhatmQueryDto,
} from "./dto/circles.dto";

const HOUR_MS = 3_600_000;
/** Browse pages per account per hour (search-as-you-type is debounced client-side). */
const BROWSE_PER_HOUR = 240;
/** Join / "Ask to join" attempts per account per hour. */
const JOIN_PER_HOUR = 30;

type UserActor = Extract<CircleActor, { kind: "user" }>;

/** LIKE pattern for user text: `%`, `_` and `\` match literally. */
function likePattern(text: string): string {
  return `%${text.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Public group khatms (D90): browse, join (instant or by request) and the
 * manager's request inbox. Only linked accounts take part — guest sessions are
 * free to mint, so a "public" list open to guests would be open to anyone.
 * Every admission still goes through {@link CirclesService.admitMember} (caps,
 * locks, round-robin re-deal).
 */
@Injectable()
export class CirclePublicService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly access: CircleAccessService,
    private readonly circles: CirclesService,
  ) {}

  async browse(actor: CircleActor, query: PublicKhatmQueryDto): Promise<PublicKhatmListDto> {
    const user = this.requireAccount(actor);
    await assertWithinRateLimit({
      key: `circles:public-browse:${user.userId}`,
      limit: BROWSE_PER_HOUR,
      windowMs: HOUR_MS,
    });
    const page = query.page ?? 0;
    const size = CIRCLE_LIMITS.publicKhatmPageSize;
    const builder = this.dataSource
      .getRepository(CircleEntity)
      .createQueryBuilder("c")
      .innerJoinAndMapOne(
        "c.activeKhatm",
        GroupKhatmEntity,
        "k",
        `k."circleId" = c.id AND k.status = 'active'`,
      )
      .where(`c.visibility = 'public'`)
      .andWhere(`c.type = 'khatm_group'`)
      .andWhere(`c."deletedAt" IS NULL`);
    const q = query.q?.trim();
    if (q) {
      builder.andWhere(
        `(LOWER(c.name) LIKE :q ESCAPE '\\' OR LOWER(k.title) LIKE :q ESCAPE '\\')`,
        { q: likePattern(q) },
      );
    }
    const rows = (await builder
      .orderBy("k.createdAt", "DESC")
      .addOrderBy("c.id", "ASC")
      // At most one active khatm per circle, so a plain OFFSET / LIMIT is exact.
      .offset(page * size)
      // One extra row says whether there is a next page.
      .limit(size + 1)
      .getMany()) as (CircleEntity & { activeKhatm: GroupKhatmEntity })[];
    const visible = rows.slice(0, size);
    const circleIds = visible.map((c) => c.id);
    const [members, done, mine, requested] = await Promise.all([
      this.countBy(CircleMemberEntity, "circleId", circleIds, `x."leftAt" IS NULL`),
      this.countBy(
        KhatmPartEntity,
        "khatmId",
        visible.map((c) => c.activeKhatm.id),
        `x.status = 'done'`,
      ),
      this.idsWhere(CircleMemberEntity, circleIds, { memberId: user.userId, leftAt: IsNull() }),
      this.idsWhere(CircleJoinRequestEntity, circleIds, {
        requesterId: user.userId,
        status: "pending",
      }),
    ]);
    return {
      items: visible.map((circle) => {
        const khatm = circle.activeKhatm;
        const memberCount = members.get(circle.id) ?? 0;
        const myState: PublicJoinState = mine.has(circle.id)
          ? "member"
          : requested.has(circle.id)
            ? "requested"
            : "none";
        return {
          circleId: circle.id,
          circleName: circle.name ?? "",
          memberCount,
          full: memberCount >= MAX_MEMBERS.khatm_group,
          joinMode: circle.joinMode,
          masjidOsmRef: circle.settings?.masjidOsmRef ?? null,
          myState,
          khatmId: khatm.id,
          title: khatm.title,
          intention: khatm.intention ?? null,
          unit: khatm.unit,
          partCount: khatm.partCount,
          doneCount: done.get(khatm.id) ?? 0,
          deadline: khatm.deadline ?? null,
          round: khatm.round,
        } satisfies PublicKhatmDto;
      }),
      nextPage: rows.length > size ? page + 1 : null,
    };
  }

  /** Join straight away (instant mode) or leave a request for the managers (approval mode). */
  async join(
    actor: CircleActor,
    circleId: string,
    dto: PublicJoinDto,
  ): Promise<PublicJoinResultDto> {
    const user = this.requireAccount(actor);
    await assertWithinRateLimit({
      key: `circles:public-join:${user.userId}`,
      limit: JOIN_PER_HOUR,
      windowMs: HOUR_MS,
    });
    const circle = await this.findPublicCircle(circleId);
    if (await this.isActiveMember(circleId, user.userId)) return { result: "joined" };

    if (circle.joinMode === "instant") {
      await this.circles.admitMember(circle, user, "member", dto.displayName, (manager) =>
        // Re-checked under the admission lock: the owner may have closed the door.
        this.assertStillOpen(manager, circleId, "instant"),
      );
      return { result: "joined" };
    }
    await this.createRequest(user, circle, dto.displayName ?? null);
    return { result: "requested" };
  }

  /** Withdraw my open request (no-op when there is none). */
  async cancelRequest(actor: CircleActor, circleId: string): Promise<void> {
    const user = this.requireAccount(actor);
    await this.dataSource
      .getRepository(CircleJoinRequestEntity)
      .update(
        { circleId, requesterId: user.userId, status: "pending" },
        { status: "cancelled", decidedAt: new Date() },
      );
  }

  async listRequests(actor: CircleActor, circleId: string): Promise<JoinRequestListDto> {
    await this.access.requireManager(requireUserActor(actor), circleId);
    const rows = await this.dataSource.getRepository(CircleJoinRequestEntity).find({
      where: { circleId, status: "pending" },
      order: { createdAt: "ASC" },
    });
    return { items: rows.map(toRequestDto) };
  }

  /**
   * Accept (→ member, through `admitMember`) or decline one open request. A
   * request already answered (another manager, or withdrawn) is a 404.
   */
  async decide(
    actor: CircleActor,
    circleId: string,
    requestId: string,
    accept: boolean,
  ): Promise<JoinRequestListDto> {
    const { circle } = await this.access.requireManager(requireUserActor(actor), circleId);
    const requests = this.dataSource.getRepository(CircleJoinRequestEntity);
    const request = await requests.findOne({
      where: { id: requestId, circleId, status: "pending" },
    });
    if (!request) throw new NotFoundException("Request not found");

    if (!accept) {
      await this.claimRequest(this.dataSource.manager, request.id, "declined");
      return this.listRequests(actor, circleId);
    }
    // The requester asked as a linked account (checked at request time).
    const requester: UserActor = { kind: "user", userId: request.requesterId, accountType: "user" };
    const admitted = await this.circles.admitMember(
      circle,
      requester,
      "member",
      request.displayName,
      (manager) => this.claimRequest(manager, request.id, "accepted"),
    );
    // Already a member some other way (an invite): the request is settled all the same.
    if (!admitted) await this.claimRequest(this.dataSource.manager, request.id, "accepted");
    return this.listRequests(actor, circleId);
  }

  // -------------------------------------------------------------------------

  private requireAccount(actor: CircleActor): UserActor {
    const user = requireUserActor(actor);
    requireLinkedAccount(user);
    return user;
  }

  /** A live public khatm group; anything else is "not found" (never reveals private groups). */
  private async findPublicCircle(circleId: string): Promise<CircleEntity> {
    const circle = await this.dataSource.getRepository(CircleEntity).findOne({
      where: { id: circleId, type: "khatm_group", visibility: "public", deletedAt: IsNull() },
    });
    if (!circle) throw new NotFoundException("Group not found");
    return circle;
  }

  private async isActiveMember(circleId: string, userId: string): Promise<boolean> {
    const count = await this.dataSource
      .getRepository(CircleMemberEntity)
      .count({ where: { circleId, memberId: userId, leftAt: IsNull() } });
    return count > 0;
  }

  private async assertStillOpen(
    manager: EntityManager,
    circleId: string,
    joinMode: CircleEntity["joinMode"],
  ): Promise<void> {
    const open = await manager.count(CircleEntity, {
      where: { id: circleId, visibility: "public", joinMode, deletedAt: IsNull() },
    });
    if (!open) throw new NotFoundException("Group not found");
  }

  private async createRequest(
    user: UserActor,
    circle: CircleEntity,
    displayName: string | null,
  ): Promise<void> {
    const requests = this.dataSource.getRepository(CircleJoinRequestEntity);
    const existing = await requests.count({
      where: { circleId: circle.id, requesterId: user.userId, status: "pending" },
    });
    if (existing) return;
    const [mine, waiting] = await Promise.all([
      requests.count({ where: { requesterId: user.userId, status: "pending" } }),
      requests.count({ where: { circleId: circle.id, status: "pending" } }),
    ]);
    if (mine >= CIRCLE_LIMITS.maxPendingJoinRequestsPerUser) {
      throw new ConflictException("Too many open join requests");
    }
    if (waiting >= CIRCLE_LIMITS.maxPendingJoinRequestsPerCircle) {
      throw new ConflictException("This group has too many requests waiting");
    }
    try {
      await requests.insert({
        id: randomUUID(),
        circleId: circle.id,
        requesterId: user.userId,
        displayName,
        status: "pending",
      });
    } catch (error) {
      // A double tap racing itself: the partial unique index kept one request.
      if (!isUniqueViolation(error)) throw error;
    }
  }

  /** Conditional `pending` → answered; 404 when someone else answered first. */
  private async claimRequest(
    manager: EntityManager,
    requestId: string,
    status: "accepted" | "declined",
  ): Promise<void> {
    const result = await manager.update(
      CircleJoinRequestEntity,
      { id: requestId, status: "pending" },
      { status, decidedAt: new Date() },
    );
    if ((result.affected ?? 0) !== 1) throw new NotFoundException("Request not found");
  }

  /** `COUNT(*)` per `key` value among `ids`, filtered by a fixed SQL `condition` on alias `x`. */
  private async countBy<E extends object>(
    entity: new () => E,
    key: "circleId" | "khatmId",
    ids: string[],
    condition: string,
  ): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const rows = await this.dataSource
      .getRepository(entity)
      .createQueryBuilder("x")
      .select(`x."${key}"`, "id")
      .addSelect("COUNT(*)", "count")
      .where(`x."${key}" IN (:...ids)`, { ids })
      .andWhere(condition)
      .groupBy(`x."${key}"`)
      .getRawMany<{ id: string; count: string | number }>();
    return new Map(rows.map((row) => [row.id, Number(row.count)]));
  }

  private async idsWhere<E extends { circleId: string }>(
    entity: new () => E,
    circleIds: string[],
    where: Record<string, unknown>,
  ): Promise<Set<string>> {
    if (!circleIds.length) return new Set();
    const rows = await this.dataSource.getRepository(entity).find({
      where: { ...where, circleId: In(circleIds) } as never,
      select: { circleId: true } as never,
    });
    return new Set(rows.map((row) => row.circleId));
  }
}

function toRequestDto(request: CircleJoinRequestEntity): JoinRequestDto {
  return {
    id: request.id,
    displayName: request.displayName ?? null,
    createdAt: request.createdAt.toISOString(),
  };
}
