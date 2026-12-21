import { act } from "@testing-library/react-native";

import { useCategoryListEditing } from "@/components/zikr/use-zikr-list-editing";
import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import { __setZikrItemsForTests, zikrCategoryEntries } from "@/lib/zikr";
import { customAdhkarStore } from "@/stores/custom-adhkar-store";
import { useZikrListsRead } from "@/stores/zikr-lists-store";
import { defined } from "@/test-support/assert";
import { buildZikrItem } from "@/test-support/fixtures/zikr";
import { resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderHookWithTheme } from "@/test-support/render";
import { resetZikrListsStores } from "@/test-support/store";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

const FAJR_ONLY = buildZikrItem({
  id: "a-fajr",
  categoryId: "after_prayer",
  title: "After Fajr only",
  targetCount: 10,
  prayers: ["fajr"],
  prayerTargets: { fajr: 10 },
});

function useAfterSalahEditing() {
  return useCategoryListEditing("after_prayer", useZikrListsRead());
}

afterAll(() => __setZikrItemsForTests(loadZikrItemsSyncForTests()));

beforeEach(async () => {
  __setZikrItemsForTests([FAJR_ONLY]);
  resetToastMock();
  customAdhkarStore.setState({ items: [], isReady: true });
  await resetZikrListsStores();
});

describe("useCategoryListEditing — duplicate as my own", () => {
  it("keeps an after-Salah copy on the same Salah as the original", async () => {
    const { result } = await renderHookWithTheme(useAfterSalahEditing);
    const original = defined(result.current.entries[0], "the built-in entry");

    await act(async () => {
      await result.current.duplicate(original.id);
    });

    const copy = defined(
      zikrCategoryEntries("after_prayer").find((entry) => !entry.native),
      "the personal copy",
    );
    expect(copy.item.title).toBe("After Fajr only");
    expect(copy.item.prayers).toEqual(["fajr"]);
    expect(copy.item.prayerTargets).toEqual({ fajr: 10 });
    // The built-in is hidden, not deleted, and the copy sits right after it.
    expect(result.current.entries.map((entry) => [entry.id === original.id, entry.hidden])).toEqual(
      [
        [true, true],
        [false, false],
      ],
    );
  });
});
