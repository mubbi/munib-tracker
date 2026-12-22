import { describe, expect, it } from "vitest";
import { isAutomatedUserAgent } from "./automated-user-agent";

describe("isAutomatedUserAgent", () => {
  it.each([
    // Google renders the web app with an evergreen Chromium.
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.69 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)",
    "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)",
    "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Mozilla/5.0 (compatible; Barkrowler/0.9; +https://babbar.tech/crawler)",
    "SomeNewSearchbot/1.0",
    "Mozilla/5.0 (compatible; ExampleBot; +https://example.com)",
  ])("flags %s", (ua) => {
    expect(isAutomatedUserAgent(ua)).toBe(true);
  });

  it.each([
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
    // Phone models ending in "bot" are browsers, not crawlers.
    "Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    "Mozilla/5.0 (Linux; Android 9; CUBOT_X19 Build/PPR1.180610.011) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    // Native app requests.
    "okhttp/4.12.0",
    "Munib/124 CFNetwork/1568.200.51 Darwin/24.1.0",
    // In-app browsers people actually use.
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0.38.109]",
    "",
  ])("passes %s", (ua) => {
    expect(isAutomatedUserAgent(ua)).toBe(false);
  });

  it("reads a (compatible; …) declaration up to its closing paren only", () => {
    expect(isAutomatedUserAgent("Mozilla/5.0 (compatible; Acme Fetchbot")).toBe(true);
    expect(isAutomatedUserAgent("Mozilla/5.0 (compatible; Acme) CUBOT X30")).toBe(false);
    expect(isAutomatedUserAgent("Mozilla/5.0 (compatible; Acme) (compatible; Fetchbot)")).toBe(
      true,
    );
  });

  it("stays linear on a hostile User-Agent of repeated unclosed declarations", () => {
    const hostile = "(compatible;".repeat(50_000);
    const started = performance.now();
    expect(isAutomatedUserAgent(hostile)).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("treats a missing header as not automated", () => {
    expect(isAutomatedUserAgent(undefined)).toBe(false);
    expect(isAutomatedUserAgent(null)).toBe(false);
  });
});
