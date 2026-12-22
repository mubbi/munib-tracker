import { Module } from "@nestjs/common";
import { AppFeedbackModule } from "./app-feedback/app-feedback.module";
import { AuthModule } from "./auth/auth.module";
import { CirclesModule } from "./circles/circles.module";
import { CommonModule } from "./common/common.module";
import { AppConfigModule } from "./config/config.module";
import { ContentReportsModule } from "./content-reports/content-reports.module";
import { CronRunsModule } from "./cron-runs/cron-runs.module";
import { DatabaseModule } from "./database/database.module";
import { HealthModule } from "./health/health.module";
import { LiveActivitiesModule } from "./live-activities/live-activities.module";
import { MasjidsModule } from "./masjids/masjids.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { OssContentFailuresModule } from "./oss-content-failures/oss-content-failures.module";
import { RemoteConfigModule } from "./remote-config/remote-config.module";
import { SurfacePushModule } from "./surface-push/surface-push.module";
import { SyncModule } from "./sync/sync.module";
import { UserMediaModule } from "./user-media/user-media.module";
import { VersionModule } from "./version/version.module";

@Module({
  imports: [
    AppConfigModule,
    CommonModule,
    DatabaseModule,
    CronRunsModule,
    HealthModule,
    AuthModule,
    SyncModule,
    ContentReportsModule,
    UserMediaModule,
    AppFeedbackModule,
    OssContentFailuresModule,
    NotificationsModule,
    LiveActivitiesModule,
    SurfacePushModule,
    VersionModule,
    RemoteConfigModule,
    MasjidsModule,
    CirclesModule,
  ],
})
export class AppModule {}
