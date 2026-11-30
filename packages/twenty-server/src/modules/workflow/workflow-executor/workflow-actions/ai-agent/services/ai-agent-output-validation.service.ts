import { Injectable } from '@nestjs/common';

import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import { type AgentExecutionResult } from 'src/engine/metadata-modules/ai/ai-agent-execution/types/agent-execution-result.type';
import {
  AI_AGENT_OUTPUT_VALIDATION_MAX_ATTEMPTS,
  type AiAgentOutputValidationCheck,
  type AiAgentOutputValidationFieldResult,
  type AiAgentOutputValidationReport,
  applyDecisionAnswers,
  buildDecisionOutputValidationRequest,
  buildOutputValidationRepairPrompt,
  resolveOutputValidationChecks,
  scanOutputFields,
} from 'src/modules/workflow/workflow-executor/workflow-actions/ai-agent/utils/ai-agent-output-validation.util';

@Injectable()
export class AiAgentOutputValidationService {
  constructor(private readonly decisionsService: DecisionsService) {}

  async runWithRetries({
    userPrompt,
    fieldKeys,
    checks,
    execute,
  }: {
    userPrompt: string;
    fieldKeys: string[];
    checks?: AiAgentOutputValidationCheck[];
    execute: (prompt: string) => Promise<AgentExecutionResult>;
  }): Promise<{
    executionResult: AgentExecutionResult;
    report: AiAgentOutputValidationReport;
  }> {
    let prompt = userPrompt;
    let executionResult = await execute(prompt);
    let report: AiAgentOutputValidationReport = {
      attempts: 1,
      cleared: false,
      fields: [],
    };

    for (
      let attempt = 1;
      attempt <= AI_AGENT_OUTPUT_VALIDATION_MAX_ATTEMPTS;
      attempt++
    ) {
      if (attempt > 1) {
        executionResult = await execute(prompt);
      }

      if (executionResult.hasNoMoreAvailableCredits) {
        return {
          executionResult,
          report: {
            attempts: attempt,
            cleared: false,
            fields: report.fields,
          },
        };
      }

      const fields = await this.judgeDraft(
        executionResult.result,
        fieldKeys,
        checks,
      );
      const cleared = fields.every((field) => field.cleared);

      report = { attempts: attempt, cleared, fields };

      if (cleared) {
        return { executionResult, report };
      }

      prompt = buildOutputValidationRepairPrompt(
        userPrompt,
        executionResult.result,
        fields,
      );
    }

    return { executionResult, report };
  }

  async judgeDraft(
    result: object,
    fieldKeys: string[],
    rawChecks?: AiAgentOutputValidationCheck[],
  ): Promise<AiAgentOutputValidationFieldResult[]> {
    const checks = resolveOutputValidationChecks(rawChecks);
    const scanned = scanOutputFields(result, fieldKeys);

    if (scanned.decisionFields.length === 0) {
      return scanned.fields;
    }

    if (checks.length === 0) {
      return scanned.fields.map((field) =>
        field.skipped || field.codeFailure
          ? field
          : { ...field, cleared: true },
      );
    }

    const answers = await this.evaluate(scanned.decisionFields, checks);

    return applyDecisionAnswers(scanned.fields, answers, checks);
  }

  private async evaluate(
    decisionFields: Array<{ fieldKey: string; channel: string; text: string }>,
    checks: AiAgentOutputValidationCheck[],
  ): Promise<Record<string, { type?: string; probability?: number }>> {
    const request = buildDecisionOutputValidationRequest(
      decisionFields,
      checks,
    );
    const result = await this.decisionsService.evaluate(request);

    for (const field of decisionFields) {
      for (const check of checks) {
        const questionId = `${field.fieldKey}__${check.id}`;
        const answer = result.answers[questionId];

        if (answer?.type !== 'boolean') {
          throw new Error(
            `Decision output validation missing answer for ${questionId}`,
          );
        }
      }
    }

    return Object.fromEntries(
      Object.entries(result.answers).map(([questionId, answer]) => [
        questionId,
        {
          type: answer.type,
          probability:
            answer.type === 'boolean' ? answer.probability : undefined,
        },
      ]),
    );
  }
}
