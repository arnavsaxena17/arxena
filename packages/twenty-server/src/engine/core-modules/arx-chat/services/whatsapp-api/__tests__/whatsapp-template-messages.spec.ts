import { WhatsappTemplateMessages } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template-messages';

const buildUtilityMessage = (overrides: Record<string, unknown> = {}) =>
  JSON.parse(
    new WhatsappTemplateMessages().getUpdatedUtilityMessageObj({
      recipient: '918850185934',
      template_name: 'application03_any_source_passive_chat_any',
      candidateFirstName: 'Sarbvir Singh',
      recruiterName: 'Arnav Saxena',
      recruiterFirstName: 'Arnav',
      recruiterJobTitle: 'Director',
      recruiterCompanyName: '',
      recruiterCompanyDescription: '',
      jobPositionName: 'Multi-member demo 2026-10-08T12:00',
      companyName: '',
      descriptionOneliner: '',
      jobLocation: '',
      videoInterviewLink: '',
      candidateSource: 'linkedin_search',
      ...overrides,
    } as never),
  );

describe('WhatsappTemplateMessages', () => {
  it('should map linkedin_search to LinkedIn so the hiring source param is not empty', () => {
    const payload = buildUtilityMessage({ candidateSource: 'linkedin_search' });
    const params = payload.template.components[0].parameters.map(
      (param: { text: string }) => param.text,
    );

    expect(params).toHaveLength(10);
    expect(params[8]).toBe('LinkedIn');
  });

  it('should never send an empty parameter, which Meta rejects', () => {
    const payload = buildUtilityMessage({ candidateSource: 'unknown_source' });
    const params = payload.template.components[0].parameters.map(
      (param: { text: string }) => param.text,
    );

    for (const param of params) {
      expect(param.length).toBeGreaterThan(0);
    }
  });

  it.each([
    ['Sarbvir Singh', 'Sarbvir'],
    ['V Methu', 'V Methu'],
    ['Dr.', 'there'],
  ])('should greet %s as %s', (candidateFirstName, expected) => {
    const payload = buildUtilityMessage({ candidateFirstName });

    expect(payload.template.components[0].parameters[0].text).toBe(expected);
  });

  it('should carry the template name so the delivery status can name it', () => {
    expect(buildUtilityMessage().biz_opaque_callback_data).toBe(
      'application03_any_source_passive_chat_any',
    );
  });
});
