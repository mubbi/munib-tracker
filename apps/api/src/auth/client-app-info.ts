import { AsyncLocalStorage } from "node:async_hooks";
import {
  type AppVersionPlatform,
  isAppVersionPlatform,
} from "@munib-tracker/shared/app-version-platforms";
import { Injectable, type NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { APP_VERSION_REQUEST_HEADERS } from "../version/lib/app-version-response-headers";

/**
 * The client build behind a request (D82): X-App-Version / X-App-Platform,
 * validated. Session issue and refresh-token rotation stamp it on
 * `auth_sessions` so admin can count active devices per installed version.
 */
export interface ClientAppInfo {
  appVersion: string | null;
  appPlatform: AppVersionPlatform | null;
}

/** No client build: used outside a request and for sessions minted for another device. */
export const NO_CLIENT_APP_INFO: Readonly<ClientAppInfo> = Object.freeze({
  appVersion: null,
  appPlatform: null,
});

/** Semver-ish: 1–4 numeric parts, optional pre-release / build suffix, ≤ 32 chars. */
const APP_VERSION_PATTERN = /^\d{1,6}(\.\d{1,6}){0,3}([-+][0-9A-Za-z.-]{1,20})?$/;

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function parseClientAppInfo(headers: Request["headers"]): ClientAppInfo {
  const version = headerValue(headers[APP_VERSION_REQUEST_HEADERS.version])?.trim();
  const platform = headerValue(headers[APP_VERSION_REQUEST_HEADERS.platform])?.trim().toLowerCase();
  return {
    appVersion:
      version && version.length <= 32 && APP_VERSION_PATTERN.test(version) ? version : null,
    appPlatform: platform && isAppVersionPlatform(platform) ? platform : null,
  };
}

const storage = new AsyncLocalStorage<ClientAppInfo>();

/** The current request's client build, or nulls outside a request. */
export function currentClientAppInfo(): ClientAppInfo {
  return storage.getStore() ?? NO_CLIENT_APP_INFO;
}

export function runWithClientAppInfo<T>(info: ClientAppInfo, fn: () => T): T {
  return storage.run(info, fn);
}

/**
 * Columns to write on session issue / rotation: `lastSeenAt` always; version and
 * platform only when the client sent valid values, so a header-less request
 * (Apple web callback, curl) never erases what an app request recorded.
 *
 * `info` defaults to the current request's build. Pass {@link NO_CLIENT_APP_INFO}
 * when the session is for a different device than the caller (a phone claiming
 * a TV pairing), so the phone's build is never recorded for the TV.
 */
export function sessionClientStamp(
  now: Date,
  info: ClientAppInfo = currentClientAppInfo(),
): {
  lastSeenAt: Date;
  appVersion?: string;
  appPlatform?: AppVersionPlatform;
} {
  const { appVersion, appPlatform } = info;
  return {
    lastSeenAt: now,
    ...(appVersion ? { appVersion } : {}),
    ...(appPlatform ? { appPlatform } : {}),
  };
}

/** Binds the parsed headers to the rest of the request (auth routes). */
@Injectable()
export class ClientAppInfoMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    runWithClientAppInfo(parseClientAppInfo(req.headers), next);
  }
}
