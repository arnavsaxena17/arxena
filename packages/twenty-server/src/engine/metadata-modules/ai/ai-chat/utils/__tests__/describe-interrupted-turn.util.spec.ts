import { describeInterruptedTurn } from 'src/engine/metadata-modules/ai/ai-chat/utils/describe-interrupted-turn.util';

describe('describeInterruptedTurn', () => {
  it('should tell finished calls from the one that was cut off', () => {
    const note = describeInterruptedTurn([
      { type: 'text' },
      {
        type: 'tool-send_whatsapp_file',
        state: 'output-available',
        input: { fileId: 'f1' },
      },
      { type: 'tool-run_subagent', state: 'input-available', input: {} },
    ]);

    expect(note).toMatch(/Already finished:\n- send_whatsapp_file .*f1/);
    expect(note).toMatch(/Cut off while running.*\n- run_subagent/);
  });

  it('should list no calls when the turn died before its first one', () => {
    expect(describeInterruptedTurn([])).not.toContain('Already finished');
  });

  it('should name newer messages so called-off work is not done again', () => {
    const note = describeInterruptedTurn([], ['Stop the big tiles list.']);

    expect(note).toContain('- Stop the big tiles list.');
    expect(describeInterruptedTurn([])).not.toContain('has since sent');
  });
});
