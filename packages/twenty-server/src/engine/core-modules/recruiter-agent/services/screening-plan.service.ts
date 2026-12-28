import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import OpenAI from 'openai';
import {
  buildScreeningPlanGenerationPrompt,
  buildScreeningVerdictPrompt,
  parseOutreachConfig,
  parseScreeningPlan,
  resolveScreeningPlanMode,
  screeningPlanToChatQuestions,
  SOURCING_SCORE_BANDS,
  type ScreeningAnswerScore,
  type ScreeningPlan,
  type ScreeningPlanMode,
  type ScreeningResult,
} from 'twenty-shared/arx';
import { DataSource } from 'typeorm';
import { z } from 'zod';

import {
  createOpenRouterClient,
  OPENROUTER_CHAT_MODEL,
} from 'src/engine/core-modules/llm-chat-model/utils/open-router.util';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import { toOpenAiJsonSchemaResponseFormat } from 'src/engine/core-modules/llm-chat-model/utils/to-openai-json-schema-format.util';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// The model writes the plan; the schema keeps it in the shape the lane reads.
const screeningPlanSchema = z.object({
  successDefinition: z
    .string()
    .describe('What success looks like in this role in the first 6–12 months'),
  capabilities: z
    .array(z.string())
    .describe('The 3–5 capabilities that most predict that success'),
  failureModes: z
    .array(z.string())
    .describe('Where candidates for this kind of role usually fail'),
  assumptions: z
    .array(z.string())
    .describe('What was missing from the brief and had to be assumed'),
  questions: z
    .array(
      z.object({
        kind: z.enum(['knockout', 'capability']),
        text: z
          .string()
          .describe('The question exactly as it would be sent on WhatsApp'),
        tests: z.string().describe('What the question tests'),
        strongAnswer: z.string().describe('What a strong answer looks like'),
        redFlags: z.array(z.string()).describe('What a weak answer looks like'),
        weight: z
          .number()
          .describe(
            '1–3, how much it matters. Knockouts are usually 3, capability 1–2',
          ),
        disqualifyingAnswer: z
          .string()
          .describe(
            'Knockout only: the answer that disqualifies whatever the score. Empty for capability questions.',
          ),
      }),
    )
    .describe(
      '6–8 questions, most important first: 2–3 knockout, 4–5 capability',
    ),
  rubric: z.object({
    scale: z.string().describe('How to score one answer from 0 to 2'),
    disqualifiers: z
      .array(z.string())
      .describe('Answers that disqualify whatever else was said'),
  }),
});

const screeningVerdictSchema = z.object({
  outcome: z.enum(['pass', 'fail', 'unknown']),
  score: z.number(),
  disqualifiedBy: z.array(z.string()),
  reason: z.string(),
});

type ProjectRow = {
  id: string;
  name: string | null;
  searchName: string | null;
  jobLocation: string | null;
  salaryBracket: string | null;
  reportsTo: string | null;
  reportees: string | null;
  yearsOfExperience: string | null;
  companyDetails: string | null;
  talentConsiderations: string | null;
  specificCriteria: string | null;
  description: string | null;
  outreachConfig: unknown;
  companyName: string | null;
  companyDescription: string | null;
  companyCountry: string | null;
};

type ProjectRecord = {
  id: string;
  outreachConfig?: Record<string, unknown> | null;
};

// The screening plan for a project (screeningPlan.ts). Generated from the JD
// and the role context, stored in project.outreachConfig.screeningPlan, and
// mirrored into project.chatQuestions so the existing chat keeps working.
@Injectable()
export class ScreeningPlanService {
  private readonly logger = new Logger(ScreeningPlanService.name);
  private readonly openai: OpenAI;

  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly meteredLlmService: MeteredLlmService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {
    this.openai = createOpenRouterClient();
  }

