import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { APP_NAME, APP_TAGLINE } from "@munib-tracker/shared/constants/branding";
import {
  type INestApplication,
  Logger,
  type LogLevel,
  RequestMethod,
  ValidationPipe,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { ExpressAdapter, type NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import type { Express } from "express";
import express from "express";
import helmet from "helmet";
import { DataSource } from "typeorm";
import { AppModule } from "./app.module";
import { AppOpenApiModule } from "./app.openapi.module";
import { trustProxyHops } from "./common/client-ip";
import { cookieCsrfProtection } from "./common/cookie-csrf.middleware";
import { SafeExceptionFilter } from "./common/safe-exception.filter";
import { type EnvironmentVariables, NodeEnvironment } from "./config/env.schema";
import { parseCorsOrigins } from "./config/env.validation";
import { collectProductionWarnings } from "./config/production-warnings";
import { assertPostgresUtf8Encoding } from "./database/postgres-connection";
import { APP_VERSION_CORS_EXPOSED_HEADERS } from "./version/lib/app-version-response-headers";

export type CreateAppOptions = {
  /** When set, Nest mounts on this Express instance (Vercel / serverless). */
  express?: Express;
  /**
   * Force Swagger UI on/off. Defaults to on only for local/dev (`NODE_ENV` is
   * not `production`) and never while exporting OpenAPI.
   */
  enableSwagger?: boolean;
};

/**
 * Webpack bundles `swagger-ui-dist/absolute-path.js` with a wrong `__dirname`
 * (`apps/api/dist`), so Nest's default asset path 404s. Resolve the real package.
 */
function resolveSwaggerUiDistPath(): string {
  const requireFromCwd = createRequire(join(process.cwd(), "package.json"));
  return dirname(requireFromCwd.resolve("swagger-ui-dist/package.json"));
}

function shouldEnableSwaggerUi(
  configService: ConfigService<EnvironmentVariables, true>,
  options: CreateAppOptions,
): boolean {
  if (process.env.EXPORT_OPENAPI === "true") {
    return false;
  }
  if (options.enableSwagger !== undefined) {
    return options.enableSwagger;
  }
  return configService.get("NODE_ENV", { infer: true }) !== NodeEnvironment.Production;
}

/**
 * Shared Nest bootstrap for local `listen()` and the Vercel serverless entry.
 * Returns the configured app; callers either `listen()` or `init()`.
 */
export async function createApp(
  options: CreateAppOptions = {},
): Promise<INestApplication | NestExpressApplication> {
  const rootModule = process.env.EXPORT_OPENAPI === "true" ? AppOpenApiModule : AppModule;

  // rawBody: true preserves Buffer for QStash signature verification on
  // POST /live-activities/internal/deliver (see Nest RawBodyRequest docs).
  // bodyParser: false — parsers are registered explicitly below. Nest 12 skips
  // its own global parsers when an Express layer named `jsonParser` /
  // `urlencodedParser` already exists, so the sync-scoped `express.json()` would
  // otherwise leave every other route without a parsed body (and no rawBody).
  const nestOptions = {
    rawBody: true as const,
    bodyParser: false,
    // The OpenAPI export (check:generate) only needs to hear about problems,
    // not every module and route being wired up.
    ...(process.env.EXPORT_OPENAPI === "true"
      ? { logger: ["error", "warn"] satisfies LogLevel[] }
      : {}),
  };
  const app = options.express
    ? await NestFactory.create<NestExpressApplication>(
        rootModule,
        new ExpressAdapter(options.express),
        nestOptions,
      )
    : await NestFactory.create<NestExpressApplication>(rootModule, nestOptions);

  const configService = app.get(ConfigService<EnvironmentVariables, true>);
  const corsOrigins = parseCorsOrigins(configService.get("CORS_ORIGINS", { infer: true }));
  const enableSwagger = shouldEnableSwaggerUi(configService, options);

  // Unsafe-but-bootable production configuration (no Redis, short cron
  // secrets, long-lived access tokens). Loud, but never a boot failure.
  const bootLogger = new Logger("Bootstrap");
  for (const warning of collectProductionWarnings({
    NODE_ENV: configService.get("NODE_ENV", { infer: true }),
    REDIS_URL: configService.get("REDIS_URL", { infer: true }),
    JWT_ACCESS_TTL: configService.get("JWT_ACCESS_TTL", { infer: true }),
    LIVE_ACTIVITY_CRON_SECRET: configService.get("LIVE_ACTIVITY_CRON_SECRET", { infer: true }),
    SURFACE_PUSH_CRON_SECRET: configService.get("SURFACE_PUSH_CRON_SECRET", { infer: true }),
    AUTH_TV_LEGACY_PAIRING: configService.get("AUTH_TV_LEGACY_PAIRING", { infer: true }),
    TRUST_PROXY_HOPS: configService.get("TRUST_PROXY_HOPS", { infer: true }),
    VERCEL: process.env.VERCEL,
  })) {
    bootLogger.warn(`[SECURITY] ${warning}`);
  }

  if (process.env.EXPORT_OPENAPI !== "true") {
    try {
      const dataSource = app.get(DataSource);
      if (dataSource.options.type === "postgres") {
        await assertPostgresUtf8Encoding((sql) => dataSource.query(sql));
      }
    } catch (error) {
      // DataSource may be absent in OpenAPI-only / sqlite test boots.
      if (error instanceof Error && error.message.includes("requires UTF8")) {
        throw error;
      }
    }
  }

  // Client IP for per-IP rate limits (`common/client-ip.ts`). Production runs
  // behind exactly one trusted proxy hop — Vercel's edge, which overwrites
  // `X-Forwarded-For` with the real client address — so `req.ip` is resolved
  // from that one hop and a client-forged first XFF value is ignored.
  // `TRUST_PROXY_HOPS` overrides for other hosts; local dev trusts no proxy.
  const proxyHops = trustProxyHops({
    TRUST_PROXY_HOPS: configService.get("TRUST_PROXY_HOPS", { infer: true }),
    VERCEL: process.env.VERCEL,
  });
  if (proxyHops > 0) {
    app.set("trust proxy", proxyHops);
  }

  // CORP default is `same-origin`, which blocks Expo web (`my.*` / :8081) from
  // embedding authenticated `/user-media/*/content` images served from the API
  // host (`api.*` / :3001). Auth still gates bytes; SameSite cookies are not
  // sent on cross-site embeds from unrelated origins.
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(cookieParser());
  // CSRF: an unsafe request authenticated by a session cookie must come from the
  // API itself or a CORS-allowlisted origin (SameSite=Lax alone still lets any
  // same-site subdomain submit forms). Bearer-token requests are unaffected.
  app.use(cookieCsrfProtection({ allowedOrigins: corsOrigins }));
  // Sync pushes whole blobs in one request. A full hafiz's Qur'an practice
  // memorization map (up to 6,236 compact records, ~470 KB) plus other changed
  // entities would exceed Express's 100 KB default. Scoped to the sync routes:
  // this parser runs before the global one, which then skips the parsed body.
  app.use("/api/v1/sync", express.json({ limit: "2mb" }));
  // Global parsers via Nest so `rawBody` (QStash signatures) is captured.
  app.useBodyParser("json");
  app.useBodyParser("urlencoded", { extended: true });
  // Only enable credentialed CORS against an explicit allowlist. When no origins
  // are configured, `corsOrigins` is `false` (deny) so we never reflect an
  // arbitrary origin back with `credentials: true`.
  app.enableCors({
    origin: corsOrigins,
    credentials: corsOrigins !== false,
    // `Retry-After` (429 from the shared limiter) must be readable by the web
    // app's cross-origin fetch, like the app-version headers.
    exposedHeaders: [...APP_VERSION_CORS_EXPOSED_HEADERS, "Retry-After"],
  });

  app.setGlobalPrefix("api/v1", {
    exclude: [{ path: "/", method: RequestMethod.GET }],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );
  // Logs only error class + method + route template + status — never request
  // or user values (no raw URL, body, IP or driver message).
  app.useGlobalFilters(new SafeExceptionFilter());

  if (process.env.EXPORT_OPENAPI === "true" || enableSwagger) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle(`${APP_NAME} API`)
      .setDescription(
        `Cloud sync, authentication, and backend services for ${APP_NAME}. ${APP_TAGLINE}`,
      )
      .setVersion("1.0")
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);

    if (process.env.EXPORT_OPENAPI === "true") {
      const outputPath = resolve(process.cwd(), "../../packages/api-contract/openapi.json");
      writeFileSync(outputPath, `${JSON.stringify(document, null, 2)}\n`);
      return app;
    }

    SwaggerModule.setup("docs", app, document, {
      customSwaggerUiPath: resolveSwaggerUiDistPath(),
    });
  }

  return app;
}

export function getListenPort(app: INestApplication): number {
  const configService = app.get(ConfigService<EnvironmentVariables, true>);
  return configService.get("PORT", { infer: true });
}
