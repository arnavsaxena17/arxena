import {
  findMatchingPerson,
  type KnownPerson,
} from 'src/modules/person-link/utils/find-matching-person.util';
import { normalizePersonIdentity } from 'src/modules/person-link/utils/normalize-person-identity.util';

const buildPerson = (person: Partial<KnownPerson>): KnownPerson => ({
  id: 'person-1',
  isDeleted: false,
  uniqueStringKey: '',
  nameKey: 'priya sharma',
  emails: [],
  phoneKey: '',
  linkedinKey: '',
  companyId: '',
  companyNameKey: '',
  ...person,
});

const match = (
  identity: Parameters<typeof normalizePersonIdentity>[0],
  people: KnownPerson[],
) => findMatchingPerson(normalizePersonIdentity(identity), people);

describe('findMatchingPerson', () => {
  it('should prefer the given person id over every other match', () => {
    expect(
      match({ personId: 'person-2', email: 'priya@acme.com' }, [
        buildPerson({ emails: ['priya@acme.com'] }),
        buildPerson({ id: 'person-2' }),
      ]),
    ).toMatchObject({ person: { id: 'person-2' }, reason: 'personId' });
  });

  it('should match an email regardless of case', () => {
    expect(
      match({ name: 'P', email: ' Priya@Acme.com ' }, [
        buildPerson({ emails: ['priya@acme.com'] }),
      ]),
    ).toMatchObject({ reason: 'email' });
  });

  it('should reuse a deleted person when the email is the same', () => {
    expect(
      match({ email: 'priya@acme.com' }, [
        buildPerson({ emails: ['priya@acme.com'], isDeleted: true }),
      ]),
    ).toMatchObject({ reason: 'email', person: { isDeleted: true } });
  });

  it('should not reuse a deleted person when only the phone is the same', () => {
    expect(
      match({ phone: '9876543210' }, [
        buildPerson({ phoneKey: '9876543210', isDeleted: true }),
      ]),
    ).toBeNull();
  });

  it('should match LinkedIn urls written differently', () => {
    expect(
      match({ linkedinUrl: 'https://www.linkedin.com/in/Priya-S/?trk=1' }, [
        buildPerson({ linkedinKey: 'priya-s' }),
      ]),
    ).toMatchObject({ reason: 'linkedin' });
  });

  it.each(['+91 98765 43210', '09876543210', '919876543210', '9876543210'])(
    'should match a phone written as %s',
    (phone) => {
      expect(
        match({ phone }, [buildPerson({ phoneKey: '9876543210' })]),
      ).toMatchObject({ reason: 'phone' });
    },
  );

  it('should not match a phone when two people share it', () => {
    expect(
      match({ phone: '9876543210' }, [
        buildPerson({ phoneKey: '9876543210' }),
        buildPerson({ id: 'person-2', phoneKey: '9876543210' }),
      ]),
    ).toBeNull();
  });

  it('should not match a phone when the names have nothing in common', () => {
    expect(
      match({ name: 'Rahul Verma', phone: '9876543210' }, [
        buildPerson({ phoneKey: '9876543210' }),
      ]),
    ).toBeNull();
  });

  it('should match a full name at the same company', () => {
    expect(
      match({ name: 'priya  SHARMA', companyId: 'company-1' }, [
        buildPerson({ companyId: 'company-1' }),
      ]),
    ).toMatchObject({ reason: 'nameAndCompany' });
    expect(
      match({ name: 'Priya Sharma', companyName: 'Acme' }, [
        buildPerson({ companyNameKey: 'acme' }),
      ]),
    ).toMatchObject({ reason: 'nameAndCompany' });
  });

  it.each([
    ['the name is all there is', { name: 'Priya Sharma' }],
    ['the company differs', { name: 'Priya Sharma', companyId: 'company-2' }],
    [
      'the LinkedIn profiles differ',
      {
        name: 'Priya Sharma',
        companyId: 'company-1',
        linkedinUrl: 'https://linkedin.com/in/another-priya',
      },
    ],
  ])('should not match when %s', (_reason, identity) => {
    expect(
      match(identity, [
        buildPerson({ companyId: 'company-1', linkedinKey: 'priya-s' }),
      ]),
    ).toBeNull();
  });

  it('should not match a single first name even at the same company', () => {
    expect(
      match({ name: 'Priya', companyId: 'company-1' }, [
        buildPerson({ nameKey: 'priya', companyId: 'company-1' }),
      ]),
    ).toBeNull();
  });
});

describe('normalizePersonIdentity', () => {
  it('should drop an unusable phone or email and keep the rest', () => {
    expect(
      normalizePersonIdentity({
        name: ' Priya  Anand Sharma ',
        phone: 'View phone number',
        email: 'View email',
      }),
    ).toMatchObject({
      firstName: 'Priya',
      lastName: 'Anand Sharma',
      phones: null,
      email: '',
    });
  });

  it('should keep the case of LinkedIn profile ids in the stored url', () => {
    expect(
      normalizePersonIdentity({
        linkedinUrl: 'https://www.linkedin.com/in/ACoAAALrZgB',
      }).linkedinUrl,
    ).toBe('https://linkedin.com/in/ACoAAALrZgB');
  });
});
