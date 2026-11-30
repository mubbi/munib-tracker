import { describe, expect, it } from "vitest";
import { isKnownContentPath } from "./routes";

describe("isKnownContentPath", () => {
  it.each([
    ["/", true],
    ["/features", true],
    ["/compare", true],
    ["/about/team", true],
    ["/features/salah-tracker", true],
    ["/features/salah-tracker/opengraph-image", true],
    ["/features/salah-tracker/extra", false],
    ["/features/salah-tracker/opengraph-image/x", false],
    ["/features/not-a-feature", false],
    ["/compare/munib-tracker-vs-muslim-pro", true],
    ["/compare/not-a-comparison", false],
    ["/for/families", true],
    ["/for/families/opengraph-image", true],
    ["/for/nobody", false],
    ["/resources/salah", true],
    ["/resources/salah/what-is-qaza-salah", true],
    ["/resources/salah/what-is-qaza-salah/opengraph-image", true],
    ["/resources/salah/not-an-article", false],
    ["/resources/salah/what-is-qaza-salah/extra", false],
    ["/resources/not-a-category", false],
    ["/resources/not-a-category/what-is-qaza-salah", false],
  ])("%s -> %s", (path, known) => {
    expect(isKnownContentPath(path)).toBe(known);
  });
});
