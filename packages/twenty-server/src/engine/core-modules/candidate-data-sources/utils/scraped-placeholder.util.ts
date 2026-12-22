// A page scrape that misses its selector reads the button next to it: Resdex
// profile pages gave "Save" as the name and "View phone number" as the phone.
// Taken as data, every such row also shares one uniqueStringKey ("save") and
// collapses onto a single Person.
const PLACEHOLDER_TEXT_PATTERN =
  /^(save|saved|shortlist(ed)?|download( cv| resume)?|view( phone( number)?| email| contact| profile| cv)?|call|email|comment|add to folder|send (mail|message|invite)|unlock|not mentioned|n\/a|na|-+)$/i;

export const isScrapedPlaceholderText = (value: unknown): boolean =>
  typeof value === 'string' && PLACEHOLDER_TEXT_PATTERN.test(value.trim());

// A phone needs digits; "View phone number" has none
export const hasPhoneDigits = (value: unknown): boolean =>
  (typeof value === 'string' || typeof value === 'number') &&
  String(value).replace(/\D/g, '').length >= 7;

const RESDEX_UNIQ_ID_PATTERN = /[?&]uniqId=([A-Za-z0-9]+)/;

export const extractResdexUniqId = (url: unknown): string | null => {
  if (typeof url !== 'string') {
    return null;
  }

  return RESDEX_UNIQ_ID_PATTERN.exec(url)?.[1] ?? null;
};
