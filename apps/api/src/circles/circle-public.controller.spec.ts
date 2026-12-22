import { CIRCLE_LIMITS } from "@munib-tracker/shared/circles";
import { type INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService } from "../auth/auth.service";
import { AuthProvider } from "../auth/dto/auth.dto";
import { SafeExceptionFilter } from "../common/safe-exception.filter";
import { BED_TIMEOUT_MS, type CirclesTestBed, createCirclesTestBed } from "../test-support/circles";
import { CircleJoinRequestsController, PublicKhatmsController } from "./circle-public.controller";
import { CirclesController } from "./circles.controller";
import { GroupKhatmController } from "./group-khatm.controller";

/**
 * In-process HTTP spec for the D90 public khatm routes: the real
 * `CircleAuthGuard`, the production `ValidationPipe` options, UUID param pipes
 * and status codes. The rules themselves are covered in
 * `circle-public.service.spec.ts`. Loopback only (supertest).
 */

type Auth = { Authorization: string };

const NIL_UUID = "00000000-0000-4000-8000-000000000000";

describe("public khatm controllers (HTTP, D90)", () => {
  let bed: CirclesTestBed;
  let app: INestApplication;
  let owner: Auth;
  let reader: Auth;
  let guest: Auth;

  beforeAll(async () => {
    bed = await createCirclesTestBed({
      controllers: [
        CirclesController,
        GroupKhatmController,
        PublicKhatmsController,
        CircleJoinRequestsController,
      ],
    });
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

    const auth = bed.module.get(AuthService);
    const bearer = (session: { accessToken: string }): Auth => ({
      Authorization: `Bearer ${session.accessToken}`,
    });
    // The OAuth stub maps each provider to one stable linked account.
    owner = bearer(await auth.completeOAuth(AuthProvider.Google, { code: "owner" }));
    reader = bearer(await auth.completeOAuth(AuthProvider.Apple, { code: "reader" }));
    guest = bearer(await auth.createGuestSession({ deviceId: "dev_public_khatm_http_guest_01" }));
  }, BED_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const browseUrl = "/api/v1/public-khatms";
  const joinUrl = (circleId: string) => `${browseUrl}/${circleId}/join`;
  const requestsUrl = (circleId: string) => `/api/v1/circles/${circleId}/join-requests`;

  /** A public khatm group (owner) with an active khatm. */
  async function publicGroup(name: string, joinMode: "instant" | "approval"): Promise<string> {
    const created = await http()
      .post("/api/v1/circles")
      .set(owner)
      .send({ type: "khatm_group", name, visibility: "public", joinMode })
      .expect(201);
    expect(created.body).toMatchObject({ visibility: "public", joinMode });
    const id = created.body.id as string;
    await http()
      .post(`/api/v1/circles/${id}/khatms`)
      .set(owner)
      .send({ title: `${name} khatm`, intention: "For our parents" })
      .expect(201);
    return id;
  }

  it("needs a session (401) and a linked account (401) to browse or join", async () => {
    await http().get(browseUrl).expect(401);
    await http().get(browseUrl).set(guest).expect(401);
    await http().post(joinUrl(NIL_UUID)).set(guest).send({}).expect(401);
  });

  it("validates the browse query (400)", async () => {
    const tooLong = "a".repeat(CIRCLE_LIMITS.publicKhatmQueryMaxLength + 1);
    await http().get(browseUrl).query({ q: tooLong }).set(reader).expect(400);
    await http().get(browseUrl).query({ page: -1 }).set(reader).expect(400);
    await http().get(browseUrl).query({ page: "x" }).set(reader).expect(400);
    await http().get(browseUrl).query({ sort: "members" }).set(reader).expect(400);
  });

  it("validates ids and the join body (400)", async () => {
    await http().post(joinUrl("not-a-uuid")).set(reader).send({}).expect(400);
    await http().delete(joinUrl("not-a-uuid")).set(reader).expect(400);
    await http().post(joinUrl(NIL_UUID)).set(reader).send({ displayName: "" }).expect(400);
    await http()
      .post(joinUrl(NIL_UUID))
      .set(reader)
      .send({ displayName: "x".repeat(CIRCLE_LIMITS.displayNameMaxLength + 1) })
      .expect(400);
    await http().post(joinUrl(NIL_UUID)).set(reader).send({ role: "admin" }).expect(400);
    await http().get(requestsUrl("nope")).set(owner).expect(400);
    await http()
      .post(`${requestsUrl(NIL_UUID)}/nope/accept`)
      .set(owner)
      .expect(400);
  });

  it("validates visibility and join mode on create and update (400)", async () => {
    const circles = "/api/v1/circles";
    await http()
      .post(circles)
      .set(owner)
      .send({ type: "khatm_group", name: "G", visibility: "secret" })
      .expect(400);
    await http()
      .post(circles)
      .set(owner)
      .send({ type: "khatm_group", name: "G", joinMode: "invite_only" })
      .expect(400);
    const created = await http()
      .post(circles)
      .set(owner)
      .send({ type: "khatm_group", name: "Private G" })
      .expect(201);
    expect(created.body).toMatchObject({ visibility: "private", joinMode: "instant" });
    await http()
      .patch(`${circles}/${created.body.id}`)
      .set(owner)
      .send({ visibility: "hidden" })
      .expect(400);
    const updated = await http()
      .patch(`${circles}/${created.body.id}`)
      .set(owner)
      .send({ visibility: "public", joinMode: "approval" })
      .expect(200);
    expect(updated.body).toMatchObject({ visibility: "public", joinMode: "approval" });
  });

  it("answers 404 for a group that isn't public", async () => {
    await http().post(joinUrl(NIL_UUID)).set(reader).send({}).expect(404);
  });

  it("browses, searches and joins an instant group", async () => {
    const id = await publicGroup("Instant Noor", "instant");

    const found = await http().get(browseUrl).query({ q: "instant noor" }).set(reader).expect(200);
    expect(found.body.items).toEqual([
      expect.objectContaining({
        circleId: id,
        circleName: "Instant Noor",
        intention: "For our parents",
        joinMode: "instant",
        myState: "none",
      }),
    ]);
    expect(found.body.nextPage).toBeNull();

    const joined = await http().post(joinUrl(id)).set(reader).send({ displayName: "Umar" });
    expect(joined.status).toBe(200);
    expect(joined.body).toEqual({ result: "joined" });

    const after = await http().get(browseUrl).query({ q: "instant noor" }).set(reader).expect(200);
    expect(after.body.items[0]).toMatchObject({ myState: "member", memberCount: 2 });
  });

  it("asks, withdraws, asks again and is accepted in an approval group", async () => {
    const id = await publicGroup("Approval Noor", "approval");

    const asked = await http().post(joinUrl(id)).set(reader).send({ displayName: "Huda" });
    expect(asked.status).toBe(200);
    expect(asked.body).toEqual({ result: "requested" });

    // Only managers see the requests; a non-member gets the membership 404.
    await http().get(requestsUrl(id)).set(reader).expect(404);
    const waiting = await http().get(requestsUrl(id)).set(owner).expect(200);
    expect(waiting.body.items).toEqual([
      expect.objectContaining({ displayName: "Huda", id: expect.any(String) }),
    ]);
    // Never the requester's account id.
    expect(JSON.stringify(waiting.body)).not.toMatch(/requesterId/);

    await http().delete(joinUrl(id)).set(reader).expect(204);
    expect((await http().get(requestsUrl(id)).set(owner).expect(200)).body.items).toEqual([]);

    await http().post(joinUrl(id)).set(reader).send({}).expect(200);
    const [open] = (await http().get(requestsUrl(id)).set(owner).expect(200)).body.items;
    const accepted = await http()
      .post(`${requestsUrl(id)}/${open.id}/accept`)
      .set(owner);
    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({ items: [] });
    // Answered already: 404.
    await http()
      .post(`${requestsUrl(id)}/${open.id}/decline`)
      .set(owner)
      .expect(404);

    const after = await http().get(browseUrl).query({ q: "approval noor" }).set(reader).expect(200);
    expect(after.body.items[0]).toMatchObject({ myState: "member" });
  });

  it("declines a request", async () => {
    const id = await publicGroup("Decline Noor", "approval");
    await http().post(joinUrl(id)).set(reader).send({}).expect(200);
    const [open] = (await http().get(requestsUrl(id)).set(owner).expect(200)).body.items;
    const declined = await http()
      .post(`${requestsUrl(id)}/${open.id}/decline`)
      .set(owner);
    expect(declined.status).toBe(200);
    expect(declined.body).toEqual({ items: [] });
    await http()
      .post(`${requestsUrl(id)}/${NIL_UUID}/accept`)
      .set(owner)
      .expect(404);
  });
});
