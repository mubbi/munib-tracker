import { type MiddlewareConsumer, Module, type NestModule } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { TypeOrmModule } from "@nestjs/typeorm";
import type { EnvironmentVariables } from "../config/env.schema";
import { AuthSessionEntity, UserEntity } from "../database/entities";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { AuthOAuthService } from "./auth-oauth.service";
import { ClientAppInfoMiddleware } from "./client-app-info";
import { GuestRetentionService } from "./guest-retention.service";
import { OAuthProviderService } from "./oauth-provider.service";
import { TokenService } from "./token.service";

@Module({
  imports: [
    TypeOrmModule.forFeature([UserEntity, AuthSessionEntity]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvironmentVariables, true>) => ({
        secret: configService.get("JWT_SECRET", { infer: true }),
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthOAuthService,
    TokenService,
    OAuthProviderService,
    GuestRetentionService,
  ],
  // GuestRetentionService: ticked by the surface-push cron (`dispatch-due`).
  exports: [AuthService, GuestRetentionService],
})
export class AuthModule implements NestModule {
  /** Session issue / rotation stamps the client build (D82) — auth routes only. */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(ClientAppInfoMiddleware).forRoutes(AuthController);
  }
}
