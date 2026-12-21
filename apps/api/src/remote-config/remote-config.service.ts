import {
  buildRemoteConfig,
  defaultRemoteConfig,
  REMOTE_CONFIG_CACHE_SECONDS,
  type RemoteConfig,
} from "@munib-tracker/shared/remote-config";
import { Injectable, Logger } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import type { Repository } from "typeorm";
import { AppRemoteConfigEntity } from "../database/entities";

const CACHE_TTL_MS = REMOTE_CONFIG_CACHE_SECONDS * 1000;

/**
 * Serves the admin-edited kill switches + banner (D85). One small table, read at
 * most once per instance per cache window; a DB failure fails open to the
 * defaults (everything on, no banner) so an outage never disables features.
 */
@Injectable()
export class RemoteConfigService {
  private readonly logger = new Logger(RemoteConfigService.name);
  private cached: { config: RemoteConfig; expiresAt: number } | null = null;

  constructor(
    @InjectRepository(AppRemoteConfigEntity)
    private readonly rows: Repository<AppRemoteConfigEntity>,
  ) {}

  async get(now = Date.now()): Promise<RemoteConfig> {
    if (this.cached && this.cached.expiresAt > now) return this.cached.config;
    try {
      const rows = await this.rows.find({ select: { key: true, value: true } });
      const config = buildRemoteConfig(rows);
      this.cached = { config, expiresAt: now + CACHE_TTL_MS };
      return config;
    } catch (error) {
      this.logger.warn(
        `Remote config read failed; serving defaults: ${error instanceof Error ? error.message : String(error)}`,
      );
      // Not cached: the next request retries the database.
      return defaultRemoteConfig();
    }
  }
}
