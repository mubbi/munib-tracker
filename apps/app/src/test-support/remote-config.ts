import type { RemoteConfigBanner, RemoteConfigSwitch } from "@munib-tracker/shared/remote-config";

import { __resetRemoteConfigForTests, remoteConfigStore } from "@/lib/remote-config";

/** D85: turn remote kill switches on / off for a test (the rest keep their value). */
export function setRemoteSwitches(switches: Partial<Record<RemoteConfigSwitch, boolean>>): void {
  const config = remoteConfigStore.getState().config;
  remoteConfigStore.setState({
    config: { ...config, switches: { ...config.switches, ...switches } },
  });
}

/** D85: show an ops banner (defaults: a dismissible warning on every platform). */
export function setRemoteBanner(overrides: Partial<RemoteConfigBanner> = {}): void {
  const config = remoteConfigStore.getState().config;
  remoteConfigStore.setState({
    config: {
      ...config,
      banner: {
        id: "b1",
        message: "Sync is slow today",
        severity: "warning",
        platforms: null,
        ...overrides,
      },
    },
  });
}

/** Back to the fail-open defaults (every switch on, no banner) and a cold module. */
export function resetRemoteConfig(): void {
  __resetRemoteConfigForTests();
}
