import { describe, expect, it } from "vitest";
import {
  ACTION_ERROR_MESSAGES,
  type ActionErrorCode,
  AdminActionForbiddenError,
  AdminActionValidationError,
  actionErrorCode,
  formatActionError,
  isExpectedActionError,
} from "./action-errors";

describe("action error edge cases", () => {
  it("defaults the forbidden error's message and code", () => {
    const error = new AdminActionForbiddenError();
    expect(error).toMatchObject({ name: "AdminActionForbiddenError", message: "Forbidden" });
    expect(actionErrorCode(error)).toBe("forbidden");
  });

  it("collapses a code outside the fixed list to invalid_input (never echoes it into ?error=)", () => {
    const forged = new AdminActionValidationError(
      "x",
      "https://evil.example" as unknown as ActionErrorCode,
    );
    expect(actionErrorCode(forged)).toBe("invalid_input");
    // Inherited object keys are not codes either.
    const proto = new AdminActionForbiddenError("x", "constructor" as unknown as ActionErrorCode);
    expect(actionErrorCode(proto)).toBe("invalid_input");
  });

  it("keeps the message of an expected error when formatting", () => {
    expect(formatActionError(new AdminActionValidationError("Title is required"))).toBe(
      "Title is required",
    );
    expect(formatActionError("not even an Error")).toBe(ACTION_ERROR_MESSAGES.unexpected);
  });

  it("recognises only the two expected error classes", () => {
    expect(isExpectedActionError(new AdminActionValidationError("x"))).toBe(true);
    expect(isExpectedActionError(new AdminActionForbiddenError())).toBe(true);
    expect(isExpectedActionError(Object.assign(new Error("x"), { code: "forbidden" }))).toBe(false);
    expect(isExpectedActionError({ name: "AdminActionForbiddenError", code: "forbidden" })).toBe(
      false,
    );
    expect(actionErrorCode(null)).toBeNull();
  });
});
