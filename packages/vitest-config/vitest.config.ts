import { COVERAGE_REPORTERS, ciReporting, NO_NETWORK_SETUP } from "@munib-tracker/vitest-config/ci";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...ciReporting,
    setupFiles: [NO_NETWORK_SETUP],
    globals: true,
    environment: "node",
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    // The config-coverage test imports every workspace's Vitest config.
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      reporter: COVERAGE_REPORTERS,
      reportsDirectory: "./coverage",
      exclude: ["**/test-support/**"],
    },
  },
});
