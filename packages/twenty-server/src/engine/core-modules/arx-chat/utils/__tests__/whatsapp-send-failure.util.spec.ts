import {
  classifyWhatsappSendFailure,
  describeWhatsappSendFailure,
  isTemplateRetryableFailure,
} from 'src/engine/core-modules/arx-chat/utils/whatsapp-send-failure.util';

describe('classifyWhatsappSendFailure', () => {
  it('should classify 131047 as a closed re-engagement window', () => {
    const failure = classifyWhatsappSendFailure({
      code: 131047,
      title: 'Re-engagement message',
      error_data: {
        details:
          'Message failed to send because more than 24 hours have passed since the customer last replied to this number.',
      },
    });

    expect(failure.reason).toBe('reengagement_window_closed');
    expect(failure.code).toBe(131047);
    expect(failure.detail).toContain('more than 24 hours');
  });

  it('should accept the code as a string, as some webhook payloads send it', () => {
    expect(classifyWhatsappSendFailure({ code: '131047' }).reason).toBe(
      'reengagement_window_closed',
    );
  });

  it('should classify undeliverable and rate limited codes', () => {
    expect(classifyWhatsappSendFailure({ code: 131026 }).reason).toBe(
      'undeliverable',
    );
    expect(classifyWhatsappSendFailure({ code: 131048 }).reason).toBe(
      'rate_limited',
    );
    expect(classifyWhatsappSendFailure({ code: 131056 }).reason).toBe(
      'rate_limited',
    );
  });

  it('should keep an unrecognised code as unknown rather than guessing', () => {
    const failure = classifyWhatsappSendFailure({
      code: 999999,
      message: 'Something else',
    });

    expect(failure.reason).toBe('unknown');
    expect(failure.code).toBe(999999);
    expect(failure.detail).toBe('Something else');
  });

  it('should handle a missing error object', () => {
    expect(classifyWhatsappSendFailure(undefined)).toEqual({
      reason: 'unknown',
      code: null,
      detail: '',
    });
  });
});

describe('isTemplateRetryableFailure', () => {
  it('should retry only a closed window', () => {
    expect(
      isTemplateRetryableFailure(
        classifyWhatsappSendFailure({ code: 131047 }),
      ),
    ).toBe(true);
    expect(
      isTemplateRetryableFailure(
        classifyWhatsappSendFailure({ code: 131026 }),
      ),
    ).toBe(false);
  });
});

describe('describeWhatsappSendFailure', () => {
  it('should explain the closed window without Meta jargon', () => {
    const description = describeWhatsappSendFailure(
      classifyWhatsappSendFailure({ code: 131047 }),
    );

    expect(description).toContain('24 hours');
    expect(description).not.toContain('131047');
  });

  it('should fall back to the raw detail when the code is unknown', () => {
    expect(
      describeWhatsappSendFailure(
        classifyWhatsappSendFailure({ code: 1, message: 'Bad request' }),
      ),
    ).toContain('Bad request');
  });
});
