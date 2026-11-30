import type { CreateContentReportPayload } from "@munib-tracker/shared/types/content-report";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import {
  clearContentReportQueueForTests,
  enqueueContentReport,
  flushContentReportQueue,
  readContentReportQueueForTests,
} from "@/lib/content-report-queue";

const payload: CreateContentReportPayload = {
  issueType: "typo",
  description: "There is a spelling mistake in this dua translation text.",
  content: {
    kind: "dua",
    contentId: "daily-before-eating",
    route: "/dua/detail/daily-before-eating",
    locale: "en",
  },
};

jest.mock("@/lib/content-report-api", () => {
  const actual = jest.requireActual<typeof import("@/lib/content-report-api")>(
    "@/lib/content-report-api",
  );
  return {
    ...actual,
    submitContentReport: jest.fn(),
  };
});

const { submitContentReport, isOfflineReportError } = jest.requireMock(
  "@/lib/content-report-api",
) as {
  submitContentReport: jest.Mock;
  isOfflineReportError: typeof import("@/lib/content-report-api").isOfflineReportError;
};

describe("content-report-queue", () => {
  beforeEach(async () => {
    await clearContentReportQueueForTests();
    submitContentReport.mockReset();
  });

  it("enqueues and reads back a report payload", async () => {
    await enqueueContentReport(payload, []);

    const queue = await readContentReportQueueForTests();
    expect(queue).toHaveLength(1);
    expect(queue[0]?.payload.description).toBe(payload.description);
    expect(queue[0]?.payload.content.contentId).toBe("daily-before-eating");
  });

  it("persists queue in AsyncStorage", async () => {
    await enqueueContentReport(
      {
        issueType: "other",
        description: "Another valid report description here.",
        content: {
          kind: "screen",
          contentId: "/settings",
          route: "/settings",
          locale: "en",
        },
      },
      [],
    );

    const raw = await AsyncStorage.getItem(DB_KEYS.contentReportQueue);
    expect(raw).toContain("Another valid report description");
  });

  it("clears legacy v1 queue that may contain 5xx-poisoned payloads", async () => {
    await AsyncStorage.setItem(
      DB_KEYS.contentReportQueue,
      JSON.stringify([
        {
          id: "queued-old",
          createdAt: new Date().toISOString(),
          payload,
          attachments: [],
        },
      ]),
    );

    const queue = await readContentReportQueueForTests();
    expect(queue).toHaveLength(0);
  });

  it("keeps items when flush hits an offline error", async () => {
    await enqueueContentReport(payload, []);
    submitContentReport.mockRejectedValue(new TypeError("Failed to fetch"));

    const sent = await flushContentReportQueue("token");
    expect(sent).toBe(0);
    expect(await readContentReportQueueForTests()).toHaveLength(1);
  });

  it("drops items on permanent HTTP failures so they are not retried", async () => {
    const { ApiError } = jest.requireActual<typeof import("@munib-tracker/api-client")>(
      "@munib-tracker/api-client",
    );
    await enqueueContentReport(payload, []);
    submitContentReport.mockRejectedValue(new ApiError("Internal server error", 500, {}));

    const sent = await flushContentReportQueue("token");
    expect(sent).toBe(0);
    expect(await readContentReportQueueForTests()).toHaveLength(0);
  });

  it("stores attachments as data URLs and re-sends them on flush", async () => {
    const attachment = {
      uri: "data:image/png;base64,AAA",
      mimeType: "image/png",
      filename: "a.png",
    };
    await enqueueContentReport(payload, [attachment]);
    expect((await readContentReportQueueForTests())[0]?.attachments).toEqual([
      { dataUrl: attachment.uri, mimeType: "image/png", filename: "a.png" },
    ]);
    submitContentReport.mockResolvedValue({ id: "r1" });

    await expect(flushContentReportQueue("token")).resolves.toBe(1);
    expect(submitContentReport).toHaveBeenCalledWith("token", payload, [attachment]);
    expect(await readContentReportQueueForTests()).toEqual([]);
  });

  it("does nothing when the queue is empty", async () => {
    await expect(flushContentReportQueue("token")).resolves.toBe(0);
    expect(submitContentReport).not.toHaveBeenCalled();
  });

  describe("with a stored queue of the current schema", () => {
    const store = async (raw: string) => {
      await readContentReportQueueForTests(); // stamps the schema version
      await AsyncStorage.setItem(DB_KEYS.contentReportQueue, raw);
    };

    it("treats a non-array value as empty", async () => {
      await store(JSON.stringify({ not: "a list" }));
      expect(await readContentReportQueueForTests()).toEqual([]);
    });

    it("treats corrupt JSON as empty", async () => {
      await store("{not json");
      expect(await readContentReportQueueForTests()).toEqual([]);
    });

    it("skips empty slots while flushing the rest", async () => {
      await store(JSON.stringify([null, { id: "q", createdAt: "x", payload, attachments: [] }]));
      submitContentReport.mockResolvedValue({ id: "r1" });
      await expect(flushContentReportQueue("token")).resolves.toBe(1);
      expect(submitContentReport).toHaveBeenCalledTimes(1);
    });
  });
});

describe("isOfflineReportError", () => {
  it("treats network TypeError as offline", () => {
    expect(isOfflineReportError(new TypeError("Failed to fetch"))).toBe(true);
  });

  it("does not treat HTTP 500 as offline", () => {
    const { ApiError } = jest.requireActual<typeof import("@munib-tracker/api-client")>(
      "@munib-tracker/api-client",
    );
    expect(isOfflineReportError(new ApiError("Internal server error", 500, {}))).toBe(false);
  });
});
