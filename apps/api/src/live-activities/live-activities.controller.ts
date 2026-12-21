import type { RawBodyRequest } from "@nestjs/common";
import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Post,
  Put,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { resolveAccessToken } from "../auth/resolve-access-token";
import { assertCronSecret } from "../common/cron-secret";
import type { EnvironmentVariables } from "../config/env.schema";
import { CronRunRecorder, recordCronRun } from "../cron-runs/cron-run-recorder.service";
import {
  DispatchLiveActivityJobDto,
  LiveActivityDispatchResponseDto,
  LiveActivityLifecycleDto,
  LiveActivityRegistrationResponseDto,
  UpsertLiveActivityDto,
} from "./dto/live-activity.dto";
import { LiveActivitiesService } from "./live-activities.service";
import { LiveActivityQStashService } from "./live-activity-qstash.service";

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

@ApiTags("live-activities")
@Controller("live-activities")
export class LiveActivitiesController {
  constructor(
    private readonly liveActivitiesService: LiveActivitiesService,
    private readonly qstash: LiveActivityQStashService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    @Optional() private readonly cronRuns?: CronRunRecorder,
  ) {}

  @Put()
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Register an ActivityKit push token and schedule phase boundary updates",
  })
  @ApiOkResponse({ type: LiveActivityRegistrationResponseDto })
  upsert(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Body() dto: UpsertLiveActivityDto,
  ): Promise<LiveActivityRegistrationResponseDto> {
    return this.liveActivitiesService.upsert(resolveAccessToken(req, authorization), dto);
  }

  @Put(":activityId/lifecycle")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Mark a Live Activity as ended/dismissed and cancel jobs" })
  lifecycle(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Param("activityId") activityId: string,
    @Body() dto: LiveActivityLifecycleDto,
  ): Promise<void> {
    return this.liveActivitiesService.lifecycle(
      resolveAccessToken(req, authorization),
      activityId,
      dto,
    );
  }

  @Post("internal/deliver")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "QStash callback: deliver one scheduled ActivityKit update" })
  @ApiBody({ type: DispatchLiveActivityJobDto })
  async deliver(
    @Headers("upstash-signature") signature: string | undefined,
    @Req() req: RawBodyRequest<Request>,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    const valid = await this.qstash.verify(signature, req.rawBody);
    if (!valid) throw new UnauthorizedException("Invalid QStash signature");
    await this.liveActivitiesService.deliver(parseDispatchJobId(body));
    return { ok: true };
  }

  @Post("internal/dispatch-due")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Cron fallback: deliver due ActivityKit jobs and clean expired tokens",
  })
  @ApiOkResponse({ type: LiveActivityDispatchResponseDto })
  async dispatchDue(
    @Headers("authorization") authorization: string | undefined,
  ): Promise<LiveActivityDispatchResponseDto> {
    this.assertInternalSecret(authorization);
    // D86: one `cron_runs` row per authenticated tick.
    return recordCronRun(this.cronRuns, "api:live-activity-dispatch", () =>
      this.liveActivitiesService.dispatchDue(),
    );
  }

  private assertInternalSecret(authorization: string | undefined): void {
    assertCronSecret(
      authorization,
      this.config.get("LIVE_ACTIVITY_CRON_SECRET", { infer: true }),
      "Live Activity",
    );
  }
}
