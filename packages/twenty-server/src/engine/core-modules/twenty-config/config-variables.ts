import { Logger } from '@nestjs/common';

import { plainToClass } from 'class-transformer';
import {
  IsDateString,
  IsDefined,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  ValidateIf,
  type ValidationError,
  validateSync,
} from 'class-validator';
import {
  ENTERPRISE_INSTANCE_TYPE,
  type EnterpriseInstanceType,
} from 'twenty-shared/constants';
import { isDefined } from 'twenty-shared/utils';
import { type LoggerOptions } from 'typeorm/logger/LoggerOptions';

import { LogicFunctionDriverType } from 'src/engine/core-modules/logic-function/logic-function-drivers/interfaces/logic-function-driver.interface';
import { type AwsRegion } from 'src/engine/core-modules/twenty-config/interfaces/aws-region.interface';
import { NodeEnvironment } from 'src/engine/core-modules/twenty-config/interfaces/node-environment.interface';
import { SupportDriver } from 'src/engine/core-modules/twenty-config/interfaces/support.interface';

import { CaptchaDriverType } from 'src/engine/core-modules/captcha/interfaces';
import { CodeInterpreterDriverType } from 'src/engine/core-modules/code-interpreter/code-interpreter.interface';
import { DpaRegion } from 'src/engine/core-modules/dpa/enums/dpa-region.enum';
import { EmailDriver } from 'src/engine/core-modules/email/enums/email-driver.enum';
import { EmailingDomainDriver } from 'src/engine/core-modules/emailing-domain/drivers/types/emailing-domain-driver.type';
import { ExceptionHandlerDriver } from 'src/engine/core-modules/exception-handler/interfaces';
import { StorageDriverType } from 'src/engine/core-modules/file-storage/interfaces';
import {
  LoggerDriverType,
  type TwentyLogLevel,
} from 'src/engine/core-modules/logger/interfaces';
import { type MeterDriver } from 'src/engine/core-modules/metrics/types/meter-driver.type';
import { CastToLogLevelArray } from 'src/engine/core-modules/twenty-config/decorators/cast-to-log-level-array.decorator';
import { CastToMeterDriverArray } from 'src/engine/core-modules/twenty-config/decorators/cast-to-meter-driver.decorator';
import { CastToPositiveNumber } from 'src/engine/core-modules/twenty-config/decorators/cast-to-positive-number.decorator';
import { CastToTypeORMLogLevelArray } from 'src/engine/core-modules/twenty-config/decorators/cast-to-typeorm-log-level-array.decorator';
import { CastToUpperSnakeCase } from 'src/engine/core-modules/twenty-config/decorators/cast-to-upper-snake-case.decorator';
import { ConfigVariablesMetadata } from 'src/engine/core-modules/twenty-config/decorators/config-variables-metadata.decorator';
import { IsAWSRegion } from 'src/engine/core-modules/twenty-config/decorators/is-aws-region.decorator';
import { IsDuration } from 'src/engine/core-modules/twenty-config/decorators/is-duration.decorator';
import { IsOptionalOrEmptyString } from 'src/engine/core-modules/twenty-config/decorators/is-optional-or-empty-string.decorator';
import { IsStrictlyLowerThan } from 'src/engine/core-modules/twenty-config/decorators/is-strictly-lower-than.decorator';
import { IsTwentySemVer } from 'src/engine/core-modules/twenty-config/decorators/is-twenty-semver.decorator';
import { ConfigVariableType } from 'src/engine/core-modules/twenty-config/enums/config-variable-type.enum';
import { ConfigVariablesGroup } from 'src/engine/core-modules/twenty-config/enums/config-variables-group.enum';
import {
  ConfigVariableException,
  ConfigVariableExceptionCode,
} from 'src/engine/core-modules/twenty-config/twenty-config.exception';
import { type AiProvidersConfig } from 'src/engine/metadata-modules/ai/ai-models/types/ai-providers-config.type';
import {
  DEFAULT_DISABLED_MODELS,
  DEFAULT_FAST_MODELS,
  DEFAULT_RECOMMENDED_MODELS,
  DEFAULT_SMART_MODELS,
} from 'src/engine/metadata-modules/ai/ai-models/utils/load-default-model-preferences.util';
import {
  REPLY_CHECK_MODES,
  type ReplyCheckMode,
} from 'src/engine/core-modules/reply-check/types/reply-check.type';
import { DEFAULT_DECISION_WIRE_MODEL } from 'src/engine/metadata-modules/ai/ai-decisions/constants/decisions.const';

