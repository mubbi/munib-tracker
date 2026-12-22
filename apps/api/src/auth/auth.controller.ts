import { isAutomatedUserAgent } from "@munib-tracker/shared/automated-user-agent";
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";
import type { Request, Response } from "express";
import { clientIp } from "../common/client-ip";
import { LenientBody } from "../common/lenient-body.decorator";
import { AuthService } from "./auth.service";
import { AuthOAuthService } from "./auth-oauth.service";
import {
  AuthAppleBodyDto,
  AuthAppleOauthBodyDto,
  AuthAppleOauthSessionBodyDto,
  AuthGoogleBodyDto,
  AuthGoogleOauthBodyDto,
  AuthProvider,
  AuthSessionResponseDto,
  AuthUserResponseDto,
  DeleteAccountDto,
  GuestSessionDto,
  LinkAccountDto,
  OAuthCallbackDto,
  RefreshTokenDto,
  ResetAppDataDto,
  ResetAppDataResponseDto,
  TvPairingClaimBodyDto,
  TvPairingCreateBodyDto,
  TvPairingCreateResponseDto,
  TvPairingPollBodyDto,
  TvPairingStatusResponseDto,
  WebAuthSessionResponseDto,
} from "./dto/auth.dto";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly authOAuthService: AuthOAuthService,
  ) {}

  @Post("guest")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Create or resume a guest session" })
  @ApiBody({ type: GuestSessionDto })
  @ApiCreatedResponse({ type: AuthSessionResponseDto })
  @ApiOkResponse({ type: WebAuthSessionResponseDto })
  @ApiForbiddenResponse({ description: "Crawlers and headless browsers get no guest account" })
  async createGuestSession(
    @LenientBody() dto: GuestSessionDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSessionResponseDto | WebAuthSessionResponseDto> {
    // Crawlers that run JavaScript (Googlebot, Lighthouse, AI crawlers, headless
    // renderers) load the web app with a fresh profile on every visit, and each
    // load used to mint a new guest row. They never need a session, and keeping
    // them out keeps `users` (and every guest metric) to real people.
    if (isAutomatedUserAgent(req.headers["user-agent"])) {
      throw new ForbiddenException("Automated clients cannot create guest sessions");
    }
    const session = await this.authService.createGuestSession(dto, clientIp(req));
    // Web guests that ask for it get HttpOnly cookies, like every other web
    // session - never tokens the page could read or store. Opt-in (not the web
    // header alone) because cached web bundles still expect tokens in the body.
    if (dto.cookieSession === true && this.authOAuthService.isWebClient(req)) {
      const user = await this.authService.getCurrentUser(session.accessToken);
      return this.authOAuthService.issueSessionResponse(req, res, session, user);
    }
    return session;
  }

  @Post("tv/pairing")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Create a TV companion pairing code",
    description:
      "The TV displays a QR / short code. The phone opens the claim URL, signs in, and posts the code. `pollSecret: true` is required: it returns the TV-only poll credential. A request without it is refused with 410 unless the server runs with AUTH_TV_LEGACY_PAIRING=true.",
  })
  @ApiGoneResponse({ description: "Code-only pairing is disabled; send `pollSecret: true`" })
  @ApiBody({ type: TvPairingCreateBodyDto, required: false })
  @ApiCreatedResponse({ type: TvPairingCreateResponseDto })
  createTvPairing(
    @LenientBody() dto: TvPairingCreateBodyDto,
    @Req() req: Request,
  ): Promise<TvPairingCreateResponseDto> {
    return this.authService.createTvPairing(clientIp(req), { pollSecret: dto?.pollSecret });
  }

  @Post("tv/pairing/poll")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Poll TV companion pairing status with the poll secret (TV client)",
    description:
      "For pairings created with `pollSecret: true`. A wrong or missing secret answers `expired` and does not consume the pairing.",
  })
  @ApiOkResponse({ type: TvPairingStatusResponseDto })
  pollTvPairingWithSecret(
    @Body() dto: TvPairingPollBodyDto,
    @Req() req: Request,
  ): Promise<TvPairingStatusResponseDto> {
    return this.authService.pollTvPairing(dto.code, clientIp(req), dto.pollSecret);
  }

  @Get("tv/pairing/:code")
  @ApiOperation({
    summary: "Poll TV companion pairing status by code only (legacy TV builds)",
    description:
      "Disabled by default: always answers `expired`. With AUTH_TV_LEGACY_PAIRING=true it serves pairings created without a poll secret; secret-protected pairings answer `expired` here either way.",
    deprecated: true,
  })
  @ApiParam({ name: "code", description: "Pairing code from POST /auth/tv/pairing" })
  @ApiOkResponse({ type: TvPairingStatusResponseDto })
  pollTvPairing(
    @Param("code") code: string,
    @Req() req: Request,
  ): Promise<TvPairingStatusResponseDto> {
    return this.authService.pollTvPairing(code, clientIp(req));
  }

  @Post("tv/pairing/claim")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Claim a TV pairing from a signed-in phone",
    description:
      "Requires a linked (non-guest) account. Issues a fresh session for the TV to poll. A pairing created without a poll secret is refused (400) unless AUTH_TV_LEGACY_PAIRING=true.",
  })
  @ApiNoContentResponse({ description: "Pairing claimed; TV can poll for the session" })
  async claimTvPairing(
    @Headers("authorization") authorization: string | undefined,
    @Body() dto: TvPairingClaimBodyDto,
    @Req() req: Request,
  ): Promise<void> {
    const accessToken = this.authOAuthService.resolveAccessToken(req, authorization);
    await this.authService.claimTvPairing(accessToken, dto.code, clientIp(req));
  }

  @Post("google")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Complete Google sign-in with a native OAuth access token" })
  @ApiCreatedResponse({ type: AuthSessionResponseDto })
  @ApiOkResponse({ type: WebAuthSessionResponseDto })
  completeGoogle(
    @Body() dto: AuthGoogleBodyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authOAuthService.completeGoogleNative(req, res, dto);
  }

  @Post("google/oauth")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Complete Google sign-in via authorization-code + PKCE (web)" })
  @ApiCreatedResponse({ type: AuthSessionResponseDto })
  @ApiOkResponse({ type: WebAuthSessionResponseDto })
  completeGoogleOauth(
    @Body() dto: AuthGoogleOauthBodyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authOAuthService.completeGoogleOauth(req, res, dto);
  }

  @Post("apple")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Complete Apple sign-in with a native identity token" })
  @ApiCreatedResponse({ type: AuthSessionResponseDto })
  @ApiOkResponse({ type: WebAuthSessionResponseDto })
  completeApple(
    @Body() dto: AuthAppleBodyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authOAuthService.completeAppleNative(req, res, dto);
  }

  @Post("apple/oauth")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Complete Apple sign-in via authorization-code + PKCE" })
  @ApiCreatedResponse({ type: AuthSessionResponseDto })
  @ApiOkResponse({ type: WebAuthSessionResponseDto })
  completeAppleOauth(
    @Body() dto: AuthAppleOauthBodyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authOAuthService.completeAppleOauth(req, res, dto);
  }

  @Post("apple/oauth/session")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Store Apple web OAuth PKCE session cookie before form_post" })
  @ApiNoContentResponse()
  startAppleOauthSession(
    @Body() dto: AuthAppleOauthSessionBodyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): void {
    this.authOAuthService.startAppleOauthSession(req, res, dto);
  }

  @Post("apple/oauth/callback")
  @ApiOperation({ summary: "Apple form_post callback — exchanges code and redirects to returnUrl" })
  async appleOauthCallback(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.authOAuthService.completeAppleOauthCallback(req, res);
  }

  @Post("oauth/:provider")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Complete OAuth sign-in (Facebook, or legacy Google/Apple code/idToken path)",
  })
  @ApiParam({ name: "provider", enum: AuthProvider })
  @ApiBody({ type: OAuthCallbackDto })
  @ApiCreatedResponse({ type: AuthSessionResponseDto })
  @ApiOkResponse({ type: WebAuthSessionResponseDto })
  async completeOAuth(
    @Param("provider") provider: AuthProvider,
    @LenientBody() dto: OAuthCallbackDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.completeOAuth(provider, dto, clientIp(req));
    // Web clients get HttpOnly cookies here too (Facebook sign-in uses this
    // route), never raw tokens in a JSON body the page could read and store.
    const user = await this.authService.getCurrentUser(session.accessToken);
    return this.authOAuthService.issueSessionResponse(req, res, session, user);
  }

  @Post("refresh")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Rotate the refresh token and issue a new access token" })
  @ApiBody({ type: RefreshTokenDto })
  @ApiCreatedResponse({ type: AuthSessionResponseDto })
  @ApiOkResponse({ type: WebAuthSessionResponseDto })
  async refresh(
    @LenientBody() dto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken = this.authOAuthService.resolveRefreshToken(req, dto.refreshToken);
    const fromCookie = this.authOAuthService.usesRefreshCookie(req);
    const session = await this.authService.refreshSession(refreshToken, clientIp(req));
    const user = await this.authService.getCurrentUser(session.accessToken);
    return this.authOAuthService.issueSessionResponse(req, res, session, user, fromCookie);
  }

  @Post("link")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Upgrade a guest account by linking an OAuth provider" })
  @ApiBody({ type: LinkAccountDto })
  @ApiOkResponse({ type: AuthSessionResponseDto })
  @ApiOkResponse({ type: WebAuthSessionResponseDto })
  async linkAccount(
    @Headers("authorization") authorization: string | undefined,
    @LenientBody() dto: LinkAccountDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const accessToken = this.authOAuthService.resolveAccessToken(req, authorization);
    const session = await this.authService.linkGuestAccount(accessToken, dto, clientIp(req));
    const user = await this.authService.getCurrentUser(session.accessToken);
    return this.authOAuthService.issueSessionResponse(req, res, session, user);
  }

  @Get("me")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get the current authenticated user" })
  @ApiOkResponse({ type: AuthUserResponseDto })
  getCurrentUser(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
  ): Promise<AuthUserResponseDto> {
    const accessToken = this.authOAuthService.resolveAccessToken(req, authorization);
    return this.authService.getCurrentUser(accessToken);
  }

  @Post("logout")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Revoke the current session" })
  async logout(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    try {
      const accessToken = this.authOAuthService.resolveAccessToken(req, authorization);
      await this.authService.revokeSession(accessToken);
    } finally {
      // Web: also revoke the refresh cookie's session and always clear the
      // cookies, so logging out with an expired access cookie (401 above) cannot
      // leave a live 30-day refresh token behind in the browser.
      await this.authOAuthService.revokeCookieRefreshSession(req);
      this.authOAuthService.clearAuthCookies(res);
    }
  }

  @Post("logout-all")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Sign out everywhere",
    description:
      "Revokes every session of the current account (other devices, browsers and paired TVs included).",
  })
  @ApiNoContentResponse({ description: "All sessions revoked" })
  async logoutAll(
    @Headers("authorization") authorization: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const accessToken = this.authOAuthService.resolveAccessToken(req, authorization);
    await this.authService.revokeAllSessions(accessToken);
    this.authOAuthService.clearAuthCookies(res);
  }

  @Post("reset-app-data")
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Reset app data without deleting the account",
    description:
      'Clears synced app data and user media while preserving the account, OAuth identity, push tokens, and sessions. Body confirmation must be the literal "RESET".',
  })
  @ApiOkResponse({
    type: ResetAppDataResponseDto,
    description: "App data reset; account and session preserved",
  })
  async resetAppData(
    @Headers("authorization") authorization: string | undefined,
    @Body() dto: ResetAppDataDto,
    @Req() req: Request,
  ): Promise<ResetAppDataResponseDto> {
    const accessToken = this.authOAuthService.resolveAccessToken(req, authorization);
    return this.authService.resetAppData(accessToken, dto, clientIp(req));
  }

  @Post("delete-account")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Close account and remove user data",
    description:
      'Irreversible closure: wipes app data, revokes sessions, clears OAuth identity, and tombstones the email. Body must include confirmation set to the literal "DELETE", a primaryReason code, and optional details (max 500 characters).',
  })
  @ApiNoContentResponse({ description: "Account closed and data removed" })
  async deleteAccount(
    @Headers("authorization") authorization: string | undefined,
    @Body() dto: DeleteAccountDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const accessToken = this.authOAuthService.resolveAccessToken(req, authorization);
    await this.authService.deleteAccount(accessToken, dto, clientIp(req));
    this.authOAuthService.clearAuthCookies(res);
  }
}
