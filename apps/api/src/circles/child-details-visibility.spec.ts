import { type INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuthService } from "../auth/auth.service";
import { AuthProvider } from "../auth/dto/auth.dto";
import { SafeExceptionFilter } from "../common/safe-exception.filter";
import {
  BED_TIMEOUT_MS,
  birthYearForAge,
  type CirclesTestBed,
  circleWithMembers,
  createCirclesTestBed,
  type UserActor,
} from "../test-support/circles";
import type { CircleActor } from "./circle-auth";
import { CircleChildSessionController } from "./circle-children.controller";
import { CirclesController } from "./circles.controller";
import type { CircleDetailDto, CircleMemberDto } from "./dto/circles.dto";

const CONSENT = { parentalConsent: true, consentPolicyVersion: "2026-11" } as const;
const FULL_DETAILS = ["ageBand", "avatar", "birthYear", "consentPending", "nickname"];

/**
 * API-SEC-16 (owner decision): a child's details go to its parents only — the
 * owner / `parent` roles that may edit child profiles. Other adult members of
 * the family see that the child exists and its nickname; a child session keeps
 * its own full view and never sees siblings.
 */
describe("child details in circle responses (API-SEC-16)", () => {
  let bed: CirclesTestBed;
  let owner: UserActor;
  let coParent: UserActor;
  let adult: UserActor;
  let familyId: string;
  let aliId: string;
  let saraId: string;

  beforeEach(async () => {
    bed = await createCirclesTestBed({
      controllers: [CirclesController, CircleChildSessionController],
    });
    owner = await bed.user();
    coParent = await bed.user();
    adult = await bed.user();
    const family = await circleWithMembers(bed, "family", owner, [
      { actor: coParent, role: "parent" },
      { actor: adult, role: "member" },
    ]);
    familyId = family.id;
    aliId = (
      await bed.children.create(owner, familyId, {
        nickname: "Ali",
        birthYear: birthYearForAge(9),
        ...CONSENT,
      })
    ).id;
    saraId = (
      await bed.children.create(owner, familyId, {
        nickname: "Sara",
        birthYear: birthYearForAge(5),
        ...CONSENT,
      })
    ).id;
  }, BED_TIMEOUT_MS);
  afterEach(async () => {
    await bed.close();
  });

  const childRows = (detail: { members: CircleMemberDto[] }) =>
    detail.members.filter((m) => m.memberKind === "child");
  const byNickname = (detail: { members: CircleMemberDto[] }, nickname: string) =>
    childRows(detail).find((m) => m.child?.nickname === nickname)?.child;

  async function childSession(childId: string): Promise<{ token: string; actor: CircleActor }> {
    const { linkToken } = await bed.children.createDeviceLink(owner, familyId, childId);
    const session = await bed.children.redeemDeviceLink(linkToken, "10.0.0.1");
    return { token: session.childToken, actor: await bed.actors.resolve(session.childToken, true) };
  }

  it.each([
    ["the owner", () => owner],
    ["a co-parent", () => coParent],
  ])("gives %s the full child details", async (_label, who) => {
    const detail = await bed.circles.detail(who(), familyId);

    expect(childRows(detail)).toHaveLength(2);
    expect(Object.keys(byNickname(detail, "Ali") ?? {}).sort()).toEqual(FULL_DETAILS);
    expect(byNickname(detail, "Ali")).toMatchObject({
      birthYear: birthYearForAge(9),
      ageBand: "gentle",
      consentPending: false,
    });
    expect(byNickname(detail, "Sara")).toMatchObject({ ageBand: "learning" });
  });

  it.each([["an adult member", () => adult]])(
    "shows %s only that each child exists and its nickname",
    async (_label, who) => {
      const detail = await bed.circles.detail(who(), familyId);

      const children = childRows(detail);
      expect(children).toHaveLength(2);
      for (const row of children) {
        expect(row.child).toEqual({ nickname: expect.any(String), avatar: null });
      }
      expect(JSON.stringify(detail)).not.toMatch(/birthYear|ageBand|consentPending/);
    },
  );

  it("returns the restricted view from every route that answers with circle detail", async () => {
    // Join (POST /circles/join) and membership edits answer with the detail too.
    const newcomer = await bed.user();
    const invite = await bed.circles.createInvite(owner, familyId, { role: "member" });
    const joined = await bed.circles.join(newcomer, { code: invite.code });
    const updated = await bed.circles.updateMyMembership(adult, familyId, {
      shareFardStatus: true,
    });

    for (const detail of [joined, updated] as CircleDetailDto[]) {
      expect(childRows(detail).map((row) => row.child)).toEqual([
        { nickname: expect.any(String), avatar: null },
        { nickname: expect.any(String), avatar: null },
      ]);
    }
  });

  it("keeps a child session's full view of itself and hides siblings", async () => {
    const { actor } = await childSession(aliId);

    const detail = await bed.circles.detail(actor, familyId);

    expect(childRows(detail)).toHaveLength(1);
    expect(byNickname(detail, "Ali")).toMatchObject({
      birthYear: birthYearForAge(9),
      ageBand: "gentle",
    });
    expect(byNickname(detail, "Sara")).toBeUndefined();
  });

  describe("GET /circles/:circleId (HTTP)", () => {
    let app: INestApplication;

    beforeEach(async () => {
      app = bed.module.createNestApplication();
      app.setGlobalPrefix("api/v1");
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
          transformOptions: { enableImplicitConversion: true },
        }),
      );
      app.useGlobalFilters(new SafeExceptionFilter());
      await app.init();
    });
    afterEach(async () => {
      await app.close();
    });

    /** A real JWT session (OAuth stub) that joined the family with `role`. */
    async function joinedSession(provider: AuthProvider, role: "parent" | "member") {
      const auth = bed.module.get(AuthService);
      const session = await auth.completeOAuth(provider, { code: `${provider}-${role}` });
      const invite = await bed.circles.createInvite(owner, familyId, { role });
      await bed.circles.join(
        { kind: "user", userId: session.userId, accountType: "user" },
        { code: invite.code },
      );
      return `Bearer ${session.accessToken}`;
    }

    const getDetail = async (authorization: string) =>
      (
        await request(app.getHttpServer())
          .get(`/api/v1/circles/${familyId}`)
          .set("Authorization", authorization)
          .expect(200)
      ).body as CircleDetailDto;

    it("serves a parent the full child details", async () => {
      const detail = await getDetail(await joinedSession(AuthProvider.Google, "parent"));

      expect(Object.keys(byNickname(detail, "Sara") ?? {}).sort()).toEqual(FULL_DETAILS);
    });

    it("serves a non-parent adult the nickname only", async () => {
      const detail = await getDetail(await joinedSession(AuthProvider.Apple, "member"));

      expect(childRows(detail).map((row) => row.child)).toEqual([
        { nickname: expect.any(String), avatar: null },
        { nickname: expect.any(String), avatar: null },
      ]);
    });

    it("keeps the child session on its own profile route, unchanged", async () => {
      const { token } = await childSession(aliId);
      const server = app.getHttpServer();

      // Circle detail is not a child-session route (403, as before)…
      await request(server)
        .get(`/api/v1/circles/${familyId}`)
        .set("Authorization", `Bearer ${token}`)
        .expect(403);
      // …the child's own view stays complete.
      const me = await request(server)
        .get("/api/v1/circle-child/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(me.body).toMatchObject({
        id: aliId,
        nickname: "Ali",
        birthYear: birthYearForAge(9),
        ageBand: "gentle",
      });
      expect(saraId).toBeTruthy();
    });
  });
});
