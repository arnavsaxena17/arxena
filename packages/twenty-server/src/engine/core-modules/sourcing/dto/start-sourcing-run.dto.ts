import { IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';

export const SOURCING_EVAL_SOURCES = [
  'linkedin',
  'harvest',
  'bright-data',
  'serp',
  'web-llm',
] as const;

export class StartSourcingRunDto {
  @IsString()
  peopleQuery!: string;

  // The source the run starts with
  @IsOptional()
  @IsIn(SOURCING_EVAL_SOURCES)
  source?: (typeof SOURCING_EVAL_SOURCES)[number];

  @IsOptional()
  @IsInt()
  @Min(1)
  targetResults?: number;

  @IsString()
  workspaceId!: string;

  // The project whose tab and ledger the run writes to
  @IsString()
  projectId!: string;
}
