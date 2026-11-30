import { Controller, Get } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";

@ApiTags("health")
@Controller()
export class RootController {
  @Get()
  @ApiOperation({ summary: "Root liveness probe" })
  @ApiOkResponse({ description: "API is reachable" })
  getRoot() {
    // Liveness only (the process answers); readiness is GET /api/v1/health.
    // Status only - see HealthController.
    return { status: "ok" };
  }
}
