import { Field, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  Check,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import type { EncryptedString } from 'src/engine/core-modules/secret-encryption/branded-strings/encrypted-string.type';
import { WorkspaceRelatedEntity } from 'src/engine/workspace-manager/types/workspace-related-entity';

export enum CredentialVaultEntryStatus {
  ACTIVE = 'ACTIVE',
  NEEDS_REAUTH = 'NEEDS_REAUTH',
  REVOKED = 'REVOKED',
}

export enum CredentialVaultEntryKind {
  PASSWORD = 'PASSWORD',
  COOKIE = 'COOKIE',
  API_KEY = 'API_KEY',
  OAUTH_TOKEN = 'OAUTH_TOKEN',
}

registerEnumType(CredentialVaultEntryStatus, {
  name: 'CredentialVaultEntryStatus',
});

registerEnumType(CredentialVaultEntryKind, {
  name: 'CredentialVaultEntryKind',
});

@Index('IDX_CREDENTIAL_VAULT_ENTRY_WORKSPACE_MEMBER_SERVICE', [
  'workspaceId',
  'workspaceMemberId',
  'service',
])
@Index(
  'IDX_CREDENTIAL_VAULT_ENTRY_WORKSPACE_MEMBER_SERVICE_LABEL_UNIQUE',
  ['workspaceId', 'workspaceMemberId', 'service', 'label'],
  { unique: true, where: '"deletedAt" IS NULL' },
)
@Entity({ name: 'credentialVaultEntry', schema: 'core' })
@ObjectType('CredentialVaultEntry')
@Check(
  'CHK_credentialVaultEntry_encryptedPayload_encrypted',
  `"encryptedPayload" LIKE 'enc:v2:%'`,
)
export class CredentialVaultEntryEntity extends WorkspaceRelatedEntity {
  @Field()
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Owner of the credential. Null means workspace-shared.
  @Field(() => String, { nullable: true })
  @Column({ nullable: true, type: 'uuid' })
  workspaceMemberId: string | null;

  @Field()
  @Column({ nullable: false, type: 'varchar', length: 64 })
  service: string;

  @Field()
  @Column({ nullable: false, type: 'varchar', length: 255 })
  label: string;

  // Non-secret hint for the UI (email, phone, username). Never the secret.
  @Field(() => String, { nullable: true })
  @Column({ nullable: true, type: 'varchar', length: 255 })
  accountIdentifier: string | null;

  @Field(() => CredentialVaultEntryKind)
  @Column({ nullable: false, type: 'varchar', length: 32 })
  kind: CredentialVaultEntryKind;

  // JSON blob of the secret fields, encrypted with SecretEncryptionService
  // (enc:v2 envelope). Decrypted only at the integration boundary.
  @Column({ nullable: false, type: 'text' })
  encryptedPayload: EncryptedString;

  @Field(() => CredentialVaultEntryStatus)
  @Column({
    nullable: false,
    type: 'varchar',
    length: 32,
    default: CredentialVaultEntryStatus.ACTIVE,
  })
  status: CredentialVaultEntryStatus;

  @Field(() => Date, { nullable: true })
  @Column({ nullable: true, type: 'timestamptz' })
  lastUsedAt: Date | null;

  @Field(() => Date, { nullable: true })
  @Column({ nullable: true, type: 'timestamptz' })
  lastValidatedAt: Date | null;

  @Field(() => Date, { nullable: true })
  @Column({ nullable: true, type: 'timestamptz' })
  expiresAt: Date | null;

  @Field()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Field()
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt: Date | null;
}
