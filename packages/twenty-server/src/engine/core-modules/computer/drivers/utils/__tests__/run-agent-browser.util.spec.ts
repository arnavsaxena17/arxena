import { type Sandbox } from '@e2b/desktop';

import {
  runPageSteps,
  snapshotPage,
  toAgentBrowserCommand,
} from 'src/engine/core-modules/computer/drivers/utils/run-agent-browser.util';

const SNAPSHOT_ROWS = [
  { success: true, result: { snapshot: '- button "Save" [ref=e3]' } },
  { success: true, result: { result: 'Post job' } },
];

const resultLine = (payload: unknown) => `RESULT:${JSON.stringify(payload)}`;

const buildSandbox = (...lines: string[]) => {
  const run = jest
    .fn()
    .mockResolvedValue({ exitCode: 0, stdout: `${lines.join('\n')}\n` });

  return { run, sandbox: { commands: { run } } as unknown as Sandbox };
};

describe('toAgentBrowserCommand', () => {
  it('should keep a value as one argument whatever it contains', () => {
    expect(
      toAgentBrowserCommand({
        do: 'fill',
        target: '@e4',
        value: '- "CEO" $(id)\n• next',
      }),
    ).toEqual({ command: ['fill', '@e4', '- "CEO" $(id)\n• next'] });
  });

  it('should allow clearing a field', () => {
    expect(
      toAgentBrowserCommand({ do: 'fill', target: '@e4', value: '' }),
    ).toEqual({ command: ['fill', '@e4', ''] });
  });

  it('should reject a target that would be read as an option', () => {
    expect(
      toAgentBrowserCommand({ do: 'click', target: '--cdp' }),
    ).toHaveProperty('error');
  });

  it('should cap a fixed wait', () => {
    expect(toAgentBrowserCommand({ do: 'wait_ms', value: '60000' })).toEqual({
      command: ['wait', '10000'],
    });
  });
});

describe('runPageSteps', () => {
  it('should run the steps and return the new controls in one command', async () => {
    const { run, sandbox } = buildSandbox(
      'WINDOW:Naukri',
      resultLine({ rows: [{ success: true }, { success: true }] }),
      'WINDOW:Naukri review',
      resultLine({ rows: SNAPSHOT_ROWS }),
    );

    const result = await runPageSteps(sandbox, {
      steps: [
        { do: 'fill', target: '@e1', value: 'CEO' },
        { do: 'click', target: '@e2' },
      ],
      timeoutMs: 1_000,
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(result.error).toBeUndefined();
    expect(result.windowTitle).toBe('Naukri review');
    expect(result.text).toContain('2. click @e2: ok');
    expect(result.text).toContain('- button "Save" [ref=e3]');
    expect(result.text).toContain('Post job');
  });

  it('should name the failed step and say the rest did not run', async () => {
    const { sandbox } = buildSandbox(
      resultLine({
        rows: [{ success: true }, { success: false, error: 'Unknown ref: e9' }],
      }),
      resultLine({ rows: SNAPSHOT_ROWS }),
    );

    const result = await runPageSteps(sandbox, {
      steps: [
        { do: 'fill', target: '@e1', value: 'CEO' },
        { do: 'click', target: '@e9' },
        { do: 'click', target: '@e2' },
      ],
      timeoutMs: 1_000,
    });

    expect(result.error).toBe('step 2 failed: Unknown ref: e9');
    expect(result.text).toContain('1 later step(s) did not run');
    expect(result.text).toContain('- button "Save" [ref=e3]');
  });

  it('should run nothing when any step is malformed', async () => {
    const { run, sandbox } = buildSandbox();

    const result = await runPageSteps(sandbox, {
      steps: [{ do: 'fill', target: '@e1', value: 'CEO' }, { do: 'click' }],
      timeoutMs: 1_000,
    });

    expect(run).not.toHaveBeenCalled();
    expect(result.error).toContain('step 2');
  });

  it('should ask for a page when the browser has none', async () => {
    const { sandbox } = buildSandbox('WINDOW:', 'CDP_UNAVAILABLE');

    await expect(snapshotPage(sandbox, { timeoutMs: 1_000 })).resolves.toEqual({
      error: 'No page is open in the browser. Use open first.',
      windowTitle: undefined,
    });
  });
});
