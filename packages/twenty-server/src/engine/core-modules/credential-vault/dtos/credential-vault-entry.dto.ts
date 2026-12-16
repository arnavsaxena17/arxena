import { Field, ObjectType } from '@nestjs/graphql';

import { CredentialVaultEntryKind } from 'src/engine/core-modules/credential-vault/entities/credential-vault-entry.entity';

@ObjectType('CredentialVaultEntryMetadata')
export class CredentialVaultEntryMetadataDTO {
  @Field()
  id: string;

  @Field()
  service: string;

  @Field()
  label: string;

  @Field(() => String, { nullable: true })
  accountIdentifier: string | null;

  @Field(() => CredentialVaultEntryKind)
  kind: CredentialVaultEntryKind;

  @Field()
  status: string;

  @Field(() => Date, { nullable: true })
  lastUsedAt: Date | null;

  @Field(() => Date, { nullable: true })
  lastValidatedAt: Date | null;

  @Field(() => Date, { nullable: true })
  expiresAt: Date | null;

  @Field()
  createdAt: Date;

  @Field()
  updatedAt: Date;

  @Field()
  isShared: boolean;
}
