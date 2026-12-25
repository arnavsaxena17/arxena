import { type PersonMatchReason } from 'src/modules/person-link/types/person-identity.type';
import { type NormalizedPersonIdentity } from 'src/modules/person-link/utils/normalize-person-identity.util';

export type KnownPerson = {
  id: string;
  isDeleted: boolean;
  uniqueStringKey: string;
  nameKey: string;
  emails: string[];
  phoneKey: string;
  linkedinKey: string;
  companyId: string;
  companyNameKey: string;
};

const sharesNameWord = (first: string, second: string): boolean => {
  const words = new Set(first.split(' '));

  return second.split(' ').some((word) => words.has(word));
};

const hasOtherLinkedin = (
  person: KnownPerson,
  identity: NormalizedPersonIdentity,
): boolean =>
  person.linkedinKey !== '' &&
  identity.linkedinKey !== '' &&
  person.linkedinKey !== identity.linkedinKey;

// Strongest evidence first. A phone or a name with a company can belong to more
// than one Person, so those only count when exactly one Person fits. A name
// alone never links.
export const findMatchingPerson = (
  identity: NormalizedPersonIdentity,
  people: KnownPerson[],
): { person: KnownPerson; reason: PersonMatchReason } | null => {
  const livePeople = people.filter((person) => !person.isDeleted);

  const firstLive = (
    key: string,
    reason: PersonMatchReason,
    matches: (person: KnownPerson) => boolean,
  ) => {
    const person = key === '' ? undefined : livePeople.find(matches);

    return person ? { person, reason } : null;
  };

  const onlyLive = (
    isUsable: boolean,
    reason: PersonMatchReason,
    matches: (person: KnownPerson) => boolean,
  ) => {
    const matching = isUsable
      ? livePeople.filter(
          (person) => matches(person) && !hasOtherLinkedin(person, identity),
        )
      : [];

    return matching.length === 1 ? { person: matching[0], reason } : null;
  };

  const byEmail = () => {
    if (identity.email === '') {
      return null;
    }

    // The unique email index also covers deleted People, so a deleted match has
    // to be reused: inserting the same email again would fail
    const matching = people.filter((person) =>
      person.emails.includes(identity.email),
    );
    const person =
      matching.find(({ isDeleted }) => !isDeleted) ??
      matching.find(({ emails }) => emails[0] === identity.email);

    return person ? { person, reason: 'email' as const } : null;
  };

  return (
    firstLive(
      identity.personId,
      'personId',
      (person) => person.id === identity.personId,
    ) ??
    firstLive(
      identity.uniqueStringKey,
      'uniqueStringKey',
      (person) => person.uniqueStringKey === identity.uniqueStringKey,
    ) ??
    byEmail() ??
    firstLive(
      identity.linkedinKey,
      'linkedin',
      (person) => person.linkedinKey === identity.linkedinKey,
    ) ??
    onlyLive(
      identity.phoneKey !== '',
      'phone',
      (person) =>
        person.phoneKey === identity.phoneKey &&
        // Shared office lines: same number, clearly someone else
        (person.nameKey === '' ||
          identity.nameKey === '' ||
          sharesNameWord(person.nameKey, identity.nameKey)),
    ) ??
    onlyLive(
      // A single word is too common to identify someone, even at one company
      identity.lastName !== '',
      'nameAndCompany',
      (person) =>
        person.nameKey === identity.nameKey &&
        ((identity.companyId !== '' &&
          person.companyId === identity.companyId) ||
          (identity.companyNameKey !== '' &&
            person.companyNameKey === identity.companyNameKey)),
    )
  );
};
