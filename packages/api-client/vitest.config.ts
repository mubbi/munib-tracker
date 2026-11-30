import { COVERAGE_REPORTERS, ciReporting, NO_NETWORK_SETUP } from "@munib-tracker/vitest-config/ci";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...ciReporting,
    setupFiles: [NO_NETWORK_SETUP],
    globals: true,
    environment: "node",
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    coverage: {
      provider: "v8",
      reporter: COVERAGE_REPORTERS,
      reportsDirectory: "./coverage",
      // Orval output is generated; its behaviour is covered through the mutator.
      exclude: ["**/test-support/**", "src/generated/**"],
    },
  },
});
