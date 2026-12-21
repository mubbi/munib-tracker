"use client";

import { useEffect, useRef, useState } from "react";
import { ACTIVE_DEVICE_DAYS, devicesBelow, type VersionCount } from "@/lib/installed-versions";

type Impact = { hard: number; soft: number; latest: number };

const FIELDS = ["minHardVersion", "minSoftVersion", "latestVersion"] as const;

function readImpact(form: HTMLFormElement, versions: readonly VersionCount[]): Impact {
  const value = (name: (typeof FIELDS)[number]) => {
    const field = form.elements.namedItem(name);
    return field instanceof HTMLInputElement ? field.value.trim() : "";
  };
  return {
    hard: devicesBelow(versions, value("minHardVersion")),
    soft: devicesBelow(versions, value("minSoftVersion")),
    latest: devicesBelow(versions, value("latestVersion")),
  };
}

function plural(n: number): string {
  return `${n.toLocaleString("en-US")} device${n === 1 ? "" : "s"}`;
}

/**
 * Live "this would block N devices" line for the version form (D82). Reads the
 * three version inputs of its own form as they change; counts come from the
 * server (active devices per installed version).
 */
export function VersionImpactHint({
  versions,
  total,
}: {
  versions: VersionCount[];
  total: number;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [impact, setImpact] = useState<Impact | null>(null);

  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const update = () => setImpact(readImpact(form, versions));
    update();
    form.addEventListener("input", update);
    return () => form.removeEventListener("input", update);
  }, [versions]);

  if (total === 0) {
    return (
      <p ref={ref} className="text-xs text-fg-subtle">
        No active devices on this platform have reported a version yet.
      </p>
    );
  }
  return (
    <p ref={ref} className="text-xs text-fg-muted" aria-live="polite">
      Of {plural(total)} active in the last {ACTIVE_DEVICE_DAYS} days:{" "}
      <span className={impact?.hard ? "font-medium text-danger" : undefined}>
        {impact ? plural(impact.hard) : "…"} blocked
      </span>
      , {impact ? plural(Math.max(0, impact.soft - impact.hard)) : "…"} prompted every launch,{" "}
      {impact ? plural(Math.max(0, impact.latest - impact.soft)) : "…"} prompted once.
    </p>
  );
}
