import { Field, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { WorkspaceRelatedEntity } from 'src/engine/workspace-manager/types/workspace-related-entity';

export enum CredentialVaultRequestStatus {
  PENDING = 'PENDING',
  SUBMITTED = 'SUBMITTED',
  EXPIRED = 'EXPIRED',
  CANCELLED = 'CANCELLED',
}

registerEnumType(CredentialVaultRequestStatus, {
  name: 'CredentialVaultRequestStatus',
});

@Index('IDX_CREDENTIAL_VAULT_REQUEST_WORKSPACE_MEMBER_STATUS', [
  'workspaceId',
  'workspaceMemberId',
  'status',
])
@Index('IDX_CREDENTIAL_VAULT_REQUEST_TOKEN_HASH_UNIQUE', ['tokenHash'], {
  unique: true,
})
@Entity({ name: 'credentialVaultRequest', schema: 'core' })
@ObjectType('CredentialVaultRequest')
export class CredentialVaultRequestEntity extends WorkspaceRelatedEntity {
  @Field()
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Field(() => String, { nullable: true })
  @Column({ nullable: true, type: 'uuid' })
  workspaceMemberId: string | null;

  // SHA-256 of the link token. The token itself is never stored.
  @Column({ nullable: false, type: 'varchar', length: 64 })
  tokenHash: string;

  @Field()
  @Column({ nullable: false, type: 'varchar', length: 64 })
  service: string;

  @Field()
  @Column({ nullable: false, type: 'varchar', length: 255 })
  label: string;

  // Which inputs the form renders: username, password, cookie, otp.
  @Field(() => [String])
  @Column({ nullable: false, type: 'jsonb' })
  fields: string[];

  // Shown on the form so the user knows why the credential is needed.
  @Field(() => String, { nullable: true })
  @Column({ nullable: true, type: 'text' })
  reason: string | null;

  @Field(() => CredentialVaultRequestStatus)
  @Column({
    nullable: false,
    type: 'varchar',
    length: 32,
    default: CredentialVaultRequestStatus.PENDING,
  })
  status: CredentialVaultRequestStatus;

  @Field()
  @Column({ nullable: false, type: 'timestamptz' })
  expiresAt: Date;

  @Field(() => Date, { nullable: true })
  @Column({ nullable: true, type: 'timestamptz' })
  submittedAt: Date | null;

  @Field(() => String, { nullable: true })
  @Column({ nullable: true, type: 'uuid' })
  threadId: string | null;

  @Field(() => String, { nullable: true })
  @Column({ nullable: true, type: 'uuid' })
  turnId: string | null;

  @Field(() => String, { nullable: true })
  @Column({ nullable: true, type: 'uuid' })
  credentialId: string | null;

  @Field()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Field()
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
