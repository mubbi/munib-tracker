import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, QueryFailedError } from "typeorm";
import { describe, expect, it, vi } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { AuthService, hashDeviceId } from "../auth/auth.service";
import { AuthProvider } from "../auth/dto/auth.dto";
import { resetMemoryRateLimits } from "../common/durable-rate-limit";
import { InAppNotificationEntity, PushTokenEntity } from "../database/entities";
import { buildMockAuthService } from "../test-support/auth";
import { overrideConfig, type TestEnv } from "../test-support/push";
import { asRepository, buildMockRepository } from "../test-support/repositories";
import {
  MAX_PUSH_TOKENS_PER_USER,
  NotificationsService,
  PUSH_TOKEN_REGISTRATIONS_PER_HOUR,
} from "./notifications.service";

const READ_AT = new Date("2026-01-01T00:00:00Z");
const WEB_TOKEN = JSON.stringify({
  endpoint: "https://fcm.googleapis.com/fcm/send/endpoint",
  expirationTime: null,
  keys: { p256dh: "p256", auth: "auth" },
});
const CLICKED_AT = new Date("2026-01-02T00:00:00Z");

async function setup() {
  // Each case signs in again; keep the per-IP OAuth limiter from tripping.
  resetMemoryRateLimits();
  const module = await createAuthTestingModule([NotificationsService]);
  const authService = module.get(AuthService);
  const dataSource = module.get(DataSource);
  await dataSource.query(`
    CREATE TABLE IF NOT EXISTS admin_broadcasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opened_count INTEGER NOT NULL DEFAULT 0,
      clicked_count INTEGER NOT NULL DEFAULT 0
    )
  `);
  const { accessToken, userId } = await authService.completeOAuth(AuthProvider.Google, {
    code: "c",
  });
  const notifications = dataSource.getRepository(InAppNotificationEntity);

  const seedNotification = (overrides: Partial<InAppNotificationEntity> = {}) =>
    notifications.save(
      notifications.create({
        userId,
        kind: "admin_announcement",
        title: "T",
        body: "B",
        ...overrides,
      }),
    );
  const seedBroadcast = async (): Promise<number> => {
    await dataSource.query(
      "INSERT INTO admin_broadcasts (opened_count, clicked_count) VALUES (0, 0)",
    );
    const [row] = (await dataSource.query("SELECT MAX(id) AS id FROM admin_broadcasts")) as Array<{
      id: number;
    }>;
    return row?.id ?? 0;
  };
  const readBroadcastCounts = async (id: number) =>
    (
      (await dataSource.query(
        "SELECT opened_count, clicked_count FROM admin_broadcasts WHERE id = ?",
        [id],
      )) as Array<{ opened_count: number; clicked_count: number }>
    )[0];

  return {
    service: module.get(NotificationsService),
    authService,
    dataSource,
    config: module.get(ConfigService),
    accessToken,
    userId,
    notifications,
    pushTokens: dataSource.getRepository(PushTokenEntity),
    seedNotification,
    seedBroadcast,
    readBroadcastCounts,
  };
}

