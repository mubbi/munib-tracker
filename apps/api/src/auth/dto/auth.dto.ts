import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";

export enum AccountClosureReason {
  PrivacyConcerns = "privacy_concerns",
  MissingFeatures = "missing_features",
  TooComplicated = "too_complicated",
  SwitchingApp = "switching_app",
  NotUsing = "not_using",
  TechnicalIssues = "technical_issues",
  Other = "other",
}

export const ACCOUNT_CLOSURE_CONFIRMATION = "DELETE" as const;
export const APP_DATA_RESET_CONFIRMATION = "RESET" as const;

/**
 * Upper bounds for OAuth strings. Generous against real values (Apple / Google
 * id_tokens are 1-2 KB, PKCE verifiers at most 128 chars) so no released client
 * is affected; they only stop multi-KB junk reaching the provider calls.
 */
export const OAUTH_CODE_MAX_LENGTH = 4096;
export const OAUTH_TOKEN_MAX_LENGTH = 8192;
export const OAUTH_CODE_VERIFIER_MAX_LENGTH = 256;
export const OAUTH_URL_MAX_LENGTH = 2048;
export const OAUTH_NONCE_MAX_LENGTH = 256;
export const OAUTH_STATE_MAX_LENGTH = 512;
/** `users.displayName` is `varchar(120)`. */
export const DISPLAY_NAME_MAX_LENGTH = 120;
/** Session-bound refresh tokens are ~125 chars; legacy ones 36-43. */
export const REFRESH_TOKEN_MAX_LENGTH = 512;

const NONCE_DESCRIPTION =
  "Raw OIDC nonce. The client gives the provider its hex SHA-256 and sends the raw value here; an id_token that carries a nonce is only accepted with the matching value.";

export enum AuthProvider {
  Google = "google",
  Apple = "apple",
  Facebook = "facebook",
}

export class GuestSessionDto {
  @ApiPropertyOptional({
    description: "Optional stable device id to reuse guest sessions",
    example: "device-abc-123",
  })
  @IsOptional()
  @IsString()
  // Bounded to the storage column (varchar(128)) so oversized input is a clean
  // 400 rather than a DB write error. The device id is a bearer credential for
  // the guest account, so the client must generate it as a high-entropy random
  // value (the app uses `dev_<uuid>`); the server never mints a weak one.
  @MaxLength(128)
  deviceId?: string;

  @ApiPropertyOptional({
    description:
      "Web clients (`x-munib-tracker-client: web`) only: set to true to receive the session as HttpOnly cookies and `{ user }` instead of tokens in the JSON body. Ignored for native clients. Optional so web bundles that predate it (cached PWA shells) keep getting the token response they expect.",
  })
  @IsOptional()
  @IsBoolean()
  cookieSession?: boolean;
}

export class OAuthCallbackDto {
  @ApiPropertyOptional({ description: "Authorization code from the OAuth provider" })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_CODE_MAX_LENGTH)
  code?: string;

  @ApiPropertyOptional({
    description: "OpenID Connect id_token from a native sign-in (Apple, Google native)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_TOKEN_MAX_LENGTH)
  idToken?: string;

  @ApiPropertyOptional({
    description: "Google OAuth access token from on-device PKCE exchange (native Google)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_TOKEN_MAX_LENGTH)
  accessToken?: string;

  @ApiPropertyOptional({ description: "PKCE code verifier when using auth code + PKCE" })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_CODE_VERIFIER_MAX_LENGTH)
  codeVerifier?: string;

  @ApiPropertyOptional({ description: "Redirect URI used in the OAuth request" })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_URL_MAX_LENGTH)
  redirectUri?: string;

  @ApiPropertyOptional({ description: "Display name from Apple native credential (first sign-in)" })
  @IsOptional()
  @IsString()
  @MaxLength(DISPLAY_NAME_MAX_LENGTH)
  displayName?: string;

  @ApiPropertyOptional({ description: NONCE_DESCRIPTION })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_NONCE_MAX_LENGTH)
  nonce?: string;
}

