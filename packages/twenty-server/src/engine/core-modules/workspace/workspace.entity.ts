import { Field, ObjectType, registerEnumType } from '@nestjs/graphql';

import { type Application } from 'cloudflare/resources/zero-trust/access/applications/applications';
import GraphQLJSON from 'graphql-type-json';
import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import {
  Check,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
  type Relation,
  UpdateDateColumn,
} from 'typeorm';

import { ADD_WORKSPACE_DISCOVERABILITY_TO_WORKSPACE_UPGRADE_COMMAND_NAME } from 'src/database/commands/upgrade-version-command/2-19/add-workspace-discoverability-to-workspace-upgrade-command-name.constant';
import { ADD_USE_SYSTEM_META_ACCOUNT_TO_WORKSPACE_UPGRADE_COMMAND_NAME } from 'src/database/commands/upgrade-version-command/2-25/add-use-system-meta-account-to-workspace-upgrade-command-name.constant';
import { UUIDScalarType } from 'src/engine/api/graphql/workspace-schema-builder/graphql-types/scalars';
import { ApiKeyEntity } from 'src/engine/core-modules/api-key/api-key.entity';
import { AppTokenEntity } from 'src/engine/core-modules/app-token/app-token.entity';
import { ApplicationEntity } from 'src/engine/core-modules/application/application.entity';
import { ApplicationDTO } from 'src/engine/core-modules/application/dtos/application.dto';
import { ApprovedAccessDomainEntity } from 'src/engine/core-modules/approved-access-domain/approved-access-domain.entity';
import { EmailingDomainEntity } from 'src/engine/core-modules/emailing-domain/emailing-domain.entity';
import { FeatureFlagEntity } from 'src/engine/core-modules/feature-flag/feature-flag.entity';
import { FileEntity } from 'src/engine/core-modules/file/entities/file.entity';
import { KeyValuePairEntity } from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import { PublicDomainEntity } from 'src/engine/core-modules/public-domain/public-domain.entity';
import { WorkspaceSSOIdentityProviderEntity } from 'src/engine/core-modules/sso/workspace-sso-identity-provider.entity';
import { WasIntroducedInUpgrade } from 'src/engine/core-modules/upgrade/decorators/was-introduced-in-upgrade.decorator';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceDiscoverability } from 'src/engine/core-modules/workspace/types/workspace-discoverability.type';
import { AgentEntity } from 'src/engine/metadata-modules/ai/ai-agent/entities/agent.entity';
import { type ModelId } from 'src/engine/metadata-modules/ai/ai-models/types/model-id.type';
import { RoleDTO } from 'src/engine/metadata-modules/role/dtos/role.dto';
import { ViewFieldDTO } from 'src/engine/metadata-modules/view-field/dtos/view-field.dto';
import { ViewFieldEntity } from 'src/engine/metadata-modules/view-field/entities/view-field.entity';
import { ViewFilterGroupDTO } from 'src/engine/metadata-modules/view-filter-group/dtos/view-filter-group.dto';
import { ViewFilterGroupEntity } from 'src/engine/metadata-modules/view-filter-group/entities/view-filter-group.entity';
import { ViewFilterDTO } from 'src/engine/metadata-modules/view-filter/dtos/view-filter.dto';
import { ViewFilterEntity } from 'src/engine/metadata-modules/view-filter/entities/view-filter.entity';
import { ViewGroupDTO } from 'src/engine/metadata-modules/view-group/dtos/view-group.dto';
import { ViewGroupEntity } from 'src/engine/metadata-modules/view-group/entities/view-group.entity';
import { ViewSortDTO } from 'src/engine/metadata-modules/view-sort/dtos/view-sort.dto';
import { ViewSortEntity } from 'src/engine/metadata-modules/view-sort/entities/view-sort.entity';
import { ViewDTO } from 'src/engine/metadata-modules/view/dtos/view.dto';
import { ViewEntity } from 'src/engine/metadata-modules/view/entities/view.entity';
import { WebhookEntity } from 'src/engine/metadata-modules/webhook/entities/webhook.entity';
import {
  AUTO_SELECT_FAST_MODEL_ID,
  AUTO_SELECT_SMART_MODEL_ID,
} from 'twenty-shared/constants';

registerEnumType(WorkspaceActivationStatus, {
  name: 'WorkspaceActivationStatus',
});

registerEnumType(WorkspaceDiscoverability, {
  name: 'WorkspaceDiscoverability',
});

