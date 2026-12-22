import { type TurboModule, TurboModuleRegistry } from "react-native";

import { captureAppException } from "@/lib/sentry";

interface NitroTurboModule extends TurboModule {
  install(): string | null | undefined;
}

let ready: boolean | null = null;

function installedProxy(): boolean {
  return (globalThis as { NitroModulesProxy?: unknown }).NitroModulesProxy != null;
}

/**
 * Can Nitro modules (`react-native-quick-crypto`) load in this native build?
 *
 * Requiring quick-crypto when Nitro's JSI bindings are missing throws while the
 * module initialises, and Metro reports a throw inside a lazy `require` as a
 * FATAL error (`guardedLoadModule` → `ErrorUtils.reportFatalError`), even
 * when the caller wraps the `require` in `try`. So callers check this first and
 * degrade instead (vault → `vault-unavailable`).
 *
 * The probe asks the `NitroModules` TurboModule for its install result, the
 * same call Nitro's own JS makes, but that call returns an error string and
 * never throws. Once Nitro has installed, later calls are no-ops.
 * Example: Nitro 0.36.1 on React Native 0.88 iOS never had its two-argument
 * `installJSIBindingsWithRuntime:callInvoker:` hook called (fixed in 0.36.2).
 */
export function isNitroReady(): boolean {
  if (ready != null) return ready;
  if (installedProxy()) {
    ready = true;
    return ready;
  }
  let problem: string | null = null;
  try {
    const nitro = TurboModuleRegistry.get<NitroTurboModule>("NitroModules");
    if (nitro == null) problem = "NitroModules TurboModule is not registered";
    else problem = nitro.install() ?? (installedProxy() ? null : "NitroModulesProxy missing");
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  ready = problem == null;
  if (problem != null) {
    // Once per launch: a broken native build, not something the user did.
    captureAppException(new Error(`Nitro unavailable: ${problem}`), {
      level: "warning",
      tags: { area: "nitro" },
    });
  }
  return ready;
}

/** Tests only: forget the cached probe result. */
export function resetNitroReadyForTests(): void {
  ready = null;
}
