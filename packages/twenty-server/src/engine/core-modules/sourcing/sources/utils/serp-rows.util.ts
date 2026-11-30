import { type GoogleSerpOrganicItem } from 'src/engine/core-modules/org-chart/utils/map-google-serp-organic.util';
import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { buildOutreachRow } from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import { parseLinkedinSerpResult } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/parse-linkedin-serp-result.util';

const LINKEDIN_COMPANY_PATH = /^\/company\/([^/?#]+)/i;
const TITLE_SUFFIX =
  /\s*[|\-–—:]\s*(linkedin|crunchbase|home|official site)\s*$/i;

// A LinkedIn profile result becomes a person; anything else is not a person
// Google can vouch for and is left out
export const fromSerpPeopleResult = (
  item: GoogleSerpOrganicItem,
): OutreachRow | null => {
  const person = parseLinkedinSerpResult(item);

  if (person === null) {
    return null;
  }

  return buildOutreachRow('people', 'serp', {
    id: person.linkedinUrl,
    name: person.name,
    title: person.title,
    companyName: person.companyName,
    linkedinUrl: person.linkedinUrl,
    about: person.snippet,
    location: item.extensions?.[0] ?? '',
  });
};

// A LinkedIn company page keeps its URL; any other result is the company's
// own site, named from the page title
export const fromSerpCompanyResult = (
  item: GoogleSerpOrganicItem,
): OutreachRow | null => {
  let url: URL;

  try {
    url = new URL(item.url);
  } catch {
    return null;
  }

  const isLinkedin = /(^|\.)linkedin\.com$/i.test(url.hostname);
  const name = item.title
    .replace(TITLE_SUFFIX, '')
    .split(/\s+[|\-–—]\s+/)[0]
    .trim();

  if (isLinkedin && !LINKEDIN_COMPANY_PATH.test(url.pathname)) {
    return null;
  }

  return buildOutreachRow('company', 'serp', {
    id: item.url,
    name,
    ...(isLinkedin
      ? { linkedinUrl: `https://www.linkedin.com${url.pathname}` }
      : { website: `${url.protocol}//${url.hostname}` }),
    about: item.snippet ?? '',
  });
};