describe("NotificationsService", () => {
  describe("getVapidPublicKey", () => {
    it.each<[string, TestEnv, string | null]>([
      ["a trimmed key", { VAPID_PUBLIC_KEY: "  vapid-key  " }, "vapid-key"],
      ["null for a blank key", { VAPID_PUBLIC_KEY: "   " }, null],
      ["null when unset", { VAPID_PUBLIC_KEY: undefined }, null],
    ])("returns %s", async (_label, env, expected) => {
      const { service, config } = await setup();
      overrideConfig(config, env);
      expect(service.getVapidPublicKey()).toEqual({ publicKey: expected });
    });
  });

  describe("authentication", () => {
    it.each<[string, (service: NotificationsService) => Promise<unknown>]>([
      ["upsertPushToken", (s) => s.upsertPushToken("", { token: "t", platform: "web" })],
      ["unreadCount", (s) => s.unreadCount("")],
    ])("%s requires a bearer token", async (_method, call) => {
      const { service } = await setup();
      await expect(call(service)).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it("blocks guest accounts from the in-app inbox", async () => {
      const { service, authService } = await setup();
      const guest = await authService.createGuestSession({});

      const rejection = service.listInApp(guest.accessToken);
      await expect(rejection).rejects.toBeInstanceOf(ForbiddenException);
      await expect(rejection).rejects.toThrow("In-app notifications require a linked account");
    });
  });

  describe("upsertPushToken", () => {
    it("creates a token row with nullable metadata", async () => {
      const { service, accessToken } = await setup();

      const created = await service.upsertPushToken(accessToken, {
        token: WEB_TOKEN,
        deviceId: "   ",
        platform: "web",
      });

      expect(created).toMatchObject({
        token: WEB_TOKEN,
        platform: "web",
        deviceId: null,
        locale: null,
        clientPlatform: null,
        updatedAt: expect.any(String),
      });
    });

    it.each([
      ["a bare URL", "https://fcm.googleapis.com/fcm/send/endpoint"],
      [
        "an internal endpoint (SSRF)",
        JSON.stringify({
          endpoint: "https://169.254.169.254/latest/meta-data",
          keys: { p256dh: "p256", auth: "auth" },
        }),
      ],
      [
        "an unknown push host",
        JSON.stringify({
          endpoint: "https://attacker.example/collect",
          keys: { p256dh: "p256", auth: "auth" },
        }),
      ],
    ])("rejects a web token that is %s", async (_label, token) => {
      const { service, accessToken, pushTokens } = await setup();

      await expect(
        service.upsertPushToken(accessToken, { token, platform: "web" }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await pushTokens.count()).toBe(0);
    });

    it("refreshes an existing row matched by token", async () => {
      const { service, accessToken } = await setup();
      const dto = { token: WEB_TOKEN, platform: "web" as const };
      const created = await service.upsertPushToken(accessToken, dto);

      const refreshed = await service.upsertPushToken(accessToken, {
        ...dto,
        locale: "ur",
        clientPlatform: "web",
      });

      expect(refreshed).toMatchObject({ id: created.id, locale: "ur", clientPlatform: "web" });
    });

    it("rotates the token stored for an existing device id", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const first = await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[old]",
        deviceId: " device-1 ",
        platform: "expo",
      });

      const rotated = await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[new]",
        deviceId: "device-1",
        platform: "expo",
      });

      expect(rotated).toMatchObject({
        id: first.id,
        token: "ExponentPushToken[new]",
        deviceId: "device-1",
      });
      expect(await pushTokens.count()).toBe(1);
    });

    it("moves a device token to the account that registered it last", async () => {
      const { service, authService, accessToken, pushTokens } = await setup();
      const guest = await authService.createGuestSession({});
      const dto = {
        token: "ExponentPushToken[shared]",
        deviceId: "device-a",
        platform: "expo" as const,
      };
      await service.upsertPushToken(accessToken, dto);

      await service.upsertPushToken(guest.accessToken, dto);

      expect(await pushTokens.find({ where: { token: dto.token } })).toMatchObject([
        { userId: guest.userId },
      ]);
    });
  });

  describe("upsertPushToken hardening (API-SEC-4 / DB-4)", () => {
    it.each(["native-device-token", "ExponentPushToken[]", "ExponentPushToken[a b]"])(
      "rejects a malformed Expo token %j",
      async (token) => {
        const { service, accessToken, pushTokens } = await setup();
        const rejection = service.upsertPushToken(accessToken, { token, platform: "expo" });
        await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
        await expect(rejection).rejects.toThrow("A valid Expo push token is required");
        expect(await pushTokens.count()).toBe(0);
      },
    );

    it("stores the trimmed Expo token", async () => {
      const { service, accessToken, pushTokens } = await setup();

      await service.upsertPushToken(accessToken, {
        token: "  ExponentPushToken[trim]  ",
        platform: "expo",
      });

      expect(await pushTokens.find()).toMatchObject([{ token: "ExponentPushToken[trim]" }]);
    });

    it("rate-limits registrations per account", async () => {
      const { service, accessToken } = await setup();
      const dto = { token: "ExponentPushToken[rl]", platform: "expo" as const };
      for (let i = 0; i < PUSH_TOKEN_REGISTRATIONS_PER_HOUR; i += 1) {
        await service.upsertPushToken(accessToken, dto);
      }

      const rejection = service.upsertPushToken(accessToken, dto);
      await expect(rejection).rejects.toBeInstanceOf(HttpException);
      await expect(rejection).rejects.toMatchObject({ status: 429 });
    });

    it("caps tokens per account by replacing the least recently registered", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const total = MAX_PUSH_TOKENS_PER_USER + 2;
      for (let i = 0; i < total; i += 1) {
        await service.upsertPushToken(accessToken, {
          token: `ExponentPushToken[device_${i}]`,
          deviceId: `device-${i}`,
          platform: "expo",
        });
      }

      const rows = await pushTokens.find({ order: { id: "ASC" } });
      expect(rows).toHaveLength(MAX_PUSH_TOKENS_PER_USER);
      expect(rows.map((row) => row.token)).not.toContain("ExponentPushToken[device_0]");
      expect(rows.map((row) => row.token)).not.toContain("ExponentPushToken[device_1]");
      expect(rows.at(-1)?.token).toBe(`ExponentPushToken[device_${total - 1}]`);
    });

    it("keeps one row when the same token arrives under a new device id", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const token = "ExponentPushToken[same]";
      await service.upsertPushToken(accessToken, { token, deviceId: "a", platform: "expo" });

      await service.upsertPushToken(accessToken, { token, deviceId: "b", platform: "expo" });

      expect(await pushTokens.find()).toMatchObject([{ token, deviceId: hashDeviceId("b") }]);
    });

    it("survives two concurrent registrations of the same token (unique index)", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const dto = { token: "ExponentPushToken[race]", platform: "expo" as const };

      await expect(
        Promise.all([
          service.upsertPushToken(accessToken, dto),
          service.upsertPushToken(accessToken, dto),
        ]),
      ).resolves.toHaveLength(2);

      expect(await pushTokens.count({ where: { token: dto.token } })).toBe(1);
    });

    it("retries once after a unique-index race and returns the surviving row", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const raced = new QueryFailedError(
        "INSERT",
        [],
        Object.assign(new Error("UNIQUE constraint failed: push_tokens.token"), {
          code: "SQLITE_CONSTRAINT_UNIQUE",
        }),
      );
      const save = vi.spyOn(pushTokens, "save").mockRejectedValueOnce(raced);
      const token = "ExponentPushToken[retry]";

      const response = await service.upsertPushToken(accessToken, { token, platform: "expo" });

      expect(save).toHaveBeenCalledTimes(2);
      expect(response).toMatchObject({ token, platform: "expo" });
      expect(await pushTokens.count({ where: { token } })).toBe(1);
    });

    it("propagates any other database error without retrying", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const broken = new QueryFailedError(
        "INSERT",
        [],
        Object.assign(new Error("FOREIGN KEY constraint failed"), {
          code: "SQLITE_CONSTRAINT_FOREIGNKEY",
        }),
      );
      const save = vi.spyOn(pushTokens, "save").mockRejectedValueOnce(broken);
      const token = "ExponentPushToken[fk]";

      await expect(service.upsertPushToken(accessToken, { token, platform: "expo" })).rejects.toBe(
        broken,
      );
      expect(save).toHaveBeenCalledOnce();
      expect(await pushTokens.count({ where: { token } })).toBe(0);
    });

    it("clears a pending Expo receipt when the device rotates its token", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const first = await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[old]",
        deviceId: "device-1",
        platform: "expo",
      });
      await pushTokens.update(
        { id: first.id },
        { expoTicketId: "ticket-old", expoTicketAt: new Date() },
      );

      await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[new]",
        deviceId: "device-1",
        platform: "expo",
      });

      expect(await pushTokens.findOneByOrFail({ id: first.id })).toMatchObject({
        token: "ExponentPushToken[new]",
        expoTicketId: null,
        expoTicketAt: null,
      });
    });
  });

  describe("device time zone (local-time broadcasts)", () => {
    const dto = {
      token: "ExponentPushToken[tz]",
      deviceId: "device-tz",
      platform: "expo" as const,
    };

    it("stores the canonical IANA zone and returns it", async () => {
      const { service, accessToken, pushTokens } = await setup();

      const created = await service.upsertPushToken(accessToken, {
        ...dto,
        timeZone: "asia/karachi",
      });

      expect(created.timeZone).toBe("Asia/Karachi");
      expect((await pushTokens.findOneByOrFail({ id: created.id })).timeZone).toBe("Asia/Karachi");
    });

    it.each([
      ["garbage", "Mars/Olympus_Mons"],
      ["a non-string", 42 as unknown as string],
      ["nothing (old builds)", undefined],
    ])("registers with a null zone for %s", async (_label, timeZone) => {
      const { service, accessToken, pushTokens } = await setup();

      const created = await service.upsertPushToken(accessToken, { ...dto, timeZone });

      expect(created.timeZone).toBeNull();
      expect((await pushTokens.findOneByOrFail({ id: created.id })).timeZone).toBeNull();
    });

    it("replaces the zone when the device re-registers after moving", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const first = await service.upsertPushToken(accessToken, {
        ...dto,
        timeZone: "Asia/Karachi",
      });

      const moved = await service.upsertPushToken(accessToken, {
        ...dto,
        timeZone: "Europe/London",
      });

      expect(moved.id).toBe(first.id);
      expect(await pushTokens.find()).toMatchObject([{ timeZone: "Europe/London" }]);
    });
  });

  describe("device id at rest (API-SEC-10)", () => {
    it("stores only the SHA-256 of the device id and echoes the plain id back", async () => {
      const { service, accessToken, pushTokens } = await setup();

      const created = await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[hashed]",
        deviceId: " device-secret ",
        platform: "expo",
      });

      expect(created.deviceId).toBe("device-secret");
      const [row] = await pushTokens.find();
      expect(row?.deviceId).toBe(hashDeviceId("device-secret"));
      expect(JSON.stringify(row)).not.toContain("device-secret");
    });

    it("matches on the hash only — never on the raw device id", async () => {
      const { service, accessToken, userId, pushTokens } = await setup();
      // A plaintext value can't exist after migration 1720000017000; if one did,
      // it must not be matched (no plaintext comparison path).
      const raw = await pushTokens.save({
        userId,
        token: "ExponentPushToken[raw]",
        deviceId: "device-legacy",
        platform: "expo",
      });

      const created = await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[rotated]",
        deviceId: "device-legacy",
        platform: "expo",
      });

      expect(created.id).not.toBe(raw.id);
      expect(await pushTokens.findOneByOrFail({ id: created.id })).toMatchObject({
        deviceId: hashDeviceId("device-legacy"),
      });
      expect(await pushTokens.findOneByOrFail({ id: raw.id })).toMatchObject({
        token: "ExponentPushToken[raw]",
        deviceId: "device-legacy",
      });
    });

    it("removes by the device id's hash only on sign-out", async () => {
      const { service, accessToken, userId, pushTokens } = await setup();
      await pushTokens.save({
        userId,
        token: "ExponentPushToken[raw]",
        deviceId: "device-1",
        platform: "expo",
      });
      await pushTokens.save({
        userId,
        token: "ExponentPushToken[hashed]",
        deviceId: hashDeviceId("device-1"),
        platform: "expo",
      });

      await expect(service.removePushToken(accessToken, { deviceId: "device-1" })).resolves.toEqual(
        { removed: 1 },
      );
      expect((await pushTokens.find({ where: { userId } })).map((row) => row.token)).toEqual([
        "ExponentPushToken[raw]",
      ]);
    });
  });

  describe("removePushToken (sign-out)", () => {
    it("removes this device's tokens from the caller's account only", async () => {
      const { service, authService, accessToken, userId, pushTokens } = await setup();
      const guest = await authService.createGuestSession({});
      await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[mine]",
        deviceId: "device-1",
        platform: "expo",
      });
      await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[tablet]",
        deviceId: "device-2",
        platform: "expo",
      });
      await service.upsertPushToken(guest.accessToken, {
        token: "ExponentPushToken[guest]",
        deviceId: "device-1",
        platform: "expo",
      });

      await expect(
        service.removePushToken(accessToken, { deviceId: " device-1 " }),
      ).resolves.toEqual({ removed: 1 });

      expect((await pushTokens.find({ where: { userId } })).map((row) => row.deviceId)).toEqual([
        hashDeviceId("device-2"),
      ]);
      expect(await pushTokens.count({ where: { userId: guest.userId } })).toBe(1);
    });

    it("can match by token, and needs a device id or a token", async () => {
      const { service, accessToken, pushTokens } = await setup();
      await service.upsertPushToken(accessToken, { token: WEB_TOKEN, platform: "web" });
      await expect(service.removePushToken(accessToken, { token: WEB_TOKEN })).resolves.toEqual({
        removed: 1,
      });
      expect(await pushTokens.count()).toBe(0);
      await expect(service.removePushToken(accessToken, {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(service.removePushToken("", { deviceId: "d" })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it("reports zero removed when the driver does not say how many rows it deleted", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const remove = vi
        .spyOn(pushTokens, "delete")
        .mockResolvedValue({ raw: [], affected: undefined } as never);

      await expect(
        service.removePushToken(accessToken, { deviceId: "device-1", token: WEB_TOKEN }),
      ).resolves.toEqual({ removed: 0 });
      // Both the device rows and the token rows were still asked for.
      expect(remove).toHaveBeenCalledTimes(2);
    });
  });

  describe("listInApp", () => {
    it("lists only the caller's notifications, newest first", async () => {
      const { service, authService, accessToken, seedNotification } = await setup();
      const older = await seedNotification();
      const newer = await seedNotification();
      const guest = await authService.createGuestSession({});
      await seedNotification({ userId: guest.userId });

      const { items } = await service.listInApp(accessToken);

      expect(items.map((item) => item.id)).toEqual([newer.id, older.id]);
    });

    it("maps optional columns", async () => {
      const { service, accessToken, seedNotification } = await setup();
      await seedNotification({ subtitle: "Sub", routeData: { screen: "home" }, dedupeKey: "dk" });

      const { items } = await service.listInApp(accessToken);

      expect(items[0]).toMatchObject({
        subtitle: "Sub",
        routeData: { screen: "home" },
        dedupeKey: "dk",
        broadcastId: null,
        readAt: null,
        clickedAt: null,
      });
    });

    it("maps unset optional columns to null", async () => {
      const { service, accessToken, seedNotification } = await setup();
      await seedNotification();

      const { items } = await service.listInApp(accessToken);

      expect(items[0]).toMatchObject({ subtitle: null, routeData: null, dedupeKey: null });
    });
  });

  describe("read state", () => {
    it("marks a notification as read", async () => {
      const { service, accessToken, seedNotification } = await setup();
      const row = await seedNotification();

      const marked = await service.markRead(accessToken, row.id);

      expect(marked.readAt).toEqual(expect.any(String));
      expect((await service.unreadCount(accessToken)).count).toBe(0);
    });

    it("keeps the first readAt timestamp", async () => {
      const { service, accessToken, seedNotification } = await setup();
      const row = await seedNotification({ readAt: READ_AT });

      const marked = await service.markRead(accessToken, row.id);

      expect(marked.readAt).toBe(READ_AT.toISOString());
    });

    it("404s for a notification the caller does not own", async () => {
      const { service, accessToken } = await setup();
      await expect(service.markRead(accessToken, 99_999)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("counts unread notifications", async () => {
      const { service, accessToken, seedNotification } = await setup();
      await seedNotification();
      await seedNotification();
      await seedNotification({ readAt: READ_AT });

      await expect(service.unreadCount(accessToken)).resolves.toEqual({ count: 2 });
    });

    it("marks every notification as read", async () => {
      const { service, accessToken, seedNotification } = await setup();
      await seedNotification();
      await seedNotification();

      await expect(service.markAllRead(accessToken)).resolves.toEqual({ count: 0 });
      expect((await service.unreadCount(accessToken)).count).toBe(0);
    });
  });

  describe("engage", () => {
    it.each<["open" | "click", { opened_count: number; clicked_count: number }]>([
      ["open", { opened_count: 1, clicked_count: 0 }],
      ["click", { opened_count: 0, clicked_count: 1 }],
    ])("increments the broadcast counter on %s", async (action, counts) => {
      const { service, accessToken, seedNotification, seedBroadcast, readBroadcastCounts } =
        await setup();
      const broadcastId = await seedBroadcast();
      const row = await seedNotification({ broadcastId });

      await service.engage(accessToken, row.id, { action });

      expect(await readBroadcastCounts(broadcastId)).toEqual(counts);
    });

    it.each<["open" | "click", { opened_count: number; clicked_count: number }]>([
      ["open", { opened_count: 1, clicked_count: 0 }],
      ["click", { opened_count: 0, clicked_count: 1 }],
    ])("counts a repeated %s once per notification", async (action, counts) => {
      const { service, accessToken, seedNotification, seedBroadcast, readBroadcastCounts } =
        await setup();
      const broadcastId = await seedBroadcast();
      const row = await seedNotification({ broadcastId });

      for (let i = 0; i < 5; i += 1) await service.engage(accessToken, row.id, { action });

      expect(await readBroadcastCounts(broadcastId)).toEqual(counts);
    });

    it("marks an unread notification read on open without recording a click", async () => {
      const { service, accessToken, seedNotification } = await setup();
      const row = await seedNotification();

      const opened = await service.engage(accessToken, row.id, { action: "open" });

      expect(opened).toMatchObject({ readAt: expect.any(String), clickedAt: null });
    });

    it("records the click and read time on the first click", async () => {
      const { service, accessToken, seedNotification } = await setup();
      const row = await seedNotification();

      const clicked = await service.engage(accessToken, row.id, { action: "click" });

      expect(clicked).toMatchObject({ readAt: expect.any(String), clickedAt: expect.any(String) });
    });

    it.each(["open", "click"] as const)("preserves earlier timestamps on %s", async (action) => {
      const { service, accessToken, seedNotification } = await setup();
      const row = await seedNotification({ readAt: READ_AT, clickedAt: CLICKED_AT });

      const engaged = await service.engage(accessToken, row.id, { action });

      expect(engaged).toMatchObject({
        readAt: READ_AT.toISOString(),
        clickedAt: CLICKED_AT.toISOString(),
      });
    });

    it("does not touch broadcast counters for non-broadcast notifications", async () => {
      const { service, accessToken, dataSource, seedNotification } = await setup();
      const row = await seedNotification();
      const query = vi.spyOn(dataSource, "query");

      await service.engage(accessToken, row.id, { action: "click" });

      expect(query).not.toHaveBeenCalled();
    });

    it("uses a positional $1 placeholder on postgres", async () => {
      const row = { id: 1, userId: "user-1", broadcastId: 42, createdAt: READ_AT };
      const query = vi.fn().mockResolvedValue([]);
      const service = new NotificationsService(
        asRepository<InAppNotificationEntity>(
          buildMockRepository({ findOne: vi.fn().mockResolvedValue(row) }),
        ),
        asRepository<PushTokenEntity>(buildMockRepository()),
        buildMockAuthService().asService(),
        {} as never,
        { options: { type: "postgres" }, query } as unknown as DataSource,
      );

      await service.engage("token", 1, { action: "click" });

      expect(query).toHaveBeenCalledWith(
        'UPDATE admin_broadcasts SET "clicked_count" = COALESCE("clicked_count", 0) + 1 WHERE id = $1',
        [42],
      );
    });
  });

  describe("device id hashing edge cases (API-SEC-10)", () => {
    it("never matches another account's legacy plaintext row by device id", async () => {
      const { service, authService, accessToken, userId, pushTokens } = await setup();
      const other = await authService.createGuestSession({});
      const theirs = await pushTokens.save({
        userId: other.userId,
        token: "ExponentPushToken[theirs]",
        deviceId: "shared-device",
        platform: "expo",
      });

      const mine = await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[mine]",
        deviceId: "shared-device",
        platform: "expo",
      });

      expect(mine.id).not.toBe(theirs.id);
      expect(await pushTokens.findOneByOrFail({ id: theirs.id })).toMatchObject({
        userId: other.userId,
        token: "ExponentPushToken[theirs]",
        deviceId: "shared-device",
      });
      expect(await pushTokens.findOneByOrFail({ id: mine.id })).toMatchObject({
        userId,
        deviceId: hashDeviceId("shared-device"),
      });
    });

    it("prefers the hashed row over a legacy plaintext row of the same device", async () => {
      const { service, accessToken, userId, pushTokens } = await setup();
      const legacy = await pushTokens.save({
        userId,
        token: "ExponentPushToken[legacy]",
        deviceId: "device-both",
        platform: "expo",
      });
      const hashed = await pushTokens.save({
        userId,
        token: "ExponentPushToken[hashed]",
        deviceId: hashDeviceId("device-both"),
        platform: "expo",
      });

      const updated = await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[new]",
        deviceId: "device-both",
        platform: "expo",
      });

      expect(updated.id).toBe(hashed.id);
      expect(await pushTokens.findOneByOrFail({ id: legacy.id })).toMatchObject({
        token: "ExponentPushToken[legacy]",
        deviceId: "device-both",
      });
    });

    it("removes by device id and by token in the same call", async () => {
      const { service, accessToken, pushTokens } = await setup();
      await service.upsertPushToken(accessToken, {
        token: "ExponentPushToken[by-device]",
        deviceId: "device-1",
        platform: "expo",
      });
      await service.upsertPushToken(accessToken, { token: WEB_TOKEN, platform: "web" });

      await expect(
        service.removePushToken(accessToken, { deviceId: "device-1", token: ` ${WEB_TOKEN} ` }),
      ).resolves.toEqual({ removed: 2 });
      expect(await pushTokens.count()).toBe(0);
    });

    it("reports 0 removed when the driver does not return an affected count", async () => {
      const { service, accessToken, pushTokens } = await setup();
      vi.spyOn(pushTokens, "delete").mockResolvedValue({ raw: [] });
      await expect(
        service.removePushToken(accessToken, { deviceId: "device-1", token: "t" }),
      ).resolves.toEqual({ removed: 0 });
    });

    it("rethrows a save failure that is not a unique violation, without retrying", async () => {
      const { service, accessToken, pushTokens } = await setup();
      const failure = new Error("disk full");
      const save = vi.spyOn(pushTokens, "save").mockRejectedValueOnce(failure);

      await expect(
        service.upsertPushToken(accessToken, {
          token: "ExponentPushToken[fails]",
          deviceId: "device-1",
          platform: "expo",
        }),
      ).rejects.toBe(failure);
      expect(save).toHaveBeenCalledTimes(1);
    });
  });
});
