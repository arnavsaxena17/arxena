import { type DynamicToolUIPart } from 'ai';

import { readPendingPausingTool } from '@/ai/utils/readPendingPausingTool';

const buildPart = ({
  type,
  input,
  result,
}: {
  type: string;
  input?: unknown;
  result?: Record<string, unknown>;
}): DynamicToolUIPart =>
  ({
    type,
    toolCallId: 'call-1',
    state: 'output-available',
    input: input ?? {},
    output: result === undefined ? {} : { success: true, result },
  }) as unknown as DynamicToolUIPart;

describe('readPendingPausingTool', () => {
  it('reads a pending ask_question call as one question', () => {
    const pendingTool = readPendingPausingTool({
      part: buildPart({
        type: 'tool-ask_question',
        result: {
          status: 'pending',
          question: { header: 'Type', question: 'Which?', options: [] },
        },
      }),
      messageId: 'assistant-1',
    });

    expect(pendingTool).toEqual({
      kind: 'question',
      messageId: 'assistant-1',
      toolCallId: 'call-1',
      questions: [{ header: 'Type', question: 'Which?', options: [] }],
    });
  });

  it('still reads an unanswered plural ask_questions call', () => {
    const questions = [{ header: 'Type', question: 'Which?', options: [] }];

    const pendingTool = readPendingPausingTool({
      part: buildPart({
        type: 'tool-ask_questions',
        result: { status: 'pending', questions },
      }),
      messageId: 'assistant-1',
    });

    expect(pendingTool).toMatchObject({ kind: 'question', questions });
  });

  it('takes a request_form card fields from the call input, not the result', () => {
    const fields = [{ name: 'budget', label: 'Budget', type: 'NUMBER' }];

    const pendingTool = readPendingPausingTool({
      part: buildPart({
        type: 'tool-request_form',
        input: { fields },
        result: { status: 'pending' },
      }),
      messageId: 'assistant-1',
    });

    expect(pendingTool).toEqual({
      kind: 'form',
      messageId: 'assistant-1',
      toolCallId: 'call-1',
      fields,
    });
  });

  it('reads a pending propose_tool_call as a proposal', () => {
    const proposal = {
      toolName: 'update_one_company',
      toolLabel: 'Update company',
      summary: 'Raise the renewal',
      arguments: { id: 'company-1' },
      template: 'recordUpdate',
    };

    const pendingTool = readPendingPausingTool({
      part: buildPart({
        type: 'tool-propose_tool_call',
        result: { status: 'pending', proposal },
      }),
      messageId: 'assistant-1',
    });

    expect(pendingTool).toMatchObject({ kind: 'proposal', proposal });
  });

  it('returns nothing once the call is settled', () => {
    const pendingTool = readPendingPausingTool({
      part: buildPart({
        type: 'tool-ask_question',
        result: {
          status: 'answered',
          question: { header: 'Type', question: 'Which?', options: [] },
        },
      }),
      messageId: 'assistant-1',
    });

    expect(pendingTool).toBeNull();
  });

  it('returns nothing for a tool that never pauses', () => {
    const pendingTool = readPendingPausingTool({
      part: buildPart({
        type: 'tool-find_many_companies',
        result: { status: 'pending' },
      }),
      messageId: 'assistant-1',
    });

    expect(pendingTool).toBeNull();
  });
});
