import { buildAnswer } from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-agent-reply.util';

const question = {
  header: 'Sourcing',
  question: 'Start sourcing?',
  options: [{ label: 'Start sourcing' }, { label: 'Not yet' }],
} as never;

describe('buildAnswer', () => {
  it('should pick the option when the reply is only the option', () => {
    expect(buildAnswer('not yet', [question])).toEqual({
      selectedOptionIndices: [1],
    });
    expect(buildAnswer('2', [question])).toEqual({
      selectedOptionIndices: [1],
    });
  });

  it('should keep the whole reply when it also asks for something else', () => {
    const text =
      'Not yet, hold the sourcing. But message Farah once more and ask if she would reconsider.';

    expect(buildAnswer(text, [question])).toEqual({
      selectedOptionIndices: [],
      freeText: text,
    });
  });

  it('should pick several options when the question allows it', () => {
    expect(
      buildAnswer('Start sourcing and not yet', [
        { ...(question as object), allowMultiSelect: true } as never,
      ]),
    ).toEqual({ selectedOptionIndices: [0, 1] });
  });
});
