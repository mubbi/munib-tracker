import type { Breadcrumb, ErrorEvent, TransactionEvent } from "@sentry/react-native";

import { scrubBreadcrumb, scrubEvent, scrubSensitiveUrl, scrubTransaction } from "@/lib/sentry";

jest.mock("expo-constants", () => require("@/test-support/mocks/expo-constants").expoConstantsMock);

/**
 * Credential scrubbing edges (MOB-SEC-8) on top of `sentry.test.ts`: every
 * OAuth parameter name, case, fragments, several secrets in one string, nested
 * breadcrumb data and sensitive keys, and spans / trace contexts without URLs.
 */

const F = "[Filtered]";

describe("scrubSensitiveUrl", () => {
  it.each([
    [
      "access_token in a fragment",
      "/oauth#access_token=ya29.a0&token_type=bearer",
      `/oauth#access_token=${F}&token_type=bearer`,
    ],
    ["id_token", "/cb?id_token=eyJhbGciOi.x.y", `/cb?id_token=${F}`],
    ["refresh_token", "/cb?refresh_token=r1&x=1", `/cb?refresh_token=${F}&x=1`],
    ["code_verifier", "/token?code_verifier=abc123", `/token?code_verifier=${F}`],
    ["upper-case names", "/OAUTH?CODE=abc&STATE=def", `/OAUTH?CODE=${F}&STATE=${F}`],
    [
      "a TV pairing code before a query",
      "/auth/tv/pairing/AB12?poll=1",
      `/auth/tv/pairing/${F}?poll=1`,
    ],
    ["an upper-case invite path", "/CIRCLE/JOIN/AB12CD34", `/CIRCLE/JOIN/${F}`],
    ["an invite code in a fragment route", "/#/circle/join/AB12#x", `/#/circle/join/${F}#x`],
  ])("filters %s", (_label, input, expected) => {
    expect(scrubSensitiveUrl(input)).toBe(expected);
  });

  it("filters every secret in a string that carries several", () => {
    expect(
      scrubSensitiveUrl(
        "redirect /oauth?code=c1&state=s1 then /kids/link?token=mtl_aaaaaaaaaaaaaaaa and mtc_child_1",
      ),
    ).toBe(`redirect /oauth?code=${F}&state=${F} then /kids/link?token=${F} and ${F}`);
  });

  it("keeps look-alike parameters and words readable", () => {
    expect(scrubSensitiveUrl("/search?q=code&barcode=1&statement=x")).toBe(
      "/search?q=code&barcode=1&statement=x",
    );
    expect(scrubSensitiveUrl("/learn/postcode")).toBe("/learn/postcode");
    expect(scrubSensitiveUrl("submtl_abc")).toBe("submtl_abc");
  });

  it("is idempotent", () => {
    const once = scrubSensitiveUrl("/oauth?code=c1&state=s1#token=t");
    expect(scrubSensitiveUrl(once)).toBe(once);
  });
});

