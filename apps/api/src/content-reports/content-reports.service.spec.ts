import { getRepositoryToken } from "@nestjs/typeorm";
import type { Repository } from "typeorm";
import { beforeEach, describe, expect, it } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { AuthService } from "../auth/auth.service";
import { AuthProvider } from "../auth/dto/auth.dto";
import { ContentReportEntity } from "../database/entities";
import { resetContentReportRateLimits } from "./content-report-rate-limit";
import { ContentReportsService } from "./content-reports.service";

const samplePayload = {
  issueType: "incorrect_translation" as const,
  description: "The English translation does not match the Arabic meaning here.",
  suggestedCorrection: "Corrected translation text.",
  userReference: "Tafsir Ibn Kathir",
  content: {
    kind: "dua" as const,
    contentId: "daily-before-eating",
    route: "/dua/detail/daily-before-eating",
    locale: "en",
    snapshot: {
      title: "Before eating",
      arabic: "بِسْمِ اللَّهِ",
      translation: "In the name of Allah",
    },
  },
  appVersion: "1.0.0",
  platform: "ios",
};

describe("ContentReportsService", () => {
  let authService: AuthService;
  let contentReportsService: ContentReportsService;
  let reports: Repository<ContentReportEntity>;

  beforeEach(async () => {
    resetContentReportRateLimits();
    const module = await createAuthTestingModule([ContentReportsService]);
    authService = module.get(AuthService);
    contentReportsService = module.get(ContentReportsService);
    reports = module.get(getRepositoryToken(ContentReportEntity));
  });

  it("blocks guest accounts from submitting reports", async () => {
    const guest = await authService.createGuestSession({});

    await expect(contentReportsService.create(guest.accessToken, samplePayload)).rejects.toThrow(
      "Content reporting requires a linked account",
    );
  });

  it("creates a report for linked OAuth users", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });

    const report = await contentReportsService.create(session.accessToken, samplePayload);

    expect(report.id).toBeTruthy();
    expect(report.status).toBe("pending");
    expect(report.issueType).toBe("incorrect_translation");
    expect(report.content.contentId).toBe("daily-before-eating");
    expect(report.attachmentCount).toBe(0);
  });

  it("lists only the caller's reports", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
    await contentReportsService.create(session.accessToken, samplePayload);

    const list = await contentReportsService.list(session.accessToken);

    expect(list.total).toBe(1);
    expect(list.items[0]?.description).toBe(samplePayload.description);
  });

  it("returns the admin reply (D84) once the console has written one", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
    const created = await contentReportsService.create(session.accessToken, samplePayload);
    expect(created.adminReply).toBeNull();
    expect(created.repliedAt).toBeNull();

    const repliedAt = new Date("2026-12-22T10:00:00.000Z");
    await reports.update(created.id, { adminReply: "Fixed in the next update.", repliedAt });

    const list = await contentReportsService.list(session.accessToken);
    expect(list.items[0]).toMatchObject({
      adminReply: "Fixed in the next update.",
      repliedAt: repliedAt.toISOString(),
    });
    const detail = await contentReportsService.getById(session.accessToken, created.id);
    expect(detail.adminReply).toBe("Fixed in the next update.");
  });

  it("rejects invalid attachment mime types", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });

    await expect(
      contentReportsService.create(session.accessToken, samplePayload, [
        {
          buffer: Buffer.from("test"),
          mimetype: "application/pdf",
          originalname: "proof.pdf",
          size: 4,
        },
      ]),
    ).rejects.toThrow("Unsupported attachment type");
  });
});
