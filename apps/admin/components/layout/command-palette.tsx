"use client";

import { CornerDownLeft, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NAV_ICONS } from "@/components/layout/nav-icons";
import {
  type PaletteCommand,
  type PaletteSearchScopes,
  paletteResults,
} from "@/lib/command-palette";
import { cn } from "@/lib/utils";

type CommandPaletteProps = {
  commands: PaletteCommand[];
  scopes: PaletteSearchScopes;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** ⌘K / Ctrl+K jump-to: modules, quick actions, and user / report search hand-off. */
export function CommandPalette({ commands, scopes, open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  // Start every opening from an empty query, reset during render (not in an
  // effect) so the first frame never shows the previous search.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery("");
      setActive(0);
    }
  }
  const results = useMemo(() => paletteResults(query, commands, scopes), [query, commands, scopes]);
  // Consecutive results of one group render as an ARIA `group` inside the listbox.
  const sections = useMemo(() => {
    const out: { group: string; items: { command: PaletteCommand; index: number }[] }[] = [];
    results.forEach((command, index) => {
      const last = out[out.length - 1];
      if (last && last.group === command.group) last.items.push({ command, index });
      else out.push({ group: command.group, items: [{ command, index }] });
    });
    return out;
  }, [results]);

  // Global shortcut: ⌘K / Ctrl+K toggles from anywhere in the console.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    inputRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      previous?.focus?.();
    };
  }, [open]);

  // Keep the highlighted option visible while arrowing past the list's fold.
  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);

  if (!open || typeof document === "undefined") return null;

  const run = (command: PaletteCommand | undefined) => {
    if (!command) return;
    onOpenChange(false);
    router.push(command.href);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (results.length === 0 ? 0 : (i + 1) % results.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (results.length === 0 ? 0 : (i - 1 + results.length) % results.length));
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(results[active]);
    }
  };

  // Dialog-level keys: Escape closes from anywhere inside, and Tab can't leave the
  // modal (the search input is its only tab stop — options are aria-activedescendant).
  const onDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onOpenChange(false);
    } else if (e.key === "Tab") {
      e.preventDefault();
      inputRef.current?.focus();
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 pt-[12vh]">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close command palette"
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
        onClick={() => onOpenChange(false)}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={onDialogKeyDown}
        className="relative w-full max-w-xl overflow-hidden rounded-xl bg-surface shadow-2xl ring-1 ring-line"
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="h-4 w-4 shrink-0 text-fg-faint" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            placeholder={
              scopes.users
                ? "Jump to a module, or search users / reports…"
                : "Jump to a module or action…"
            }
            className="h-12 w-full bg-transparent text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
          />
          <kbd className="hidden shrink-0 rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-fg-subtle sm:block">
            Esc
          </kbd>
        </div>
        <div id={listId} role="listbox" className="max-h-[min(60vh,26rem)] overflow-y-auto p-2">
          {results.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-fg-subtle">No matches</p>
          ) : (
            sections.map((section, sectionIndex) => {
              const headingId = `${listId}-group-${sectionIndex}`;
              return (
                // biome-ignore lint/a11y/useSemanticElements: an ARIA listbox groups options with role="group"; a <fieldset> is a form control
                <div key={headingId} role="group" aria-labelledby={headingId}>
                  <p
                    id={headingId}
                    role="presentation"
                    className={cn(
                      "px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-faint",
                      sectionIndex === 0 ? "pt-1" : "pt-3",
                    )}
                  >
                    {section.group}
                  </p>
                  {section.items.map(({ command, index }) => {
                    const Icon = NAV_ICONS[command.module];
                    const selected = index === active;
                    return (
                      // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard handled by the combobox input
                      <div
                        key={command.id}
                        id={`${listId}-${index}`}
                        role="option"
                        aria-selected={selected}
                        tabIndex={-1}
                        onMouseMove={() => setActive(index)}
                        onClick={() => run(command)}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm",
                          selected ? "bg-surface-muted text-fg" : "text-fg-muted",
                        )}
                      >
                        {Icon ? (
                          <Icon
                            className={cn(
                              "h-4 w-4 shrink-0",
                              selected ? "text-brand-600 dark:text-brand-300" : "text-fg-faint",
                            )}
                            aria-hidden
                          />
                        ) : null}
                        <span className="min-w-0 flex-1 truncate">{command.label}</span>
                        {selected ? (
                          <CornerDownLeft
                            className="h-3.5 w-3.5 shrink-0 text-fg-faint"
                            aria-hidden
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
        <div className="flex items-center gap-4 border-t border-line bg-surface-muted/40 px-4 py-2 text-[11px] text-fg-subtle">
          <span>↑↓ to move</span>
          <span>↵ to open</span>
          <span className="ml-auto">⌘K / Ctrl K anywhere</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
