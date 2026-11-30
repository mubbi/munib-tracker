import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type INestApplication, UnauthorizedException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTENT_REPORT_MAX_ATTACHMENT_BYTES,
  CONTENT_REPORT_MAX_ATTACHMENTS,
  CONTENT_REPORT_MAX_FIELD_BYTES,
  CONTENT_REPORT_MAX_FIELDS,
  ContentReportsController,
} from "../content-reports/content-reports.controller";
import { ContentReportsService } from "../content-reports/content-reports.service";
import { buildAuthUser } from "../test-support/fixtures/user";
import {
  USER_MEDIA_MAX_FIELD_BYTES,
  USER_MEDIA_MAX_FIELDS,
  UserMediaController,
} from "../user-media/user-media.controller";
import {
  USER_MEDIA_MAX_BYTES_LIMIT,
  USER_MEDIA_MAX_FILES,
  UserMediaService,
} from "../user-media/user-media.service";
import { AuthService } from "./auth.service";

const BEARER = { Authorization: "Bearer good-token" };
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const REPORT_PAYLOAD = JSON.stringify({
  issueType: "incorrect_translation",
  description: "The translation does not match the Arabic.",
  content: {
    kind: "dua",
    contentId: "daily-before-eating",
    route: "/dua/detail/daily-before-eating",
    locale: "en",
    snapshot: { title: "Before eating" },
  },
});

/**
 * In-process HTTP (supertest on loopback) over the two multipart routes, with
 * the real `AccessTokenGuard` and Multer limits and stubbed services.
 */
