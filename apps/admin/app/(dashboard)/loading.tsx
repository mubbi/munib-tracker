/**
 * Navigation feedback for every dashboard page: each one is `force-dynamic` and
 * waits on several DB queries, so the sidebar stays and this skeleton streams in.
 */
export default function DashboardLoading() {
  return (
    <div
      className="relative z-10 mx-auto w-full min-w-0 max-w-7xl space-y-6"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="sr-only">Loading…</span>
      <div className="border-b border-line pb-6">
        <div className="flex items-start gap-4">
          <div className="h-11 w-11 shrink-0 animate-pulse rounded-lg bg-line/60" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3 w-20 animate-pulse rounded bg-line/60" />
            <div className="h-6 w-56 max-w-full animate-pulse rounded bg-line/60" />
            <div className="h-4 w-96 max-w-full animate-pulse rounded bg-line/40" />
          </div>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl bg-line/40" />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-xl bg-line/30" />
    </div>
  );
}
