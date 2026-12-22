import type { RawBodyRequest } from "@nestjs/common";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Headers,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { GuestRetentionService } from "../auth/guest-retention.service";
import { resolveAccessToken } from "../auth/resolve-access-token";
import { CirclePushService } from "../circles/circle-push.service";
import { CircleRetentionService } from "../circles/circle-retention.service";
import { FamilyDigestService } from "../circles/family-digest.service";
import { assertCronSecret } from "../common/cron-secret";
import type { EnvironmentVariables } from "../config/env.schema";
import { CronRunRecorder, recordCronRun } from "../cron-runs/cron-run-recorder.service";
import { InboxRetentionService } from "../notifications/inbox-retention.service";
import {
  DispatchSurfaceJobDto,
  SurfacePushDispatchResponseDto,
  SurfacePushLifecycleDto,
  SurfacePushRegistrationResponseDto,
  UpsertSurfacePushDto,
} from "./dto/surface-push.dto";
import { SurfacePushService } from "./surface-push.service";
import { SurfacePushQStashService } from "./surface-push-qstash.service";

/**
 * The QStash callback body is parsed only after the signature check: with a
 * DTO-typed `@Body()` the global ValidationPipe ran first, so an unsigned
 * malformed body got a 400 instead of the 401 every unsigned call gets.
 */
function parseDispatchJobId(body: unknown): string {
  const jobId = body && typeof body === "object" ? (body as { jobId?: unknown }).jobId : undefined;
  if (typeof jobId !== "string" || jobId.trim() === "" || jobId.length > 128) {
    throw new BadRequestException("jobId must be a non-empty string");
  }
  return jobId;
}

@ApiTags("surface-push")
@Controller("surface-push")
export class SurfacePushController {
  constructor(
    private readonly surfacePushService: SurfacePushService,
    private readonly qstash: SurfacePushQStashService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    @Optional() private readonly familyDigest?: FamilyDigestService,
    @Optional() private readonly circleRetention?: CircleRetentionService,
    @Optional() private readonly circlePush?: CirclePushService,
    @Optional() private readonly guestRetention?: GuestRetentionService,
    @Optional() private readonly inboxRetention?: InboxRetentionService,
    @Optional() private readonly cronRuns?: CronRunRecorder,
  ) {}

  @Put()
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Register Expo or Web Push target and schedule Salah phase updates (guest + linked)",
  })
  @ApiOkResponse({ type: SurfacePushRegistrationResponseDto })
  upsert(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Body() dto: UpsertSurfacePushDto,
  ): Promise<SurfacePushRegistrationResponseDto> {
    return this.surfacePushService.upsert(resolveAccessToken(req, authorization), dto);
  }

  @Put(":registrationId/lifecycle")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Mark a surface registration as ended/dismissed and cancel jobs" })
  lifecycle(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Param("registrationId", ParseIntPipe) registrationId: number,
    @Body() dto: SurfacePushLifecycleDto,
  ): Promise<void> {
    return this.surfacePushService.lifecycle(
      resolveAccessToken(req, authorization),
      registrationId,
      dto,
    );
  }

  @Delete(":registrationId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Delete a surface push registration and cancel jobs" })
  delete(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Param("registrationId", ParseIntPipe) registrationId: number,
  ): Promise<void> {
    return this.surfacePushService.deleteRegistration(
      resolveAccessToken(req, authorization),
      registrationId,
    );
  }

  @Post("internal/deliver")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "QStash callback: deliver one scheduled surface push job" })
  @ApiBody({ type: DispatchSurfaceJobDto })
  async deliver(
    @Headers("upstash-signature") signature: string | undefined,
    @Req() req: RawBodyRequest<Request>,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    const valid = await this.qstash.verify(signature, req.rawBody);
    if (!valid) throw new UnauthorizedException("Invalid QStash signature");
    await this.surfacePushService.deliver(parseDispatchJobId(body));
    return { ok: true };
  }

  @Post("internal/dispatch-due")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Cron fallback: deliver due surface push jobs" })
  @ApiOkResponse({ type: SurfacePushDispatchResponseDto })
  async dispatchDue(
    @Headers("authorization") authorization: string | undefined,
  ): Promise<SurfacePushDispatchResponseDto> {
    this.assertInternalSecret(authorization);
    try {
      // D86: one `cron_runs` row per authenticated tick (sub-jobs log their own).
      return await recordCronRun(this.cronRuns, "api:surface-push-dispatch", () =>
        this.surfacePushService.dispatchDue(),
      );
    } finally {
      // Independent of the dispatch: a failed push run must not skip them.
      // D40: the same 1–5 min cron drives the weekly family digest (throttled,
      // idempotent, never throws). See docs/CIRCLES.md.
      await this.familyDigest?.maybeRun();
      // A4: circles retention (30-day deletions, D34 lapsed consent) runs here
      // too, so it never depends on circle traffic (throttled, idempotent).
      await this.circleRetention?.maybeRun();
      // Unverified guests (crawler renders / one-off bounces with no data) are
      // deleted 30 days after sign-up (throttled hourly, bounded, idempotent).
      await this.guestRetention?.maybeRun();
      // D81: read inbox rows after 90 days, all after 180; old cron_runs after
      // 30 (throttled hourly, bounded, idempotent, never throws).
      await this.inboxRetention?.maybeRun();
      // JOB-6: Expo receipts for circle / digest pushes prune dead push tokens
      // (bounded batch, never throws).
      await this.circlePush?.checkReceipts();
    }
  }

  private assertInternalSecret(authorization: string | undefined): void {
    assertCronSecret(
      authorization,
      this.config.get("SURFACE_PUSH_CRON_SECRET", { infer: true }),
      "surface push",
    );
  }
}
