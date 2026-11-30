import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService, type JwtSignOptions } from "@nestjs/jwt";
import type { EnvironmentVariables } from "../config/env.schema";
import { resolveAccessTtl } from "../config/production-warnings";

export interface AccessTokenClaims {
  /** User id. */
  sub: string;
  /** Session id, so a session can be revoked server-side. */
  sid: string;
}

export interface SignedAccessToken {
  token: string;
  /** Seconds until expiry. */
  expiresIn: number;
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<EnvironmentVariables, true>,
  ) {}

  signAccessToken(userId: string, sessionId: string): SignedAccessToken {
    const configured = this.configService.get("JWT_ACCESS_TTL", { infer: true });
    // Bound the lifetime: a misconfigured `30d` (or `1y`, `2w`, a bare
    // millisecond count …) must not turn the access token into a long-lived
    // credential. The value is read with the signer's own grammar, then always
    // signed as normalised whole seconds, so nothing reaches `jsonwebtoken`
    // that it could read differently. Unset/unusable values use the 15m
    // default. Capped rather than refused at boot so an existing deployment
    // keeps running (clients just refresh sooner).
    const lifetimeSeconds = resolveAccessTtl(configured).seconds;
    const expiresIn = `${lifetimeSeconds}s`;
    const token = this.jwtService.sign(
      { sub: userId, sid: sessionId } satisfies AccessTokenClaims,
      {
        expiresIn,
        // Pin the symmetric algorithm on both sign and verify. Without it a
        // forged `alg: none` (or an RS/ES confusion) token could bypass HMAC
        // verification (CWE-347).
        algorithm: "HS256",
      } as JwtSignOptions,
    );
    const decoded = this.jwtService.decode(token) as { exp?: number; iat?: number } | null;
    const ttlSeconds = decoded?.exp && decoded.iat ? decoded.exp - decoded.iat : lifetimeSeconds;
    return { token, expiresIn: ttlSeconds };
  }

  verifyAccessToken(token: string): AccessTokenClaims {
    try {
      const payload = this.jwtService.verify<AccessTokenClaims>(token, {
        algorithms: ["HS256"],
      });
      if (!payload.sub || !payload.sid) {
        throw new Error("missing claims");
      }
      return { sub: payload.sub, sid: payload.sid };
    } catch {
      throw new UnauthorizedException("Invalid or expired access token");
    }
  }
}
