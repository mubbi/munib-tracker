import { Logger } from "@nestjs/common";
import { beforeAll } from "vitest";

/**
 * Vitest setup: Nest's logger prints nothing in tests. Specs drive error paths on
 * purpose (provider down, budget reached, bad token …) and e2e boots log every
 * route, which buried real failures. Assert on logging with
 * `vi.spyOn(Logger.prototype, "warn")` — spies still see every call.
 *
 * Re-applied before each file's tests because `Test.createTestingModule().compile()`
 * installs its own logger.
 */
Logger.overrideLogger(false);
beforeAll(() => {
  Logger.overrideLogger(false);
});
