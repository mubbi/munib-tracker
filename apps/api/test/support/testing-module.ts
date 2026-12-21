import type { Provider, Type } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { Test, type TestingModule } from "@nestjs/testing";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthService } from "../../src/auth/auth.service";
import { OAuthProviderService } from "../../src/auth/oauth-provider.service";
import { TokenService } from "../../src/auth/token.service";
import { AttachmentStorageService } from "../../src/common/attachment-storage.service";
import { validateEnvironment } from "../../src/config/env.validation";
import {
  AppFeedbackEntity,
  AppRemoteConfigEntity,
  AuthSessionEntity,
  CIRCLE_ENTITIES,
  ContentReportAttachmentEntity,
  ContentReportEntity,
  CronRunEntity,
  DeletedAccountEntity,
  InAppNotificationEntity,
  LiveActivityPushJobEntity,
  LiveActivityPushTokenEntity,
  OssContentDownloadFailureEntity,
  PushTokenEntity,
  SurfacePushJobEntity,
  SurfacePushRegistrationEntity,
  SyncRecordEntity,
  UserEntity,
  UserMediaEntity,
} from "../../src/database/entities";
import { createInMemorySqliteOptions } from "../../src/database/in-memory-sqlite.options";
import { StubOAuthProviderService } from "./oauth-stub";

const ENTITIES = [
  UserEntity,
  AuthSessionEntity,
  SyncRecordEntity,
  ContentReportEntity,
  ContentReportAttachmentEntity,
  UserMediaEntity,
  AppFeedbackEntity,
  OssContentDownloadFailureEntity,
  InAppNotificationEntity,
  PushTokenEntity,
  LiveActivityPushTokenEntity,
  LiveActivityPushJobEntity,
  SurfacePushRegistrationEntity,
  SurfacePushJobEntity,
  DeletedAccountEntity,
  AppRemoteConfigEntity,
  CronRunEntity,
  ...CIRCLE_ENTITIES,
];

/**
 * Compiles a Nest testing module wired to a fresh in-memory SQLite database with
 * the real auth stack and a stubbed OAuth provider. Pass any extra providers the
 * suite under test needs (e.g. `SyncService`); they resolve against the same DB.
 * Pass `controllers` to mount routes for an in-process HTTP spec (supertest on
 * loopback via `module.createNestApplication()`).
 */
export function createAuthTestingModule(
  extraProviders: Provider[] = [],
  controllers: Type[] = [],
): Promise<TestingModule> {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
      JwtModule.register({ secret: "test-secret" }),
      TypeOrmModule.forRoot(createInMemorySqliteOptions(ENTITIES)),
      TypeOrmModule.forFeature(ENTITIES),
    ],
    providers: [
      AuthService,
      TokenService,
      AttachmentStorageService,
      { provide: OAuthProviderService, useClass: StubOAuthProviderService },
      ...extraProviders,
    ],
    controllers,
  }).compile();
}
