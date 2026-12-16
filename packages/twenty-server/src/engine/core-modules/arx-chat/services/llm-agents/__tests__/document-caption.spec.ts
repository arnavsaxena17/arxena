import { OpenAIArxMultiStepClient } from 'src/engine/core-modules/arx-chat/services/llm-agents/arx-multi-step-client';

// A model that only calls send_document writes no text. The lane used to fail
// the turn with "produced no message" and retry; the caption is the message.
describe('OpenAIArxMultiStepClient.getDocumentCaption', () => {
  const client = new OpenAIArxMultiStepClient(
    {} as never,
    {} as never,
    {} as never,
  ) as never as {
    getDocumentCaption: (message: unknown) => string;
  };

  it('returns the caption passed to send_document', () => {
    expect(
      client.getDocumentCaption({
        tool_calls: [
          {
            function: {
              name: 'send_document',
              arguments: JSON.stringify({ caption: 'Your offer letter' }),
            },
          },
        ],
      }),
    ).toBe('Your offer letter');
  });

  it('falls back to a default caption when send_document has none', () => {
    expect(
      client.getDocumentCaption({
        tool_calls: [
          { function: { name: 'send_document', arguments: '{}' } },
        ],
      }),
    ).toBe('Sharing the document');
  });

  it('returns an empty string when no document was sent', () => {
    expect(
      client.getDocumentCaption({
        tool_calls: [{ function: { name: 'share_jd', arguments: '{}' } }],
      }),
    ).toBe('');
  });
});
