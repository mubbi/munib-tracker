"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";

const SEVERITY_VARIANT = { info: "info", warning: "warning", critical: "error" } as const;

type Draft = { message: string; severity: keyof typeof SEVERITY_VARIANT };

function readDraft(form: HTMLFormElement): Draft {
  const message = form.elements.namedItem("message");
  const severity = form.elements.namedItem("severity");
  const value = severity instanceof HTMLSelectElement ? severity.value : "info";
  return {
    message: message instanceof HTMLTextAreaElement ? message.value.trim() : "",
    severity: Object.hasOwn(SEVERITY_VARIANT, value) ? (value as Draft["severity"]) : "info",
  };
}

/** Live preview of the banner being edited (reads its own form's fields). */
export function BannerPreview() {
  const ref = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const update = () => setDraft(readDraft(form));
    update();
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    return () => {
      form.removeEventListener("input", update);
      form.removeEventListener("change", update);
    };
  }, []);

  return (
    <div ref={ref} aria-live="polite">
      <p className="mb-1 text-xs font-medium text-fg-subtle">
        Preview (the app uses its own styling)
      </p>
      {draft?.message ? (
        <Alert variant={SEVERITY_VARIANT[draft.severity]}>
          <span className="whitespace-pre-wrap">{draft.message}</span>
        </Alert>
      ) : (
        <p className="text-xs text-fg-faint">Type a message to preview it.</p>
      )}
    </div>
  );
}
