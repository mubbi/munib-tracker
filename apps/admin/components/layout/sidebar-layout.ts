/**
 * Sidebar sizing shared by the client `Sidebar` and the server dashboard layout.
 *
 * Kept out of `sidebar.tsx` on purpose: that file is `"use client"`, so a server
 * component importing a constant from it receives a client reference (a function),
 * not the string — `cn()` drops it and the content slides under the fixed sidebar.
 */

/** Desktop sidebar width — keep in sync with `SIDEBAR_OFFSET_CLASS`. */
export const SIDEBAR_WIDTH_CLASS = "w-64";
/** Left padding applied to the main content so it clears the fixed desktop sidebar. */
export const SIDEBAR_OFFSET_CLASS = "lg:pl-64";
