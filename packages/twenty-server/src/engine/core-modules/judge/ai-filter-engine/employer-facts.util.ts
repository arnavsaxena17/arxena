// Decision models judge people well but do not know most Indian employers:
// on 339 employers of a ceramics search Gemini Decision 2 said "unknown" for
// 19%. A chat model is asked once per employer and the answer is cached, so
// the screen reads what the employer makes instead of guessing from its name.
// Measured 22 Dec 2026 against 5 frontier models: Gemini 3.8 Flash at low
// reasoning was right on 96.5% (the same as at default reasoning) in a third of
// the time, at $0.09 per 1,000 employers. Reasoning cannot be turned off.
export const EMPLOYER_FACTS_DEFAULT_MODEL = 'google/gemini-3.8-flash';
export const EMPLOYERS_PER_CALL = 25;
export const EMPLOYER_FACTS_CACHE_PREFIX = 'judge:employer-facts:';
export const KNOWN_EMPLOYER_TTL_MS = 90 * 24 * 60 * 60 * 1000;
// An employer the model did not know may be known to a later model
export const UNKNOWN_EMPLOYER_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const UNKNOWN_EMPLOYER = 'unknown';

const PLACEHOLDER = /^(n\/?a|none|null|nil|-+|unknown|self.?employed)$/i;

// Spelling, case and legal suffixes differ across rows of one employer
export const normalizeEmployerName = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(
      /\b(private|pvt|limited|ltd|llp|inc|co|company|corporation|corp)\b/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();

export const isRealEmployerName = (name: string): boolean => {
  const trimmed = name.trim();

  return trimmed.length >= 2 && !PLACEHOLDER.test(trimmed);
};

export const isEmployerFactsOn = (): boolean =>
  process.env.EMPLOYER_FACTS?.trim().toLowerCase() !== 'off';

export const employerFactsModel = (): string =>
  process.env.EMPLOYER_FACTS_MODEL?.trim() || EMPLOYER_FACTS_DEFAULT_MODEL;

export const buildEmployerFactsPrompt = (names: string[]): string =>
  `For each employer below (mostly Indian companies; names may be misspelt or abbreviated), say in at most 15 words what it makes or does, from your own knowledge. Name its main products or industry. Answer "${UNKNOWN_EMPLOYER}" if you do not know the company; do not guess from the words in its name.
Return only JSON: {"companies":[{"i":1,"makes":"..."}]}

${names.map((name, index) => `${index + 1}. ${name}`).join('\n')}`;

// The model's answer by the name it was asked about
export const parseEmployerFacts = (
  content: string,
  names: string[],
): Map<string, string> => {
  const facts = new Map<string, string>();
  const parsed = JSON.parse(
    content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1),
  ) as { companies?: Array<{ i?: unknown; makes?: unknown }> };

  for (const company of parsed.companies ?? []) {
    const name = names[Number(company.i) - 1];
    const makes = typeof company.makes === 'string' ? company.makes.trim() : '';

    if (name !== undefined && makes !== '') {
      facts.set(
        name,
        makes.toLowerCase().startsWith(UNKNOWN_EMPLOYER)
          ? UNKNOWN_EMPLOYER
          : makes.slice(0, 200),
      );
    }
  }

  return facts;
};
