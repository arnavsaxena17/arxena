import { Field, InputType } from '@nestjs/graphql';

import { IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

@InputType()
export class CreateCredentialVaultRequestInput {
  @Field()
  @IsString()
  @MaxLength(64)
  service: string;

  @Field()
  @IsString()
  @MaxLength(255)
  label: string;

  @Field(() => [String])
  @IsArray()
  fields: string[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string | null;
}
