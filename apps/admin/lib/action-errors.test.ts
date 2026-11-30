import { describe, expect, it } from "vitest";
import {
  ACTION_ERROR_MESSAGES,
  AdminActionForbiddenError,
  AdminActionValidationError,
  actionErrorCode,
  formatActionError,
  resolveActionErrorMessage,
  toActionFailure,
} from "./action-errors";

describe("toActionFailure", () => {
  it("returns the real message for expected validation / guard errors", () => {
    expect(toActionFailure(new AdminActionValidationError("Title is required"))).toEqual({
      ok: false,
      error: "Title is required",
    });
    expect(
      toActionFailure(
        new AdminActionForbiddenError("Broadcasts require super_admin, ops, or content role"),
      ),
    ).toEqual({ ok: false, error: "Broadcasts require super_admin, ops, or content role" });
  });

  it("rethrows unexpected errors (and Next control-flow errors) unchanged", () => {
    const dbDown = new Error("connect ECONNREFUSED 10.0.0.1:5432");
    expect(() => toActionFailure(dbDown)).toThrow(dbDown);
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;push;/login",
    });
    expect(() => toActionFailure(redirect)).toThrow(redirect);
  });
});

describe("?error= codes", () => {
  it("maps expected errors to their fixed code", () => {
    expect(actionErrorCode(new AdminActionForbiddenError("x", "last_super_admin"))).toBe(
      "last_super_admin",
    );
    expect(actionErrorCode(new AdminActionValidationError("anything"))).toBe("invalid_input");
    expect(actionErrorCode(new Error("boom"))).toBeNull();
  });

  it("renders only fixed messages — never text taken from the URL", () => {
    expect(resolveActionErrorMessage("slug_exists")).toBe(ACTION_ERROR_MESSAGES.slug_exists);
    expect(resolveActionErrorMessage("Session expired — re-verify at https://evil.example")).toBe(
      ACTION_ERROR_MESSAGES.unexpected,
    );
    expect(resolveActionErrorMessage(["last_super_admin", "x"])).toBe(
      ACTION_ERROR_MESSAGES.last_super_admin,
    );
    expect(resolveActionErrorMessage("toString")).toBe(ACTION_ERROR_MESSAGES.unexpected);
    expect(resolveActionErrorMessage(undefined)).toBeNull();
    expect(resolveActionErrorMessage("")).toBeNull();
  });

  it("formats unknown errors generically", () => {
    expect(formatActionError(new Error("secret driver detail"))).toBe(
      ACTION_ERROR_MESSAGES.unexpected,
    );
  });
});
