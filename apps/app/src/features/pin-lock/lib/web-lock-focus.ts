import { type RefObject, useEffect } from "react";
import { Platform, type ViewInstance } from "react-native";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Marks everything outside `node` inert (no focus, no clicks, hidden from
 * assistive tech): each sibling of `node` and of every ancestor up to `<body>`,
 * which also covers portals (sheets, toasts) mounted beside the app root.
 * Returns the undo.
 */
export function inertOutside(node: HTMLElement): () => void {
  const changed: Element[] = [];
  let current: HTMLElement | null = node;
  while (current?.parentElement && current !== document.body) {
    for (const sibling of Array.from(current.parentElement.children)) {
      if (sibling === current || sibling.hasAttribute("inert")) continue;
      if (sibling.tagName === "SCRIPT" || sibling.tagName === "STYLE") continue;
      sibling.setAttribute("inert", "");
      changed.push(sibling);
    }
    current = current.parentElement;
  }
  return () => {
    for (const element of changed) element.removeAttribute("inert");
  };
}

/**
 * Web lock screen focus: while `active`, the rest of the page is inert (Tab
 * can't reach the app behind the lock, screen readers don't read it) and focus
 * moves into the lock — the first keypad key — so the PIN can be typed straight
 * away. Restored when the lock goes. No-op on native / TV.
 */
export function useWebLockFocus(ref: RefObject<ViewInstance | null>, active: boolean): void {
  useEffect(() => {
    if (Platform.OS !== "web" || !active || typeof document === "undefined") return;
    const node = ref.current as unknown as HTMLElement | null;
    if (!node || typeof node.querySelector !== "function") return;
    const restore = inertOutside(node);
    const previous = document.activeElement as HTMLElement | null;
    if (previous && !node.contains(previous)) previous.blur?.();
    node.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return restore;
  }, [ref, active]);
}
