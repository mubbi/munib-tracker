import i18n from "@/i18n";
import { buildInviteShareMessage, type InviteShareKind } from "@/lib/circles/invite-share";

const base = {
  code: "W7BZP-HSCXG",
  url: "https://my.munibtracker.app/circle/join/W7BZPHSCXG",
  when: "5 Dec 2026, 9:00 pm",
};

describe("buildInviteShareMessage", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });

  it.each<[InviteShareKind, string]>([
    ["familyParent", "other parent"],
    ["familyMember", "join our family"],
    ["partner", "accountability partner"],
    ["khatm", "group khatm"],
  ])("explains the %s invite, the app, the link, the code and the expiry", (kind, phrase) => {
    const message = buildInviteShareMessage({ kind, ...base }, i18n.t);
    expect(message).toContain(phrase);
    expect(message).toContain("Munib Tracker, a free Islamic app");
    expect(message).toContain(base.url);
    expect(message).toContain(base.code);
    expect(message).toContain(base.when);
    expect(message).toContain("Circles → Join with a code");
    expect(message).not.toMatch(/\{\{|\}\}/);
  });

  it("gives every invite type its own intro", () => {
    const kinds: InviteShareKind[] = ["familyParent", "familyMember", "partner", "khatm"];
    const intros = kinds.map(
      (kind) => buildInviteShareMessage({ kind, ...base }, i18n.t).split("\n")[0],
    );
    expect(new Set(intros).size).toBe(kinds.length);
  });

  it("names the khatm when a title is known, and falls back when it is blank", () => {
    const named = buildInviteShareMessage(
      { kind: "khatm", ...base, title: "Ramadan 1448" },
      i18n.t,
    );
    expect(named).toContain('"Ramadan 1448"');
    const blank = buildInviteShareMessage({ kind: "khatm", ...base, title: "  " }, i18n.t);
    expect(blank).not.toContain('""');
    expect(blank).toContain("Join our group khatm on Munib Tracker");
  });
});
