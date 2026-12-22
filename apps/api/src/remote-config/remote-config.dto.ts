import { APP_VERSION_PLATFORMS } from "@munib-tracker/shared/app-version-platforms";
import { REMOTE_CONFIG_BANNER_SEVERITIES } from "@munib-tracker/shared/remote-config";
import { ApiProperty } from "@nestjs/swagger";

/** Mirrors `RemoteConfig["switches"]` in `@munib-tracker/shared/remote-config`. */
export class RemoteConfigSwitchesDto {
  @ApiProperty({ description: "Masjid finder search" })
  masjid_finder!: boolean;

  @ApiProperty({ description: "Joining a circle by Bluetooth nearby" })
  nearby_join!: boolean;

  @ApiProperty({ description: "Uploading cloud sync changes" })
  cloud_sync_upload!: boolean;

  @ApiProperty({ description: "Sign in with Google" })
  oauth_google!: boolean;

  @ApiProperty({ description: "Sign in with Apple" })
  oauth_apple!: boolean;

  @ApiProperty({ description: "Sign in with Facebook" })
  oauth_facebook!: boolean;
}

export class RemoteConfigBannerDto {
  @ApiProperty({
    description: "Changes on every edit; a dismissed banner shows again once changed",
  })
  id!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ enum: REMOTE_CONFIG_BANNER_SEVERITIES })
  severity!: (typeof REMOTE_CONFIG_BANNER_SEVERITIES)[number];

  @ApiProperty({
    enum: APP_VERSION_PLATFORMS,
    isArray: true,
    nullable: true,
    description: "Platforms that show the banner; null = every platform",
  })
  platforms!: (typeof APP_VERSION_PLATFORMS)[number][] | null;
}

export class RemoteConfigResponseDto {
  @ApiProperty({ type: RemoteConfigSwitchesDto })
  switches!: RemoteConfigSwitchesDto;

  @ApiProperty({ type: RemoteConfigBannerDto, nullable: true })
  banner!: RemoteConfigBannerDto | null;

  @ApiProperty({
    type: "object",
    additionalProperties: { type: "array", items: { type: "string" } },
    description:
      "Extra download sources (D91): pinned file SHA-256 → https URLs, tried before the " +
      "app's bundled sources. The app checks every download against the pinned digest.",
    example: {},
  })
  modelSources!: Record<string, string[]>;
}
