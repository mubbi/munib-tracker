/**
 * Theme constants shared by the client `ThemeProvider` and the server root layout.
 *
 * Kept out of `theme-provider.tsx` on purpose: that file is `"use client"`, so the
 * server layout importing `THEME_INIT_SCRIPT` from it would get a client reference
 * instead of the script text, and the pre-paint theme script would never run.
 */

export const THEME_STORAGE_KEY = "admin-theme";

/** Runs before paint (injected in <head>) to set the theme class with no flash. */
export const THEME_INIT_SCRIPT = `(function(){try{var k="${THEME_STORAGE_KEY}";var t=localStorage.getItem(k);var m=window.matchMedia("(prefers-color-scheme: dark)").matches;var d=t==="dark"||((!t||t==="system")&&m);var c=document.documentElement.classList;c.add(d?"dark":"light");c.remove(d?"light":"dark");document.documentElement.style.colorScheme=d?"dark":"light";}catch(e){document.documentElement.classList.add("dark");}})();`;
