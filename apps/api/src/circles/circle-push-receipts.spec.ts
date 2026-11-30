import type { ExpoPushReceipt, VisiblePushSender } from "@munib-tracker/surface-push-delivery";
import { Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PushTokenEntity } from "../database/entities";
import {
  BED_TIMEOUT_MS,
  type CirclesTestBed,
  circleWithMembers,
  createCirclesTestBed,
  memberIdIn,
} from "../test-support/circles";
import { CirclePushService } from "./circle-push.service";

const MINUTE = 60_000;

/**
 * JOB-6: `DeviceNotRegistered` usually arrives in the Expo *receipt*, not the
 * ticket. Circle / digest pushes record each token's ticket; the surface cron
 * checks receipts and prunes dead tokens.
 */
describe("circle push Expo receipts (JOB-6)", () => {
  let bed: CirclesTestBed | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    await bed?.close();
    bed = undefined;
  });

  /** Expo sender double that hands out `ticket-<n>` ids in send order. */
  function ticketingSender(): VisiblePushSender {
    let seq = 0;
    return {
      channel: "expo",
      sendMany: async (items) =>
        items.map(() => {
          seq += 1;
          return { ok: true as const, ticketId: `ticket-${seq}` };
        }),
    };
  }

  async function partnerWithTokens(tokens: string[]) {
    bed = await createCirclesTestBed({ pushSenders: { expo: ticketingSender() } });
    const owner = await bed.user();
    const friend = await bed.user();
    const partner = await circleWithMembers(bed, "partner", owner, [{ actor: friend }]);
    const repo = bed.dataSource.getRepository(PushTokenEntity);
    for (const token of tokens) {
      await repo.save({ userId: friend.userId, token, platform: "expo", locale: null });
    }
    await bed.signals.nudge(owner, partner.id, {
      toMemberId: memberIdIn(partner.id, friend),
      kind: "dua",
    });
    return { repo, friend, bed };
  }

  const withReceipts = (current: CirclesTestBed, receipts: Record<string, ExpoPushReceipt>) => {
    const fetchReceipts = vi.fn(async (_ids: string[]) => new Map(Object.entries(receipts)));
    const service = new CirclePushService(
      current.dataSource,
      { expo: ticketingSender() },
      fetchReceipts,
    );
    return { service, fetchReceipts };
  };

  it(
    "records the ticket per token, then prunes tokens reported DeviceNotRegistered",
    async () => {
      const {
        repo,
        friend,
        bed: current,
      } = await partnerWithTokens(["ExponentPushToken[dead]", "ExponentPushToken[alive]"]);
      const rows = await repo.find({ where: { userId: friend.userId }, order: { id: "ASC" } });
      expect(rows.map((row) => row.expoTicketId).sort()).toEqual(["ticket-1", "ticket-2"]);
      const dead = rows.find((row) => row.token === "ExponentPushToken[dead]");
      const alive = rows.find((row) => row.token === "ExponentPushToken[alive]");
      const { service, fetchReceipts } = withReceipts(current, {
        [dead?.expoTicketId as string]: {
          status: "error",
          details: { error: "DeviceNotRegistered" },
        },
        [alive?.expoTicketId as string]: { status: "ok" },
      });

      await expect(service.checkReceipts(new Date(Date.now() + 20 * MINUTE))).resolves.toEqual({
        checked: 2,
        pruned: 1,
      });

      expect(fetchReceipts).toHaveBeenCalledOnce();
      const left = await repo.find({ where: { userId: friend.userId } });
      expect(left).toMatchObject([
        { token: "ExponentPushToken[alive]", expoTicketId: null, expoTicketAt: null },
      ]);
    },
    BED_TIMEOUT_MS,
  );

  it(
    "waits for young tickets and missing receipts, and drops tickets past retention",
    async () => {
      const { repo, friend, bed: current } = await partnerWithTokens(["ExponentPushToken[t]"]);
      const { service, fetchReceipts } = withReceipts(current, {});

      // Too young: no fetch at all.
      await expect(service.checkReceipts(new Date())).resolves.toEqual({ checked: 0, pruned: 0 });
      expect(fetchReceipts).not.toHaveBeenCalled();

      // Due, but Expo has no receipt yet: the ticket stays for the next tick.
      await service.checkReceipts(new Date(Date.now() + 20 * MINUTE));
      expect(fetchReceipts).toHaveBeenCalledOnce();
      expect((await repo.findOneByOrFail({ userId: friend.userId })).expoTicketId).toBe("ticket-1");

      // Past Expo's ~24 h receipt retention: dropped unchecked, token kept.
      await service.checkReceipts(new Date(Date.now() + 25 * 60 * MINUTE));
      expect(fetchReceipts).toHaveBeenCalledOnce();
      expect(await repo.findOneByOrFail({ userId: friend.userId })).toMatchObject({
        token: "ExponentPushToken[t]",
        expoTicketId: null,
      });
    },
    BED_TIMEOUT_MS,
  );

  it(
    "never acts on a ticket the row no longer carries (re-registered token)",
    async () => {
      const { repo, friend, bed: current } = await partnerWithTokens(["ExponentPushToken[old]"]);
      const row = await repo.findOneByOrFail({ userId: friend.userId });
      // While the receipts are fetched, the device re-registers a new token on
      // the same row (which clears / replaces the ticket).
      const service = new CirclePushService(current.dataSource, {}, async () => {
        await repo.update(
          { id: row.id },
          { token: "ExponentPushToken[new]", expoTicketId: "ticket-new" },
        );
        return new Map<string, ExpoPushReceipt>([
          ["ticket-1", { status: "error", details: { error: "DeviceNotRegistered" } }],
        ]);
      });

      await expect(service.checkReceipts(new Date(Date.now() + 20 * MINUTE))).resolves.toEqual({
        checked: 1,
        pruned: 0,
      });

      expect(await repo.findOneByOrFail({ id: row.id })).toMatchObject({
        token: "ExponentPushToken[new]",
        expoTicketId: "ticket-new",
      });
    },
    BED_TIMEOUT_MS,
  );

  it(
    "never throws into the cron tick and logs the failure by class only",
    async () => {
      const { bed: current } = await partnerWithTokens(["ExponentPushToken[t]"]);
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const service = new CirclePushService(current.dataSource, {}, async () => {
        throw new TypeError("ExponentPushToken[t] unreachable");
      });

      await expect(service.checkReceipts(new Date(Date.now() + 20 * MINUTE))).resolves.toEqual({
        checked: 0,
        pruned: 0,
      });
      expect(warn.mock.calls.map(([line]) => line)).toEqual([
        "circle push receipt check failed: TypeError",
      ]);
    },
    BED_TIMEOUT_MS,
  );
});
