import { type ToolUIPart } from 'ai';

import { getProjectHandoverResult } from '@/ai/utils/getProjectHandoverResult';

const buildPart = (overrides: Partial<ToolUIPart>): ToolUIPart =>
  ({
    type: 'tool-focus_project',
    toolCallId: 'call-1',
    state: 'output-available',
    input: {},
    output: {
      success: true,
      result: {
        webHandover: true,
        threadId: 'thread-1',
        projectLabel: 'Backend Engineer, Pune',
        handover: 'Hire 5 backend engineers in Pune.',
      },
    },
    ...overrides,
  }) as ToolUIPart;

describe('getProjectHandoverResult', () => {
  it('should return the project thread when focus_project opened one in the app', () => {
    expect(getProjectHandoverResult(buildPart({}))).toEqual({
      threadId: 'thread-1',
      projectLabel: 'Backend Engineer, Pune',
      handover: 'Hire 5 backend engineers in Pune.',
    });
  });

  it('should recognize the handover when focus_project ran through execute_tool', () => {
    expect(
      getProjectHandoverResult(buildPart({ type: 'tool-execute_tool' })),
    ).not.toBeNull();
  });

  it('should return null while the tool is still running', () => {
    expect(
      getProjectHandoverResult(
        buildPart({ state: 'input-available', output: undefined }),
      ),
    ).toBeNull();
  });

  it('should return null for a WhatsApp focus result', () => {
    expect(
      getProjectHandoverResult(
        buildPart({
          output: {
            success: true,
            result: { threadId: 'thread-1', sent: true, handedOver: true },
          },
        }),
      ),
    ).toBeNull();
  });
});
