/** One run of a highlighted result line: matched query text or plain text. */
export type HighlightSegment = { text: string; match: boolean };

/** Escapes a token for safe use inside a RegExp. */
function escapeRegExp(token: string): string {
  return token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Splits `text` into runs where the query's words (2+ characters, any case)
 * literally occur, for bolding them in a search result row. Pure display aid:
 * ranking is Fuse's job, so a fuzzy hit may have no highlighted run at all.
 */
export function highlightSegments(text: string, query: string): HighlightSegment[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map(escapeRegExp)
    .filter((token) => token.length >= 2);
  if (tokens.length === 0) return [{ text, match: false }];
  const re = new RegExp(`(${tokens.join("|")})`, "ig");
  const parts: HighlightSegment[] = [];
  let last = 0;
  let m = re.exec(text);
  while (m !== null) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), match: false });
    parts.push({ text: m[0], match: true });
    last = m.index + m[0].length;
    if (m.index === re.lastIndex) re.lastIndex++;
    m = re.exec(text);
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false });
  return parts;
}
