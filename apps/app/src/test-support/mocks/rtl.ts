/**
 * `@/lib/rtl` with `useIsRTL` replaced by a `jest.fn` returning `false` (other
 * exports stay real), so one test can draw a right-to-left layout.
 *
 *   jest.mock("@/lib/rtl", () => require("@/test-support/mocks/rtl").rtlMock);
 *
 * Flip it with `jest.mocked(useIsRTL).mockReturnValue(true)` after importing
 * `useIsRTL` from `@/lib/rtl`; set it back to `false` in `afterEach`.
 */
export const rtlMock = {
  ...jest.requireActual<typeof import("@/lib/rtl")>("@/lib/rtl"),
  __esModule: true,
  useIsRTL: jest.fn(() => false),
};
