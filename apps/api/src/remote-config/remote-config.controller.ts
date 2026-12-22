import { REMOTE_CONFIG_CACHE_SECONDS } from "@munib-tracker/shared/remote-config";
import { Controller, Get, Res } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { APP_VERSION_REQUEST_HEADERS } from "../version/lib/app-version-response-headers";
import { RemoteConfigResponseDto } from "./remote-config.dto";
import { RemoteConfigService } from "./remote-config.service";

@ApiTags("remote-config")
@Controller("remote-config")
export class RemoteConfigController {
  constructor(private readonly remoteConfigService: RemoteConfigService) {}

  @Get()
  @ApiOperation({
    summary: "Kill switches and in-app banner (public; fails open to everything on, no banner)",
  })
  @ApiOkResponse({ type: RemoteConfigResponseDto })
  async get(@Res({ passthrough: true }) res: Response): Promise<RemoteConfigResponseDto> {
    res.setHeader("Cache-Control", `public, max-age=${REMOTE_CONFIG_CACHE_SECONDS}`);
    // The body is the same for everyone, but `AppVersionHeadersMiddleware` adds
    // X-App-Update-* headers computed from the caller's build. A shared cache must
    // key on those inputs, or it could replay one build's (hard) update prompt to
    // another platform or version.
    res.vary(APP_VERSION_REQUEST_HEADERS.version);
    res.vary(APP_VERSION_REQUEST_HEADERS.platform);
    return this.remoteConfigService.get();
  }
}
