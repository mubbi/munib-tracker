/**
 * Simple semantic version comparison (major.minor.patch).
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): [number, number, number] => {
    const parts = v
      .replace(/^v/, "")
      .split(".")
      .map((p) => Number.parseInt(p, 10) || 0);
    return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
  };
  const [aMajor, aMinor, aPatch] = parse(a);
  const [bMajor, bMinor, bPatch] = parse(b);
  // First non-zero difference, major → minor → patch (0 when equal).
  return aMajor - bMajor || aMinor - bMinor || aPatch - bPatch;
}

export function isVersionLessThan(current: string, required: string): boolean {
  return compareVersions(current, required) < 0;
}
