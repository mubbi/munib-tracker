import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/contact-messages", () => ({
  CONTACT_RATE_LIMIT: 2,
  CONTACT_IP_RATE_LIMIT: 5,
  CONTACT_UNKNOWN_IP_RATE_LIMIT: 20,
  insertContactMessageWithinLimits: vi.fn(),
}));

import { CONTACT_ERROR_CODES } from "@/lib/contact-errors";
import { insertContactMessageWithinLimits } from "@/lib/contact-messages";
import messages from "@/messages/en";
import { POST } from "./route";

function makeRequest(body: unknown, ip = "203.0.113.1") {
  return new Request("http://localhost/api/contact", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": ip,
      "user-agent": "vitest",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const validBody = {
  name: "Aisha",
  email: "aisha@example.com",
  message: "Salaam, I have a question.",
};

const insertMock = vi.mocked(insertContactMessageWithinLimits);

describe("POST /api/contact", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgres://localhost/test";
    insertMock.mockResolvedValue({ status: "inserted", id: "msg-id" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it("returns 503 when DATABASE_URL is not configured", async () => {
    delete process.env.DATABASE_URL;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(makeRequest(validBody));
    expect(errors).toHaveBeenCalledWith("DATABASE_URL is not set; cannot store contact message.");
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.ok).toBeUndefined();
    expect(json.error).toBeTruthy();
    expect(json.code).toBe("not_configured");
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("stores the message and returns ok when configured", async () => {
    const res = await POST(makeRequest(validBody));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Aisha",
        email: "aisha@example.com",
        message: "Salaam, I have a question.",
        ipAddress: "203.0.113.1",
      }),
    );
  });

  it("returns 503 when insert fails", async () => {
    const failure = new Error("db down");
    insertMock.mockRejectedValue(failure);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(makeRequest(validBody));
    expect(res.status).toBe(503);
    expect(errors).toHaveBeenCalledWith("Failed to store contact message", failure);
  });

  it("silently accepts (200) but does not store when the honeypot is filled", async () => {
    const res = await POST(makeRequest({ ...validBody, company: "AcmeBot" }));
    expect(res.status).toBe(200);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("rejects an over-length message with 400", async () => {
    const res = await POST(makeRequest({ ...validBody, message: "x".repeat(5001) }));
    expect(res.status).toBe(400);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("rejects an over-length name with 400", async () => {
    const res = await POST(makeRequest({ ...validBody, name: "x".repeat(101) }));
    expect(res.status).toBe(400);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("rate-limits to 2 submissions per email in 24 hours", async () => {
    insertMock.mockResolvedValue({ status: "rate_limited_email" });
    const res = await POST(makeRequest(validBody));
    expect(res.status).toBe(429);
    await expect(res.json()).resolves.toMatchObject({ code: "rate_limited_email", limit: 2 });
  });

  it("rate-limits per client IP so rotating emails cannot flood the inbox", async () => {
    insertMock.mockResolvedValue({ status: "rate_limited_ip" });
    const res = await POST(makeRequest(validBody));
    expect(res.status).toBe(429);
    await expect(res.json()).resolves.toMatchObject({ code: "rate_limited_ip" });
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ ipAddress: "203.0.113.1", ipLimit: 5 }),
    );
  });

  it("applies the conservative shared limit (never skips) when the client IP is unknown", async () => {
    const res = await POST(
      new Request("http://localhost/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validBody),
      }),
    );
    expect(res.status).toBe(200);
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ ipAddress: "unknown", ipLimit: 20 }),
    );
  });

  it("keys IPv6 clients by their /64 so rotating inside it does not evade the limit", async () => {
    await POST(makeRequest(validBody, "2001:db8:1:2:aaaa:bbbb:cccc:dddd"));
    await POST(makeRequest(validBody, "2001:db8:1:2::9"));
    const keys = insertMock.mock.calls.map(([arg]) => arg.ipAddress);
    expect(keys).toEqual(["2001:db8:1:2::/64", "2001:db8:1:2::/64"]);
  });

  it("rejects an oversized chunked body (no Content-Length) while streaming", async () => {
    let pulled = 0;
    const chunk = new TextEncoder().encode("x".repeat(8 * 1024));
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 100) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const res = await POST(
      new Request("http://localhost/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.1" },
        body: stream,
        // @ts-expect-error Node's fetch requires duplex for stream bodies
        duplex: "half",
      }),
    );
    expect(res.status).toBe(413);
    // Stopped reading long before the 100 chunks were consumed.
    expect(pulled).toBeLessThan(20);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("counts body size in bytes, not UTF-16 units", async () => {
    // 12k three-byte characters = 36 KB of UTF-8 but only 12k UTF-16 units.
    const res = await POST(makeRequest({ ...validBody, padding: "€".repeat(12_000) }));
    expect(res.status).toBe(413);
  });

  it.each([
    ["text/plain", "text/plain"],
    ["form-urlencoded", "application/x-www-form-urlencoded"],
  ])("rejects a %s body with 415 (cross-site form posts)", async (_label, contentType) => {
    const res = await POST(
      new Request("http://localhost/api/contact", {
        method: "POST",
        headers: { "Content-Type": contentType },
        body: JSON.stringify(validBody),
      }),
    );
    expect(res.status).toBe(415);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("rejects an oversized body with 413 before parsing", async () => {
    const res = await POST(makeRequest({ ...validBody, padding: "x".repeat(40_000) }));
    expect(res.status).toBe(413);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("truncates an over-long forwarded IP to the column width", async () => {
    const res = await POST(makeRequest(validBody, "a".repeat(200)));
    expect(res.status).toBe(200);
    expect(insertMock).toHaveBeenCalledWith(expect.objectContaining({ ipAddress: "a".repeat(64) }));
  });

  it.each([
    ["malformed JSON", "{oops", "Invalid JSON", "invalid_json"],
    ["a JSON null body", "null", "Invalid JSON", "invalid_json"],
    ["a JSON array body", "[]", "Invalid JSON", "invalid_json"],
    ["a non-string name", { ...validBody, name: 42 }, "Invalid field type", "invalid_field_type"],
    [
      "an object message",
      { ...validBody, message: { a: 1 } },
      "Invalid field type",
      "invalid_field_type",
    ],
    [
      "a non-string honeypot",
      { ...validBody, company: ["x"] },
      "Invalid field type",
      "invalid_field_type",
    ],
    [
      "a name with a line break",
      { ...validBody, name: "Aisha\r\nBcc: x@y.z" },
      "Name contains invalid characters",
      "name_invalid",
    ],
    [
      "a message with a NUL byte",
      { ...validBody, message: "hi\u0000there" },
      "Message contains invalid characters",
      "message_invalid",
    ],
    ["a missing name", { ...validBody, name: "   " }, "Name required", "name_required"],
    [
      "a malformed email",
      { ...validBody, email: "not-an-email" },
      "Valid email required",
      "email_invalid",
    ],
    [
      "a missing email",
      { ...validBody, email: undefined },
      "Valid email required",
      "email_invalid",
    ],
    [
      "an over-length email",
      { ...validBody, email: `${"a".repeat(250)}@x.io` },
      "Valid email required",
      "email_invalid",
    ],
    ["a missing message", { ...validBody, message: "" }, "Message required", "message_required"],
  ])("rejects %s with 400", async (_label, body, error, code) => {
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error, code });
    expect(insertMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "the first x-forwarded-for hop",
      { "x-forwarded-for": "198.51.100.7, 10.0.0.1" },
      "198.51.100.7",
    ],
    ["an empty x-forwarded-for hop", { "x-forwarded-for": " ,10.0.0.1" }, "unknown"],
    ["an IPv6 x-real-ip (as its /64)", { "x-real-ip": "2001:db8:a:b::5" }, "2001:db8:a:b::/64"],
    ["x-real-ip", { "x-real-ip": " 192.0.2.4 " }, "192.0.2.4"],
    ["no IP headers", {}, "unknown"],
  ])("records the client IP from %s", async (_label, headers, ipAddress) => {
    const res = await POST(
      new Request("http://localhost/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(validBody),
      }),
    );
    expect(res.status).toBe(200);
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ ipAddress, userAgent: null }),
    );
  });

  // A client that controls X-Forwarded-For must not be able to send a value
  // that normalises to "" (which the limiter used to read as "no IP" and skip).
  it.each([["%eth0"], ["[]"], ["[%x]"], ["[ ]"], ["%"], ["[%eth0]:443"]])(
    "keys X-Forwarded-For %j to the shared unknown-IP bucket, never an empty address",
    async (forwarded) => {
      const res = await POST(makeRequest(validBody, forwarded));
      expect(res.status).toBe(200);
      expect(insertMock).toHaveBeenCalledWith(
        expect.objectContaining({ ipAddress: "unknown", ipLimit: 20 }),
      );
    },
  );
});

