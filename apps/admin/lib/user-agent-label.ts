const BROWSERS: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|CriOS)\//, "Chrome"],
  [/\bVersion\/[\d.]+.*Safari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/\b(?:iPhone|iPad|iPod)\b/, "iOS"],
  [/\bAndroid\b/, "Android"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS"],
  [/\bWindows\b/, "Windows"],
  [/\bLinux\b/, "Linux"],
];

function match(ua: string, table: [RegExp, string][]): string | null {
  return table.find(([re]) => re.test(ua))?.[1] ?? null;
}

/**
 * Short device label for a session's User-Agent ("Chrome on macOS"). Pair with
 * `title={userAgent}` for the full string. Unknown agents fall back to a
 * truncated raw value.
 */
export function userAgentLabel(userAgent: string | null | undefined): string {
  const ua = userAgent?.trim();
  if (!ua) return "—";
  const browser = match(ua, BROWSERS);
  const system = match(ua, SYSTEMS);
  if (browser && system) return `${browser} on ${system}`;
  if (browser ?? system) return (browser ?? system) as string;
  return ua.length > 40 ? `${ua.slice(0, 40)}…` : ua;
}
