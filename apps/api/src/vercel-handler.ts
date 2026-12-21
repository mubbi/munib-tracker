import "reflect-metadata";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { INestApplication } from "@nestjs/common";
import express, { type Express } from "express";
import { type CreateAppOptions, createApp } from "./create-app";
import { connectRedisIfConfigured } from "./redis/redisClient";

/**
 * Webpack entry for Vercel (`dist/vercel-handler.js`).
 * Workspace packages are bundled here so Node never loads `.ts` package exports.
 *
 * Vercel Node functions receive Node `(req, res)` — pass them straight to Express.
 * Do **not** wrap with `serverless-http` (AWS Lambda provider): it returns an API
 * Gateway object and never writes to `res`, which hangs until the function timeout.
 */
export type VercelHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export type VercelHandlerDeps = {
  createApp: (options: CreateAppOptions) => Promise<INestApplication>;
  connectRedis: () => Promise<void>;
};

/**
 * Builds the handler. Boot runs once per warm instance; a failed boot is retried
 * by the next request on a **fresh** Express instance (the failed attempt may
 * already have registered middleware on its own, which a retry must not stack
 * a second copy onto), and the failed Nest app is closed first so its database
 * pool is not leaked on every retry.
 */
export function createVercelHandler(
  deps: VercelHandlerDeps = { createApp, connectRedis: connectRedisIfConfigured },
): VercelHandler {
  let ready: Promise<Express> | undefined;

  async function boot(): Promise<Express> {
    // Redis is optional — never block Nest/TypeORM boot on it.
    void deps.connectRedis();
    const expressApp = express();
    let nestApp: INestApplication | undefined;
    try {
      console.log("[vercel-handler] creating Nest app");
      nestApp = await deps.createApp({ express: expressApp });
      console.log("[vercel-handler] Nest create done; init()");
      await nestApp.init();
      console.log("[vercel-handler] ready");
      return expressApp;
    } catch (error) {
      await nestApp?.close().catch(() => undefined);
      throw error;
    }
  }

  function ensureReady(): Promise<Express> {
    ready ??= boot().catch((error: unknown) => {
      ready = undefined;
      throw error;
    });
    return ready;
  }

  return async function vercelHandler(req, res) {
    const expressApp = await ensureReady();
    expressApp(req, res);
  };
}

export default createVercelHandler();
