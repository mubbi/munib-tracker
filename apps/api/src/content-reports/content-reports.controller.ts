import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import type { Request } from "express";
import { memoryStorage } from "multer";
import { AccessTokenGuard } from "../auth/access-token.guard";
import { resolveAccessToken } from "../auth/resolve-access-token";
import { ContentReportsService, type UploadedAttachment } from "./content-reports.service";
import {
  ContentReportDetailDto,
  ContentReportListQueryDto,
  ContentReportListResponseDto,
  CreateContentReportDto,
} from "./dto/content-report.dto";

export const CONTENT_REPORT_MAX_ATTACHMENTS = 3;
export const CONTENT_REPORT_MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
/** `payload` plus headroom for a stray field from an older client. */
export const CONTENT_REPORT_MAX_FIELDS = 4;
/**
 * The JSON `payload` field: its text limits add up to ~26k characters, which
 * can be up to ~4 bytes each (Arabic / Urdu) plus JSON escaping.
 */
export const CONTENT_REPORT_MAX_FIELD_BYTES = 256 * 1024;

@ApiTags("content-reports")
@Controller("content-reports")
export class ContentReportsController {
  constructor(private readonly contentReportsService: ContentReportsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @ApiConsumes("multipart/form-data")
  @ApiOperation({ summary: "Submit a content issue report with optional proof attachments" })
  @ApiBody({
    schema: {
      type: "object",
      required: ["payload"],
      properties: {
        payload: {
          type: "string",
          description: "JSON string matching CreateContentReportDto",
        },
        attachments: {
          type: "array",
          items: { type: "string", format: "binary" },
          maxItems: CONTENT_REPORT_MAX_ATTACHMENTS,
        },
      },
    },
  })
  @ApiCreatedResponse({ type: ContentReportDetailDto })
  // Guards run before interceptors: the caller is authenticated before multer
  // reads (and buffers) a single byte of the multipart body.
  @UseGuards(AccessTokenGuard)
  @UseInterceptors(
    FilesInterceptor("attachments", CONTENT_REPORT_MAX_ATTACHMENTS, {
      storage: memoryStorage(),
      limits: {
        fileSize: CONTENT_REPORT_MAX_ATTACHMENT_BYTES,
        files: CONTENT_REPORT_MAX_ATTACHMENTS,
        fields: CONTENT_REPORT_MAX_FIELDS,
        fieldSize: CONTENT_REPORT_MAX_FIELD_BYTES,
        parts: CONTENT_REPORT_MAX_ATTACHMENTS + CONTENT_REPORT_MAX_FIELDS,
      },
    }),
  )
  create(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Body("payload") payload: string,
    @UploadedFiles() files?: Express.Multer.File[],
  ): Promise<ContentReportDetailDto> {
    const dto = this.parsePayload(payload);
    const attachments: UploadedAttachment[] = (files ?? []).map((file) => ({
      buffer: file.buffer,
      mimetype: file.mimetype,
      originalname: file.originalname,
      size: file.size,
    }));
    return this.contentReportsService.create(
      resolveAccessToken(req, authorization),
      dto,
      attachments,
    );
  }

  @Get()
  @ApiBearerAuth()
  @ApiOperation({ summary: "List the current user's content reports" })
  @ApiOkResponse({ type: ContentReportListResponseDto })
  list(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Query() query: ContentReportListQueryDto,
  ): Promise<ContentReportListResponseDto> {
    return this.contentReportsService.list(
      resolveAccessToken(req, authorization),
      query.page,
      query.limit,
    );
  }

  @Get(":id")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get a single content report owned by the current user" })
  @ApiOkResponse({ type: ContentReportDetailDto })
  getById(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<ContentReportDetailDto> {
    return this.contentReportsService.getById(resolveAccessToken(req, authorization), id);
  }

  private parsePayload(payload: string): CreateContentReportDto {
    if (!payload?.trim()) {
      throw new BadRequestException("Missing report payload");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      throw new BadRequestException("Invalid report payload JSON");
    }

    const dto = plainToInstance(CreateContentReportDto, parsed);
    const errors = validateSync(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length > 0) {
      throw new BadRequestException(errors.toString());
    }

    return dto;
  }
}