export class AuthGoogleBodyDto {
  @ApiProperty({ description: "Google OAuth access token from on-device PKCE exchange" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_TOKEN_MAX_LENGTH)
  accessToken!: string;
}

export class AuthGoogleOauthBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_CODE_MAX_LENGTH)
  code!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_URL_MAX_LENGTH)
  redirectUri!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_CODE_VERIFIER_MAX_LENGTH)
  codeVerifier!: string;
}

export class AuthAppleBodyDto {
  @ApiProperty({ description: "Apple identity token (JWT) from native Sign in with Apple" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_TOKEN_MAX_LENGTH)
  identityToken!: string;

  @ApiPropertyOptional({ description: "Given + family name from Apple (first authorization only)" })
  @IsOptional()
  @IsString()
  @MaxLength(DISPLAY_NAME_MAX_LENGTH)
  displayName?: string;

  @ApiPropertyOptional({ description: NONCE_DESCRIPTION })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_NONCE_MAX_LENGTH)
  nonce?: string;
}

export class AuthAppleOauthBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_CODE_MAX_LENGTH)
  code!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_URL_MAX_LENGTH)
  redirectUri!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_CODE_VERIFIER_MAX_LENGTH)
  codeVerifier!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(DISPLAY_NAME_MAX_LENGTH)
  displayName?: string;
}

export class AuthAppleOauthSessionBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_CODE_VERIFIER_MAX_LENGTH)
  codeVerifier!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_URL_MAX_LENGTH)
  redirectUri!: string;

  @ApiProperty({ description: "Web origin URL to redirect after Apple form_post callback" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(OAUTH_URL_MAX_LENGTH)
  returnUrl!: string;

  @ApiPropertyOptional({
    description:
      "OAuth `state` of the authorization request. When sent, the form_post callback must echo it.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_STATE_MAX_LENGTH)
  state?: string;
}

export class LinkAccountDto {
  @ApiProperty({ enum: AuthProvider })
  @IsEnum(AuthProvider)
  provider!: AuthProvider;

  @ApiPropertyOptional({ description: "Authorization code from the OAuth provider" })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_CODE_MAX_LENGTH)
  code?: string;

  @ApiPropertyOptional({
    description: "OpenID Connect id_token from a native sign-in (Apple, Google native)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_TOKEN_MAX_LENGTH)
  idToken?: string;

  @ApiPropertyOptional({
    description: "Google OAuth access token from on-device PKCE exchange",
  })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_TOKEN_MAX_LENGTH)
  accessToken?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_CODE_VERIFIER_MAX_LENGTH)
  codeVerifier?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_URL_MAX_LENGTH)
  redirectUri?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(DISPLAY_NAME_MAX_LENGTH)
  displayName?: string;

  @ApiPropertyOptional({ description: NONCE_DESCRIPTION })
  @IsOptional()
  @IsString()
  @MaxLength(OAUTH_NONCE_MAX_LENGTH)
  nonce?: string;
}

export class RefreshTokenDto {
  @ApiPropertyOptional({
    description: "Opaque refresh token; optional for web clients that send mt_refresh_token cookie",
  })
  @IsOptional()
  @IsString()
  @MaxLength(REFRESH_TOKEN_MAX_LENGTH)
  refreshToken?: string;
}

export class AuthSessionResponseDto {
  @ApiProperty({ description: "Short-lived signed JWT access token" })
  accessToken!: string;

  @ApiProperty({ description: "Seconds until the access token expires" })
  accessTokenExpiresIn!: number;

  @ApiProperty({ description: "Opaque refresh token; rotates on every refresh" })
  refreshToken!: string;

  @ApiProperty({ enum: ["guest", "user"] })
  accountType!: "guest" | "user";

  @ApiProperty()
  userId!: string;

  @ApiPropertyOptional({ enum: AuthProvider })
  provider?: AuthProvider;
}

export class AuthUserResponseDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty({ enum: ["guest", "user"] })
  accountType!: "guest" | "user";

  @ApiPropertyOptional({ enum: AuthProvider })
  provider?: AuthProvider;

  @ApiPropertyOptional()
  email?: string;

  @ApiPropertyOptional()
  displayName?: string;
}

