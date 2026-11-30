/**
 * Response headers for every admin route (wired in `next.config.ts`).
 *
 * The enforced CSP omits `script-src` / `style-src` (Next's inline bootstrap +
 * the theme init script would need nonces); it locks down framing, `<base>`,
 * plugins, and form targets — the clickjacking / form-hijack surface of an ops console.
 *
 * `Content-Security-Policy-Report-Only` adds a real `default-src` / `script-src`
 * policy that browsers evaluate but never enforce, so violations show up in the
 * console without breaking anything. Inline scripts (Next bootstrap, theme init)
 * are expected to report until nonce propagation from `proxy.ts` is added; at
 * that point the report-only policy can be promoted to the enforced header.
 */
export const ROBOTS_HEADER_VALUE = "noindex, nofollow, noarchive, nosnippet, noimageindex";

export const ADMIN_CSP = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export const ADMIN_CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self'",
  // Tailwind + Next inject inline styles; style XSS is out of scope for this pass.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export const ADMIN_SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: "X-Robots-Tag", value: ROBOTS_HEADER_VALUE },
  { key: "Content-Security-Policy", value: ADMIN_CSP },
  { key: "Content-Security-Policy-Report-Only", value: ADMIN_CSP_REPORT_ONLY },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Admin URLs embed user ids / search terms — never leak them to external sites.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
];
