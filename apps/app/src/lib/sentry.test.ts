jest.mock("expo-constants", () => require("@/test-support/mocks/expo-constants").expoConstantsMock);

type SentryMock = {
  init: jest.Mock;
  captureException: jest.Mock;
  expoRouterIntegration: jest.Mock;
};

const ENV_KEYS = ["EXPO_PUBLIC_SENTRY_DSN", "EXPO_PUBLIC_SENTRY_ENABLED_IN_DEV"] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

type Constants = typeof import("@/test-support/mocks/expo-constants").mockExpoConstants;

/**
 * Fresh module (DSN + `initialized` are module state) with the given env and
 * expo-constants overrides (applied to the isolated registry's mock).
 */
function setup(
  env: Partial<Record<(typeof ENV_KEYS)[number], string>> = {},
  constants: Partial<Constants> = {},
) {
  for (const key of ENV_KEYS) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  let subject!: typeof import("@/lib/sentry");
  let sentry!: SentryMock;
  jest.isolateModules(() => {
    Object.assign(require("@/test-support/mocks/expo-constants").mockExpoConstants, constants);
    sentry = require("@sentry/react-native");
    subject = require("@/lib/sentry");
  });
  sentry.init.mockClear();
  return { ...subject, sentry };
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

describe("initSentry", () => {
  it("initializes once with the app release and router integration", () => {
    const { initSentry, sentry } = setup({}, { expoConfig: { slug: "munib", version: "2.1.0" } });
    initSentry();
    initSentry();
    expect(sentry.init).toHaveBeenCalledTimes(1);
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ release: "munib@2.1.0", attachStacktrace: true }),
    );
    expect(sentry.expoRouterIntegration).toHaveBeenCalledWith({ enableTimeToInitialDisplay: true });
  });

  it("falls back to default release names without an expo config", () => {
    const { initSentry, sentry } = setup({}, { expoConfig: null });
    initSentry();
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ release: "munib-tracker@0.0.0" }),
    );
  });

  it("disables native frame tracking inside Expo Go", () => {
    const { initSentry, sentry } = setup({}, { executionEnvironment: "storeClient" });
    initSentry();
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ enableNativeFramesTracking: false }),
    );
  });

  it.each([
    [{}, false],
    [{ EXPO_PUBLIC_SENTRY_ENABLED_IN_DEV: "true" }, true],
  ])("in dev builds, env %p → enabled=%p", (env, enabled) => {
    const { initSentry, sentry } = setup(env);
    initSentry();
    expect(sentry.init).toHaveBeenCalledWith(expect.objectContaining({ enabled, debug: enabled }));
  });

  it("enables production sampling in release builds", () => {
    const g = globalThis as { __DEV__?: boolean };
    const dev = g.__DEV__;
    g.__DEV__ = false;
    try {
      const { initSentry, sentry } = setup();
      initSentry();
      expect(sentry.init).toHaveBeenCalledWith(
        expect.objectContaining({
          enabled: true,
          debug: false,
          environment: "production",
          tracesSampleRate: 0.2,
        }),
      );
    } finally {
      g.__DEV__ = dev;
    }
  });

  it("stays off without a DSN", () => {
    const { initSentry, sentry } = setup({ EXPO_PUBLIC_SENTRY_DSN: "   " });
    initSentry();
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it("uses a custom DSN from the environment", () => {
    const { initSentry, sentry } = setup({ EXPO_PUBLIC_SENTRY_DSN: " https://key@sentry.test/1 " });
    initSentry();
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn: "https://key@sentry.test/1" }),
    );
  });
});

