import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthModule } from "../auth/auth.module";
import {
  CronRunEntity,
  InAppNotificationEntity,
  PushTokenEntity,
  UserEntity,
} from "../database/entities";
import { InboxRetentionService } from "./inbox-retention.service";
import { NotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";
import { ReviewReactivationService } from "./review-reactivation.service";

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([UserEntity, InAppNotificationEntity, PushTokenEntity, CronRunEntity]),
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService, ReviewReactivationService, InboxRetentionService],
  // InboxRetentionService: ticked by the surface-push cron (`dispatch-due`).
  exports: [NotificationsService, ReviewReactivationService, InboxRetentionService],
})
export class NotificationsModule {}
