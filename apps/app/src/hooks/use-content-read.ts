import { useTranslation } from "react-i18next";

import { useContentOverlayEpoch } from "@/hooks/use-content-overlay-epoch";
import { type KeyedRead, type ReadKeyPart, readKey, useKeyedRead } from "@/hooks/use-keyed-read";

/**
 * Reader for Learn / guide content accessors (`getJannahHubTopics()` …), which
 * read `i18n.language`, translated overlay packs and lazily loaded corpora at
 * call time. The reader re-keys when the app language changes, when an overlay
 * pack lands (`useContentOverlayEpoch`), and when any extra `versions` change —
 * pass `useEnsureContent(…).version` / a corpus-ready flag there.
 *
 * ```ts
 * const read = useContentRead(content.version);
 * const topics = useMemo(() => read(getJannahHubTopics), [read]);
 * ```
 *
 * Never list `i18n.language` or a version as a bare `useMemo` dep instead —
 * the React Compiler drops deps the callback does not reference (see
 * `use-keyed-read.ts`; enforced by `memo-deps-guard.test.ts`).
 */
export function useContentRead(...versions: ReadKeyPart[]): KeyedRead {
  const { i18n } = useTranslation();
  const overlayEpoch = useContentOverlayEpoch();
  return useKeyedRead(readKey([i18n.language, overlayEpoch, ...versions]));
}