describe("captureAppException", () => {
  it("drops errors before Sentry is initialized", () => {
    const { captureAppException, sentry } = setup();
    captureAppException(new Error("early"));
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("forwards errors and context once initialized", () => {
    const { initSentry, captureAppException, sentry } = setup();
    initSentry();
    const error = new Error("boom");
    captureAppException(error, { tags: { area: "test" } });
    expect(sentry.captureException).toHaveBeenCalledWith(error, { tags: { area: "test" } });
  });
});

describe("credential scrubbing", () => {
  type Options = {
    beforeBreadcrumb: (b: Record<string, unknown>) => Record<string, unknown> | null;
    beforeSend: (e: Record<string, unknown>) => Record<string, unknown> | null;
    beforeSendTransaction: (e: Record<string, unknown>) => Record<string, unknown> | null;
  };

  function initOptions(): Options {
    const { initSentry, sentry } = setup();
    initSentry();
    return sentry.init.mock.calls[0][0] as Options;
  }

  it("filters OAuth codes, kids link tokens and TV pairing codes from URLs", () => {
    const { scrubSensitiveUrl } = setup();
    expect(scrubSensitiveUrl("/oauth2redirect?code=4/abc&state=xyz&lang=en")).toBe(
      "/oauth2redirect?code=[Filtered]&state=[Filtered]&lang=en",
    );
    expect(scrubSensitiveUrl("https://my.munibtracker.app/kids/link?token=mtl_secret")).toBe(
      "https://my.munibtracker.app/kids/link?token=[Filtered]",
    );
    expect(scrubSensitiveUrl("https://api.x/api/v1/auth/tv/pairing/AB12CD")).toBe(
      "https://api.x/api/v1/auth/tv/pairing/[Filtered]",
    );
    expect(scrubSensitiveUrl("/circles?tab=feed")).toBe("/circles?tab=feed");
  });

  it("scrubs navigation and fetch breadcrumbs", () => {
    const { beforeBreadcrumb } = initOptions();
    expect(
      beforeBreadcrumb({
        category: "navigation",
        message: "/oauth/apple?code=c1",
        data: { from: "/", to: "/tv-pair?code=AB12", params: { token: "mtl_x" }, status: 200 },
      }),
    ).toEqual({
      category: "navigation",
      message: "/oauth/apple?code=[Filtered]",
      data: {
        from: "/",
        to: "/tv-pair?code=[Filtered]",
        params: { token: "[Filtered]" },
        status: 200,
      },
    });
  });

  it("filters circle invite codes from app routes and API paths (MOB-SEC-8)", () => {
    const { scrubSensitiveUrl } = setup();
    expect(scrubSensitiveUrl("/circle/join/AB12CD34EF")).toBe("/circle/join/[Filtered]");
    expect(scrubSensitiveUrl("https://my.munibtracker.app/circle/join/AB12CD34EF?ref=qr")).toBe(
      "https://my.munibtracker.app/circle/join/[Filtered]?ref=qr",
    );
    expect(scrubSensitiveUrl("GET https://api.x/api/v1/circles/join/AB12CD34EF")).toBe(
      "GET https://api.x/api/v1/circles/join/[Filtered]",
    );
    // The bare join endpoint (code in the body) and other circle routes stay readable.
    expect(scrubSensitiveUrl("https://api.x/api/v1/circles/join")).toBe(
      "https://api.x/api/v1/circles/join",
    );
    expect(scrubSensitiveUrl("/circles/42/invites/7")).toBe("/circles/42/invites/7");
  });

  it("filters kids link and child-session tokens wherever they appear", () => {
    const { scrubSensitiveUrl } = setup();
    expect(scrubSensitiveUrl("/kids/link/mtl_abcdefghijklmnop1234")).toBe("/kids/link/[Filtered]");
    expect(scrubSensitiveUrl("munib-tracker://kids/link?t=mtl_abcdefghijklmnop")).toBe(
      "munib-tracker://kids/link?t=[Filtered]",
    );
    expect(scrubSensitiveUrl("Bearer mtc_childsessiontoken_1")).toBe("Bearer [Filtered]");
    expect(scrubSensitiveUrl("/kids/learn/html_basics")).toBe("/kids/learn/html_basics");
  });

  it("scrubs span, trace, request and name URLs of transactions", () => {
    const { beforeSendTransaction } = initOptions();
    expect(
      beforeSendTransaction({
        type: "transaction",
        transaction: "/circle/join/AB12CD34EF",
        request: {
          url: "https://my.munibtracker.app/kids/link?token=mtl_x",
          query_string: "token=mtl_x",
        },
        contexts: { trace: { trace_id: "t", data: { url: "/tv-pair?code=AB12" } } },
        spans: [
          {
            description: "GET https://api.x/api/v1/circles/join/AB12CD34EF",
            data: { "http.url": "https://api.x/api/v1/auth/tv/pairing/XY98", "http.method": "GET" },
          },
          { description: "ui.load", op: "ui" },
        ],
        breadcrumbs: [{ category: "navigation", data: { to: "/circle/join/AB12CD34EF" } }],
      }),
    ).toEqual({
      type: "transaction",
      transaction: "/circle/join/[Filtered]",
      request: {
        url: "https://my.munibtracker.app/kids/link?token=[Filtered]",
        query_string: "token=[Filtered]",
      },
      contexts: { trace: { trace_id: "t", data: { url: "/tv-pair?code=[Filtered]" } } },
      spans: [
        {
          description: "GET https://api.x/api/v1/circles/join/[Filtered]",
          data: {
            "http.url": "https://api.x/api/v1/auth/tv/pairing/[Filtered]",
            "http.method": "GET",
          },
        },
        { description: "ui.load", op: "ui" },
      ],
      breadcrumbs: [{ category: "navigation", data: { to: "/circle/join/[Filtered]" } }],
    });
  });

  it("drops transactions during a child session", () => {
    const { initSentry, setChildSessionPrivacy, sentry } = setup();
    setChildSessionPrivacy(true);
    initSentry();
    const { beforeSendTransaction } = sentry.init.mock.calls[0][0] as Options;
    expect(beforeSendTransaction({ type: "transaction", transaction: "/kids" })).toBeNull();
  });

  it("scrubs the request URL of error events", () => {
    const { beforeSend } = initOptions();
    expect(
      beforeSend({
        request: { url: "https://my.munibtracker.app/?code=x", query_string: "code=x" },
      }),
    ).toEqual({
      request: {
        url: "https://my.munibtracker.app/?code=[Filtered]",
        query_string: "code=[Filtered]",
      },
    });
  });
});

describe("isInjectedScriptEvent", () => {
  const event = (handled: boolean, ...files: (string | undefined)[]) =>
    ({
      exception: {
        values: [
          {
            type: "TypeError",
            mechanism: { type: "onunhandledrejection", handled },
            stacktrace: { frames: files.map((filename) => ({ filename })) },
          },
        ],
      },
    }) as unknown as Parameters<typeof import("@/lib/sentry").isInjectedScriptEvent>[0];
  const OURS = "app:///__common-8c74e1c0bbac2024ef2d0abe4727d8b2.js";

  it("matches an unhandled error raised only in numbered foreign chunks", () => {
    const { isInjectedScriptEvent } = setup();
    expect(isInjectedScriptEvent(event(false, "app:///200.js", "app:///200.js"))).toBe(true);
  });

  it("keeps everything that could be ours", () => {
    const { isInjectedScriptEvent } = setup();
    expect(isInjectedScriptEvent(event(false, "app:///200.js", OURS))).toBe(false);
    expect(isInjectedScriptEvent(event(false, OURS))).toBe(false);
    expect(isInjectedScriptEvent(event(true, "app:///200.js"))).toBe(false);
    expect(isInjectedScriptEvent(event(false, undefined))).toBe(false);
    expect(isInjectedScriptEvent(event(false))).toBe(false);
    expect(isInjectedScriptEvent({} as never)).toBe(false);
  });
});

describe("scrubbing edge cases", () => {
  it("keeps breadcrumbs without a message or data as they are", () => {
    const { scrubBreadcrumb } = setup();
    expect(scrubBreadcrumb({ category: "ui.click" })).toEqual({ category: "ui.click" });
  });

  it("returns an error event without a request untouched", () => {
    const { scrubEvent } = setup();
    const event = { message: "boom" } as never;
    expect(scrubEvent(event)).toBe(event);
  });

  it("scrubs a query string on a request without a URL", () => {
    const { scrubEvent } = setup();
    expect(scrubEvent({ request: { query_string: "code=x&lang=en" } } as never)).toEqual({
      request: { query_string: "code=[Filtered]&lang=en" },
    });
  });

  it("leaves a non-string query string alone", () => {
    const { scrubEvent } = setup();
    const query = [["code", "x"]];
    expect(scrubEvent({ request: { url: "/home?code=y", query_string: query } } as never)).toEqual({
      request: { url: "/home?code=[Filtered]", query_string: query },
    });
  });

  it("returns a bare transaction unchanged", () => {
    const { scrubTransaction } = setup();
    expect(scrubTransaction({ type: "transaction" } as never)).toEqual({ type: "transaction" });
  });

  it("scrubs a transaction request with only a structured query", () => {
    const { scrubTransaction } = setup();
    const query = { code: "x" };
    expect(
      scrubTransaction({ type: "transaction", request: { query_string: query } } as never),
    ).toEqual({ type: "transaction", request: { query_string: query } });
  });
});

describe("child-session privacy (NF-3.16)", () => {
  it("is off by default and reports its state", () => {
    const { isChildSessionPrivacyActive, setChildSessionPrivacy } = setup();
    expect(isChildSessionPrivacyActive()).toBe(false);
    setChildSessionPrivacy(true);
    expect(isChildSessionPrivacyActive()).toBe(true);
    setChildSessionPrivacy(false);
    expect(isChildSessionPrivacyActive()).toBe(false);
  });

  it("clears the Sentry user only once Sentry is initialized", () => {
    const { initSentry, setChildSessionPrivacy, sentry } = setup();
    // The global Sentry mock has no setUser; give this isolated copy one.
    const setUser = jest.fn();
    Object.assign(sentry, { setUser });
    setChildSessionPrivacy(true);
    expect(setUser).not.toHaveBeenCalled();
    initSentry();
    setChildSessionPrivacy(false);
    expect(setUser).not.toHaveBeenCalled();
    setChildSessionPrivacy(true);
    expect(setUser).toHaveBeenCalledWith(null);
  });

  it("sends crash data only and drops breadcrumbs during a child session", () => {
    const { initSentry, setChildSessionPrivacy, sentry } = setup();
    Object.assign(sentry, { setUser: jest.fn() });
    initSentry();
    setChildSessionPrivacy(true);
    const options = sentry.init.mock.calls[0][0] as {
      beforeSend: (e: Record<string, unknown>) => Record<string, unknown> | null;
      beforeBreadcrumb: (b: Record<string, unknown>) => Record<string, unknown> | null;
    };
    expect(
      options.beforeSend({
        message: "crash",
        user: { id: "u1" },
        request: { url: "/x" },
        breadcrumbs: [{ category: "nav" }],
      }),
    ).toEqual({ message: "crash" });
    expect(options.beforeBreadcrumb({ category: "navigation", message: "/kids" })).toBeNull();
  });
});