export class WebAuthSessionResponseDto {
  @ApiProperty({ type: AuthUserResponseDto })
  user!: AuthUserResponseDto;
}

export class DeleteAccountDto {
  @ApiProperty({
    description: 'Must be the literal string "DELETE" to confirm irreversible closure',
    enum: [ACCOUNT_CLOSURE_CONFIRMATION],
    example: ACCOUNT_CLOSURE_CONFIRMATION,
  })
  @IsIn([ACCOUNT_CLOSURE_CONFIRMATION])
  confirmation!: typeof ACCOUNT_CLOSURE_CONFIRMATION;

  @ApiProperty({ enum: AccountClosureReason })
  @IsEnum(AccountClosureReason)
  primaryReason!: AccountClosureReason;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  details?: string;
}

export class ResetAppDataDto {
  @ApiProperty({
    description: 'Must be the literal string "RESET" to confirm the destructive data reset',
    enum: [APP_DATA_RESET_CONFIRMATION],
    example: APP_DATA_RESET_CONFIRMATION,
  })
  @IsIn([APP_DATA_RESET_CONFIRMATION])
  confirmation!: typeof APP_DATA_RESET_CONFIRMATION;
}

export class ResetAppDataResponseDto {
  @ApiProperty({
    description:
      "Server time of the reset (ISO 8601) — the `updatedAt` of the data_reset sync marker. The resetting device stores it as already handled.",
    example: "2026-12-21T10:00:00.000Z",
  })
  resetAt!: string;
}

export class TvPairingCreateBodyDto {
  @ApiPropertyOptional({
    description:
      "Must be true. Returns a `pollSecret`; the pairing can only be collected through POST /auth/tv/pairing/poll with that secret, so the code shown on screen is not a credential. Requests without it (older TV builds) get 410 unless the server enables AUTH_TV_LEGACY_PAIRING.",
  })
  @IsOptional()
  @IsBoolean()
  pollSecret?: boolean;
}

export class TvPairingCreateResponseDto {
  @ApiProperty({ description: "Short pairing code for QR / manual entry", example: "ABCD1234" })
  code!: string;

  @ApiProperty({ description: "Display form with a separator", example: "ABCD-1234" })
  displayCode!: string;

  @ApiProperty({ description: "Unix ms when this pairing expires" })
  expiresAt!: number;

  @ApiProperty({
    description: "HTTPS deep link for the phone to open and claim this pairing",
    example: "https://my.munibtracker.app/tv-pair?code=ABCD1234",
  })
  claimUrl!: string;

  @ApiPropertyOptional({
    description:
      "High-entropy poll credential, returned only when the request asked for one. The TV keeps it in memory and must never display it or put it in the QR.",
  })
  pollSecret?: string;
}

export class TvPairingPollBodyDto {
  @ApiProperty({ description: "Pairing code from POST /auth/tv/pairing", example: "ABCD1234" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  code!: string;

  @ApiProperty({ description: "The `pollSecret` returned when the pairing was created" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  pollSecret!: string;
}

export class TvPairingStatusResponseDto {
  @ApiProperty({ enum: ["pending", "ready", "expired"] })
  status!: "pending" | "ready" | "expired";

  @ApiPropertyOptional({
    description: "Present when status is ready — TV should persist this session",
    type: AuthSessionResponseDto,
  })
  session?: AuthSessionResponseDto;
}

export class TvPairingClaimBodyDto {
  @ApiProperty({ description: "Pairing code shown on the TV", example: "ABCD1234" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  code!: string;
}
