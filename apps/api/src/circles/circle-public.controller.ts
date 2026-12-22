import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { type CircleActor, CircleAuthGuard, CurrentCircleActor } from "./circle-auth";
import { CirclePublicService } from "./circle-public.service";
import {
  JoinRequestListDto,
  PublicJoinDto,
  PublicJoinResultDto,
  PublicKhatmListDto,
  PublicKhatmQueryDto,
} from "./dto/circles.dto";

/**
 * Public group khatms (D90): browse and join. Its own base path so it never
 * collides with `GET circles/:circleId` (UUID-validated).
 */
@ApiTags("circles")
@ApiBearerAuth()
@UseGuards(CircleAuthGuard)
@Controller("public-khatms")
export class PublicKhatmsController {
  constructor(private readonly publicKhatms: CirclePublicService) {}

  @Get()
  @ApiOperation({
    summary: "Public khatm groups with an active khatm, newest first (linked accounts only)",
  })
  @ApiOkResponse({ type: PublicKhatmListDto })
  @ApiUnauthorizedResponse({ description: "Guest session: sign in with a linked account" })
  browse(
    @CurrentCircleActor() actor: CircleActor,
    @Query() query: PublicKhatmQueryDto,
  ): Promise<PublicKhatmListDto> {
    return this.publicKhatms.browse(actor, query);
  }

  @Post(":circleId/join")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Join a public khatm (instant mode) or ask to join (approval mode)",
  })
  @ApiOkResponse({ type: PublicJoinResultDto })
  @ApiNotFoundResponse({ description: "No such public group (or it went private)" })
  @ApiConflictResponse({ description: "Group full, too many circles or too many open requests" })
  join(
    @CurrentCircleActor() actor: CircleActor,
    @Param("circleId", ParseUUIDPipe) circleId: string,
    @Body() dto: PublicJoinDto,
  ): Promise<PublicJoinResultDto> {
    return this.publicKhatms.join(actor, circleId, dto);
  }

  @Delete(":circleId/join")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Withdraw my open request to join" })
  @ApiNoContentResponse()
  cancel(
    @CurrentCircleActor() actor: CircleActor,
    @Param("circleId", ParseUUIDPipe) circleId: string,
  ): Promise<void> {
    return this.publicKhatms.cancelRequest(actor, circleId);
  }
}

/** A public khatm's "Ask to join" inbox (managers only, D90). */
@ApiTags("circles")
@ApiBearerAuth()
@UseGuards(CircleAuthGuard)
@Controller("circles/:circleId/join-requests")
export class CircleJoinRequestsController {
  constructor(private readonly publicKhatms: CirclePublicService) {}

  @Get()
  @ApiOperation({ summary: "Open requests to join, oldest first (managers)" })
  @ApiOkResponse({ type: JoinRequestListDto })
  list(
    @CurrentCircleActor() actor: CircleActor,
    @Param("circleId", ParseUUIDPipe) circleId: string,
  ): Promise<JoinRequestListDto> {
    return this.publicKhatms.listRequests(actor, circleId);
  }

  @Post(":requestId/accept")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Accept a request: the requester joins as a member" })
  @ApiOkResponse({ type: JoinRequestListDto })
  @ApiNotFoundResponse({ description: "Already answered or withdrawn" })
  accept(
    @CurrentCircleActor() actor: CircleActor,
    @Param("circleId", ParseUUIDPipe) circleId: string,
    @Param("requestId", ParseUUIDPipe) requestId: string,
  ): Promise<JoinRequestListDto> {
    return this.publicKhatms.decide(actor, circleId, requestId, true);
  }

  @Post(":requestId/decline")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Decline a request (the requester is not told who declined)" })
  @ApiOkResponse({ type: JoinRequestListDto })
  @ApiNotFoundResponse({ description: "Already answered or withdrawn" })
  decline(
    @CurrentCircleActor() actor: CircleActor,
    @Param("circleId", ParseUUIDPipe) circleId: string,
    @Param("requestId", ParseUUIDPipe) requestId: string,
  ): Promise<JoinRequestListDto> {
    return this.publicKhatms.decide(actor, circleId, requestId, false);
  }
}
