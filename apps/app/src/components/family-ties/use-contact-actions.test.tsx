import { act, renderHook } from "@testing-library/react-native";
import * as Linking from "expo-linking";
import { AppState, type AppStateStatus } from "react-native";

import { familyTiesActions } from "@/lib/family-ties/family-ties-store";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { usePlatform } from "@/test-support/platform";

import { useContactActions } from "./use-contact-actions";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("expo-linking", () => ({
  openURL: jest.fn(async () => true),
  canOpenURL: jest.fn(async () => false),
}));
jest.mock("@/lib/family-ties/family-ties-store", () => ({
  familyTiesActions: {
    logContact: jest.fn(async () => "log_1"),
    removeLog: jest.fn(async () => undefined),
  },
}));

let emit: (state: AppStateStatus) => void = () => {};

beforeEach(() => {
  resetToastMock();
  jest.mocked(familyTiesActions.logContact).mockClear();
  jest.mocked(Linking.openURL).mockClear();
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, handler) => {
    emit = handler as (state: AppStateStatus) => void;
    return { remove: jest.fn() } as never;
  });
});

describe("useContactActions", () => {
  it("logs the call once the person comes back from the dialer", async () => {
    const { result } = await renderHook(() => useContactActions());
    await act(async () => {
      await result.current.open("r1", "call", "+44 20 7946 0000");
    });
    expect(Linking.openURL).toHaveBeenCalledWith("tel:+442079460000");
    await act(async () => {
      emit("inactive");
      emit("background");
      emit("active");
    });
    expect(familyTiesActions.logContact).toHaveBeenCalledWith("r1", "call");
    // The confirmation toast offers Undo, which removes exactly that log.
    const [, options] = mockToast.show.mock.calls[0] as [string, { action: { onPress(): void } }];
    expect(options).toMatchObject({ type: "success", action: { label: "Undo" } });
    options.action.onPress();
    expect(familyTiesActions.removeLog).toHaveBeenCalledWith("log_1");
  });

  it("doesn't log when the iOS call confirmation is cancelled (never left the app)", async () => {
    const { result } = await renderHook(() => useContactActions());
    await act(async () => {
      await result.current.open("r1", "call", "+44 20 7946 0000");
    });
    await act(async () => {
      emit("inactive");
      emit("active");
    });
    expect(familyTiesActions.logContact).not.toHaveBeenCalled();
  });
});

describe("useContactActions — channels and edge cases", () => {
  afterEach(() => {
    jest.mocked(Linking.canOpenURL).mockReset().mockResolvedValue(false);
    jest.mocked(Linking.openURL).mockReset().mockResolvedValue(true);
    jest.mocked(familyTiesActions.logContact).mockReset().mockResolvedValue("log_1");
  });

  it("ignores app-state changes when no contact is pending", async () => {
    await renderHook(() => useContactActions());
    await act(async () => {
      emit("background");
      emit("active");
    });
    expect(familyTiesActions.logContact).not.toHaveBeenCalled();
  });

  it("opens sms: and logs it as a message", async () => {
    const { result } = await renderHook(() => useContactActions());
    await act(async () => {
      await result.current.open("r2", "sms", "+44 20 7946 0000");
    });
    expect(Linking.openURL).toHaveBeenCalledWith("sms:+442079460000");
    await act(async () => {
      emit("background");
      emit("active");
    });
    expect(familyTiesActions.logContact).toHaveBeenCalledWith("r2", "message");
    expect(mockToast.show).toHaveBeenCalledWith("Logged: Message", expect.anything());
  });

  it("WhatsApp uses the app scheme when it can be opened", async () => {
    jest.mocked(Linking.canOpenURL).mockResolvedValue(true);
    const { result } = await renderHook(() => useContactActions());
    await act(async () => {
      await result.current.open("r3", "whatsapp", "+44 20 7946 0000");
    });
    expect(Linking.openURL).toHaveBeenCalledWith("whatsapp://send?phone=442079460000");
  });

  it("WhatsApp falls back to wa.me when the scheme check fails", async () => {
    jest.mocked(Linking.canOpenURL).mockRejectedValue(new Error("not allow-listed"));
    const { result } = await renderHook(() => useContactActions());
    await act(async () => {
      await result.current.open("r3", "whatsapp", "+44 20 7946 0000");
    });
    expect(Linking.openURL).toHaveBeenCalledWith("https://wa.me/442079460000");
  });

  it.each(["call", "sms", "whatsapp"] as const)(
    "does nothing for %s without a phone number",
    async (channel) => {
      const { result } = await renderHook(() => useContactActions());
      await act(async () => {
        await result.current.open("r4", channel, undefined);
      });
      expect(Linking.openURL).not.toHaveBeenCalled();
    },
  );

  it("shows an error toast when the link can't be opened", async () => {
    jest.mocked(Linking.openURL).mockRejectedValue(new Error("no handler"));
    const { result } = await renderHook(() => useContactActions());
    await act(async () => {
      await result.current.open("r5", "call", "+44 20 7946 0000");
    });
    expect(mockToast.error).toHaveBeenCalledWith("Couldn't open that app on this device.");
    await act(async () => {
      emit("background");
      emit("active");
    });
    expect(familyTiesActions.logContact).not.toHaveBeenCalled();
  });

  it("skips the toast when the log wasn't recorded", async () => {
    jest.mocked(familyTiesActions.logContact).mockResolvedValue(null as never);
    const { result } = await renderHook(() => useContactActions());
    await act(async () => {
      await result.current.open("r6", "call", "+44 20 7946 0000");
    });
    await act(async () => {
      emit("background");
      emit("active");
    });
    expect(familyTiesActions.logContact).toHaveBeenCalledWith("r6", "call");
    expect(mockToast.show).not.toHaveBeenCalled();
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });

    it("WhatsApp goes straight to wa.me and the contact is logged right away", async () => {
      jest.mocked(Linking.canOpenURL).mockResolvedValue(true);
      const { result } = await renderHook(() => useContactActions());
      await act(async () => {
        await result.current.open("r7", "whatsapp", "+44 20 7946 0000");
      });
      expect(Linking.canOpenURL).not.toHaveBeenCalled();
      expect(Linking.openURL).toHaveBeenCalledWith("https://wa.me/442079460000");
      expect(familyTiesActions.logContact).toHaveBeenCalledWith("r7", "message");
    });
  });
});
