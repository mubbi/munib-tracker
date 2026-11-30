"use client";

import { LayoutDashboard, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";

type DashboardErrorProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

/**
 * Segment error boundary: renders inside `(dashboard)/layout.tsx`, so a failing
 * page keeps the sidebar (the root `app/error.tsx` replaces the whole shell).
 */
export default function DashboardError({ error, reset }: DashboardErrorProps) {
  useEffect(() => {
    // Surface to the browser console in dev; production console is stripped.
    console.error("Admin page error:", error);
  }, [error]);

  return (
    <div className="relative z-10 mx-auto w-full min-w-0 max-w-3xl space-y-4 py-8">
      <Alert variant="error" title="This page couldn't load">
        An unexpected error occurred while loading this page. Try again, or go back to the
        dashboard.
        {error.digest ? (
          <span className="mt-2 block font-mono text-xs opacity-80">
            Error reference: {error.digest}
          </span>
        ) : null}
      </Alert>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={() => reset()} className={buttonClasses("primary")}>
          <RotateCcw className="h-4 w-4" aria-hidden />
          Try again
        </button>
        <Link href="/dashboard" className={buttonClasses("secondary")}>
          <LayoutDashboard className="h-4 w-4" aria-hidden />
          Go to dashboard
        </Link>
      </div>
    </div>
  );
}