export class ConfigVariables {
  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Enable or disable password authentication for users',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  AUTH_PASSWORD_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Base URL for Rapid Email Verifier (MX, disposable, role, typo, alias checks on signup).',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  @IsUrl({ require_tld: true })
  RAPID_EMAIL_VERIFIER_BASE_URL = 'https://rapid-email-verifier.fly.dev';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Prefills tim@apple.dev in the login form, used in local development for quicker sign-in',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  @ValidateIf((env) => env.AUTH_PASSWORD_ENABLED)
  SIGN_IN_PREFILLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Require email verification for user accounts',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_EMAIL_VERIFICATION_REQUIRED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Enable safe mode for outbound requests (prevents private IPs and other security risks). Applies to HTTP workflow actions, webhooks, and IMAP/SMTP/CalDAV connections.',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  OUTBOUND_HTTP_SAFE_MODE_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Lock workspace schema DDL changes (for hot upgrades). Blocks sign-up, workspace deletion, and all metadata schema changes.',
    isEnvOnly: true,
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  WORKSPACE_SCHEMA_DDL_LOCKED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which the email verification token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  EMAIL_VERIFICATION_TOKEN_EXPIRES_IN = '1h';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which the password reset token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  PASSWORD_RESET_TOKEN_EXPIRES_IN = '5m';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.GOOGLE_AUTH,
    description: 'Enable or disable the Google Calendar integration',
    type: ConfigVariableType.BOOLEAN,
  })
  CALENDAR_PROVIDER_GOOGLE_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.GOOGLE_AUTH,
    description: 'Callback URL for Google Auth APIs',
    type: ConfigVariableType.STRING,
    isSensitive: false,
  })
  AUTH_GOOGLE_APIS_CALLBACK_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.GOOGLE_AUTH,
    description: 'Enable or disable Google Single Sign-On (SSO)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  AUTH_GOOGLE_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.GOOGLE_AUTH,
    isSensitive: false,
    description: 'Client ID for Google authentication',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.AUTH_GOOGLE_ENABLED)
  AUTH_GOOGLE_CLIENT_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.GOOGLE_AUTH,
    isSensitive: true,
    description: 'Client secret for Google authentication',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.AUTH_GOOGLE_ENABLED)
  AUTH_GOOGLE_CLIENT_SECRET: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.GOOGLE_AUTH,
    isSensitive: false,
    description: 'Callback URL for Google authentication',
    type: ConfigVariableType.STRING,
  })
  @IsUrl({ require_tld: false, require_protocol: true })
  @ValidateIf((env) => env.AUTH_GOOGLE_ENABLED)
  AUTH_GOOGLE_CALLBACK_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.GOOGLE_AUTH,
    description: 'Enable or disable the Gmail messaging integration',
    type: ConfigVariableType.BOOLEAN,
  })
  MESSAGING_PROVIDER_GMAIL_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.GOOGLE_AUTH,
    isSensitive: false,
    description:
      'Google Cloud Pub/Sub topic that Gmail push notifications publish to ' +
      '(format: projects/<project>/topics/<topic>). Required for webhook-based Gmail sync.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  MESSAGING_GMAIL_PUBSUB_TOPIC: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.GOOGLE_AUTH,
    isSensitive: false,
    description:
      'Service account email authorized to deliver Gmail Pub/Sub push ' +
      'notifications. The signed OIDC token on each push is verified against ' +
      'this email. Required for webhook-based Gmail sync.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  MESSAGING_GMAIL_PUBSUB_VERIFICATION_EMAIL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Enable webhook-based sync for connected accounts (provider push ' +
      'notifications on top of polling). Requires publicly reachable ' +
      'webhook endpoints.',
    type: ConfigVariableType.BOOLEAN,
  })
  IS_CONNECTED_ACCOUNT_WEBHOOK_SUBSCRIPTION_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Enable or disable the IMAP messaging integration',
    type: ConfigVariableType.BOOLEAN,
  })
  IS_IMAP_SMTP_CALDAV_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Enable or disable the connection test when saving IMAP/SMTP/CALDAV accounts',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_IMAP_SMTP_CALDAV_CONNECTION_TEST_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      "Enable or disable requests to twenty-icons to get companies' icons",
    type: ConfigVariableType.BOOLEAN,
  })
  ALLOW_REQUESTS_TO_TWENTY_ICONS = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.MICROSOFT_AUTH,
    description: 'Enable or disable Microsoft authentication',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  AUTH_MICROSOFT_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.MICROSOFT_AUTH,
    isSensitive: false,
    description: 'Client ID for Microsoft authentication',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.AUTH_MICROSOFT_ENABLED)
  AUTH_MICROSOFT_CLIENT_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.MICROSOFT_AUTH,
    isSensitive: true,
    description: 'Client secret for Microsoft authentication',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.AUTH_MICROSOFT_ENABLED)
  AUTH_MICROSOFT_CLIENT_SECRET: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.MICROSOFT_AUTH,
    isSensitive: false,
    description: 'Callback URL for Microsoft authentication',
    type: ConfigVariableType.STRING,
  })
  @IsUrl({ require_tld: false, require_protocol: true })
  @ValidateIf((env) => env.AUTH_MICROSOFT_ENABLED)
  AUTH_MICROSOFT_CALLBACK_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.MICROSOFT_AUTH,
    isSensitive: false,
    description: 'Callback URL for Microsoft APIs',
    type: ConfigVariableType.STRING,
  })
  @IsUrl({ require_tld: false, require_protocol: true })
  @ValidateIf((env) => env.AUTH_MICROSOFT_ENABLED)
  AUTH_MICROSOFT_APIS_CALLBACK_URL: string;

  /**
   * @deprecated Use is now GA - record page layouts are always seeded
   */
  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Deprecated - record page layouts are now always seeded (GA)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  SHOULD_SEED_STANDARD_RECORD_PAGE_LAYOUTS = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.MICROSOFT_AUTH,
    description: 'Enable or disable the Microsoft messaging integration',
    type: ConfigVariableType.BOOLEAN,
  })
  MESSAGING_PROVIDER_MICROSOFT_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Number of messages fetched per batch during message import, adjust incase of rate limiting caused by Gmail, Outlook or IMAP',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  MESSAGING_MESSAGES_GET_BATCH_SIZE = 400;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.MICROSOFT_AUTH,
    description: 'Enable or disable the Microsoft Calendar integration',
    type: ConfigVariableType.BOOLEAN,
  })
  CALENDAR_PROVIDER_MICROSOFT_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which the access token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  ACCESS_TOKEN_EXPIRES_IN = '30m';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which the workspace agnostic token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  WORKSPACE_AGNOSTIC_TOKEN_EXPIRES_IN = '30m';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which the refresh token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  REFRESH_TOKEN_EXPIRES_IN = '60d';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description:
      'Grace period allowing concurrent refresh token use (e.g. two tabs refreshing simultaneously). Reuse after this window triggers suspicious activity detection.',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  REFRESH_TOKEN_REUSE_GRACE_PERIOD = '1m';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which the login token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  LOGIN_TOKEN_EXPIRES_IN = '15m';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which the file token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  FILE_TOKEN_EXPIRES_IN = '1d';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which the invitation token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  INVITATION_TOKEN_EXPIRES_IN = '30d';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which the short-term token is valid',
    type: ConfigVariableType.STRING,
  })
  SHORT_TERM_TOKEN_EXPIRES_IN = '5m';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which an application access token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  APPLICATION_ACCESS_TOKEN_EXPIRES_IN = '30m';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Duration for which an application refresh token is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  APPLICATION_REFRESH_TOKEN_EXPIRES_IN = '60d';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description:
      'Duration for which a playground token (in-app REST/GraphQL playground bearer) is valid',
    type: ConfigVariableType.STRING,
  })
  @IsDuration()
  @IsOptional()
  PLAYGROUND_TOKEN_EXPIRES_IN = '2h';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.EMAIL_SETTINGS,
    description: 'Email address used as the sender for outgoing emails',
    type: ConfigVariableType.STRING,
  })
  EMAIL_FROM_ADDRESS = 'noreply@yourdomain.com';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.EMAIL_SETTINGS,
    description: 'Name used in the From header for outgoing emails',
    type: ConfigVariableType.STRING,
  })
  EMAIL_FROM_NAME = 'Arxena';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.EMAIL_SETTINGS,
    description: 'Email driver to use for sending emails',
    type: ConfigVariableType.ENUM,
    options: Object.values(EmailDriver),
  })
  @CastToUpperSnakeCase()
  EMAIL_DRIVER: EmailDriver = EmailDriver.LOGGER;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.EMAIL_SETTINGS,
    description: 'SMTP host for sending emails',
    type: ConfigVariableType.STRING,
  })
  EMAIL_SMTP_HOST: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.EMAIL_SETTINGS,
    description: 'Use unsecure connection for SMTP',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  EMAIL_SMTP_NO_TLS = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.EMAIL_SETTINGS,
    description: 'SMTP port for sending emails',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  EMAIL_SMTP_PORT = 587;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.EMAIL_SETTINGS,
    description: 'SMTP user for authentication',
    type: ConfigVariableType.STRING,
    isSensitive: true,
  })
  EMAIL_SMTP_USER: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.EMAIL_SETTINGS,
    isSensitive: true,
    description: 'SMTP password for authentication',
    type: ConfigVariableType.STRING,
  })
  EMAIL_SMTP_PASSWORD: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'When enabled, only server admins can create new workspaces. Ignored during initial setup when no workspace exists.',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_WORKSPACE_CREATION_LIMITED_TO_SERVER_ADMINS = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'Deployment region that determines the contracting DPA Processor entity, hosting region and governing law. EU (default) = Arxena, Inc. / Frankfurt / France; US = Arxena, Inc. / United States. Must match where Customer Personal Data actually lives.',
    type: ConfigVariableType.ENUM,
    options: Object.values(DpaRegion),
    // Deployment-fixed: must mirror where data actually lives. Allowing a
    // runtime DB/admin override could produce a legally incorrect Processor
    // entity, so this is only configurable via environment variable.
    isEnvOnly: true,
  })
  @IsOptional()
  @IsEnum(DpaRegion)
  DPA_DEPLOYMENT_REGION: DpaRegion = DpaRegion.EU;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    description: 'Type of storage to use (local or S3)',
    type: ConfigVariableType.ENUM,
    options: Object.values(StorageDriverType),
  })
  @IsOptional()
  @CastToUpperSnakeCase()
  STORAGE_TYPE: StorageDriverType = StorageDriverType.LOCAL;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    description: 'Local path for storage when using local storage type',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.STORAGE_TYPE === StorageDriverType.LOCAL)
  STORAGE_LOCAL_PATH = '.local-storage';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    description:
      'Region of the S3 bucket (e.g. "eu-west-3" for AWS, or a provider-specific slug like "fr-par" for Scaleway). Required.',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.STORAGE_TYPE === StorageDriverType.S_3)
  @IsString()
  @IsNotEmpty()
  STORAGE_S3_REGION: AwsRegion;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    description: 'Name of the S3 bucket used for file storage. Required.',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.STORAGE_TYPE === StorageDriverType.S_3)
  STORAGE_S3_NAME: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    description:
      'Custom S3 endpoint URL. Optional — only needed for S3-compatible services like MinIO (e.g. http://minio:9000). Omit for native AWS S3, where the SDK resolves the endpoint from the region automatically.',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.STORAGE_TYPE === StorageDriverType.S_3)
  @IsOptional()
  STORAGE_S3_ENDPOINT: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    isSensitive: true,
    description:
      'S3 access key ID. Optional — omit to use the default AWS credential chain (IAM role, instance profile, etc.).',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.STORAGE_TYPE === StorageDriverType.S_3)
  @IsOptional()
  STORAGE_S3_ACCESS_KEY_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    isSensitive: true,
    description:
      'S3 secret access key. Required when STORAGE_S3_ACCESS_KEY_ID is set, ignored otherwise.',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.STORAGE_TYPE === StorageDriverType.S_3)
  @IsOptional()
  STORAGE_S3_SECRET_ACCESS_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    description:
      'When enabled, file downloads are 302-redirected to S3 presigned URLs and direct uploads go straight to S3 via presigned PUT URLs instead of being proxied through the server. Reduces server load and bandwidth. Requires a bucket CORS policy allowing PUT from the frontend origin.',
    type: ConfigVariableType.BOOLEAN,
  })
  @ValidateIf((env) => env.STORAGE_TYPE === StorageDriverType.S_3)
  @IsOptional()
  // TODO: default to true once validated in production
  STORAGE_S3_PRESIGNED_URL_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    description:
      'Public S3 endpoint used for generating presigned URLs. Optional — only needed when STORAGE_S3_ENDPOINT is an internal address not reachable by browsers (e.g. http://minio:9000 in Docker). Set this to the publicly accessible equivalent (e.g. https://storage.example.com).',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.STORAGE_TYPE === StorageDriverType.S_3)
  @IsOptional()
  STORAGE_S3_PRESIGNED_URL_BASE: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    description: 'TTL in seconds for S3 presigned URLs.',
    type: ConfigVariableType.NUMBER,
  })
  @ValidateIf((env) => env.STORAGE_TYPE === StorageDriverType.S_3)
  @CastToPositiveNumber()
  @IsOptional()
  STORAGE_S3_PRESIGNED_URL_EXPIRES_IN: number = 900;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.STORAGE_CONFIG,
    description:
      'Maximum tarball upload size in bytes for application registration',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  MAX_TARBALL_UPLOAD_SIZE_BYTES: number = 100 * 1024 * 1024;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    description: 'Type of function execution (local or Lambda)',
    type: ConfigVariableType.ENUM,
    options: Object.values(LogicFunctionDriverType),
  })
  @IsOptional()
  @CastToUpperSnakeCase()
  LOGIC_FUNCTION_TYPE: LogicFunctionDriverType =
    process.env.NODE_ENV === NodeEnvironment.DEVELOPMENT
      ? LogicFunctionDriverType.LOCAL
      : LogicFunctionDriverType.DISABLED;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    description: 'Throttle limit for logic function execution',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  LOGIC_FUNCTION_EXEC_THROTTLE_LIMIT = 1000;

  // milliseconds
  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    description: 'Time-to-live for logic function execution throttle',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  LOGIC_FUNCTION_EXEC_THROTTLE_TTL = 60_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    description: 'Region for AWS Lambda functions',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) => env.LOGIC_FUNCTION_TYPE === LogicFunctionDriverType.LAMBDA,
  )
  @IsAWSRegion()
  LOGIC_FUNCTION_LAMBDA_REGION: AwsRegion;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    description: 'IAM role for AWS Lambda functions',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) => env.LOGIC_FUNCTION_TYPE === LogicFunctionDriverType.LAMBDA,
  )
  LOGIC_FUNCTION_LAMBDA_ROLE: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    description: 'Role to assume when hosting lambdas in dedicated AWS account',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) => env.LOGIC_FUNCTION_TYPE === LogicFunctionDriverType.LAMBDA,
  )
  @IsOptional()
  LOGIC_FUNCTION_LAMBDA_SUBHOSTING_ROLE?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    isSensitive: true,
    description: 'Access key ID for AWS Lambda functions',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) => env.LOGIC_FUNCTION_TYPE === LogicFunctionDriverType.LAMBDA,
  )
  @IsOptional()
  LOGIC_FUNCTION_LAMBDA_ACCESS_KEY_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    isSensitive: true,
    description: 'Secret access key for AWS Lambda functions',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) => env.LOGIC_FUNCTION_TYPE === LogicFunctionDriverType.LAMBDA,
  )
  @IsOptional()
  LOGIC_FUNCTION_LAMBDA_SECRET_ACCESS_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    description: 'S3 bucket for uploading Lambda layer zip files',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) => env.LOGIC_FUNCTION_TYPE === LogicFunctionDriverType.LAMBDA,
  )
  @IsOptional()
  LOGIC_FUNCTION_LAMBDA_LAYER_BUCKET?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGIC_FUNCTION_CONFIG,
    description:
      'AWS region of the S3 bucket for Lambda layer uploads (defaults to LOGIC_FUNCTION_LAMBDA_REGION)',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) => env.LOGIC_FUNCTION_TYPE === LogicFunctionDriverType.LAMBDA,
  )
  @IsOptional()
  @IsAWSRegion()
  LOGIC_FUNCTION_LAMBDA_LAYER_BUCKET_REGION?: AwsRegion;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CODE_INTERPRETER_CONFIG,
    description:
      'Code interpreter driver type - LOCAL for development (unsafe), E2B for sandboxed execution',
    type: ConfigVariableType.STRING,
    options: Object.values(CodeInterpreterDriverType),
  })
  @IsOptional()
  @CastToUpperSnakeCase()
  CODE_INTERPRETER_TYPE: CodeInterpreterDriverType =
    process.env.NODE_ENV === NodeEnvironment.DEVELOPMENT
      ? CodeInterpreterDriverType.LOCAL
      : CodeInterpreterDriverType.DISABLED;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CODE_INTERPRETER_CONFIG,
    description: 'E2B API key for sandboxed code execution',
    type: ConfigVariableType.STRING,
    isSensitive: true,
  })
  @ValidateIf(
    (env) => env.CODE_INTERPRETER_TYPE === CodeInterpreterDriverType.E_2_B,
  )
  E2B_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CODE_INTERPRETER_CONFIG,
    description: 'Timeout in milliseconds for code execution (default: 300000)',
    type: ConfigVariableType.NUMBER,
  })
  @IsOptional()
  @CastToPositiveNumber()
  CODE_INTERPRETER_TIMEOUT_MS = 300_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CODE_INTERPRETER_CONFIG,
    description:
      'Idle lifetime in milliseconds for a reused code interpreter sandbox; refreshed on each execution and reclaimed after this period of inactivity (default: 300000)',
    type: ConfigVariableType.NUMBER,
  })
  @IsOptional()
  @CastToPositiveNumber()
  CODE_INTERPRETER_IDLE_TIMEOUT_MS = 300_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CODE_INTERPRETER_CONFIG,
    description:
      'Maximum age in milliseconds a reused code interpreter sandbox is kept before garbage collection reclaims it; abandoned conversations are reclaimed after this period (default: 86400000)',
    type: ConfigVariableType.NUMBER,
  })
  @IsOptional()
  @CastToPositiveNumber()
  CODE_INTERPRETER_SESSION_MAX_AGE_MS = 86_400_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'Enable the computer tool: a sandboxed graphical desktop with a browser the agent can operate',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  COMPUTER_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'Timeout in milliseconds for a single desktop action (default: 120000)',
    type: ConfigVariableType.NUMBER,
  })
  @IsOptional()
  @CastToPositiveNumber()
  COMPUTER_TIMEOUT_MS = 120_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'Idle lifetime in milliseconds for a reused desktop; refreshed on each action and reclaimed after this period of inactivity (default: 300000)',
    type: ConfigVariableType.NUMBER,
  })
  @IsOptional()
  @CastToPositiveNumber()
  COMPUTER_IDLE_TIMEOUT_MS = 300_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'How long in milliseconds an unused desktop, including its signed-in browser, is kept after it pauses before garbage collection reclaims it (default: 604800000, one week)',
    type: ConfigVariableType.NUMBER,
  })
  @IsOptional()
  @CastToPositiveNumber()
  COMPUTER_SESSION_MAX_AGE_MS = 604_800_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'Timeout in milliseconds applied to a desktop after a successful Naukri login so the session survives for continued searching (default: 3600000, one hour; E2B caps continuous runtime at 1h on Hobby and 24h on Pro)',
    type: ConfigVariableType.NUMBER,
  })
  @IsOptional()
  @CastToPositiveNumber()
  COMPUTER_LOGGED_IN_TIMEOUT_MS = 3_600_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'Allow Chrome extensions in computer sandboxes (default: false)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  COMPUTER_CHROME_EXTENSIONS_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'Comma-separated Chrome Web Store extension IDs force-installed into the desktop browser before it launches (default: the Arxena extension)',
    type: ConfigVariableType.ARRAY,
  })
  @IsOptional()
  COMPUTER_CHROME_EXTENSION_IDS: string[] = [
    'dhoknlmmllpjeginebedikkanghoonoo',
  ];

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'Path or http(s) URL to a built Chrome extension zip (e.g. arx-crx/dist.zip or https://arxena.com/org-chart-data/arx-crx/dist.zip) to load unpacked in developer mode instead of force-installing COMPUTER_CHROME_EXTENSION_IDS from the Web Store',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  COMPUTER_CHROME_EXTENSION_ZIP_PATH?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'Public URL of this server for the extension in the cloud desktop sandbox (e.g. a tunnel to a local server). The sandbox cannot reach localhost, so without it a local SERVER_URL leaves the extension unconnected (default: SERVER_URL)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  COMPUTER_SANDBOX_SERVER_URL?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.COMPUTER_CONFIG,
    description:
      'E2B template used for the desktop sandbox. The arxena-desktop template includes the Naukri Launcher (default: arxena-desktop)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  COMPUTER_E2B_TEMPLATE = 'arxena-desktop';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ANALYTICS_CONFIG,
    description: 'Enable or disable analytics for telemetry',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  ANALYTICS_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ANALYTICS_CONFIG,
    description: 'Clickhouse host for analytics',
    type: ConfigVariableType.STRING,
    isSensitive: true,
  })
  @IsOptional()
  @IsUrl({
    require_tld: false,
    allow_underscores: true,
  })
  @ValidateIf((env) => env.ANALYTICS_ENABLED === true)
  CLICKHOUSE_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description: 'Enable or disable telemetry logging',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  TELEMETRY_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description:
      'TypeORM logging options for development mode. Accepts comma-separated values: query, schema, error, warn, info, log, migration',
    type: ConfigVariableType.ARRAY,
    options: ['query', 'schema', 'error', 'warn', 'info', 'log', 'migration'],
  })
  @CastToTypeORMLogLevelArray()
  @IsOptional()
  TYPEORM_LOGGING: LoggerOptions = ['error'];

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description: 'Enable or disable billing features',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_BILLING_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description: 'Link required for billing plan',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.IS_BILLING_ENABLED === true)
  BILLING_PLAN_REQUIRED_LINK: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description: 'Duration of free trial with credit card in days',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  @ValidateIf((env) => env.IS_BILLING_ENABLED === true)
  BILLING_FREE_TRIAL_WITH_CREDIT_CARD_DURATION_IN_DAYS = 30;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description: 'Duration of free trial without credit card in days',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  @ValidateIf((env) => env.IS_BILLING_ENABLED === true)
  BILLING_FREE_TRIAL_WITHOUT_CREDIT_CARD_DURATION_IN_DAYS = 7;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Amount of credits for the free trial without credit card (in microCredits)',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @ValidateIf((env) => env.IS_BILLING_ENABLED === true)
  BILLING_FREE_WORKFLOW_CREDITS_FOR_TRIAL_PERIOD_WITHOUT_CREDIT_CARD = 500_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Amount of credits for the free trial with credit card (in microCredits)',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @ValidateIf((env) => env.IS_BILLING_ENABLED === true)
  BILLING_FREE_WORKFLOW_CREDITS_FOR_TRIAL_PERIOD_WITH_CREDIT_CARD = 1_000_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Number of days before a trial WITHOUT a credit card ends to send the reminder to add a payment method',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  @ValidateIf((env) => env.IS_BILLING_ENABLED === true)
  BILLING_TRIAL_WITHOUT_CREDIT_CARD_REMINDER_DAYS_BEFORE = 1;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Number of days before a trial WITH a credit card ends to send the upcoming-charge reminder',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  @ValidateIf((env) => env.IS_BILLING_ENABLED === true)
  BILLING_TRIAL_WITH_CREDIT_CARD_REMINDER_DAYS_BEFORE = 7;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Number of days before a yearly subscription renews to send the renewal reminder',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  @ValidateIf((env) => env.IS_BILLING_ENABLED === true)
  BILLING_SUBSCRIPTION_RENEWAL_REMINDER_DAYS_BEFORE = 7;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description: 'Payment provider for workspace billing: razorpay or stripe',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  BILLING_PROVIDER: 'razorpay' | 'stripe' = 'razorpay';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Staging only: expose ~$1 Razorpay credit packs. Must stay false in production.',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  SMALL_PAYMENT_TESTING = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description: 'Free org-chart credits granted on workspace signup',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  FREE_SIGNUP_ORG_CHART_CREDITS = 10;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description: 'Free reveal credits granted on workspace signup',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  FREE_SIGNUP_REVEAL_CREDITS = 10;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    isSensitive: true,
    description: 'Stripe API key for billing',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) =>
      env.IS_BILLING_ENABLED === true && env.BILLING_PROVIDER === 'stripe',
  )
  BILLING_STRIPE_API_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    isSensitive: true,
    description: 'Stripe webhook secret for billing',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) =>
      env.IS_BILLING_ENABLED === true && env.BILLING_PROVIDER === 'stripe',
  )
  BILLING_STRIPE_WEBHOOK_SECRET: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Stripe publishable key for billing, exposed to the frontend to mount Stripe Elements',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) =>
      env.IS_BILLING_ENABLED === true && env.BILLING_PROVIDER === 'stripe',
  )
  BILLING_STRIPE_PUBLISHABLE_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Existing Stripe product id to use as the PRO BASE_PRODUCT when ensuring the billing catalog',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  BILLING_STRIPE_BASE_PLAN_PRODUCT_ID?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    isSensitive: true,
    description: 'Razorpay key ID for billing',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  @ValidateIf(
    (env) =>
      env.IS_BILLING_ENABLED === true && env.BILLING_PROVIDER === 'razorpay',
  )
  BILLING_RAZORPAY_KEY_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    isSensitive: true,
    description: 'Razorpay key secret for billing',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  @ValidateIf(
    (env) =>
      env.IS_BILLING_ENABLED === true && env.BILLING_PROVIDER === 'razorpay',
  )
  BILLING_RAZORPAY_KEY_SECRET: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    isSensitive: true,
    description: 'Razorpay webhook secret for billing',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  @ValidateIf(
    (env) =>
      env.IS_BILLING_ENABLED === true && env.BILLING_PROVIDER === 'razorpay',
  )
  BILLING_RAZORPAY_WEBHOOK_SECRET: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description: 'Default Razorpay plan ID for subscription checkout',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  BILLING_RAZORPAY_BASE_PLAN_ID?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Use the ClickHouse-backed poller (instead of Stripe billing alerts) as the source of truth for metered-credit cap enforcement',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  BILLING_USAGE_CAP_CLICKHOUSE_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Free credits granted for completing the import-contacts onboarding step (in microCredits)',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsInt()
  @IsOptional()
  ONBOARDING_IMPORT_CONTACTS_CREDITS_REWARD = 1_000_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Maximum number of invitations that grant credits during the invite-team onboarding step',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsInt()
  @IsOptional()
  ONBOARDING_INVITE_TEAM_MAX_INVITES = 10;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Free credits granted per user invited during the invite-team onboarding step who signs up (in microCredits)',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsInt()
  @IsOptional()
  ONBOARDING_INVITE_TEAM_CREDITS_REWARD_PER_USER = 500_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.BILLING_CONFIG,
    description:
      'Free credits granted per app installed during the install-apps onboarding step (in microCredits)',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsInt()
  @IsOptional()
  ONBOARDING_INSTALL_APPS_CREDITS_REWARD_PER_APP = 500_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'Comma-separated list of optional onboarding steps to show. Supported values: PROFILE_CREATION, EXTENSION_INSTALL, SYNC_EMAIL, APPS_INSTALLATION, INVITE_TEAM. Steps omitted here are skipped entirely.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ONBOARDING_ENABLED_STEPS = 'PROFILE_CREATION,EXTENSION_INSTALL';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description: 'Url for the frontend application',
    type: ConfigVariableType.STRING,
  })
  @IsUrl({ require_tld: false, require_protocol: true })
  @IsOptional()
  FRONTEND_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'Default subdomain for the frontend when multi-workspace is enabled',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.IS_MULTIWORKSPACE_ENABLED)
  DEFAULT_SUBDOMAIN = 'app';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Page ID for Cal.com booking integration',
    isHiddenInAdminPanel: true,
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  CALENDAR_BOOKING_PAGE_ID?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description: 'Enable or disable buffering for logs before sending',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  LOGGER_IS_BUFFER_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description: 'Driver used for handling exceptions (Console or Sentry)',
    type: ConfigVariableType.ENUM,
    options: Object.values(ExceptionHandlerDriver),
    isEnvOnly: true,
  })
  @IsOptional()
  @CastToUpperSnakeCase()
  EXCEPTION_HANDLER_DRIVER: ExceptionHandlerDriver =
    ExceptionHandlerDriver.CONSOLE;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description:
      'Levels of logging to be captured. The "performance" level emits LoggerService perf / perfTime / perfTimeEnd instrumentation.',
    type: ConfigVariableType.ARRAY,
    options: ['log', 'error', 'warn', 'debug', 'verbose', 'performance'],
    isEnvOnly: true,
  })
  @CastToLogLevelArray()
  @IsOptional()
  LOG_LEVELS: TwentyLogLevel[] = ['log', 'error', 'warn', 'performance'];

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description: 'Driver used for collect metrics (OpenTelemetry or Console)',
    type: ConfigVariableType.ARRAY,
    options: ['OpenTelemetry', 'Console'],
    isEnvOnly: true,
  })
  @CastToMeterDriverArray()
  @IsOptional()
  METER_DRIVER: MeterDriver[] = [];

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description: 'Driver used for logging (only console for now)',
    type: ConfigVariableType.ENUM,
    options: Object.values(LoggerDriverType),
    isEnvOnly: true,
  })
  @IsOptional()
  @CastToUpperSnakeCase()
  LOGGER_DRIVER: LoggerDriverType = LoggerDriverType.CONSOLE;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description: 'Data Source Name (DSN) for Sentry logging',
    type: ConfigVariableType.STRING,
    isSensitive: true,
  })
  @ValidateIf(
    (env) => env.EXCEPTION_HANDLER_DRIVER === ExceptionHandlerDriver.SENTRY,
  )
  SENTRY_DSN: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description: 'Front-end DSN for Sentry logging',
    type: ConfigVariableType.STRING,
    isSensitive: true,
  })
  @ValidateIf(
    (env) => env.EXCEPTION_HANDLER_DRIVER === ExceptionHandlerDriver.SENTRY,
  )
  SENTRY_FRONT_DSN: string;
  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description: 'Environment name for Sentry logging',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf(
    (env) => env.EXCEPTION_HANDLER_DRIVER === ExceptionHandlerDriver.SENTRY,
  )
  @IsOptional()
  SENTRY_ENVIRONMENT: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LOGGING,
    description:
      'Ordered list of sinks the unified event pipeline writes to (e.g. clickhouse). The first is the read store.',
    type: ConfigVariableType.ARRAY,
    isEnvOnly: true,
  })
  @IsOptional()
  EVENT_SINKS: string[] = ['clickhouse'];

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SUPPORT_CHAT_CONFIG,
    description: 'Driver used for support chat integration',
    type: ConfigVariableType.ENUM,
    options: Object.values(SupportDriver),
  })
  @IsOptional()
  @CastToUpperSnakeCase()
  SUPPORT_DRIVER: SupportDriver = SupportDriver.NONE;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SUPPORT_CHAT_CONFIG,
    isSensitive: true,
    description: 'Chat ID for the support front integration',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.SUPPORT_DRIVER === SupportDriver.FRONT)
  SUPPORT_FRONT_CHAT_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SUPPORT_CHAT_CONFIG,
    isSensitive: true,
    description: 'HMAC key for the support front integration',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.SUPPORT_DRIVER === SupportDriver.FRONT)
  SUPPORT_FRONT_HMAC_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    isSensitive: true,
    description: 'Database connection URL',
    type: ConfigVariableType.STRING,
    isEnvOnly: true,
  })
  @IsDefined()
  @IsUrl({
    protocols: ['postgres', 'postgresql'],
    require_tld: false,
    allow_underscores: true,
    require_host: false,
  })
  PG_DATABASE_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    isSensitive: true,
    description: 'Optional PostgreSQL replica connection URL for read queries',
    type: ConfigVariableType.STRING,
    isEnvOnly: true,
  })
  @IsOptional()
  @IsUrl({
    protocols: ['postgres', 'postgresql'],
    require_tld: false,
    allow_underscores: true,
    require_host: false,
  })
  PG_DATABASE_REPLICA_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'Allow connections to a database with self-signed certificates',
    isEnvOnly: true,
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  PG_SSL_ALLOW_SELF_SIGNED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Maximum number of clients in pg connection pool',
    isEnvOnly: true,
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  PG_POOL_MAX_CONNECTIONS = 10;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Idle timeout in milliseconds for pg connection pool clients',
    isEnvOnly: true,
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  PG_POOL_IDLE_TIMEOUT_MS = 600000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Allow idle pg connection pool clients to exit',
    isEnvOnly: true,
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  PG_POOL_ALLOW_EXIT_ON_IDLE = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description: 'Enable configuration variables to be stored in the database',
    isEnvOnly: true,
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_CONFIG_VARIABLES_IN_DB_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.TOKENS_DURATION,
    description: 'Time-to-live for cache storage in seconds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  CACHE_STORAGE_TTL: number = 3600 * 24 * 7;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    isSensitive: true,
    description: 'Redis connection URL used for cache and queues by default',
    isEnvOnly: true,
    type: ConfigVariableType.STRING,
  })
  @IsUrl({
    protocols: ['redis', 'rediss'],
    require_tld: false,
    allow_underscores: true,
  })
  REDIS_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    isSensitive: true,
    description:
      'Optional separate Redis connection for queues with a different eviction policy (advanced production use case, most self-hosters do not need this)',
    isEnvOnly: true,
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  @IsUrl({
    protocols: ['redis', 'rediss'],
    require_tld: false,
    allow_underscores: true,
  })
  REDIS_QUEUE_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Comma-separated list of queues this worker processes (e.g. workspace-queue). Empty means all queues. Used to dedicate worker pods to specific queues.',
    isEnvOnly: true,
    type: ConfigVariableType.ARRAY,
  })
  @IsOptional()
  WORKER_ENABLED_QUEUES: string[] = [];

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Comma-separated list of queues this worker does not process (e.g. workspace-queue). Applied after WORKER_ENABLED_QUEUES. Used to keep long-running queues off general-purpose worker pods.',
    isEnvOnly: true,
    type: ConfigVariableType.ARRAY,
  })
  @IsOptional()
  WORKER_EXCLUDED_QUEUES: string[] = [];

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description: 'Node environment (development, production, etc.)',
    type: ConfigVariableType.ENUM,
    options: Object.values(NodeEnvironment),
    isEnvOnly: true,
  })
  // @CastToUpperSnakeCase()
  NODE_ENV: NodeEnvironment = NodeEnvironment.PRODUCTION;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description: 'Port for the node server',
    type: ConfigVariableType.NUMBER,
    isEnvOnly: true,
  })
  @CastToPositiveNumber()
  @IsOptional()
  NODE_PORT = 3000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'Idle keep-alive timeout (ms) for the HTTP server. Should be higher ' +
      'than the idle timeout of any reverse proxy / load balancer in front ' +
      'of it (nginx, ALB, ... default 60s), so the proxy is the side that ' +
      'closes idle connections.',
    type: ConfigVariableType.NUMBER,
    isEnvOnly: true,
  })
  @CastToPositiveNumber()
  @IsOptional()
  SERVER_KEEP_ALIVE_TIMEOUT_MS = 65000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'How long (ms) a worker shutdown waits for active AI chat stream jobs to finish before aborting them into a retryable interrupted state. Must be lower than the pod terminationGracePeriodSeconds so the abort and clean exit fit before SIGKILL (default: 300000)',
    type: ConfigVariableType.NUMBER,
    isEnvOnly: true,
  })
  @CastToPositiveNumber()
  @IsOptional()
  AI_STREAM_SHUTDOWN_DRAIN_MS = 300_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description: 'Base URL for the server',
    type: ConfigVariableType.STRING,
    isEnvOnly: true,
  })
  @IsUrl({ require_tld: false, require_protocol: true })
  @IsOptional()
  SERVER_URL = 'http://localhost:3000';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'Comma-separated hostnames that serve only the API (for example the public ' +
      'MCP host). OAuth discovery on these hosts sends users to the default ' +
      'frontend for /authorize, like SERVER_URL.',
    type: ConfigVariableType.STRING,
    isEnvOnly: true,
  })
  @IsOptional()
  API_ONLY_HOSTS = '';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'When enabled, the served frontend resolves the API base URL from ' +
      "the browser's current origin (window.location) instead of the " +
      'baked-in SERVER_URL. Useful for self-hosted deployments reachable ' +
      'from multiple hostnames (Tailscale IP, LAN DNS, SSH tunnel, public ' +
      'DNS), where pinning a single SERVER_URL would break every other ' +
      'host with CORS or unreachable-host errors. Read at startup by ' +
      'generate-front-config; SERVER_URL is still used for all server-side ' +
      'URL generation.',
    type: ConfigVariableType.BOOLEAN,
    isEnvOnly: true,
  })
  @IsOptional()
  FRONT_AUTO_BASE_URL = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'Express "trust proxy" setting. Controls whether X-Forwarded-* ' +
      'headers are honored — required for request.protocol to return ' +
      '"https" when TLS is terminated upstream (reverse proxy, ingress, ' +
      'Cloudflare, etc.). Default trusts loopback + RFC1918/ULA peers, ' +
      'which is correct when NestJS runs behind a reverse proxy (our ' +
      'recommended self-host setup). Set to "false" when NestJS is ' +
      'exposed directly to the internet. Accepts any value Express ' +
      'supports — see https://expressjs.com/en/guide/behind-proxies.html.',
    type: ConfigVariableType.STRING,
    isEnvOnly: true,
  })
  @IsOptional()
  TRUST_PROXY: string = 'loopback, linklocal, uniquelocal';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'Unique identifier for this server instance, generated as UUID v4 during database seeding and persisted in the database. Can be overridden via the environment when IS_CONFIG_VARIABLES_IN_DB_ENABLED is false.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  SERVER_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      "Declares whether this instance is a 'production' (billable per seat) or 'development' (included at no additional cost) enterprise instance. A subscription can register a single free development instance in addition to its production one.",
    type: ConfigVariableType.ENUM,
    options: Object.values(ENTERPRISE_INSTANCE_TYPE),
  })
  @IsOptional()
  @IsIn(Object.values(ENTERPRISE_INSTANCE_TYPE))
  ENTERPRISE_INSTANCE_TYPE: EnterpriseInstanceType =
    ENTERPRISE_INSTANCE_TYPE.PRODUCTION;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description: 'Base URL for public domains',
    type: ConfigVariableType.STRING,
  })
  @IsUrl({ require_tld: false, require_protocol: true })
  @IsOptional()
  PUBLIC_DOMAIN_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description:
      'ISO date from which HTTP logic functions are no longer served on the legacy /s/ route. Functions created on or after this date are only reachable on the isolated public domain (*.withtwenty.com). Only enforced when PUBLIC_DOMAIN_URL is set; leave empty to keep serving every function on /s/ (default for self-hosting).',
    type: ConfigVariableType.STRING,
  })
  @IsDateString()
  @IsOptional()
  LOGIC_FUNCTION_LEGACY_ROUTE_CUTOFF: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    isSensitive: true,
    description: 'Secret key for the application',
    isEnvOnly: true,
    type: ConfigVariableType.STRING,
  })
  APP_SECRET: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    isSensitive: true,
    description:
      'Primary key for at-rest encryption of secrets. Falls back to APP_SECRET when unset.',
    isEnvOnly: true,
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ENCRYPTION_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    isSensitive: true,
    description:
      'Verification-only fallback key. During rotation, set this to the previous ENCRYPTION_KEY so rows encrypted with the old key remain decryptable and session cookies signed under it still verify.',
    isEnvOnly: true,
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  FALLBACK_ENCRYPTION_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Days the current JWT signing key stays valid before the rotation cron issues a new one. Leave unset to disable auto-rotation.',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  SIGNING_KEY_ROTATION_DAYS?: number;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Register the cron job that syncs the marketplace catalog from the npm registry. Disable to stop the automatic catalog import.',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  MARKETPLACE_CATALOG_SYNC_CRON_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description: 'Maximum number of records affected by mutations',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  MUTATION_MAXIMUM_AFFECTED_RECORDS = 100;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description: 'Time-to-live for short API rate limiting in milliseconds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  API_RATE_LIMITING_SHORT_TTL_IN_MS = 1000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Maximum number of requests allowed in the short rate limiting window',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  API_RATE_LIMITING_SHORT_LIMIT = 100;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description: 'Time-to-live for long API rate limiting in milliseconds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  API_RATE_LIMITING_LONG_TTL_IN_MS = 60_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Maximum number of requests allowed in the long rate limiting window',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  API_RATE_LIMITING_LONG_LIMIT = 100;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Time-to-live for per-application API rate limiting in milliseconds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  APPLICATION_API_RATE_LIMITING_TTL_IN_MS = 60_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Maximum number of API requests allowed per application across all workspaces in the rate limiting window',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  APPLICATION_API_RATE_LIMITING_LIMIT = 500;

  @CastToPositiveNumber()
  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description: 'Maximum fields allowed for GQL queries',
    type: ConfigVariableType.NUMBER,
  })
  GRAPHQL_MAX_FIELDS = 2000;

  @CastToPositiveNumber()
  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description: 'Maximum root resolvers allowed for GQL queries',
    type: ConfigVariableType.NUMBER,
  })
  GRAPHQL_MAX_ROOT_RESOLVERS = 20;

  @CastToPositiveNumber()
  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description: 'Maximum complexity allowed for Common API queries',
    type: ConfigVariableType.NUMBER,
  })
  COMMON_QUERY_COMPLEXITY_LIMIT = 2000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Time-to-live for workspace-level invitations resending rate limiting in milliseconds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  INVITATION_SENDING_BY_WORKSPACE_THROTTLE_TTL_IN_MS = 604_800_000; // 7 days

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Maximum number of workspace-level invitations resending allowed in the rate limiting window',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  INVITATION_SENDING_BY_WORKSPACE_THROTTLE_LIMIT = 500;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Time-to-live for email-level invitations sending rate limiting in milliseconds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  INVITATION_SENDING_BY_EMAIL_THROTTLE_TTL_IN_MS = 604_800_000; // 7 days

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Maximum number of email-level invitations sending allowed in the rate limiting window',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  INVITATION_SENDING_BY_EMAIL_THROTTLE_LIMIT = 10;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SSL,
    description: 'Path to the SSL key for enabling HTTPS in local development',
    type: ConfigVariableType.STRING,
    isEnvOnly: true,
  })
  @IsOptional()
  SSL_KEY_PATH: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SSL,
    description:
      'Path to the SSL certificate for enabling HTTPS in local development',
    type: ConfigVariableType.STRING,
    isEnvOnly: true,
  })
  @IsOptional()
  SSL_CERT_PATH: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CLOUDFLARE_CONFIG,
    isSensitive: true,
    description: 'API key for Cloudflare integration',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.CLOUDFLARE_ZONE_ID)
  CLOUDFLARE_API_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CLOUDFLARE_CONFIG,
    description: 'Zone ID for Cloudflare integration',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.CLOUDFLARE_API_KEY)
  CLOUDFLARE_ZONE_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CLOUDFLARE_CONFIG,
    description: 'Zone ID for public domain Cloudflare integration',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.PUBLIC_DOMAIN_URL)
  CLOUDFLARE_PUBLIC_DOMAIN_ZONE_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CLOUDFLARE_CONFIG,
    description: 'Random string to validate queries from Cloudflare',
    type: ConfigVariableType.STRING,
    isSensitive: true,
  })
  @IsOptional()
  CLOUDFLARE_WEBHOOK_SECRET: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CLOUDFLARE_CONFIG,
    description:
      'Id to generate value for CNAME record to validate ownership and manage ssl for custom hostname with Cloudflare',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  CLOUDFLARE_DCV_DELEGATION_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description: 'API key for OpenAI models (GPT, o-series)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  OPENAI_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description: 'API key for Anthropic models (Claude)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ANTHROPIC_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description: 'API key for Google AI models (Gemini)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  GOOGLE_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description: 'API key for xAI models (Grok)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  XAI_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description: 'API key for Groq inference',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  GROQ_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description: 'API key for Mistral models',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  MISTRAL_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description:
      'API key for OpenRouter (openai-compatible gateway and the decisions API)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  OPENROUTER_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    description:
      'Decision model slug used by the decisions API (e.g. typesafe/jev-1.14, cloudflare/clef-flash, inception/mercury-decide, liquid/d1.2). Callers store the "decisions" pseudo id, so changing this needs no data migration.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  DECISIONS_MODEL: string = DEFAULT_DECISION_WIRE_MODEL;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    description:
      'What happens to candidate and client chat replies that read like a malfunction: "off" checks nothing, "log" only records them, "rewrite" has the model write them again before they are sent.',
    type: ConfigVariableType.ENUM,
    options: REPLY_CHECK_MODES,
  })
  @IsOptional()
  @IsIn(REPLY_CHECK_MODES)
  REPLY_CHECK_MODE: ReplyCheckMode = 'rewrite';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description: 'API key for Nous Research (openai-compatible gateway)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  NOUS_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description:
      'AI provider configurations. Custom providers are deep-merged on top of the built-in catalog (ai-providers.json). Use for custom endpoints, extra regions, or credentials set via admin panel.',
    type: ConfigVariableType.JSON,
  })
  @IsOptional()
  AI_PROVIDERS: AiProvidersConfig = {};

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    description:
      'Storage path for the AI catalog override (e.g. config/ai-catalog.json). When set, the catalog is fetched from the configured storage backend at startup instead of using the built-in ai-providers.json.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  AI_CATALOG_STORAGE_PATH?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    description:
      'Ordered list of fast model IDs to use as defaults. Managed via admin panel or env.',
    type: ConfigVariableType.ARRAY,
  })
  @IsOptional()
  AI_MODELS_DEFAULT_FAST: string[] = DEFAULT_FAST_MODELS;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    description:
      'Ordered list of smart model IDs to use as defaults. Managed via admin panel or env.',
    type: ConfigVariableType.ARRAY,
  })
  @IsOptional()
  AI_MODELS_DEFAULT_SMART: string[] = DEFAULT_SMART_MODELS;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    description:
      'List of recommended model IDs shown to workspaces using curated model selection. Managed via admin panel or env.',
    type: ConfigVariableType.ARRAY,
  })
  @IsOptional()
  AI_MODELS_DEFAULT_RECOMMENDED: string[] = DEFAULT_RECOMMENDED_MODELS;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    description:
      'List of model IDs disabled by default. Disabled models cannot be used by any workspace. Managed via admin panel or env.',
    type: ConfigVariableType.ARRAY,
  })
  @IsOptional()
  AI_MODELS_DEFAULT_DISABLED: string[] = DEFAULT_DISABLED_MODELS;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description: 'Enable or disable multi-workspace support',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_MULTIWORKSPACE_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Number of inactive days before sending a deletion warning for workspaces. Used in the workspace deletion cron job to determine when to send warning emails.',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsStrictlyLowerThan('WORKSPACE_INACTIVE_DAYS_BEFORE_SOFT_DELETION', {
    message:
      '"WORKSPACE_INACTIVE_DAYS_BEFORE_NOTIFICATION" should be strictly lower than "WORKSPACE_INACTIVE_DAYS_BEFORE_SOFT_DELETION"',
  })
  WORKSPACE_INACTIVE_DAYS_BEFORE_NOTIFICATION = 7;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Number of inactive days before soft deleting workspaces',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsStrictlyLowerThan('WORKSPACE_INACTIVE_DAYS_BEFORE_DELETION', {
    message:
      '"WORKSPACE_INACTIVE_DAYS_BEFORE_SOFT_DELETION" should be strictly lower than "WORKSPACE_INACTIVE_DAYS_BEFORE_DELETION"',
  })
  WORKSPACE_INACTIVE_DAYS_BEFORE_SOFT_DELETION = 14;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Number of inactive days before deleting workspaces',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  WORKSPACE_INACTIVE_DAYS_BEFORE_DELETION = 21;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Maximum number of workspaces that can be deleted in a single execution',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @ValidateIf((env) => env.MAX_NUMBER_OF_WORKSPACES_DELETED_PER_EXECUTION > 0)
  MAX_NUMBER_OF_WORKSPACES_DELETED_PER_EXECUTION = 5;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Throttle limit for workflow execution. Remaining will not be enqueued immediately.',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  WORKFLOW_EXEC_SOFT_THROTTLE_LIMIT = 100;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Time-to-live for workflow execution throttle in milliseconds. Remaining will not be enqueued immediately.',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  WORKFLOW_EXEC_SOFT_THROTTLE_TTL = 60_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Throttle limit for workflow execution. Remaining will be marked as failed.',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  WORKFLOW_EXEC_HARD_THROTTLE_LIMIT = 5000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Time-to-live for workflow execution throttle in milliseconds. Remaining will be marked as failed.',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  WORKFLOW_EXEC_HARD_THROTTLE_TTL = 3_600_000; // 1 hour;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CAPTCHA_CONFIG,
    description: 'Driver for captcha integration',
    type: ConfigVariableType.ENUM,
    options: Object.values(CaptchaDriverType),
  })
  @IsOptional()
  @CastToUpperSnakeCase()
  CAPTCHA_DRIVER?: CaptchaDriverType;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CAPTCHA_CONFIG,
    isSensitive: true,
    description: 'Site key for captcha integration',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  CAPTCHA_SITE_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.CAPTCHA_CONFIG,
    isSensitive: true,
    description: 'Secret key for captcha integration',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  CAPTCHA_SECRET_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    isSensitive: true,
    description: 'License key for the Enterprise version',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ENTERPRISE_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    isSensitive: true,
    description:
      'Signed enterprise validity token (JWT). Used as fallback when no token is stored in the database.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ENTERPRISE_VALIDITY_TOKEN: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description: 'Base URL for the Enterprise API on twenty.com',
    isHiddenInAdminPanel: true,
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ENTERPRISE_API_URL: string = 'https://arxena.com/api/enterprise';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Health monitoring time window in minutes',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  HEALTH_METRICS_TIME_WINDOW_IN_MINUTES = 5;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Enable or disable the attachment preview feature',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_ATTACHMENT_PREVIEW_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.SERVER_CONFIG,
    description: 'Twenty server version',
    type: ConfigVariableType.STRING,
    isEnvOnly: true,
    isHiddenInAdminPanel: true,
  })
  @IsOptionalOrEmptyString()
  @IsTwentySemVer()
  APP_VERSION?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Enable or disable google map api usage',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_MAPS_AND_ADDRESS_AUTOCOMPLETE_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    isSensitive: true,
    description: 'Google map api key for places and map',
    type: ConfigVariableType.STRING,
  })
  @ValidateIf((env) => env.IS_MAPS_AND_ADDRESS_AUTOCOMPLETE_ENABLED)
  GOOGLE_MAP_API_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    description:
      'Driver used for the emailing domain feature — AWS_SES for production (requires AWS credentials), LOG fakes registration/verification/sends locally',
    type: ConfigVariableType.ENUM,
    options: Object.values(EmailingDomainDriver),
  })
  @CastToUpperSnakeCase()
  EMAILING_DOMAIN_DRIVER: EmailingDomainDriver = EmailingDomainDriver.LOG;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    description: 'AWS region',
    type: ConfigVariableType.STRING,
  })
  @IsAWSRegion()
  @IsOptional()
  AWS_SES_REGION: AwsRegion;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    isSensitive: true,
    description: 'AWS access key ID',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  AWS_SES_ACCESS_KEY_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    isSensitive: true,
    description: 'AWS session token',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  AWS_SES_SESSION_TOKEN: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    isSensitive: true,
    description: 'AWS secret access key',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  AWS_SES_SECRET_ACCESS_KEY: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    description: 'AWS Account ID for SES ARN construction',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  AWS_SES_ACCOUNT_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    description:
      'Domain used for email group inbound mail (the right-hand side of ch_xxx@<domain>). Required to enable email group channels.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  INBOUND_EMAIL_DOMAIN: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    description:
      'Comma-separated list of SNS topic ARNs accepted by the inbound-email webhook (e.g. arn:aws:sns:us-east-1:123:my-inbound).',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  SES_SNS_TOPIC_ARN_ALLOWLIST: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    description:
      'Tatami Monitor ingest webhook URL (SNS HTTPS subscription target for deliverability observability).',
    type: ConfigVariableType.STRING,
    isSensitive: true,
  })
  @IsOptional()
  TATAMI_SES_WEBHOOK_URL: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.AWS_SES_SETTINGS,
    description:
      'SNS topic ARN that fans out SES events to Tatami Monitor. When set, an SNS event destination is added to each workspace SES configuration set.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  TATAMI_SNS_TOPIC_ARN: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Timeout in milliseconds for primary database queries',
    type: ConfigVariableType.NUMBER,
    isEnvOnly: true,
  })
  @CastToPositiveNumber()
  @IsOptional()
  PG_DATABASE_PRIMARY_TIMEOUT_MS: number = 10000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description: 'Timeout in milliseconds for replica database queries',
    type: ConfigVariableType.NUMBER,
    isEnvOnly: true,
  })
  @CastToPositiveNumber()
  @IsOptional()
  PG_DATABASE_REPLICA_TIMEOUT_MS: number = 10000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Timeout in milliseconds for the search ILIKE fallback query per searchable object. Triggered only when the tsvector query returns 0 results on the first page (e.g. CJK input). When the timeout fires the fallback is skipped for that object.',
    type: ConfigVariableType.NUMBER,
    isEnvOnly: true,
  })
  @CastToPositiveNumber()
  @IsOptional()
  SEARCH_ILIKE_FALLBACK_TIMEOUT_MS: number = 2000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Default npm registry URL for resolving app packages (e.g. https://registry.npmjs.org)',
    type: ConfigVariableType.STRING,
  })
  @IsUrl({ require_tld: false })
  @IsOptional()
  APP_REGISTRY_URL: string = 'https://registry.npmjs.org';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'CDN base URL for serving files from registry (e.g. https://unpkg.com)',
    type: ConfigVariableType.STRING,
  })
  @IsUrl({ require_tld: false })
  @IsOptional()
  APP_REGISTRY_CDN_URL: string = 'https://unpkg.com';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    description:
      'Client ID of the GitHub OAuth app used to verify app ownership when claiming a marketplace application',
    type: ConfigVariableType.STRING,
  })
  @IsString()
  @IsOptional()
  APP_CLAIM_GITHUB_CLIENT_ID: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    isSensitive: true,
    description:
      'Client secret of the GitHub OAuth app used to verify app ownership when claiming a marketplace application',
    type: ConfigVariableType.STRING,
  })
  @IsString()
  @IsOptional()
  APP_CLAIM_GITHUB_CLIENT_SECRET: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ADVANCED_SETTINGS,
    isSensitive: true,
    description:
      'Auth token for the default npm registry (for private packages)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  APP_REGISTRY_TOKEN: string;

  // ——— Arxena (ported from workflows) ———

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.EMAIL_SETTINGS,
    description: 'System email address used for BCC / internal notifications',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  EMAIL_SYSTEM_ADDRESS?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    description: 'LLM chat model driver (e.g. openai)',
    type: ConfigVariableType.ENUM,
    options: ['openai'],
  })
  @IsOptional()
  LLM_CHAT_MODEL_DRIVER?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    description: 'LLM tracing driver',
    type: ConfigVariableType.ENUM,
    options: ['console', 'langfuse'],
  })
  @IsOptional()
  LLM_TRACING_DRIVER = 'console';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description: 'Langfuse public key for LLM tracing',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  LANGFUSE_PUBLIC_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.LLM,
    isSensitive: true,
    description: 'Langfuse secret key for LLM tracing',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  LANGFUSE_SECRET_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description: 'Contact enrichment rate limit for PDL (requests per minute)',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  CONTACT_ENRICHMENT_RATE_LIMIT_PDL = 60;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Contact enrichment rate limit for ContactOut (requests per minute)',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  CONTACT_ENRICHMENT_RATE_LIMIT_CONTACTOUT = 150;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Contact enrichment rate limit for Lusha (requests per minute)',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  CONTACT_ENRICHMENT_RATE_LIMIT_LUSHA = 1500;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.RATE_LIMITING,
    description:
      'Contact enrichment rate limit for Apollo (requests per minute)',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  CONTACT_ENRICHMENT_RATE_LIMIT_APOLLO = 60;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Chrome extension ID used by the app iframe sidecar and client-config',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  CHROME_EXTENSION_ID?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Base URL for the Arxena site (org chart Python services)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ARXENA_SITE_URL = 'http://localhost:5050';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Arxena site org-chart API base URL (falls back to ARXENA_SITE_URL when unset in call sites)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ARXENA_SITE_ORGCHART_URL?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Arxena site public base URL used in messaging / assistant links',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ARXENA_SITE_BASE_URL = 'http://localhost:5050';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Elasticsearch endpoint for people / companies / org charts',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ES_ENDPOINT?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Elasticsearch index for people records',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  PEOPLE_ES_INDEX = 'people_all';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Elasticsearch index for org charts',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ORGCHARTS_ES_INDEX = 'org-charts-all';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'S3 bucket for public SEO org-chart catalog JSON (ES write-through / S3-first reads)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ORGCHARTS_PUBLIC_S3_BUCKET = 'arxena-orgcharts-940813655147';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Elasticsearch index for companies (legacy text index)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  COMPANIES_ES_INDEX = 'companies_index_text';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Elasticsearch index for company scores search',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  COMPANIES_SCORES_ES_INDEX = 'std_company_data_scores';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Primary Elasticsearch companies index (free company dataset). Searched before COMPANIES_SCORES_ES_INDEX.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  FREE_COMPANY_DATASET_ES_INDEX = 'free_company_dataset';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'Apify API token',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  APIFY_API_TOKEN?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'Apollo.io API key',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  APOLLO_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Apollo enrichment webhook callback URL',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  APOLLO_WEBHOOK_URL?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Apollo org search cache TTL in seconds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  APOLLO_ORG_SEARCH_CACHE_TTL_SEC = 86400;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Apollo org resolution positive cache TTL in seconds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  APOLLO_ORG_RESOLUTION_CACHE_TTL_SEC = 86400;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Apollo org resolution negative cache TTL in seconds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  APOLLO_ORG_RESOLUTION_NEGATIVE_CACHE_TTL_SEC = 3600;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Skip Apollo mixed_companies resolution and pass companyDomain directly',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  ORGCHART_APOLLO_SKIP_RESOLUTION = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Expose Arxena GTM tools (prospecting, enrichment, org charts, outreach) via ToolProvider / Ask AI',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_ARXENA_TOOLS_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Include search_apollo_people in Ask AI tool catalog and search skill (REST API and standalone MCP server are unaffected)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_SEARCH_APOLLO_PEOPLE_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Include search_apollo_companies in Ask AI tool catalog and search skill (REST API and standalone MCP server are unaffected)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_SEARCH_APOLLO_COMPANIES_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Include search_people_index in Ask AI tool catalog and search skill (REST API and standalone MCP server are unaffected)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_SEARCH_PEOPLE_INDEX_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Include find_candidate_in_arxena_internal in Ask AI tool catalog and search skill (REST API and standalone MCP server are unaffected)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_SEARCH_FIND_CANDIDATE_INTERNAL_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Include app_exa_web_search in Ask AI tool catalog, search skill, and org-structure-insights skill (REST API and standalone MCP server are unaffected)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  // Off until Exa is one of the sourcing search tools; set true to expose the
  // app's tool to the agent again
  IS_SEARCH_EXA_ENABLED = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Include google_serp_search in Ask AI tool catalog and org-structure-insights skill (REST API and standalone MCP server are unaffected)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_SEARCH_SERP_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Include search_companies_index in Ask AI tool catalog and search skill (REST API and standalone MCP server are unaffected)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_SEARCH_COMPANIES_INDEX_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Include search_wikidata_companies in Ask AI tool catalog and search skill (REST API and standalone MCP server are unaffected)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_SEARCH_WIKIDATA_COMPANIES_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Include the Bright Data search tools for the sourcing agent and search skill (also requires BRIGHT_DATA_API_KEY; REST API and standalone MCP server are unaffected)',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  IS_SEARCH_BRIGHT_DATA_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description:
      'RapidAPI key (Local Business Data, IP resolution, Apollo org search proxy, etc.)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  RAPIDAPI_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'RapidAPI host for OpenWeb Ninja Local Business Data API',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  RAPIDAPI_LOCAL_BUSINESS_DATA_HOST = 'local-business-data.p.rapidapi.com';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'RapidAPI key for Apollo org search proxy',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  RAPIDAPI_APOLLO_ORG_SEARCH_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'RapidAPI host for Apollo org search proxy',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  RAPIDAPI_APOLLO_ORG_SEARCH_HOST =
    'apollo-io-no-cookies-required.p.rapidapi.com';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'ContactOut API token',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  CONTACTOUT_API_TOKEN?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'People Data Labs (PDL) API key',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  PDL_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description:
      'PDL API key (Parag). Used for org-chart company autocomplete rotation.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  PARAG_PDL_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description:
      'PDL API key (Arxena Co). Used for org-chart company autocomplete rotation.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ARXENACO_PDL_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description:
      'PDL API key (Ravi). Used for org-chart company autocomplete rotation.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  RAVI_PDL_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description:
      'PDL API key (Jawahar). Reserved for twenty-front org-chart autocomplete.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  JAWAHAR_PDL_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'Lusha API key',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  LUSHA_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'Nubela (Proxycurl) API key for company logos',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  NUBELA_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'CoreSignal API key',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  CORESIGNAL_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'CoreSignal employee API variant',
    type: ConfigVariableType.ENUM,
    options: ['multi_source', 'employee_base'],
  })
  @IsOptional()
  CORESIGNAL_EMPLOYEE_API = 'multi_source';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'Harvest API key for LinkedIn profile enrichment',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  HARVEST_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Harvest API base URL',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  HARVEST_API_BASE_URL = 'https://api.harvest-api.com';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Unipile API base URL',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  UNIPILE_API_URL?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'Unipile API access token',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  UNIPILE_ACCESS_TOKEN?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Unipile v2 API base URL (Sales Navigator account-list browse)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  UNIPILE_API_URL_V2?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description: 'Unipile v2 API access token',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  UNIPILE_ACCESS_TOKEN_V2?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Fallback Unipile LinkedIn account id (testing / legacy env mode)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  UNIPILE_LINKEDIN_ACCOUNT_ID?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'When true, Sales Navigator account-list company search uses Unipile v2 browse (DATE_ADDED sort). Override per request with Company API useV2.',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  UNIPILE_ACCOUNT_LIST_V2 = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Create/reconnect Unipile LinkedIn accounts from the extension. Cookie persistence to the workspace member profile still runs when this is false.',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  CONNECT_LINKEDIN_TO_UNIPILE_AUTOMATICALLY = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Create Unipile LinkedIn accounts on demand and tear them down when idle',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  LINKEDIN_UNIPILE_ON_DEMAND = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Validate stored LinkedIn cookies then disconnect the Unipile account',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  LINKEDIN_UNIPILE_VALIDATE_THEN_DISCONNECT = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Infer LinkedIn search type (classic / sales navigator / recruiter) from Unipile owner profile',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  LINKEDIN_UNIPILE_INFER_SEARCH_TYPE = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Idle TTL (ms) before tearing down on-demand Unipile LinkedIn sessions',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  LINKEDIN_UNIPILE_SESSION_IDLE_TTL_MS = 300_000;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Account mode for org-chart / estimate Unipile LinkedIn sessions (session, shared_sales_navigator_pool, env_account_id)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  LINKEDIN_UNIPILE_ESTIMATE_ACCOUNT_MODE?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Account mode for outreach Unipile LinkedIn sessions (session, shared_sales_navigator_pool, env_account_id)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  LINKEDIN_UNIPILE_OUTREACH_ACCOUNT_MODE?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Company autocomplete source for org-chart super-impose',
    type: ConfigVariableType.ENUM,
    options: ['linkedin_parameters', 'linkedin_company_search'],
  })
  @IsOptional()
  SUPER_IMPOSE_COMPANY_AUTOCOMPLETE_SOURCE = 'linkedin_parameters';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Workspace id that receives free-trial website leads in the CRM',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  FREE_TRIAL_LEAD_WORKSPACE_ID?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description:
      'Shared secret for twenty-website → twenty-server proxy auth (org-chart PDL proxy, free-trial lead, Calendly booking, privacy consent). Must match ORG_CHART_PDL_PROXY_SECRET on twenty-website.',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ORG_CHART_PDL_PROXY_SECRET?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Inbox that receives free-trial lead notification emails from the website form',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  FREE_TRIAL_LEAD_NOTIFICATION_EMAIL = 'arnav@arxena.com';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Gmail connected-account UUID used by the free-trial follow-up workflow SEND_EMAIL steps',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  FREE_TRIAL_WORKFLOW_CONNECTED_ACCOUNT_ID?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Skip sending the workspace setup complete email',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  SKIP_WORKSPACE_SETUP_COMPLETE_EMAIL = false;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    isSensitive: true,
    description:
      'Bright Data API key (SERP, LinkedIn profile scrape, Google Maps places, unlocker)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  BRIGHT_DATA_API_KEY?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Bright Data SERP zone name',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  BRIGHT_DATA_SERP_ZONE = 'serp_api';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Bright Data SERP dataset id',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  BRIGHT_DATA_SERP_DATASET_ID = 'gd_mfz5x93lmsjjjylob';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Bright Data LinkedIn profile scrape dataset id',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  BRIGHT_DATA_LINKEDIN_PROFILE_DATASET_ID = 'gd_l1viktl72bvl7bjuj0';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Bright Data Google Maps full information dataset id (discover_by=location)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  BRIGHT_DATA_GOOGLE_MAPS_DATASET_ID = 'gd_m8ebnr0q2qlklc02fz';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Enable Bright Data LinkedIn profile enrichment during org-chart build',
    type: ConfigVariableType.BOOLEAN,
  })
  @IsOptional()
  BRIGHT_DATA_LINKEDIN_PROFILE_ENRICH_ENABLED = true;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Concurrency for Bright Data LinkedIn profile scrape during org-chart build',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  BRIGHT_DATA_LINKEDIN_PROFILE_SCRAPE_CONCURRENCY = 8;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Bright Data unlocker zone name',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  BRIGHT_DATA_UNLOCKER_ZONE?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Apify actor id for LinkedIn company profile scrape',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  APIFY_LINKEDIN_COMPANY_PROFILE_ACTOR_ID = 'Vb6LZkh4EqRlR0Ka9';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Apify actor id for LinkedIn employee search',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  APIFY_LINKEDIN_EMPLOYEE_SEARCH_ACTOR_ID = 'M2FMdjRVeF1HPGFcc';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description:
      'Apify actor id for Crunchbase companies scrape (curious_coder/crunchbase-scraper)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  APIFY_CRUNCHBASE_COMPANIES_ACTOR_ID = 'BBfgvSNWcySEk1jQO';

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Org-chart public access guard mode (off | log | enforce)',
    type: ConfigVariableType.STRING,
  })
  @IsOptional()
  ORG_CHART_GUARD_MODE?: string;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'TTL seconds for company org-chart cache entries',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  ORG_CHART_COMPANY_CACHE_TTL_SECONDS?: number;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Minimum people count before caching an org-chart company',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  ORG_CHART_MIN_PEOPLE_TO_CACHE?: number;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'TTL seconds for company candidates cache entries',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  ORG_CHART_COMPANY_CANDIDATES_CACHE_TTL_SECONDS?: number;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'TTL seconds for function/grade org-chart cache entries',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  ORG_CHART_FUNCTION_GRADE_CACHE_TTL_SECONDS?: number;

  @ConfigVariablesMetadata({
    group: ConfigVariablesGroup.ARXENA,
    description: 'Monthly view limit for org-chart embeds',
    type: ConfigVariableType.NUMBER,
  })
  @CastToPositiveNumber()
  @IsOptional()
  ORG_CHART_EMBED_MONTHLY_VIEW_LIMIT?: number;
}

export const validate = (config: Record<string, unknown>): ConfigVariables => {
  const validatedConfig = plainToClass(ConfigVariables, config);

  const validationErrors = validateSync(validatedConfig, {
    strictGroups: true,
  });

  const validationWarnings = validateSync(validatedConfig, {
    groups: ['warning'],
  });
  const logValidatonErrors = (
    errorCollection: ValidationError[],
    type: 'error' | 'warn',
  ) =>
    errorCollection.forEach((error) => {
      if (!isDefined(error.constraints) || !isDefined(error.property)) {
        return;
      }
      Logger[type](Object.values(error.constraints).join('\n'));
    });

  if (validationWarnings.length > 0) {
    logValidatonErrors(validationWarnings, 'warn');
  }

  if (validationErrors.length > 0) {
    logValidatonErrors(validationErrors, 'error');
    throw new ConfigVariableException(
      'Config variables validation failed',
      ConfigVariableExceptionCode.VALIDATION_FAILED,
    );
  }

  return validatedConfig;
};