describe("scrubBreadcrumb", () => {
  it.each([
    "Authorization",
    "authorization",
    "accessToken",
    "access_token",
    "idToken",
    "refresh_token",
    "token",
    "code",
    "state",
  ])("filters the value of a %s key whatever it holds", (key) => {
    const crumb = scrubBreadcrumb({ data: { [key]: { nested: "x" }, status: 200 } });
    expect(crumb.data).toEqual({ [key]: F, status: 200 });
  });

  it("scrubs string values at any depth and leaves other values alone", () => {
    const crumb: Breadcrumb = {
      category: "fetch",
      data: {
        request: {
          url: "https://api.x/api/v1/circles/join/AB12",
          headers: { authorization: "Bearer x" },
        },
        status_code: 200,
        ok: true,
        timing: null,
      },
    };

    expect(scrubBreadcrumb(crumb)).toEqual({
      category: "fetch",
      data: {
        request: { url: `https://api.x/api/v1/circles/join/${F}`, headers: { authorization: F } },
        status_code: 200,
        ok: true,
        timing: null,
      },
    });
  });

  it("scrubs console breadcrumb arguments (arrays), including objects nested in arrays", () => {
    const crumb: Breadcrumb = {
      category: "console",
      message: "redirect",
      data: {
        logger: "console",
        arguments: [
          "opening /oauth2redirect?code=4/0AY&state=s1",
          { url: "/circle/join/AB12CD34", token: "secret", nested: ["mtl_linktoken123"] },
          [["/kids/link?token=mtc_child_1"], 42, null, true],
        ],
      },
    };

    expect(scrubBreadcrumb(crumb).data).toEqual({
      logger: "console",
      arguments: [
        `opening /oauth2redirect?code=${F}&state=${F}`,
        { url: `/circle/join/${F}`, token: F, nested: [F] },
        [[`/kids/link?token=${F}`], 42, null, true],
      ],
    });
    // Input untouched.
    const originalArgs = crumb.data?.arguments;
    if (!Array.isArray(originalArgs)) throw new Error("expected the original arguments array");
    expect(originalArgs[0]).toContain("code=4/0AY");
  });

  it("scrubs arrays in span data too", () => {
    const event = {
      type: "transaction",
      spans: [
        {
          span_id: "a",
          trace_id: "t",
          start_timestamp: 1,
          data: { urls: ["/circles/join/ZZ99", "/ok"] },
        },
      ],
    } as unknown as TransactionEvent;
    expect(scrubTransaction(event).spans?.[0]?.data).toEqual({
      urls: [`/circles/join/${F}`, "/ok"],
    });
  });

  it("terminates on a cyclic payload and still scrubs what it can reach", () => {
    const cyclic: Record<string, unknown> = { url: "/oauth?code=c1" };
    cyclic.self = cyclic;
    const list: unknown[] = ["mtl_aaaaaaaa"];
    list.push(list);
    cyclic.list = list;

    const out = scrubBreadcrumb({ data: { arguments: [cyclic] } }).data as {
      arguments: [{ url: string; self: unknown; list: unknown[] }];
    };
    const [first] = out.arguments;
    expect(first.url).toBe(`/oauth?code=${F}`);
    expect(first.self).toBe("[Circular]");
    expect(first.list).toEqual([F, "[Circular]"]);
  });

  it("bounds a deeply nested or very large payload instead of walking all of it", () => {
    let deep: unknown = "/oauth?code=deepsecret";
    for (let i = 0; i < 500; i += 1) deep = [deep];
    const huge = Array.from({ length: 100_000 }, (_, i) => `/circle/join/CODE${i}`);

    const out = scrubBreadcrumb({ data: { deep, huge } }).data as {
      deep: unknown;
      huge: unknown[];
    };

    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain("deepsecret");
    expect(serialized).not.toMatch(/CODE\d/);
    expect(out.huge.length).toBeLessThan(huge.length);
    expect(serialized.length).toBeLessThan(100_000);
  });

  it("keeps a breadcrumb that shares (but does not cycle through) an object", () => {
    const shared = { path: "/circle/join/AB12" };
    expect(scrubBreadcrumb({ data: { a: shared, b: [shared] } }).data).toEqual({
      a: { path: `/circle/join/${F}` },
      b: [{ path: `/circle/join/${F}` }],
    });
  });

  it("does not mutate the breadcrumb it was given", () => {
    const crumb: Breadcrumb = { message: "/oauth?code=c1", data: { to: "/tv-pair?code=X" } };
    scrubBreadcrumb(crumb);
    expect(crumb).toEqual({ message: "/oauth?code=c1", data: { to: "/tv-pair?code=X" } });
  });
});

describe("scrubEvent", () => {
  it("scrubs a URL and query string together and keeps the rest of the request", () => {
    const event = {
      type: undefined,
      request: {
        url: "https://my.munibtracker.app/circle/join/AB12?ref=qr",
        query_string: "token=mtl_x&ref=qr",
        method: "GET",
      },
    } as ErrorEvent;

    expect(scrubEvent(event).request).toEqual({
      url: `https://my.munibtracker.app/circle/join/${F}?ref=qr`,
      query_string: `token=${F}&ref=qr`,
      method: "GET",
    });
    // The original event object is untouched.
    expect(event.request?.url).toContain("AB12");
  });
});

describe("scrubTransaction", () => {
  it("scrubs a trace context's description and keeps spans without URLs", () => {
    const event = {
      type: "transaction",
      contexts: { trace: { trace_id: "t", span_id: "s", description: "/kids/link?token=mtl_x" } },
      spans: [{ span_id: "a", trace_id: "t", start_timestamp: 1, data: { count: 3 } }],
    } as unknown as TransactionEvent;

    const out = scrubTransaction(event);

    expect(out.contexts?.trace).toEqual({
      trace_id: "t",
      span_id: "s",
      description: `/kids/link?token=${F}`,
    });
    expect(out.spans).toEqual([
      { span_id: "a", trace_id: "t", start_timestamp: 1, data: { count: 3 } },
    ]);
  });

  it("filters sensitive keys in span data", () => {
    const event = {
      type: "transaction",
      spans: [
        { span_id: "a", trace_id: "t", start_timestamp: 1, data: { Authorization: "Bearer x" } },
      ],
    } as unknown as TransactionEvent;

    expect(scrubTransaction(event).spans?.[0]?.data).toEqual({ Authorization: F });
  });
});
