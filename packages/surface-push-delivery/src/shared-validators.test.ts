import * as shared from "@munib-tracker/shared/push-validators";
import { describe, expect, it } from "vitest";
import * as delivery from "./index.js";

/**
 * The push validators have one source of truth: `@munib-tracker/shared`.
 * This package re-exports them (identity, not a copy), so the API, the admin
 * console and the senders can never drift apart.
 */
describe("push validators come from @munib-tracker/shared", () => {
  it("re-exports the shared host allowlist, endpoint and Expo token checks", () => {
    expect(delivery.WEB_PUSH_SERVICE_HOSTS).toBe(shared.WEB_PUSH_SERVICE_HOSTS);
    expect(delivery.isAllowedWebPushEndpoint).toBe(shared.isAllowedWebPushEndpoint);
    expect(delivery.isValidExpoPushToken).toBe(shared.isValidExpoPushToken);
  });

  it.each([
    [{ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: "p", auth: "a" } }],
    [{ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: "", auth: "a" } }],
    [{ endpoint: "https://169.254.169.254/x", keys: { p256dh: "p", auth: "a" } }],
    [{ endpoint: "http://fcm.googleapis.com/x", keys: { p256dh: "p", auth: "a" } }],
    [null],
    ["https://fcm.googleapis.com/x"],
  ])("agrees with the shared subscription check for %j", (value) => {
    expect(delivery.isValidWebPushSubscription(value)).toBe(
      shared.isValidWebPushSubscription(value),
    );
  });
});
