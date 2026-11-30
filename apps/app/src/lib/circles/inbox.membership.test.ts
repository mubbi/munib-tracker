import { CIRCLE_MEMBERSHIP_EVENT_TYPES } from "@munib-tracker/shared/circles/push";

import i18n from "@/i18n";
import ar from "@/i18n/ar.json";
import ur from "@/i18n/ur.json";
import { resolveNotificationVisual } from "@/lib/notifications/notification-visuals";
import { mapServerInAppNotification, resolveInAppOpenTarget } from "@/lib/notifications-api";

import {
  CIRCLE_MEMBERSHIP_ICONS,
  circleEventHref,
  localizeCircleInboxItem,
  parseCircleRouteData,
} from "./inbox";

const t = i18n.t.bind(i18n);

/** A server inbox row as `GET /notifications/in-app` returns it (English fallback copy). */
function row(event: string, extra: Record<string, unknown> = {}) {
  return {
    id: 7,
    kind: "circle",
    title: "Server title",
    body: "Server body",
    createdAt: "2026-11-30T10:00:00.000Z",
    routeData: {
      type: "circle",
      event,
      circleId: "c 1",
      circleType: "family",
      circleName: "Our family",
      href: "/ignored",
      ...extra,
    },
  };
}

describe("circle membership events in the inbox", () => {
  it.each(CIRCLE_MEMBERSHIP_EVENT_TYPES)("%s is parsed with its circle type and name", (event) => {
    expect(parseCircleRouteData(row(event).routeData)).toEqual({
      type: "circle",
      event,
      circleId: "c 1",
      circleType: "family",
      circleName: "Our family",
    });
  });

  it("keeps the role only on a role change, and only a real role", () => {
    expect(
      parseCircleRouteData(row("circle_role_changed", { role: "admin" }).routeData)?.role,
    ).toBe("admin");
    expect(parseCircleRouteData(row("circle_removed", { role: "admin" }).routeData)?.role).toBe(
      undefined,
    );
    expect(parseCircleRouteData(row("circle_role_changed", { role: "boss" }).routeData)?.role).toBe(
      undefined,
    );
  });

  it("opens the circle's screen directly when the push data carries its type", () => {
    const push = {
      type: "circle",
      event: "circle_ownership_offer",
      circleId: "c-9",
      circleType: "khatm_group",
    };
    const data = parseCircleRouteData(push);
    expect(data && circleEventHref(data)).toBe("/khatm-groups?circleId=c-9");
  });

  it.each([
    ["circle_removed", "family", "/circles"],
    ["circle_role_changed", "family", "/family?circleId=c%201"],
    ["circle_ownership_offer", "partner", "/partner?circleId=c%201"],
    ["circle_ownership_changed", "khatm_group", "/khatm-groups?circleId=c%201"],
  ])("%s on a %s circle opens %s (inbox tap)", (event, circleType, href) => {
    const item = mapServerInAppNotification(row(event, { circleType }));
    expect(item.kind).toBe("circle");
    expect(item.route).toBe(href);
    expect(resolveInAppOpenTarget(item)).toEqual({ type: "route", value: href });
  });

  it("resolves the circle's screen when the push data has no circle type", () => {
    const push = { type: "circle", event: "circle_ownership_offer", circleId: "c-9" };
    const data = parseCircleRouteData(push);
    expect(data && circleEventHref(data)).toBe("/circles/open?circleId=c-9");
    const removed = parseCircleRouteData({ ...push, event: "circle_removed" });
    expect(removed && circleEventHref(removed)).toBe("/circles");
  });

  it.each(CIRCLE_MEMBERSHIP_EVENT_TYPES)(
    "%s falls back to the neutral copy without a circle name (never the server's English)",
    (event) => {
      const item = localizeCircleInboxItem(
        mapServerInAppNotification(row(event, { circleName: "  " })),
        t,
      );
      expect(item.title).toBe(t(`circles.inbox.${event}.title`));
      expect(item.body).toBe(t(`circles.inbox.${event}.body`));
      expect(item.title).not.toBe("Server title");
      for (const catalog of [ar, ur]) {
        expect(catalog.circles.inbox[event].title).toBeTruthy();
        expect(catalog.circles.inbox[event].bodyNamed).toContain("{{circle}}");
      }
    },
  );

  it.each([
    ["circle_removed", {}, "You were removed from Our family."],
    ["circle_role_changed", { role: "parent" }, "Your new role in Our family: Parent."],
    ["circle_role_changed", {}, "Your role in Our family was changed."],
    [
      "circle_ownership_offer",
      {},
      "You were asked to become the owner of Our family. Open it to accept or decline.",
    ],
    ["circle_ownership_changed", {}, "Our family has a new owner."],
  ])("%s names the circle in the inbox (%p)", (event, extra, body) => {
    const item = localizeCircleInboxItem(mapServerInAppNotification(row(event, extra)), t);
    expect(item.body).toBe(body);
    expect(item.title).toBe(t(`circles.inbox.${event}.title`));
  });

  it("names the role in the reader's language", () => {
    i18n.addResourceBundle("ar", "translation", ar, true, true);
    const tAr = i18n.getFixedT("ar");
    const item = localizeCircleInboxItem(
      mapServerInAppNotification(row("circle_role_changed", { role: "admin" })),
      tAr,
    );
    expect(item.body).toContain("Our family");
    expect(item.body).toContain(ar.circles.manage.roles.admin);
    expect(item.body).not.toContain("Admin");
  });

  it("keeps the ownership-changed copy neutral (a hand-over successor accepted nothing)", () => {
    expect(t("circles.inbox.circle_ownership_changed.body")).not.toMatch(/accept/i);
    expect(t("circles.inbox.circle_ownership_changed.bodyNamed", { circle: "X" })).not.toMatch(
      /accept/i,
    );
  });

  it.each(CIRCLE_MEMBERSHIP_EVENT_TYPES)("%s has its own inbox glyph", (event) => {
    expect(resolveNotificationVisual({ kind: "circle", circleEvent: event })).toEqual({
      icon: CIRCLE_MEMBERSHIP_ICONS[event],
      category: "circle",
    });
  });

  it("keeps the group glyph for the other circle events", () => {
    expect(
      resolveNotificationVisual({ kind: "circle", circleEvent: "khatm_completed" }).icon,
    ).toEqual({ ios: "person.3.fill", android: "groups", web: "groups" });
  });
});
