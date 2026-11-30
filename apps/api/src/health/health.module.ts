import { Module } from "@nestjs/common";
import { DatabaseHealthService } from "./database-health.service";
import { HealthController } from "./health.controller";
import { RootController } from "./root.controller";

@Module({
  controllers: [RootController, HealthController],
  providers: [DatabaseHealthService],
})
export class HealthModule {}
