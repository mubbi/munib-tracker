import { type ApiCronJobId, CRON_RUN_ERROR_MAX_LENGTH } from "@munib-tracker/shared/admin-ops";
import { Injectable, Logger } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import type { Repository } from "typeorm";
import { CronRunEntity } from "../database/entities";

export function cronRunErrorMessage(error: unknown): string {
  const text =
    error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "error");
  return text.slice(0, CRON_RUN_ERROR_MAX_LENGTH);
}

/**
 * Writes one `cron_runs` row per API cron tick / sub-job run (D86) so the admin
 * Platform page can show the last run, status, duration and error. Callers wrap
 * only work that actually runs — never a throttled or lock-skipped tick.
 * Logging is best-effort: a failed insert is warned about and never changes the
 * job's own outcome.
 */
@Injectable()
export class CronRunRecorder {
  private readonly logger = new Logger(CronRunRecorder.name);

  constructor(
    @InjectRepository(CronRunEntity)
    private readonly runs: Repository<CronRunEntity>,
  ) {}

  /** Runs `fn`, records ok / error, and returns its result or rethrows its error. */
  async record<T>(jobId: ApiCronJobId, fn: () => Promise<T>): Promise<T> {
    const startedAt = new Date();
    try {
      const result = await fn();
      await this.write(jobId, startedAt, null);
      return result;
    } catch (error) {
      await this.write(jobId, startedAt, cronRunErrorMessage(error));
      throw error;
    }
  }

  private async write(
    jobId: ApiCronJobId,
    startedAt: Date,
    errorMessage: string | null,
  ): Promise<void> {
    const finishedAt = new Date();
    try {
      await this.runs.insert({
        bucketId: jobId,
        status: errorMessage === null ? "ok" : "error",
        jobIds: [],
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        errorMessage,
        startedAt,
        finishedAt,
      });
    } catch (error) {
      this.logger.warn(
        `could not record ${jobId} run: ${error instanceof Error ? error.name : "error"}`,
      );
    }
  }
}

/** Runs `fn` through the recorder when one is wired (production), else directly (unit tests). */
export function recordCronRun<T>(
  recorder: CronRunRecorder | undefined,
  jobId: ApiCronJobId,
  fn: () => Promise<T>,
): Promise<T> {
  return recorder ? recorder.record(jobId, fn) : fn();
}
