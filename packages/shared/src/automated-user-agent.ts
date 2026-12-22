/**
 * Crawler / automation detection shared by the API (refuses guest accounts for
 * automated clients), the web app (never asks for one) and the admin console.
 *
 * Web crawlers that execute JavaScript (Googlebot, Bingbot, Lighthouse /
 * PageSpeed, AI crawlers, prerender services, headless browsers) load the web
 * app with a fresh profile every time. Without this gate each render minted a
 * brand-new guest account and inflated the guest count.
 *
 * Deliberately conservative: native app requests (`okhttp/…`, `<App>/<build>
 * CFNetwork/… Darwin/…`) and every real browser must never match, so there is
 * no bare `/bot/` — that would catch phone models such as "CUBOT X30".
 */

/** Named crawlers, preview fetchers, auditing tools and headless runtimes. */
const NAMED_AUTOMATION =
  /Googlebot|Google-InspectionTool|GoogleOther|Google-Extended|Storebot-Google|AdsBot-Google|Mediapartners-Google|APIs-Google|FeedFetcher-Google|Google-Read-Aloud|Chrome-Lighthouse|Lighthouse|PageSpeed|GTmetrix|bingbot|BingPreview|msnbot|AdIdxBot|Slurp|DuckDuckBot|DuckAssistBot|Baiduspider|YandexBot|YandexImages|YandexRenderResourcesBot|Sogou|Exabot|SeznamBot|PetalBot|Applebot|facebookexternalhit|meta-externalagent|Twitterbot|LinkedInBot|Pinterestbot|Slackbot|Discordbot|TelegramBot|Embedly|GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai|PerplexityBot|Perplexity-User|Bytespider|Amazonbot|CCBot|cohere-ai|Diffbot|AhrefsBot|SemrushBot|MJ12bot|DotBot|DataForSeoBot|BLEXBot|serpstatbot|HeadlessChrome|PhantomJS|Prerender|Rendertron|SiteAuditBot|Screaming Frog|UptimeRobot|Pingdom|StatusCake|Site24x7/i;

/**
 * Self-identified crawlers that are not in the named list: a versioned
 * "<name>bot/1.0" product token, or "crawler" / "spider" / "scraper". Device
 * models such as "CUBOT_X19" or "CUBOT X30" are neither, so they stay browsers.
 */
const GENERIC_AUTOMATION = /[a-z]bot\/\d|\b(?:crawler|spider|scraper)\b/i;

const COMPATIBLE_OPEN = "(compatible;";

/**
 * A "(compatible; …bot…)" declaration. Scanned by hand rather than with
 * `/\(compatible;[^)]*bot/i`: the User-Agent is client-controlled, and that
 * regex backtracks quadratically on "(compatible;" repeated without a ")".
 * Each character is visited at most once here.
 */
function declaresCompatibleBot(userAgent: string): boolean {
  const ua = userAgent.toLowerCase();
  let from = 0;
  while (from < ua.length) {
    const open = ua.indexOf(COMPATIBLE_OPEN, from);
    if (open === -1) return false;
    const start = open + COMPATIBLE_OPEN.length;
    const close = ua.indexOf(")", start);
    const end = close === -1 ? ua.length : close;
    if (ua.slice(start, end).includes("bot")) return true;
    from = end + 1;
  }
  return false;
}

/** True when the User-Agent belongs to a crawler, auditing tool or headless browser. */
export function isAutomatedUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return (
    NAMED_AUTOMATION.test(userAgent) ||
    GENERIC_AUTOMATION.test(userAgent) ||
    declaresCompatibleBot(userAgent)
  );
}
