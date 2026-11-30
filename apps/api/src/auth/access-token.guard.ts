import { type CanActivate, type ExecutionContext, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { AuthService } from "./auth.service";
import { resolveAccessToken } from "./resolve-access-token";

/**
 * Rejects a request without a valid session (401) before any interceptor runs.
 *
 * Most routes authenticate inside their service. Multipart routes cannot wait
 * that long: Nest runs guards before interceptors, and the Multer interceptor
 * buffers the whole body, so without this guard an anonymous caller could make
 * the server hold megabytes per request. The handler still resolves the caller
 * itself - this guard only decides whether the body is read at all.
 *
 * Requires `AuthModule` in the importing module (it exports `AuthService`).
 */
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const authorization = req.headers?.authorization;
    const accessToken = resolveAccessToken(
      req,
      typeof authorization === "string" ? authorization : undefined,
    );
    await this.authService.getCurrentUser(accessToken);
    return true;
  }
}
