import { IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';

// LinkedIn and Harvest tools run for a signed-in member, which an eval run
// does not have
export const SOURCING_EVAL_SOURCES = [
  'bright-data',
  'serp',
  'web-llm',
] as const;

export class StartSourcingRunDto {
  @IsString()
  peopleQuery!: string;

  // The source the run searches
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
