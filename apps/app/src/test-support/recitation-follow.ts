import { act } from "@testing-library/react-native";

import {
  IDLE_RECITATION,
  type RecitationFollowState,
  recitationFollowStore,
} from "@/lib/recitation-follow";

/**
 * Seeds the recitation follow-along store (`lib/recitation-follow.ts`) — what
 * the audio provider's driver would publish — so a reader under test highlights
 * an ayah / word without a real player:
 *
 *   beforeEach(resetRecitation);
 *   await setRecitation({ ayahKey: "2:255", reciting: true, position: 1.2, duration: 6 });
 *
 * `reciterDir` defaults to an unmapped reciter, so no word timings are fetched
 * and the word follows an even split of `duration` (pass `segments` keyed by
 * `segmentsKey(...)` with a mapped reciter to test real timings).
 */
export async function setRecitation(
  partial: Partial<RecitationFollowState> & Pick<RecitationFollowState, "ayahKey">,
): Promise<void> {
  await act(async () => {
    recitationFollowStore.setState({ reciterDir: "Unmapped_Test_Reciter", ...partial });
  });
}

/** Back to "nothing in the player" (call in `beforeEach`). */
export function resetRecitation(): void {
  recitationFollowStore.setState({ ...IDLE_RECITATION, segments: {} });
}
