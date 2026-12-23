import { partial_ratio, ratio } from 'fuzzball';

import { COMPANY_LEGAL_SUFFIXES } from 'src/engine/core-modules/outreach-command/utils/person-identity.util';

// Words that say nothing about which employer it is. Dropping them lets
// "Kohler" meet "Kohler India Corporation Pvt. Ltd" and "M S 4Mann Industries"
// meet "4MANN INDUSTRIES". Industry nouns such as "cement" or "ceramics" stay:
// they are what tells Shree Cement from Shivam Cement apart from the first word.
const EMPLOYER_FILLER_WORDS = new Set([
  ...COMPANY_LEGAL_SUFFIXES,
  'india',
  'indian',
  'group',
  'industries',
  'industry',
  'the',
  'and',
  'of',
  'm',
  's',
  'ms',
  'na',
  'products',
  'international',
  'global',
  'solutions',
  'services',
  'technologies',
  'enterprises',
  'electronics',
  'engineering',
  'manufacturing',
  'unit',
  'plant',
]);

// Thresholds were tuned on a 7.9k-row People tab (Naukri Resdex, LinkedIn
// search, Harvest): they merged ~49 same-name pairs with one wrong merge out of
// 945 same-name pairs whose employer text differed.
const PARTIAL_RATIO_MIN = 85;
const FIRST_WORD_RATIO_MIN = 80;
const TRIGRAM_COSINE_STRONG = 0.7;
const TRIGRAM_COSINE_WITH_FIRST_WORD = 0.5;
const MIN_JOINED_LENGTH = 3;

const FUZZ_OPTIONS = { full_process: false } as const;

export const employerMatchTokens = (companyName: string): string[] =>
  companyName
    // "(Aditya Birla)", "(Formally Deccan Kuvag…)", "[Unit 2]" describe the
    // employer, they do not name a different one
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/^\s*m\s*\/\s*s\.?/i, ' ')
    .replace(/&/g, ' and ')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019']/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((token) => token !== '' && !EMPLOYER_FILLER_WORDS.has(token));

const trigrams = (text: string): Map<string, number> => {
  const padded = ` ${text} `;
  const counts = new Map<string, number>();

  for (let index = 0; index + 3 <= padded.length; index += 1) {
    const gram = padded.slice(index, index + 3);

    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }

  return counts;
};

export type EmployersMatch = (first: string, second: string) => boolean;

// Decides whether two employer strings name the same employer, for two rows
// whose person names already match. corpus is every employer on the tab: a
// trigram shared by many employers ("cem", "ram") counts for less than a rare
// one, so a common industry word alone cannot join two companies.
export const createEmployersMatch = (
  corpus: Iterable<string>,
): EmployersMatch => {
  let documentFrequency: Map<string, number> | undefined;
  let documentCount = 0;

  const inverseDocumentFrequency = (gram: string): number => {
    if (documentFrequency === undefined) {
      documentFrequency = new Map();

      for (const companyName of corpus) {
        documentCount += 1;

        for (const gram of trigrams(
          employerMatchTokens(companyName).join(' '),
        ).keys()) {
          documentFrequency.set(gram, (documentFrequency.get(gram) ?? 0) + 1);
        }
      }
    }

    return (
      Math.log((documentCount + 1) / ((documentFrequency.get(gram) ?? 0) + 1)) +
      1
    );
  };

  const weightedTrigramCosine = (first: string, second: string): number => {
    const weigh = (counts: Map<string, number>) =>
      new Map(
        [...counts].map(([gram, count]) => [
          gram,
          count * inverseDocumentFrequency(gram),
        ]),
      );
    const firstVector = weigh(trigrams(first));
    const secondVector = weigh(trigrams(second));
    let dot = 0;

    for (const [gram, weight] of firstVector) {
      dot += weight * (secondVector.get(gram) ?? 0);
    }

    const norm = (vector: Map<string, number>) =>
      Math.sqrt(
        [...vector.values()].reduce((sum, value) => sum + value * value, 0),
      );
    const denominator = norm(firstVector) * norm(secondVector);

    return denominator === 0 ? 0 : dot / denominator;
  };

  return (first, second) => {
    const firstTokens = employerMatchTokens(first);
    const secondTokens = employerMatchTokens(second);

    if (firstTokens.length === 0 || secondTokens.length === 0) {
      return false;
    }

    const firstJoined = firstTokens.join('');
    const secondJoined = secondTokens.join('');

    if (firstJoined === secondJoined) {
      return true;
    }

    const firstWordsClose =
      ratio(firstTokens[0], secondTokens[0], FUZZ_OPTIONS) >=
      FIRST_WORD_RATIO_MIN;

    // "Andritz" in "andritz hydro", "ROCA BHATHROOM" vs "Roca Bathroom": the
    // shorter employer sits almost whole inside the longer one
    if (
      firstWordsClose &&
      Math.min(firstJoined.length, secondJoined.length) >= MIN_JOINED_LENGTH &&
      partial_ratio(firstJoined, secondJoined, FUZZ_OPTIONS) >=
        PARTIAL_RATIO_MIN
    ) {
      return true;
    }

    // "JK Fenner India" vs "Fenner India", "Sri" vs "Sir Ganeshraam": the same
    // distinctive words, not at the start
    const cosine = weightedTrigramCosine(
      firstTokens.join(' '),
      secondTokens.join(' '),
    );

    return (
      cosine >= TRIGRAM_COSINE_STRONG ||
      (firstWordsClose && cosine >= TRIGRAM_COSINE_WITH_FIRST_WORD)
    );
  };
};
