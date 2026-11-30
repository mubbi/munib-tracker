import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { DEFAULT_LOCALE, LOCALES } from "./src/i18n/config";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/**
 * Baseline CSP: directives that cannot break Next's inline bootstrap scripts,
 * GA4, fonts or framer-motion (no script-src/style-src without a nonce setup).
 * Blocks clickjacking, plugin content, <base> hijacking and off-site form posts.
 */
const CONTENT_SECURITY_POLICY = [
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

/**
 * Report-only full policy (no nonces: they would force dynamic rendering and
 * break cacheComponents / PPR). `'unsafe-inline'` covers Next's inline
 * bootstrap scripts, the GA consent script and JSON-LD. Fonts are self-hosted
 * by next/font. Violations are only logged by browsers; nothing is blocked, so
 * review them before promoting this to an enforced header.
 */
export const CONTENT_SECURITY_POLICY_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://www.google-analytics.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://avatars.githubusercontent.com https://github.com https://www.googletagmanager.com https://*.google-analytics.com https://*.googletagmanager.com",
  "font-src 'self' data:",
  "connect-src 'self' https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
  { key: "Content-Security-Policy-Report-Only", value: CONTENT_SECURITY_POLICY_REPORT_ONLY },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
] as const;

const LOCALE_PATTERN = LOCALES.join("|");

/**
 * Alternate URLs people (and the original site plan) use for pages we
 * consolidated into one canonical page each — avoids thin duplicates. Paths
 * are locale-less; `redirects()` applies them inside every locale.
 */
const LEGACY_REDIRECTS: readonly { source: string; destination: string }[] = [
  {
    source: "/features/prayer-tracker",
    destination: "/features/salah-tracker",
  },
  {
    source: "/features/qaza-tracker",
    destination: "/features/qaza-salah-tracker",
  },
  { source: "/features/dhikr-tracker", destination: "/features/zikr-tracker" },
  {
    source: "/features/quran-recitation",
    destination: "/features/quran-practice",
  },
  {
    source: "/features/ai-recitation-correction",
    destination: "/features/quran-practice",
  },
  { source: "/features/quran-learning", destination: "/features/learn-quran" },
  { source: "/for-beginners", destination: "/for/beginners" },
  { source: "/for-new-muslims", destination: "/for/new-muslims" },
  { source: "/for-quran-learners", destination: "/for/quran-learners" },
  { source: "/for-families", destination: "/for/families" },
  { source: "/for-kids", destination: "/for/families" },
  { source: "/for-muslims", destination: "/for" },
  { source: "/resources/guides", destination: "/resources" },
  { source: "/resources/islamic-learning", destination: "/learn" },
  {
    source: "/compare/munib-tracker-vs-prayer-tracker-apps",
    destination: "/compare/best-salah-tracker-apps",
  },
  {
    source: "/compare/munib-tracker-vs-islamic-habit-trackers",
    destination: "/compare/islamic-habit-tracker-apps",
  },
];

const nextConfig: NextConfig = {
  transpilePackages: ["@munib-tracker/shared", "@munib-tracker/theme"],
  poweredByHeader: false,
  images: {
    // AVIF first (typically 20–30% smaller than WebP for the app screenshots),
    // WebP for browsers without it.
    formats: ["image/avif", "image/webp"],
    // Optimized images are cached for a week; screenshot files only change
    // when `sync:screenshots` re-captures them.
    minimumCacheTTL: 604_800,
  },
  async headers() {
    return [
      { source: "/:path*", headers: [...SECURITY_HEADERS] },
      // RFC 9116: security.txt must be text/plain (static file in public/.well-known).
      {
        source: "/.well-known/security.txt",
        headers: [{ key: "Content-Type", value: "text/plain; charset=utf-8" }],
      },
    ];
  },
  cacheComponents: true,
  // No `<Link prefetch>` full prefetches or URL-data routes to migrate, so adopt
  // Partial Prefetching (default in the next Next.js major).
  partialPrefetching: true,
  experimental: {
    // The root layout lives under `app/[locale]`, so unmatched URLs (and the
    // proxy's unknown-slug rewrite) render `app/global-not-found.tsx`.
    globalNotFound: true,
    // Not `inlineCss`: measured 2026-11-27 it doubled the CSS in the HTML (also
    // in the RSC payload) and cut mobile Lighthouse from 85 to 72 (TBT 156 →
    // 506 ms). The external, cacheable stylesheet wins.
  },
  async redirects() {
    return [
      ...LEGACY_REDIRECTS.flatMap(({ source, destination }) => [
        // Legacy alias inside any locale: /ur/features/prayer-tracker → /ur/features/salah-tracker
        {
          source: `/:locale(${LOCALE_PATTERN})${source}`,
          destination: `/:locale${destination}`,
          permanent: true,
        },
        // Legacy alias without a locale → its English page in one hop.
        { source, destination: `/${DEFAULT_LOCALE}${destination}`, permanent: true },
      ]),
      // Common misspelling of the AI-assistant index (https://llmstxt.org).
      { source: "/llm.txt", destination: "/llms.txt", permanent: true },
      // Any page URL without a locale (including `/`) → the English page.
      // Skips API routes, Next internals and files (anything with a dot:
      // sitemap.xml, robots.txt, images, the web manifest, /.well-known).
      { source: "/", destination: `/${DEFAULT_LOCALE}`, permanent: true },
      {
        source: `/:path((?!(?:${LOCALE_PATTERN})(?:/|$)|api(?:/|$)|_next/|_vercel/|.*[.]).+)`,
        destination: `/${DEFAULT_LOCALE}/:path`,
        permanent: true,
      },
    ];
  },
  async rewrites() {
    // Markdown editions of content pages (llmstxt.org): `/en/features/x.md`
    // is served by `app/markdown/[...path]/route.ts`. English only, like
    // `/llms.txt`. Dotted paths skip the proxy and the locale redirect above.
    const slug = "[a-z0-9-]+";
    return {
      beforeFiles: [
        {
          source: `/${DEFAULT_LOCALE}/:section(features|compare|for)/:slug(${slug})\\.md`,
          destination: "/markdown/:section/:slug",
        },
        {
          source: `/${DEFAULT_LOCALE}/resources/:category(${slug})/:slug(${slug})\\.md`,
          destination: "/markdown/resources/:category/:slug",
        },
      ],
    };
  },
};

export default withNextIntl(nextConfig);
