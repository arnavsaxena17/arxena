import { reportUndeliveredMessage } from 'src/engine/core-modules/arx-chat/utils/report-undelivered-message.util';
import { type WhatsappSendFailure } from 'src/engine/core-modules/arx-chat/utils/whatsapp-send-failure.util';
import { registerCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

const alertAgent = jest.fn();

const report = (
  reason: WhatsappSendFailure['reason'],
  candidateId: string | null = 'c1',
) =>
  reportUndeliveredMessage({
    workspaceId: 'w1',
    candidateId,
    messageId: 'm1',
    sendFailure: { reason, code: null, detail: '' },
  });

describe('reportUndeliveredMessage', () => {
  beforeEach(() => {
    alertAgent.mockReset().mockResolvedValue(undefined);
    registerCandidateLane({ reportUndeliveredMessage: alertAgent } as never);
  });
  afterAll(() => registerCandidateLane(null));

  it('should tell the agent why WhatsApp did not deliver', async () => {
    await report('undeliverable');

    expect(alertAgent).toHaveBeenCalledWith({
      workspaceId: 'w1',
      candidateId: 'c1',
      messageId: 'm1',
      reason: expect.stringContaining('may not be on WhatsApp'),
    });
  });

  it('should stay silent when it is reported elsewhere or has no candidate', async () => {
    await report('marketing_limited');
    await report('undeliverable', null);

    expect(alertAgent).not.toHaveBeenCalled();
  });

  it('should not throw when the alert fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    alertAgent.mockRejectedValue(new Error('redis down'));

    await expect(report('undeliverable')).resolves.toBeUndefined();
  });
});
