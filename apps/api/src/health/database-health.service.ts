import { Injectable, Optional } from "@nestjs/common";
import { DataSource } from "typeorm";

/** How long one probe result is reused, per instance. */
export const DATABASE_HEALTH_CACHE_MS = 5000;
/** A probe that has not answered by now counts as unreachable. */
export const DATABASE_HEALTH_TIMEOUT_MS = 2000;

/**
 * Database readiness for the public health probe.
 *
 * `GET /health` is unauthenticated, so the probe is deliberately cheap and
 * bounded: one `SELECT 1`, at most once per {@link DATABASE_HEALTH_CACHE_MS}
 * per instance (concurrent callers share the in-flight probe), so the endpoint
 * cannot be used to hammer the database. It answers a boolean only - no driver
 * message ever leaves this class.
 */
@Injectable()
export class DatabaseHealthService {
  private cached: { healthy: boolean; at: number } | null = null;
  private inFlight: Promise<boolean> | null = null;

  // Optional: the OpenAPI export module boots without a database.
  constructor(@Optional() private readonly dataSource?: DataSource) {}

  async isHealthy(): Promise<boolean> {
    const now = Date.now();
    if (this.cached && now - this.cached.at < DATABASE_HEALTH_CACHE_MS) {
      return this.cached.healthy;
    }
    this.inFlight ??= this.probe().then((healthy) => {
      this.cached = { healthy, at: Date.now() };
      this.inFlight = null;
      return healthy;
    });
    return this.inFlight;
  }

  private async probe(): Promise<boolean> {
    const dataSource = this.dataSource;
    if (!dataSource) return true;
    if (!dataSource.isInitialized) return false;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), DATABASE_HEALTH_TIMEOUT_MS);
    });
    const ping = dataSource.query("SELECT 1").then(
      () => true,
      () => false,
    );
    try {
      return await Promise.race([ping, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
