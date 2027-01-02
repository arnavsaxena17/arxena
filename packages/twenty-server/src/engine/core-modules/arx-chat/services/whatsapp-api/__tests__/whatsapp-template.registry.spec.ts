import {
  DEFAULT_REENGAGEMENT_TEMPLATE,
  findMissingTemplateVariables,
  getWhatsappTemplateEntry,
  getWhatsappTemplatesByPurpose,
  REFERRAL_OPENER_TEMPLATE,
  resolveTemplateParams,
  WHATSAPP_TEMPLATE_REGISTRY,
  type WhatsappTemplateContext,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template.registry';

const buildContext = (
  overrides: Partial<WhatsappTemplateContext> = {},
): WhatsappTemplateContext => ({
  candidateFirstName: 'Rohit',
  recruiterName: 'Arnav Saxena',
  recruiterFirstName: 'Arnav',
  recruiterJobTitle: 'Director',
  recruiterCompanyName: 'Arxena',
  recruiterCompanyDescription: 'a global recruitment firm',
  jobPositionName: 'Senior Engineer',
  jobLocation: 'Pune',
  companyName: 'Tech Corp',
  descriptionOneliner: 'a product company',
  candidateSource: 'hiring_naukri',
  referrerName: 'Asha Rao',
  videoInterviewLink: 'https://example.com/interview',
  discussionDate: 'last week',
  nextStep: 'a quick call',
  availableDate: 'tomorrow',
  dayText: 'today',
  meetingWeekdayDate: 'Mon, Jan 5',
  meetingShortDate: '5 Jan',
  recruiterUpdateText: '3 candidates replied to your outreach.',
  ...overrides,
});

describe('WHATSAPP_TEMPLATE_REGISTRY', () => {
  it('should have a unique name for every entry', () => {
    const names = WHATSAPP_TEMPLATE_REGISTRY.map((entry) => entry.name);

    expect(new Set(names).size).toBe(names.length);
  });

  it('should describe every template so the selector can choose', () => {
    for (const entry of WHATSAPP_TEMPLATE_REGISTRY) {
      expect(entry.description.length).toBeGreaterThan(0);
      expect(entry.whenToUse.length).toBeGreaterThan(0);
    }
  });

  it('should include the default re-engagement template', () => {
    expect(
      getWhatsappTemplateEntry(DEFAULT_REENGAGEMENT_TEMPLATE),
    ).toBeDefined();
  });
});

describe('resolveTemplateParams', () => {
  it('should resolve one parameter per registry entry, in order', () => {
    const entry = getWhatsappTemplateEntry('application03_chat_tomorrow');

    expect(entry).toBeDefined();

    const params = resolveTemplateParams(entry!, buildContext());

    expect(params).toHaveLength(entry!.params.length);
    expect(params[0]).toBe('Rohit');
    expect(params[1]).toBe('Arnav Saxena');
  });

  it('should apply the article transform the legacy copy expects', () => {
    const entry = getWhatsappTemplateEntry(
      'application03_any_source_passive_chat_any',
    );
    const params = resolveTemplateParams(entry!, buildContext());

    // {{6}} is "a <role>" in the approved template
    expect(params[5]).toBe('a Senior Engineer');
  });

  it('should map the raw source key to the label the template shows', () => {
    const entry = getWhatsappTemplateEntry(
      'application03_any_source_passive_chat_any',
    );
    const params = resolveTemplateParams(entry!, buildContext());

    expect(params[8]).toBe('Naukri');
  });

  it('should map linkedin_search to LinkedIn and include the day parameter', () => {
    const entry = getWhatsappTemplateEntry(
      'application03_any_source_passive_chat_any',
    );
    const params = resolveTemplateParams(
      entry!,
      buildContext({ candidateSource: 'linkedin_search', dayText: 'tomorrow' }),
    );

    expect(params).toHaveLength(10);
    expect(params[8]).toBe('LinkedIn');
    expect(params[9]).toBe('tomorrow');
  });

  it('should introduce the recruiter with the Arxena defaults when the profile is unset', () => {
    const entry = getWhatsappTemplateEntry(
      'application_any_source_passive_chat_any_company',
    );
    const params = resolveTemplateParams(
      entry!,
      buildContext({
        recruiterJobTitle: '',
        recruiterCompanyName: '  ',
        recruiterCompanyDescription: '',
      }),
    );

    expect(params.slice(2, 5)).toEqual([
      'Director',
      'Arxena Inc',
      'a US based recruitment firm',
    ]);
  });

  it('should name who recommended them, or a mutual contact when they did not agree', () => {
    const entry = getWhatsappTemplateEntry(REFERRAL_OPENER_TEMPLATE);

    expect(resolveTemplateParams(entry!, buildContext())).toEqual([
      'Rohit',
      'Arnav Saxena',
      'Director',
      'Arxena',
      'Asha Rao',
      'Senior Engineer',
      'Tech Corp',
      'today',
    ]);
    expect(
      resolveTemplateParams(entry!, buildContext({ referrerName: '' }))[4],
    ).toBe('a mutual contact');
  });

  it.each([
    ['companyName', 'company name'],
    ['jobPositionName', 'job position name'],
    ['jobLocation', 'job location'],
  ])('should report a blank %s as missing', (key, expected) => {
    const entry = getWhatsappTemplateEntry(DEFAULT_REENGAGEMENT_TEMPLATE);
    const params = resolveTemplateParams(entry!, buildContext({ [key]: ' ' }));

    expect(findMissingTemplateVariables(entry!.name, params)).toEqual([
      expected,
    ]);
  });

  it('should find nothing missing in any template when every value is set', () => {
    for (const entry of WHATSAPP_TEMPLATE_REGISTRY) {
      expect(
        findMissingTemplateVariables(
          entry.name,
          resolveTemplateParams(entry, buildContext()),
        ),
      ).toEqual([]);
    }
  });
});

describe('getWhatsappTemplatesByPurpose', () => {
  it('should return only templates for the requested purpose', () => {
    const reengagement = getWhatsappTemplatesByPurpose('reengagement');

    expect(reengagement.length).toBeGreaterThan(0);
    expect(
      reengagement.every((entry) => entry.purpose === 'reengagement'),
    ).toBe(true);
  });

  it('should fill in the call day in every re-engagement template', () => {
    for (const entry of getWhatsappTemplatesByPurpose('reengagement')) {
      expect(entry.params.map(({ key }) => key)).toContain('dayText');
    }
  });
});