  async getPlan(
    workspaceId: string,
    projectId: string,
  ): Promise<ScreeningPlan | null> {
    const rows: Array<{ outreachConfig: unknown }> =
      await this.dataSource.query(
        `SELECT "outreachConfig" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
        [projectId],
      );

    return parseOutreachConfig(rows[0]?.outreachConfig)?.screeningPlan ?? null;
  }

  // Other outreachConfig keys are spread through untouched: some
  // (memberAssignment) are not in the parser and would be lost
  async savePlan({
    workspaceId,
    projectId,
    plan,
    syncChatQuestions = true,
  }: {
    workspaceId: string;
    projectId: string;
    plan: ScreeningPlan;
    syncChatQuestions?: boolean;
  }): Promise<void> {
    await this.globalWorkspaceOrmManager.executeInWorkspaceContext(async () => {
      const repository =
        await this.globalWorkspaceOrmManager.getRepository<ProjectRecord>(
          workspaceId,
          'project',
          { shouldBypassPermissionChecks: true },
        );
      const project = await repository.findOne({ where: { id: projectId } });

      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }

      const existing =
        project.outreachConfig &&
        typeof project.outreachConfig === 'object' &&
        !Array.isArray(project.outreachConfig)
          ? (project.outreachConfig as Record<string, unknown>)
          : { v: 1 };

      await repository.update(projectId, {
        outreachConfig: {
          ...existing,
          screeningPlan: plan,
          updatedAt: new Date().toISOString(),
        },
        ...(syncChatQuestions
          ? { chatQuestions: screeningPlanToChatQuestions(plan) }
          : {}),
      });
    }, buildSystemAuthContext(workspaceId));
  }

  // Writes the plan the recruiter edited in the JD modal. The recruiter is the
  // author, so the plan is marked as such and the mode is theirs to choose.
  async saveRecruiterPlan({
    workspaceId,
    projectId,
    plan,
  }: {
    workspaceId: string;
    projectId: string;
    plan: ScreeningPlan;
  }): Promise<ScreeningPlan> {
    const saved: ScreeningPlan = {
      ...plan,
      v: 1,
      mode: resolveScreeningPlanMode(plan.mode),
      generatedBy: 'recruiter',
      generatedAt: new Date().toISOString(),
    };

    await this.savePlan({ workspaceId, projectId, plan: saved });

    return saved;
  }

  // Generates the plan from the project's role context. `cvSummary` is only
  // passed for per_candidate plans, where the questions are personalised.
  // `persist: false` returns the plan without writing it to the project, which
  // is what a per_candidate plan does: it belongs to one candidate.
  async generatePlan({
    workspaceId,
    projectId,
    mode,
    cvSummary,
    persist = true,
  }: {
    workspaceId: string;
    projectId: string;
    mode?: ScreeningPlanMode;
    cvSummary?: string | null;
    persist?: boolean;
  }): Promise<ScreeningPlan> {
    const project = await this.loadProject(workspaceId, projectId);

    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }

    const config = parseOutreachConfig(project.outreachConfig);
    const resolvedMode = resolveScreeningPlanMode(
      mode ?? config?.screeningPlan?.mode ?? config?.screeningPlanMode,
    );
    // A per_candidate plan personalises the project's questions rather than
    // starting from nothing
    const basePlan =
      resolvedMode === 'per_candidate' ? (config?.screeningPlan ?? null) : null;

    const prompt = buildScreeningPlanGenerationPrompt({
      position: project.searchName ?? project.name ?? 'the role',
      companyName: project.companyName,
      companyContext: [project.companyDescription, project.companyCountry]
        .filter((part): part is string => !!part?.trim())
        .join(', '),
      reportingTo: project.reportsTo,
      reportingFunctions: project.reportees,
      teamSize: project.reportees,
      location: project.jobLocation,
      ctcRange: project.salaryBracket,
      maxNotice: null,
      mustHaves: [project.yearsOfExperience, project.talentConsiderations]
        .filter((part): part is string => !!part?.trim())
        .join('; '),
      dealBreakers: project.specificCriteria,
      cvSummary: resolvedMode === 'per_candidate' ? cvSummary : null,
      baseQuestions: basePlan?.questions.map((question) => question.text),
      mode: resolvedMode,
    });

    const completion = await this.meteredLlmService.openAiChatCompletion(
      { workspaceId, feature: 'AI_BACKGROUND', keySource: 'platform' },
      this.openai,
      {
        model: OPENROUTER_CHAT_MODEL,
        messages: [
          {
            role: 'system',
            content:
              'You write screening plans for recruiters. Return only the JSON object the schema describes.',
          },
          { role: 'user', content: prompt },
        ],
        response_format: toOpenAiJsonSchemaResponseFormat(
          screeningPlanSchema,
          'screeningPlan',
        ),
      },
    );

    const content = completion.choices[0]?.message?.content;

    if (!content) {
      throw new Error('The model returned no screening plan');
    }

    const generated = JSON.parse(content) as z.infer<
      typeof screeningPlanSchema
    >;
    const plan = this.buildPlan({ generated, mode: resolvedMode });

    if (persist) {
      await this.savePlan({ workspaceId, projectId, plan });
    }

    this.logger.log(
      `Generated ${plan.questions.length}-question screening plan for project ${projectId} (${resolvedMode}${persist ? '' : ', not saved'})`,
    );

    return plan;
  }

  // The model decides what the answers so far mean. Throws when it gives no
  // verdict, so the caller keeps the one before.
  async judgeAnswers({
    workspaceId,
    plan,
    answers,
  }: {
    workspaceId: string;
    plan: ScreeningPlan;
    answers: ScreeningAnswerScore[];
  }): Promise<ScreeningResult> {
    const completion = await this.meteredLlmService.openAiChatCompletion(
      { workspaceId, feature: 'AI_BACKGROUND', keySource: 'platform' },
      this.openai,
      {
        model: OPENROUTER_CHAT_MODEL,
        messages: [
          {
            role: 'system',
            content:
              'You screen candidates for recruiters. Return only the JSON object the schema describes.',
          },
          {
            role: 'user',
            content: buildScreeningVerdictPrompt({ plan, answers }),
          },
        ],
        response_format: toOpenAiJsonSchemaResponseFormat(
          screeningVerdictSchema,
          'screeningVerdict',
        ),
      },
    );
    const verdict = screeningVerdictSchema.parse(
      JSON.parse(completion.choices[0]?.message?.content ?? 'null'),
    );
    const questionIds = new Set(plan.questions.map(({ id }) => id));

    // A pass always outranks an undecided candidate, who outranks a fail
    const band = SOURCING_SCORE_BANDS[verdict.outcome];

    return {
      ...verdict,
      score: Math.round(Math.min(band.max, Math.max(band.min, verdict.score))),
      disqualifiedBy: verdict.disqualifiedBy.filter((id) =>
        questionIds.has(id),
      ),
    };
  }

  // Turns the model's answer into a stored plan: stable ids from the question
  // text and weights clamped.
  buildPlan({
    generated,
    mode,
  }: {
    generated: z.infer<typeof screeningPlanSchema>;
    mode: ScreeningPlanMode;
  }): ScreeningPlan {
    const plan = parseScreeningPlan({
      v: 1,
      mode,
      successDefinition: generated.successDefinition,
      capabilities: generated.capabilities,
      failureModes: generated.failureModes,
      assumptions: generated.assumptions,
      questions: generated.questions.map((question) => ({
        ...question,
        disqualifyingAnswer: question.disqualifyingAnswer?.trim() || null,
      })),
      rubric: generated.rubric,
      generatedAt: new Date().toISOString(),
      generatedBy: 'agent',
    });

    if (!plan) {
      throw new Error('The model returned a screening plan with no questions');
    }

    return plan;
  }

  private async loadProject(
    workspaceId: string,
    projectId: string,
  ): Promise<ProjectRow | null> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: ProjectRow[] = await this.dataSource.query(
      `SELECT p.id, p.name, p."searchName", p."jobLocation", p."salaryBracket",
              p."reportsTo", p."reportees", p."yearsOfExperience",
              p."companyDetails", p."talentConsiderations", p."specificCriteria",
              p.description, p."outreachConfig",
              c.name AS "companyName", c."descriptionOneliner" AS "companyDescription",
              c.country AS "companyCountry"
       FROM "${schema}"."_project" p
       LEFT JOIN "${schema}"."_company" c ON c.id = p."companyId"
       WHERE p.id = $1 AND p."deletedAt" IS NULL LIMIT 1`,
      [projectId],
    );

    return rows[0] ?? null;
  }
}
