import { Global, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { CronRunEntity } from "../database/entities";
import { CronRunRecorder } from "./cron-run-recorder.service";

/** Global so every cron entry point and sweep can log its runs (D86). */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([CronRunEntity])],
  providers: [CronRunRecorder],
  exports: [CronRunRecorder],
})
export class CronRunsModule {}
