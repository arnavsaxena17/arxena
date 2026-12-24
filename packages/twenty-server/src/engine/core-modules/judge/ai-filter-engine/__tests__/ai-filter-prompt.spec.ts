import {
  buildInstructions,
  buildRecordText,
  enumOptionsOf,
  repeatPromptForCache,
} from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-prompt';

describe('ai filter prompt', () => {
  it('sends only requested, non-empty fields', () => {
    expect(
      buildRecordText(
        { name: 'Acme', website: '', industry: 'Software', secret: 'x' },
        ['name', 'website', 'industry'],
      ),
    ).toBe('name: Acme\nindustry: Software');
  });

  it('puts criteria, context and the keep field in the instructions', () => {
    const text = buildInstructions({
      subject: 'person',
      criteria: 'VP or above in sales',
      context: 'Target locations: India',
      keepField: 'keep',
    });

    expect(text).toContain('VP or above in sales');
    expect(text).toContain('Target locations: India');
    expect(text).toContain('"keep"');
    expect(text).toContain('person');
  });

  it('omits the context section when there is none', () => {
    expect(
      buildInstructions({
        subject: 'company',
        criteria: 'c',
        keepField: 'fit',
      }),
    ).not.toContain('Campaign context');
  });
});

describe('repeatPromptForCache', () => {
  const GEMINI = 'google/gemini-3.8-flash';

  it('should repeat a short prompt until Gemini can cache it', () => {
    const system = 'a'.repeat(9_900);
    const repeated = repeatPromptForCache(system, GEMINI);

    expect(repeated.split(system)).toHaveLength(3);
    expect(repeated.length).toBeGreaterThan(18_500);
  });

  it('should leave a prompt alone when repeating does not pay', () => {
    const long = 'a'.repeat(20_000);
    const tiny = 'a'.repeat(1_000);
    const short = 'a'.repeat(9_900);

    expect(repeatPromptForCache(long, GEMINI)).toBe(long);
    expect(repeatPromptForCache(tiny, GEMINI)).toBe(tiny);
    expect(repeatPromptForCache(short, 'deepseek/deepseek-v4.1-flash')).toBe(
      short,
    );
  });
});

describe('enumOptionsOf', () => {
  it('should not list unknown twice', () => {
    expect(
      enumOptionsOf(
        { name: 'fit', type: 'enum', enumValues: ['pass', 'fail', 'unknown'] },
        true,
      ),
    ).toEqual(['pass', 'fail', 'unknown']);
  });
});
