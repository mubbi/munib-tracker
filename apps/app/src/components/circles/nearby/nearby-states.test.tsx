import { fireEvent, screen } from "@testing-library/react-native";

import { mockNearbyPermissions, resetNearbyMocks } from "@/test-support/nearby";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/nearby/permissions", () => require("@/test-support/nearby").nearbyPermissionsMock);

import { NearbyBlocked, NearbyRationale } from "./nearby-states";

beforeEach(() => {
  resetNearbyMocks();
});

describe("NearbyRationale", () => {
  it("explains hosting and wires both buttons", async () => {
    const onContinue = jest.fn();
    const onCancel = jest.fn();
    await renderWithTheme(
      <NearbyRationale mode="advertise" onContinue={onContinue} onCancel={onCancel} />,
    );
    expect(screen.getByText("Use Bluetooth to find each other")).toBeTruthy();
    expect(screen.getByText(/Your phone shows this circle/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Continue"));
    await fireEvent.press(screen.getByText("Not now"));
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("explains joining without the location note when scanning doesn't need it", async () => {
    await renderWithTheme(
      <NearbyRationale mode="scan" onContinue={jest.fn()} onCancel={jest.fn()} />,
    );
    expect(screen.getByText(/Your phone looks for circles/)).toBeTruthy();
    expect(screen.queryByText(/needs the location permission/)).toBeNull();
  });

  it("adds the Android location note when scanning needs location services", async () => {
    mockNearbyPermissions.nearbyScanNeedsLocationServices.mockReturnValue(true);
    await renderWithTheme(
      <NearbyRationale mode="scan" onContinue={jest.fn()} onCancel={jest.fn()} />,
    );
    expect(screen.getByText(/needs the location permission/)).toBeTruthy();
  });

  it("never shows the location note while hosting", async () => {
    mockNearbyPermissions.nearbyScanNeedsLocationServices.mockReturnValue(true);
    await renderWithTheme(
      <NearbyRationale mode="advertise" onContinue={jest.fn()} onCancel={jest.fn()} />,
    );
    expect(screen.queryByText(/needs the location permission/)).toBeNull();
  });
});

describe("NearbyBlocked", () => {
  const onPlatform = usePlatformSwitch();

  it("offers no actions when the phone can't do nearby", async () => {
    await renderWithTheme(<NearbyBlocked reason="unsupported" onRetry={jest.fn()} />);
    expect(screen.getByText("Nearby isn't available on this phone")).toBeTruthy();
    expect(screen.getByText("Use the code or QR instead.")).toBeTruthy();
    expect(screen.queryByText("Try again")).toBeNull();
  });

  it("points iOS users to Control Center with only a retry", async () => {
    onPlatform({ OS: "ios" });
    const onRetry = jest.fn();
    await renderWithTheme(<NearbyBlocked reason="bluetoothOff" onRetry={onRetry} />);
    expect(screen.getByText("Bluetooth is off")).toBeTruthy();
    expect(screen.getByText("Turn on Bluetooth in Control Center, then try again.")).toBeTruthy();
    expect(screen.queryByText("Bluetooth settings")).toBeNull();
    await fireEvent.press(screen.getByText("Try again"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("opens Bluetooth settings on Android", async () => {
    onPlatform({ OS: "android" });
    await renderWithTheme(<NearbyBlocked reason="bluetoothOff" onRetry={jest.fn()} />);
    expect(screen.getByText("Turn on Bluetooth, then try again.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Bluetooth settings"));
    expect(mockNearbyPermissions.openBluetoothSettings).toHaveBeenCalledTimes(1);
  });

  it("opens app settings when the permission is blocked", async () => {
    await renderWithTheme(<NearbyBlocked reason="permissionBlocked" onRetry={jest.fn()} />);
    await fireEvent.press(screen.getByText("Open Settings"));
    expect(mockNearbyPermissions.openNearbyPermissionSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Try again")).toBeTruthy();
  });

  it("opens location settings when location services are off", async () => {
    await renderWithTheme(<NearbyBlocked reason="locationOff" onRetry={jest.fn()} />);
    expect(screen.getByText("Location services are off")).toBeTruthy();
    await fireEvent.press(screen.getByText("Location settings"));
    expect(mockNearbyPermissions.openLocationSettings).toHaveBeenCalledTimes(1);
  });

  it("only retries when the permission was denied once", async () => {
    const onRetry = jest.fn();
    await renderWithTheme(<NearbyBlocked reason="permissionDenied" onRetry={onRetry} />);
    expect(screen.getByText("Bluetooth permission needed")).toBeTruthy();
    expect(screen.queryByText("Open Settings")).toBeNull();
    await fireEvent.press(screen.getByText("Try again"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