describe("POST /api/contact request framing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects a request without a Content-Type with 415", async () => {
    // A real Request adds text/plain for a string body, so build the bare shape.
    const request = { headers: new Headers(), body: null } as unknown as Request;
    const res = await POST(request);
    expect(res.status).toBe(415);
    expect((await res.json()).code).toBe("invalid_content_type");
  });

  it("rejects a declared Content-Length over the cap without reading the body", async () => {
    const getReader = vi.fn();
    const request = {
      headers: new Headers({ "content-type": "application/json", "content-length": "40000" }),
      body: { getReader },
    } as unknown as Request;
    const res = await POST(request);
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("body_too_large");
    expect(getReader).not.toHaveBeenCalled();
  });

  it("treats a body that fails mid-stream as invalid JSON", async () => {
    const request = {
      headers: new Headers({ "content-type": "application/json" }),
      body: {
        getReader: () => ({
          read: () => Promise.reject(new Error("connection reset")),
          cancel: () => Promise.resolve(),
        }),
      },
    } as unknown as Request;
    const res = await POST(request);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("invalid_json");
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("treats a missing body as invalid JSON", async () => {
    const res = await POST(
      new Request("http://localhost/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("invalid_json");
    expect(insertMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/contact streaming byte cap", () => {
  const MAX_BODY_BYTES = 32 * 1024;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgres://localhost/test";
    insertMock.mockResolvedValue({ status: "inserted", id: "msg-id" });
  });

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  function streamRequest(chunks: Uint8Array[], headers: Record<string, string> = {}) {
    const queue = [...chunks];
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = queue.shift();
        if (next) controller.enqueue(next);
        else controller.close();
      },
    });
    return new Request("http://localhost/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: stream,
      // @ts-expect-error Node's fetch requires duplex for stream bodies
      duplex: "half",
    });
  }

  /** A valid JSON body padded to exactly `bytes` UTF-8 bytes. */
  function paddedBody(bytes: number): Uint8Array {
    const base = JSON.stringify({ ...validBody, padding: "" });
    const encoded = new TextEncoder().encode(
      JSON.stringify({ ...validBody, padding: "x".repeat(bytes - base.length) }),
    );
    expect(encoded.byteLength).toBe(bytes);
    return encoded;
  }

  function split(bytes: Uint8Array, size: number): Uint8Array[] {
    const out: Uint8Array[] = [];
    for (let i = 0; i < bytes.byteLength; i += size) out.push(bytes.slice(i, i + size));
    return out;
  }

  it("accepts a chunked body of exactly the cap", async () => {
    const res = await POST(streamRequest(split(paddedBody(MAX_BODY_BYTES), 4096)));
    expect(res.status).toBe(200);
    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a chunked body one byte over the cap", async () => {
    const res = await POST(streamRequest(split(paddedBody(MAX_BODY_BYTES + 1), 4096)));
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("body_too_large");
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("still answers 413 when cancelling the over-cap stream fails", async () => {
    const cancel = vi.fn(() => Promise.reject(new Error("already closed")));
    let reads = 0;
    const request = {
      headers: new Headers({ "content-type": "application/json" }),
      body: {
        getReader: () => ({
          read: async () => {
            reads += 1;
            return { done: false, value: new Uint8Array(20 * 1024) };
          },
          cancel,
        }),
      },
    } as unknown as Request;
    const res = await POST(request);
    expect(res.status).toBe(413);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(reads).toBe(2);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("reassembles a multi-byte character split across chunks", async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ ...validBody, name: "Zayd €" }));
    const euro = bytes.indexOf(0xe2);
    const chunks = [
      bytes.slice(0, euro + 1),
      bytes.slice(euro + 1, euro + 2),
      bytes.slice(euro + 2),
    ];
    const res = await POST(streamRequest(chunks));
    expect(res.status).toBe(200);
    expect(insertMock).toHaveBeenCalledWith(expect.objectContaining({ name: "Zayd €" }));
  });

  it("treats an empty stream as invalid JSON", async () => {
    const res = await POST(streamRequest([]));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("invalid_json");
  });

  it("uses the first X-Forwarded-For entry as the client address", async () => {
    const res = await POST(
      streamRequest([new TextEncoder().encode(JSON.stringify(validBody))], {
        "x-forwarded-for": " 198.51.100.7 , 10.0.0.1",
        "x-real-ip": "192.0.2.1",
      }),
    );
    expect(res.status).toBe(200);
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ ipAddress: "198.51.100.7", ipLimit: 5 }),
    );
  });

  it("falls back to X-Real-IP and maps IPv4-mapped IPv6 to IPv4", async () => {
    await POST(
      streamRequest([new TextEncoder().encode(JSON.stringify(validBody))], {
        "x-real-ip": " ::ffff:198.51.100.9 ",
      }),
    );
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ ipAddress: "198.51.100.9", ipLimit: 5 }),
    );
  });

  it("caps the stored user agent at 512 characters", async () => {
    await POST(
      streamRequest([new TextEncoder().encode(JSON.stringify(validBody))], {
        "user-agent": "u".repeat(600),
      }),
    );
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ userAgent: "u".repeat(512), ipAddress: "unknown", ipLimit: 20 }),
    );
  });
});

describe("contact error codes", () => {
  it("has a contactForm catalog message for every code the API can return", () => {
    const errors: Record<string, string> = messages.contactForm.errors;
    for (const code of CONTACT_ERROR_CODES) {
      expect(errors[code], code).toEqual(expect.any(String));
    }
  });
});
