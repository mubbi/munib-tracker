import { describe, expect, it } from "vitest";
import ar from "./ar";
import en from "./en";
import { CLIENT_NAMESPACES, loadMessages, mergeMessages, pickClientMessages } from "./index";

describe("mergeMessages", () => {
  it("returns the base when there is no override", () => {
    const base = { a: "A" };
    expect(mergeMessages(base, undefined)).toBe(base);
  });

  it("overlays nested keys and keeps untranslated ones", () => {
    const base = { ns: { title: "Title", body: "Body", deep: { x: "X", y: "Y" } }, other: "O" };
    expect(mergeMessages(base, { ns: { title: "عنوان", deep: { y: "ي" } } })).toEqual({
      ns: { title: "عنوان", body: "Body", deep: { x: "X", y: "ي" } },
      other: "O",
    });
  });

  it("replaces non-object values and arrays wholesale", () => {
    expect(mergeMessages<unknown>("en", "ar")).toBe("ar");
    expect(mergeMessages<unknown>({ list: ["a", "b"] }, { list: ["c"] })).toEqual({ list: ["c"] });
    expect(mergeMessages<unknown>({ k: "text" }, { k: { nested: "v" } })).toEqual({
      k: { nested: "v" },
    });
  });
});

describe("loadMessages", () => {
  it("returns the English catalog as-is", async () => {
    expect(await loadMessages("en")).toBe(en);
  });

  it.each(["ar", "ur"] as const)("loads %s with English filling the gaps", async (locale) => {
    const messages = await loadMessages(locale);
    expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort());
    expect(messages).not.toBe(en);
  });

  it("uses the Arabic strings where they exist", async () => {
    const messages = await loadMessages("ar");
    expect(messages.nav).toEqual(mergeMessages(en.nav, ar.nav));
  });
});

describe("pickClientMessages", () => {
  it("keeps only the client namespaces", () => {
    const picked = pickClientMessages(en);
    expect(Object.keys(picked)).toEqual([...CLIENT_NAMESPACES]);
    expect(picked.nav).toBe(en.nav);
  });
});