describe("multipart routes: AccessTokenGuard + Multer limits", () => {
  let app: INestApplication;
  const auth = { getCurrentUser: vi.fn() };
  const userMedia = { upload: vi.fn() };
  const reports = { create: vi.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [UserMediaController, ContentReportsController],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: UserMediaService, useValue: userMedia },
        { provide: ContentReportsService, useValue: reports },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    auth.getCurrentUser.mockReset().mockImplementation(async (token: string) => {
      if (token !== "good-token") throw new UnauthorizedException("Invalid or expired session");
      return buildAuthUser();
    });
    userMedia.upload.mockReset().mockResolvedValue([{ id: "m1" }]);
    reports.create.mockReset().mockResolvedValue({ id: "r1" });
  });

  const http = () => request(app.getHttpServer());

  /**
   * Sends only the start of a multipart upload whose declared size is `fileBytes`, then waits
   * for the response without ever finishing the body. A status that arrives while the body is
   * still incomplete proves the route answered before anything read the upload. (Streaming the
   * whole oversized body with supertest raced the server's early reply: the client could still
   * be writing when the socket closed and see ECONNRESET instead of the status.)
   */
  async function statusForUnfinishedUpload(
    path: string,
    fileField: string,
    fileBytes: number,
    fields: Array<[string, string]> = [],
  ): Promise<number> {
    const server = app.getHttpServer() as Server;
    if (!server.listening) {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    }
    const { port } = server.address() as AddressInfo;
    const boundary = "----munib-unfinished-upload";
    const head = [
      ...fields.map(
        ([name, value]) =>
          `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
      `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`,
    ].join("");
    const tail = `\r\n--${boundary}--\r\n`;
    const contentLength = Buffer.byteLength(head) + fileBytes + Buffer.byteLength(tail);

    return new Promise<number>((resolve, reject) => {
      let answered = false;
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path,
          method: "POST",
          headers: {
            "content-type": `multipart/form-data; boundary=${boundary}`,
            "content-length": String(contentLength),
          },
        },
        (res) => {
          answered = true;
          res.resume();
          resolve(res.statusCode ?? 0);
          req.destroy();
        },
      );
      req.on("error", (error) => {
        if (!answered) reject(error);
      });
      req.write(head);
      req.write(Buffer.alloc(16 * 1024));
    });
  }

  describe("POST /user-media", () => {
    it("rejects an anonymous upload with 401 before Multer reads the body", async () => {
      // Declared oversized and never finished: if Multer ran first it would wait for the body
      // (and then answer 413), so a 401 here means the guard answered first.
      const status = await statusForUnfinishedUpload(
        "/user-media",
        "files",
        USER_MEDIA_MAX_BYTES_LIMIT + 1,
      );
      expect(status).toBe(401);
      expect(auth.getCurrentUser).not.toHaveBeenCalled();
      expect(userMedia.upload).not.toHaveBeenCalled();
    });

    it("rejects a revoked session with 401", async () => {
      const res = await http()
        .post("/user-media")
        .set({ Authorization: "Bearer revoked" })
        .attach("files", PNG, "a.png");
      expect(res.status).toBe(401);
      expect(auth.getCurrentUser).toHaveBeenCalledWith("revoked");
      expect(userMedia.upload).not.toHaveBeenCalled();
    });

    it('treats the web "cookie" bearer marker without a cookie as anonymous', async () => {
      const res = await http()
        .post("/user-media")
        .set({ Authorization: "Bearer cookie" })
        .attach("files", PNG, "a.png");
      expect(res.status).toBe(401);
      expect(auth.getCurrentUser).not.toHaveBeenCalled();
    });

    it("accepts the full file and field budget (parts = files + fields)", async () => {
      let req = http().post("/user-media").set(BEARER);
      for (let i = 0; i < USER_MEDIA_MAX_FILES; i++) req = req.attach("files", PNG, `a${i}.png`);
      for (let i = 0; i < USER_MEDIA_MAX_FIELDS; i++) req = req.field(`f${i}`, "x");
      const res = await req;
      expect(res.status).toBe(201);
      expect(userMedia.upload).toHaveBeenCalledWith(
        "good-token",
        expect.arrayContaining([expect.objectContaining({ size: PNG.length })]),
      );
      expect(userMedia.upload.mock.calls[0]?.[1]).toHaveLength(USER_MEDIA_MAX_FILES);
    });

    it("rejects one text field over the field budget", async () => {
      let req = http().post("/user-media").set(BEARER);
      for (let i = 0; i <= USER_MEDIA_MAX_FIELDS; i++) req = req.field(`f${i}`, "x");
      const res = await req.attach("files", PNG, "a.png");
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Too many fields");
      expect(userMedia.upload).not.toHaveBeenCalled();
    });

    it("rejects a text field longer than the field size limit", async () => {
      const res = await http()
        .post("/user-media")
        .set(BEARER)
        .field("note", "x".repeat(USER_MEDIA_MAX_FIELD_BYTES + 1))
        .attach("files", PNG, "a.png");
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/^Field value too long/);
      expect(userMedia.upload).not.toHaveBeenCalled();
    });

    it("rejects one file over the file budget", async () => {
      let req = http().post("/user-media").set(BEARER);
      for (let i = 0; i <= USER_MEDIA_MAX_FILES; i++) req = req.attach("files", PNG, `a${i}.png`);
      const res = await req;
      expect(res.status).toBe(400);
      expect(userMedia.upload).not.toHaveBeenCalled();
    });

    it("rejects a file over the size limit with 413", async () => {
      const res = await http()
        .post("/user-media")
        .set(BEARER)
        .attach("files", Buffer.alloc(USER_MEDIA_MAX_BYTES_LIMIT + 1), "big.png");
      expect(res.status).toBe(413);
      expect(userMedia.upload).not.toHaveBeenCalled();
    });
  });

  describe("POST /content-reports", () => {
    it("rejects an anonymous report with 401 before Multer reads the body", async () => {
      const status = await statusForUnfinishedUpload(
        "/content-reports",
        "attachments",
        CONTENT_REPORT_MAX_ATTACHMENT_BYTES + 1,
        [["payload", REPORT_PAYLOAD]],
      );
      expect(status).toBe(401);
      expect(reports.create).not.toHaveBeenCalled();
    });

    it("accepts the full attachment and field budget", async () => {
      let req = http().post("/content-reports").set(BEARER).field("payload", REPORT_PAYLOAD);
      for (let i = 1; i < CONTENT_REPORT_MAX_FIELDS; i++) req = req.field(`legacy${i}`, "x");
      for (let i = 0; i < CONTENT_REPORT_MAX_ATTACHMENTS; i++) {
        req = req.attach("attachments", PNG, `a${i}.png`);
      }
      const res = await req;
      expect(res.status).toBe(201);
      expect(reports.create.mock.calls[0]?.[2]).toHaveLength(CONTENT_REPORT_MAX_ATTACHMENTS);
    });

    it("measures the payload field limit in bytes, not characters", async () => {
      // Arabic is 2 bytes per letter in UTF-8: the limit is in bytes, not characters.
      const res = await http()
        .post("/content-reports")
        .set(BEARER)
        .field("payload", "ب".repeat(CONTENT_REPORT_MAX_FIELD_BYTES / 2 + 1));
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/^Field value too long/);
      expect(reports.create).not.toHaveBeenCalled();
    });

    it("rejects one text field over the field budget", async () => {
      let req = http().post("/content-reports").set(BEARER).field("payload", REPORT_PAYLOAD);
      for (let i = 1; i <= CONTENT_REPORT_MAX_FIELDS; i++) req = req.field(`extra${i}`, "x");
      const res = await req;
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Too many fields");
      expect(reports.create).not.toHaveBeenCalled();
    });

    it("rejects one attachment over the budget", async () => {
      let req = http().post("/content-reports").set(BEARER).field("payload", REPORT_PAYLOAD);
      for (let i = 0; i <= CONTENT_REPORT_MAX_ATTACHMENTS; i++) {
        req = req.attach("attachments", PNG, `a${i}.png`);
      }
      const res = await req;
      expect(res.status).toBe(400);
      expect(reports.create).not.toHaveBeenCalled();
    });

    it("rejects an oversized attachment with 413", async () => {
      const res = await http()
        .post("/content-reports")
        .set(BEARER)
        .field("payload", REPORT_PAYLOAD)
        .attach("attachments", Buffer.alloc(CONTENT_REPORT_MAX_ATTACHMENT_BYTES + 1), "big.png");
      expect(res.status).toBe(413);
      expect(reports.create).not.toHaveBeenCalled();
    });
  });
});