@Check(
  'onboarded_workspace_requires_default_role',
  `"activationStatus" IN ('PENDING_CREATION', 'ONGOING_CREATION') OR "defaultRoleId" IS NOT NULL`,
)
@Check(
  'workspace_requires_database_schema',
  `"activationStatus" IN ('PENDING_CREATION', 'ONGOING_CREATION') OR ("databaseSchema" IS NOT NULL AND "databaseSchema" <> '')`,
)
@Entity({ name: 'workspace', schema: 'core' })
@ObjectType('Workspace')
export class WorkspaceEntity {
  // Fields
  @Field(() => UUIDScalarType)
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Field({ nullable: true })
  @Column({ nullable: true })
  displayName?: string;

  //deprecated
  @Field({ nullable: true })
  @Column({ nullable: true })
  logo?: string;

  @Field(() => UUIDScalarType, { nullable: true })
  @Column({ nullable: true, type: 'uuid' })
  logoFileId: string | null;

  @OneToOne(() => FileEntity, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'logoFileId' })
  logoFile: Relation<FileEntity>;

  @Field({ nullable: true })
  @Column({ nullable: true })
  inviteHash?: string;

  @Field({ nullable: true })
  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt?: Date;

  @Field()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Field()
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Field()
  @Column({ default: true })
  allowImpersonation: boolean;

  @Field()
  @Column({ default: true })
  isPublicInviteLinkEnabled: boolean;

  @Field(() => WorkspaceDiscoverability)
  @WasIntroducedInUpgrade({
    upgradeCommandName:
      ADD_WORKSPACE_DISCOVERABILITY_TO_WORKSPACE_UPGRADE_COMMAND_NAME,
  })
  @Column({
    type: 'enum',
    enumName: 'workspace_discoverability_enum',
    enum: WorkspaceDiscoverability,
    default: WorkspaceDiscoverability.PUBLIC,
  })
  workspaceDiscoverability: WorkspaceDiscoverability;

  @Field()
  @Column({ type: 'integer', default: 14 })
  trashRetentionDays: number;

  @Field()
  @Column({ type: 'integer', default: 90 })
  eventLogRetentionDays: number;

  // Relations
  @OneToMany(() => AppTokenEntity, (appToken) => appToken.workspace, {
    cascade: true,
  })
  appTokens: Relation<AppTokenEntity[]>;

  @OneToMany(
    () => KeyValuePairEntity,
    (keyValuePair) => keyValuePair.workspace,
    {
      cascade: true,
    },
  )
  keyValuePairs: Relation<KeyValuePairEntity[]>;

  @OneToMany(
    () => UserWorkspaceEntity,
    (userWorkspace) => userWorkspace.workspace,
    {
      onDelete: 'CASCADE',
    },
  )
  workspaceUsers: Relation<UserWorkspaceEntity[]>;

  @OneToMany(() => FeatureFlagEntity, (featureFlag) => featureFlag.workspace)
  featureFlags: Relation<FeatureFlagEntity[]>;

  @OneToMany(
    () => ApprovedAccessDomainEntity,
    (approvedAccessDomain) => approvedAccessDomain.workspace,
  )
  approvedAccessDomains: Relation<ApprovedAccessDomainEntity[]>;

  @OneToMany(
    () => EmailingDomainEntity,
    (emailingDomain) => emailingDomain.workspace,
  )
  emailingDomains: Relation<EmailingDomainEntity[]>;

  @OneToMany(() => PublicDomainEntity, (publicDomain) => publicDomain.workspace)
  publicDomains: Relation<PublicDomainEntity[]>;

  @Field({ nullable: true })
  workspaceMembersCount: number;

  @Field(() => WorkspaceActivationStatus)
  @Column({
    type: 'enum',
    enumName: 'workspace_activationStatus_enum',
    enum: WorkspaceActivationStatus,
    default: WorkspaceActivationStatus.INACTIVE,
  })
  @Index('IDX_WORKSPACE_ACTIVATION_STATUS')
  activationStatus: WorkspaceActivationStatus;

  @Column({ type: 'timestamptz', nullable: true })
  suspendedAt: Date | null;

  @OneToMany(
    () => WorkspaceSSOIdentityProviderEntity,
    (workspaceSSOIdentityProviders) => workspaceSSOIdentityProviders.workspace,
  )
  workspaceSSOIdentityProviders: Relation<WorkspaceSSOIdentityProviderEntity[]>;

  @OneToMany(() => AgentEntity, (agent) => agent.workspace, {
    onDelete: 'CASCADE',
  })
  agents: Relation<AgentEntity[]>;

  @OneToMany(() => WebhookEntity, (webhook) => webhook.workspace)
  webhooks: Relation<WebhookEntity[]>;

  @OneToMany(() => ApiKeyEntity, (apiKey) => apiKey.workspace)
  apiKeys: Relation<ApiKeyEntity[]>;

  @Field(() => [ViewDTO], { nullable: true })
  @OneToMany(() => ViewEntity, (view) => view.workspace)
  views: Relation<ViewEntity[]>;

  @Field(() => [ViewFieldDTO], { nullable: true })
  @OneToMany(() => ViewFieldEntity, (viewField) => viewField.workspace)
  viewFields: Relation<ViewFieldEntity[]>;

  @Field(() => [ViewFilterDTO], { nullable: true })
  @OneToMany(() => ViewFilterEntity, (viewFilter) => viewFilter.workspace)
  viewFilters: Relation<ViewFilterEntity[]>;

  @Field(() => [ViewFilterGroupDTO], { nullable: true })
  @OneToMany(
    () => ViewFilterGroupEntity,
    (viewFilterGroup) => viewFilterGroup.workspace,
  )
  viewFilterGroups: Relation<ViewFilterGroupEntity[]>;

  @Field(() => [ViewGroupDTO], { nullable: true })
  @OneToMany(() => ViewGroupEntity, (viewGroup) => viewGroup.workspace)
  viewGroups: Relation<ViewGroupEntity[]>;

  @Field(() => [ViewSortDTO], { nullable: true })
  @OneToMany(() => ViewSortEntity, (viewSort) => viewSort.workspace)
  viewSorts: Relation<ViewSortEntity[]>;

  @Field({
    deprecationReason:
      'No longer used for metadata cache invalidation, will be removed',
  })
  @Column({ default: 1 })
  metadataVersion: number;

  @Field(() => String, { nullable: true })
  @Column({ type: 'varchar', nullable: true, default: null })
  databaseSchema: string | null;

  @Field()
  @Column({ unique: true })
  subdomain: string;

  @Field(() => String, { nullable: true })
  @Column({ type: 'varchar', unique: true, nullable: true })
  customDomain: string | null;

  @Field()
  @Column({ default: true })
  isGoogleAuthEnabled: boolean;

  @Field()
  @Column({ default: false })
  isGoogleAuthBypassEnabled: boolean;

  @Field()
  @Column({ default: false })
  isTwoFactorAuthenticationEnforced: boolean;

  @Field()
  @Column({ default: true })
  isPasswordAuthEnabled: boolean;

  @Field()
  @Column({ default: false })
  isPasswordAuthBypassEnabled: boolean;

  @Field()
  @Column({ default: true })
  isMicrosoftAuthEnabled: boolean;

  @Field()
  @Column({ default: false })
  isMicrosoftAuthBypassEnabled: boolean;

  @Field()
  @Column({ default: false })
  isCustomDomainEnabled: boolean;

  @Field()
  @Column({ default: false })
  isInternalMessagesImportEnabled: boolean;

  // Per-feature billing treatment exceptions for this workspace, e.g. { "AI_CHAT": "SYSTEM" }
  @Column({
    type: 'jsonb',
    nullable: true,
    name: 'billing_treatment_overrides',
  })
  billingTreatmentOverrides: Record<string, string> | null;

  // ARX integration keys (snake_case column names match existing runtime ALTER columns)
  @Column({ type: 'varchar', length: 255, nullable: true, name: 'openaikey' })
  openaikey: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'twilio_account_sid',
  })
  twilioAccountSid: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'twilio_auth_token',
  })
  twilioAuthToken: string | null;

  @Field(() => String, { nullable: true })
  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'linkedin_url',
  })
  linkedinUrl: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'whatsapp_key',
  })
  whatsappKey: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'linkedin_unipile_account_id',
  })
  linkedinUnipileAccountId: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'whatsapp_unipile_account_id',
  })
  whatsappUnipileAccountId: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'linkedin_profile_id',
  })
  linkedinProfileId: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'anthropic_key',
  })
  anthropicKey: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'facebook_whatsapp_api_token',
  })
  facebookWhatsappApiToken: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'facebook_whatsapp_phone_number_id',
  })
  facebookWhatsappPhoneNumberId: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'whatsapp_web_phone_number',
  })
  whatsappWebPhoneNumber: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'facebook_whatsapp_app_id',
  })
  facebookWhatsappAppId: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'facebook_whatsapp_asset_id',
  })
  facebookWhatsappAssetId: string | null;

  // When true, WhatsApp sends through the instance's shared Meta account
  // (FACEBOOK_WHATSAPP_* env vars) instead of the workspace's own credentials.
  @WasIntroducedInUpgrade({
    upgradeCommandName:
      ADD_USE_SYSTEM_META_ACCOUNT_TO_WORKSPACE_UPGRADE_COMMAND_NAME,
  })
  @Column({
    type: 'boolean',
    nullable: false,
    default: false,
    name: 'use_system_meta_account',
  })
  useSystemMetaAccount: boolean;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'is_chrome_extension_installed',
    default: 'false',
  })
  isChromeExtensionInstalled: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'chrome_extension_id',
  })
  chromeExtensionId: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'is_org_chart_enabled',
  })
  isOrgChartEnabled: string | null;

  // Public id embedded in the website visitor tracking snippet
  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'website_tracking_app_id',
  })
  websiteTrackingAppId: string | null;

  @Column({
    type: 'boolean',
    nullable: false,
    default: false,
    name: 'website_tracking_enabled',
  })
  websiteTrackingEnabled: boolean;

  @Field(() => String, { nullable: true })
  @Column({
    type: 'text',
    nullable: true,
    name: 'company_name',
  })
  companyName: string | null;

  @Field(() => String, { nullable: true })
  @Column({
    type: 'text',
    nullable: true,
    name: 'company_domain',
  })
  companyDomain: string | null;

  @Field(() => String, { nullable: true })
  @Column({
    type: 'text',
    nullable: true,
    name: 'industry',
  })
  industry: string | null;

  @Field(() => String, { nullable: true })
  @Column({
    type: 'text',
    nullable: true,
    name: 'summary',
  })
  summary: string | null;

  @Field(() => String, { nullable: true })
  @Column({
    type: 'text',
    nullable: true,
    name: 'employee_range',
  })
  employeeRange: string | null;

  @Field(() => String, { nullable: true })
  @Column({
    type: 'text',
    nullable: true,
    name: 'hq',
  })
  hq: string | null;

  @Field(() => GraphQLJSON, { nullable: true })
  @Column({
    type: 'jsonb',
    nullable: true,
    name: 'enrichment_json',
  })
  enrichmentJson: Record<string, unknown> | null;

  @Field(() => String, { nullable: true })
  @Column({
    type: 'text',
    nullable: true,
    name: 'icp_spec',
  })
  icpSpec: string | null;

  @Field(() => [String], { nullable: true })
  @Column({
    type: 'varchar',
    array: true,
    nullable: true,
    default: '{email,profilePicture,firstName,lastName}',
  })
  editableProfileFields: string[] | null;

  // TODO: set as non nullable
  @Column({ nullable: true, type: 'uuid' })
  defaultRoleId: string | null;

  @Field(() => RoleDTO, { nullable: true })
  defaultRole: RoleDTO | null;

  @Field(() => String, { nullable: false })
  @Column({
    type: 'varchar',
    nullable: false,
    default: AUTO_SELECT_FAST_MODEL_ID,
  })
  fastModel: ModelId;

  @Field(() => String, { nullable: false })
  @Column({
    type: 'varchar',
    nullable: false,
    default: AUTO_SELECT_SMART_MODEL_ID,
  })
  smartModel: ModelId;

  @Field(() => String, { nullable: true })
  @Column({ type: 'text', nullable: true })
  aiAdditionalInstructions: string | null;

  @Field(() => [String], { nullable: true })
  @Column({
    type: 'varchar',
    array: true,
    nullable: false,
    default: '{}',
  })
  enabledAiModelIds: string[];

  @Field(() => Boolean, { nullable: false })
  @Column({ type: 'boolean', nullable: false, default: true })
  useRecommendedModels: boolean;

  // How Razorpay subscription cycle grants apply maps/reveals/AI entitlements
  @Field(() => String, { nullable: false })
  @Column({ type: 'varchar', nullable: false, default: 'reset' })
  creditFulfillmentMode: 'reset' | 'add' | 'split';

  @Column({ nullable: false, type: 'uuid' })
  workspaceCustomApplicationId: string;

  // TODO: delete
  // This is deprecated
  // If we are in December 2025 you can remove this column from DB
  @Field(() => String, { nullable: false })
  @Column({ type: 'varchar', nullable: false, default: 'auto' })
  routerModel: ModelId;

  @Field(() => ApplicationDTO, { nullable: true })
  @ManyToOne(() => ApplicationEntity, {
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn({ name: 'workspaceCustomApplicationId' })
  workspaceCustomApplication: Relation<ApplicationEntity>;

  @OneToMany(() => ApplicationEntity, (application) => application.workspace, {
    onDelete: 'CASCADE',
  })
  applications: Relation<Application[]>;
}
