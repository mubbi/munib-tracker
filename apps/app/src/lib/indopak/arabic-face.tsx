import { createContext, type ReactNode, useContext } from "react";

/**
 * A reader-scoped Arabic face that replaces the user's Arabic typeface for every
 * `ThemedText type="arabic"` below it — the Indo-Pak script needs its own
 * Nastaleeq face (the Uthmani faces lack its letterforms and marks).
 */
export type ArabicFace = {
  fontFamily: string;
  /** Line height as a multiple of the font size. */
  lineHeightRatio: number;
};

const ArabicFaceContext = createContext<ArabicFace | null>(null);

export function ArabicFaceOverride({
  face,
  children,
}: {
  face: ArabicFace | null;
  children: ReactNode;
}) {
  return <ArabicFaceContext.Provider value={face}>{children}</ArabicFaceContext.Provider>;
}

export function useArabicFaceOverride(): ArabicFace | null {
  return useContext(ArabicFaceContext);
}
