import i18n from "@/i18n";
import {
  classifyRequestFailure,
  isNetworkFailure,
  isServerFailure,
  requestFailureMessage,
} from "@/lib/request-error";

function apiError(status: number): Error {
  return Object.assign(new Error(`HTTP ${status}`), { name: "ApiError", status });
}

describe("request-error", () => {
  it.each([
    new TypeError("Network request failed"),
    new TypeError("Failed to fetch"),
    new TypeError("Load failed"),
    new TypeError("NetworkError when attempting to fetch resource."),
    new Error("The Internet connection appears to be offline."),
    new Error("Request timed out"),
    new Error('java.net.UnknownHostException: Unable to resolve host "cdn.jsdelivr.net"'),
    new Error("The operation couldn’t be completed. Could not connect to the server."),
    Object.assign(new Error("masjid"), { kind: "offline" }),
    Object.assign(new Error("morphology"), { code: "no-connection" }),
  ])("treats %s as a connectivity failure", (error) => {
    expect(isNetworkFailure(error)).toBe(true);
    expect(classifyRequestFailure(error)).toBe("offline");
  });

  it.each([500, 502, 503, 429, 408])("treats API %i as a server failure", (status) => {
    expect(isServerFailure(apiError(status))).toBe(true);
    expect(classifyRequestFailure(apiError(status))).toBe("server");
  });

  it("leaves client errors, CDN errors and bugs generic", () => {
    expect(classifyRequestFailure(apiError(404))).toBe("unknown");
    expect(classifyRequestFailure(new Error("HTTP 500 from cdn"))).toBe("unknown");
    expect(classifyRequestFailure(new TypeError("x is undefined"))).toBe("unknown");
    expect(classifyRequestFailure(undefined)).toBe("unknown");
  });

  it("reads the message from strings and error-like objects", () => {
    expect(isNetworkFailure("Network request failed")).toBe(true);
    expect(isNetworkFailure({ message: "Failed to fetch" })).toBe(true);
    expect(isNetworkFailure({ message: 42 })).toBe(false);
    expect(isNetworkFailure(42)).toBe(false);
    expect(isNetworkFailure(null)).toBe(false);
  });

  it("treats a lazy chunk that could not download as offline", () => {
    const error = Object.assign(new Error("Loading module ./quran.js failed"), {
      name: "AsyncRequireError",
    });
    expect(classifyRequestFailure(error)).toBe("offline");
  });

  it("uses the API status over the message: 0 means no response", () => {
    expect(isNetworkFailure(apiError(0))).toBe(true);
    expect(isNetworkFailure(apiError(503))).toBe(false);
    expect(isServerFailure(apiError(0))).toBe(false);
  });

  it("falls back to the message when an ApiError carries no numeric status", () => {
    const noStatus = Object.assign(new Error("Failed to fetch"), {
      name: "ApiError",
      status: "n/a",
    });
    expect(isServerFailure(noStatus)).toBe(false);
    expect(isNetworkFailure(noStatus)).toBe(true);
    expect(isServerFailure(new Error("plain"))).toBe(false);
  });

  it("prefers a known-offline device over the error", () => {
    expect(classifyRequestFailure(apiError(500), false)).toBe("offline");
  });

  it("maps each kind to its message, with an optional generic fallback", () => {
    const t = i18n.t.bind(i18n);
    expect(requestFailureMessage(t, new TypeError("Failed to fetch"))).toBe(
      "This feature needs an internet connection. Connect and try again.",
    );
    expect(requestFailureMessage(t, apiError(500))).toBe(
      "Something went wrong on the Munib Tracker server. Please try again in a moment.",
    );
    expect(requestFailureMessage(t, new Error("bug"))).toBe("Couldn't load this. Try again.");
    expect(requestFailureMessage(t, new Error("bug"), { fallback: "Couldn't save." })).toBe(
      "Couldn't save.",
    );
  });
});
