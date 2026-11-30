import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, waitFor } from "@testing-library/react-native";

import { duroodFavoritesStore } from "@/stores/durood-favorites-store";
import { defined } from "@/test-support/assert";
import { lastCallArgs } from "@/test-support/mock-calls";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderHookWithTheme } from "@/test-support/render";

import { useDuroodSaveToggle } from "./use-durood-save-toggle";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

const order = () => duroodFavoritesStore.getState().order;

beforeEach(async () => {
  resetToastMock();
  await AsyncStorage.clear();
  duroodFavoritesStore.setState({ order: ["a", "b", "c"], updatedAt: undefined, isReady: true });
});

describe("useDuroodSaveToggle", () => {
  it("saves an unsaved durood in one tap, without a toast", async () => {
    const { result } = await renderHookWithTheme(() => useDuroodSaveToggle());
    await act(async () => result.current.toggleSaved("d"));
    await waitFor(() => expect(order()).toContain("d"));
    expect(mockToast.show).not.toHaveBeenCalled();
  });

  it("un-saves through the Undo toast, and Undo puts it back in its place", async () => {
    const { result } = await renderHookWithTheme(() => useDuroodSaveToggle());
    await act(async () => result.current.toggleSaved("b"));
    await waitFor(() => expect(order()).toEqual(["a", "c"]));
    const [title, options] = lastCallArgs(mockToast.show) as [
      string,
      { action?: { onPress: () => void } },
    ];
    expect(title).toBe("Removed from saved");

    await act(async () => defined(options.action, "Undo action").onPress());
    await waitFor(() => expect(order()).toEqual(["a", "b", "c"]));
  });
});
