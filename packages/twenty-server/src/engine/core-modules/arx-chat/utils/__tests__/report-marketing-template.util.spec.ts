import { reportMarketingTemplate } from 'src/engine/core-modules/arx-chat/utils/report-marketing-template.util';
import { type WhatsappSendFailure } from 'src/engine/core-modules/arx-chat/utils/whatsapp-send-failure.util';
import { registerCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

const alertRecruiter = jest.fn();

const report = (
  category: string | undefined,
  sendFailure: WhatsappSendFailure | null = null,
) =>
  reportMarketingTemplate({
    workspaceId: 'w1',
    candidateId: 'c1',
    status: {
      ...(category ? { pricing: { category } } : {}),
      biz_opaque_callback_data: 'application_template',
    },
    sendFailure,
  });

describe('reportMarketingTemplate', () => {
  beforeEach(() => {
    alertRecruiter.mockReset().mockResolvedValue(undefined);
    registerCandidateLane({ reportMarketingTemplate: alertRecruiter } as never);
  });
  afterAll(() => registerCandidateLane(null));

  it.each(['marketing', 'marketing_lite'])(
    'should alert the recruiter when Meta charges the message as %s',
    async (category) => {
      await report(category);

      expect(alertRecruiter).toHaveBeenCalledWith({
        workspaceId: 'w1',
        candidateId: 'c1',
        templateName: 'application_template',
        isBlocked: false,
      });
    },
  );

  it.each(['utility', 'service', undefined])(
    'should stay silent when the category is %s',
    async (category) => {
      await report(category);

      expect(alertRecruiter).not.toHaveBeenCalled();
    },
  );

  it('should alert when Meta refuses a marketing message, which has no pricing', async () => {
    await report(undefined, {
      reason: 'marketing_limited',
      code: 131049,
      detail: '',
    });

    expect(alertRecruiter).toHaveBeenCalledWith(
      expect.objectContaining({ isBlocked: true }),
    );
  });

  it('should not throw when the alert fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    alertRecruiter.mockRejectedValue(new Error('redis down'));

    await expect(report('marketing')).resolves.toBeUndefined();
  });
});
