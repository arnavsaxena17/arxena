import { buildUnipileMessagingStepLog } from 'src/modules/workflow/workflow-executor/workflow-actions/unipile-messaging/utils/build-unipile-messaging-step-log.util';

describe('buildUnipileMessagingStepLog', () => {
  it('marks a successful send as SUCCESS without alreadyDone', () => {
    const stepLog = buildUnipileMessagingStepLog({
      channel: 'LINKEDIN_CONNECTION_REQUEST',
      recipient: 'jane-doe',
      output: { success: true, message: 'sent' },
      durationMs: 12,
    });

    expect(stepLog.details).toEqual(
      expect.objectContaining({
        type: 'UNIPILE_MESSAGING',
        channel: 'LINKEDIN_CONNECTION_REQUEST',
        status: 'SUCCESS',
        recipient: 'jane-doe',
        durationMs: 12,
      }),
    );
    expect(stepLog.details).not.toHaveProperty('alreadyDone');
  });

  it('flags an already-invited no-op so operators see why nothing was sent', () => {
    const stepLog = buildUnipileMessagingStepLog({
      channel: 'LINKEDIN_CONNECTION_REQUEST',
      recipient: 'jane-doe',
      output: {
        success: true,
        alreadyDone: true,
        message:
          'LinkedIn connection request was already sent to this recipient',
      },
      durationMs: 8,
    });

    expect(stepLog.details).toEqual(
      expect.objectContaining({
        status: 'SUCCESS',
        alreadyDone: true,
      }),
    );
    expect(stepLog.entries).toEqual([
      expect.objectContaining({
        level: 'info',
        message: expect.stringContaining('already contacted recently'),
      }),
    ]);
  });

  it('marks a failed send as ERROR with the provider message', () => {
    const stepLog = buildUnipileMessagingStepLog({
      channel: 'LINKEDIN_MESSAGE',
      recipient: 'jane-doe',
      output: { success: false, message: 'failed', error: 'boom' },
      durationMs: 5,
    });

    expect(stepLog.details).toEqual(
      expect.objectContaining({
        status: 'ERROR',
        error: 'boom',
      }),
    );
    expect(stepLog.details).not.toHaveProperty('alreadyDone');
  });
});
