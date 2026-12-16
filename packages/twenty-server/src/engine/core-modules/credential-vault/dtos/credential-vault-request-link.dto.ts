import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType('CredentialVaultRequestLink')
export class CredentialVaultRequestLinkDTO {
  @Field()
  requestId: string;

  @Field()
  url: string;

  @Field()
  expiresAt: Date;
}
