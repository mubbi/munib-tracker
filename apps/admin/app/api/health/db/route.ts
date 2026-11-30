import { type NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { createCachedProbe } from "@/lib/cached-probe";
import { requireAdminCronSecret } from "@/lib/cron/requireAdminCronSecret";
import { probeAdminDatabase } from "@/lib/db-probe";
import { dbProbeResponseBody } from "@/lib/db-probe-view";

export const dynamic = "force-dynamic";

/** Anonymous callers get a per-instance cached probe — at most one DB probe per 30 s. */
const ANONYMOUS_PROBE_TTL_MS = 30_000;
const cachedProbe = createCachedProbe(probeAdminDatabase, ANONYMOUS_PROBE_TTL_MS);

/**
 * Gated diagnostics — only when ?iAmAdmin=1 (same reveal gate as sign-in).
 * Full detail (host / database / pg error) needs an admin session or
 * `Authorization: Bearer <ADMIN_CRON_SECRET>` and runs a fresh probe; everyone
 * else gets coarse status from the cached probe.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (request.nextUrl.searchParams.get("iAmAdmin") !== "1") {
    return NextResponse.json({ ok: false }, { status: 404 });
  }

  const detailed =
    requireAdminCronSecret(request) === null || (await getSession().catch(() => null)) !== null;
  const probe = detailed ? await probeAdminDatabase() : await cachedProbe();
  return NextResponse.json(dbProbeResponseBody(probe, detailed), {
    headers: { "Cache-Control": "no-store" },
  });
}
