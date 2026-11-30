import { Controller, Get, HttpStatus, Res } from "@nestjs/common";
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { DatabaseHealthService } from "./database-health.service";

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(private readonly databaseHealth: DatabaseHealthService) {}

  @Get()
  @ApiOperation({
    summary: "Liveness and readiness probe",
    description:
      '200 `{ status: "ok" }` when the API can reach its database, 503 `{ status: "degraded" }` when it cannot. Status only - no detail.',
  })
  @ApiOkResponse({ description: "API is healthy" })
  @ApiServiceUnavailableResponse({ description: "The database is unreachable" })
  async getHealth(@Res({ passthrough: true }) res: Response): Promise<{ status: string }> {
    // Status only: this probe is unauthenticated, so it must not reveal whether
    // Redis is configured / connected (i.e. when rate limits are in fallback),
    // nor any database error text. The HTTP status carries the readiness signal.
    if (await this.databaseHealth.isHealthy()) {
      return { status: "ok" };
    }
    res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return { status: "degraded" };
  }
}
