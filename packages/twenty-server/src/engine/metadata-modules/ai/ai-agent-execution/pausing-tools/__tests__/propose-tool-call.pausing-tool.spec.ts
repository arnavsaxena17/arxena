import { PROPOSE_TOOL_CALL_PAUSING_TOOL } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/propose-tool-call.pausing-tool';

const proposal = {
  toolName: 'update_one_company',
  toolLabel: 'Update company',
  summary: 'Raise the Acme renewal to 120k',
  arguments: { id: 'company-1', annualRecurringRevenue: 120_000 },
  template: 'recordUpdate' as const,
  objectNameSingular: 'company',
  recordId: 'company-1',
  currentValues: { annualRecurringRevenue: 100_000 },
};

const pendingToolOutput = {
  success: true,
  result: { status: 'pending', proposal },
};

const parseCall = () =>
  PROPOSE_TOOL_CALL_PAUSING_TOOL.parseCall(
    {
      toolName: 'update_one_company',
      arguments: { id: 'company-1', annualRecurringRevenue: 120_000 },
      summary: 'Raise the Acme renewal to 120k',
    },
    pendingToolOutput,
  )!;

describe('propose_tool_call pausing tool', () => {
  it('refuses an approval that edits a field it did not propose', () => {
    const validation = parseCall().validate({
      decision: 'approve',
      arguments: { id: 'company-1', name: 'Renamed' },
    });

    expect(validation.isValid).toBe(false);
  });

  it('refuses an approval that runs a tool outside the proposal', () => {
    const validation = parseCall().validate({
      decision: 'approve',
      toolName: 'delete_one_company',
    });

    expect(validation.isValid).toBe(false);
  });

  it('accepts a rejection without running anything', () => {
    const validation = parseCall().validate({ decision: 'reject' });

    expect(validation.isValid).toBe(true);
  });

  it('refuses to run a call whose record changed since it was proposed', async () => {
    const executeTool = jest.fn(async () => ({
      success: true,
      message: 'read',
      result: {
        records: [{ annualRecurringRevenue: 999_999 }],
      },
    }));

    const completion = await parseCall().complete({
      output: { decision: 'approve' },
      context: { executeTool },
    });

    expect(completion.toolResult).toMatchObject({
      success: false,
      result: { status: 'conflict' },
    });
    // The read happened, but the update was never dispatched
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(executeTool).toHaveBeenCalledWith({
      toolName: 'find_one_company',
      args: { id: 'company-1', select: ['annualRecurringRevenue'] },
    });
  });

  it('runs the call when the record still matches its snapshot', async () => {
    const executeTool = jest.fn(async ({ toolName }: { toolName: string }) =>
      toolName === 'find_one_company'
        ? {
            success: true,
            message: 'read',
            result: { records: [{ annualRecurringRevenue: 100_000 }] },
          }
        : { success: true, message: 'updated', result: { id: 'company-1' } },
    );

    const completion = await parseCall().complete({
      output: { decision: 'approve' },
      context: { executeTool },
    });

    expect(completion.toolResult).toMatchObject({
      success: true,
      result: { status: 'approved' },
    });
    expect(executeTool).toHaveBeenLastCalledWith({
      toolName: 'update_one_company',
      args: { id: 'company-1', annualRecurringRevenue: 120_000 },
    });
  });

  it('claims the call as running only for an approval', () => {
    const call = parseCall();

    expect(call.toRunningToolResult!({ decision: 'approve' })).toMatchObject({
      result: { status: 'running' },
    });
    expect(call.toRunningToolResult!({ decision: 'reject' })).toBeUndefined();
  });

  it('closes an interrupted approval as failed rather than pending', () => {
    expect(parseCall().toInterruptedToolResult!()).toMatchObject({
      success: false,
      result: { status: 'failed' },
    });
  });
});
