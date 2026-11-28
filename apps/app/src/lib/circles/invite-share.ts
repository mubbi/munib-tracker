import type { TFunction } from "i18next";

/**
 * What an invite is for. Drives the share text so the person receiving it knows what they're
 * joining and that Munib Tracker is an app, not just "my circle".
 */
export type InviteShareKind = "familyParent" | "familyMember" | "partner" | "khatm";

export type InviteShareInput = {
  kind: InviteShareKind;
  /** Display code, already formatted (`ABCDE-FGH23`). */
  code: string;
  /** HTTPS join link (opens the app, or the web join screen). */
  url: string;
  /** Localized expiry date/time. */
  when: string;
  /** Group khatm title, when known — named in the khatm message. */
  title?: string | null;
};

/**
 * Plain-text invite for the share sheet: a type-specific intro (what the app is and what the
 * invite does), then the tap-to-join link, the manual code fallback and the expiry.
 */
export function buildInviteShareMessage(input: InviteShareInput, t: TFunction): string {
  const appName = t("common.appName");
  const title = input.title?.trim();
  const intro =
    input.kind === "khatm" && title
      ? t("circles.invite.shareIntro.khatmNamed", { appName, title })
      : t(`circles.invite.shareIntro.${input.kind}`, { appName });
  return [
    intro,
    "",
    t("circles.invite.shareLink", { url: input.url }),
    t("circles.invite.shareCode", {
      appName,
      hub: t("circles.hub.eyebrow"),
      join: t("circles.hub.joinTitle"),
      code: input.code,
    }),
    t("circles.invite.shareValid", { when: input.when }),
  ].join("\n");
}
