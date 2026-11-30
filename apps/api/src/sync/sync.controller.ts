import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { resolveAccessToken } from "../auth/resolve-access-token";
import {
  SyncPullQueryDto,
  SyncPullResponseDto,
  SyncPushDto,
  SyncPushResponseDto,
} from "./dto/sync.dto";
import { SyncService } from "./sync.service";

@ApiTags("sync")
@ApiBearerAuth()
@Controller("sync")
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Get("pull")
  @ApiOperation({
    summary: "Pull the changes the server has written since the last pull",
    description:
      "Send the previous pull's `serverTime` as `since`. With `limit` the result is paged: " +
      "repeat with `cursor=nextCursor` until no `nextCursor` is returned.",
  })
  @ApiOkResponse({ type: SyncPullResponseDto })
  pull(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Query() query: SyncPullQueryDto,
  ): Promise<SyncPullResponseDto> {
    const accessToken = resolveAccessToken(req, authorization);
    // Builds from before paging send `since` only and get one response.
    if (query.limit == null && query.cursor == null) {
      return this.syncService.pull(accessToken, query.since);
    }
    return this.syncService.pull(accessToken, query.since, {
      limit: query.limit,
      cursor: query.cursor,
    });
  }

  @Post("push")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Push local changes using last-write-wins semantics" })
  @ApiOkResponse({ type: SyncPushResponseDto })
  push(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Body() dto: SyncPushDto,
  ): Promise<SyncPushResponseDto> {
    return this.syncService.push(resolveAccessToken(req, authorization), dto);
  }
}
