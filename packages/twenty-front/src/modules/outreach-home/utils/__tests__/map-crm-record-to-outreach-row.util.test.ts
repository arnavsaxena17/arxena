import {
  mapCrmCompanyRecordToOutreachCompanyRow,
  mapCrmPersonRecordToOutreachPersonRow,
} from '@/outreach-home/utils/map-crm-record-to-outreach-row.util';
import { mapOutreachPersonToTableRow } from '@/outreach-home/utils/mapOutreachPersonToTableRow';

describe('map-crm-record-to-outreach-row', () => {
  it('maps company CRM fields into an OutreachCompanyRow', () => {
    const row = mapCrmCompanyRecordToOutreachCompanyRow({
      id: 'company-1',
      name: 'Acme',
      domainName: {
        primaryLinkUrl: 'https://acme.com',
        primaryLinkLabel: 'acme.com',
      },
      industry: 'Software',
      employees: 42,
      icpSegment: 'enterprise',
      icpFit: 'high',
    });

    expect(row).toEqual({
      id: 'company-1',
      name: 'Acme',
      domain: 'https://acme.com',
      industry: 'Software',
      employees: '42',
      segment: 'enterprise',
      icpFit: 'high',
      status: 'new',
    });
  });

  it('maps person CRM fields into an OutreachPersonRow', () => {
    const row = mapCrmPersonRecordToOutreachPersonRow({
      id: 'person-1',
      name: { firstName: 'Ada', lastName: 'Lovelace' },
      jobTitle: 'Engineer',
      jobCompanyName: 'Acme',
      companyId: 'company-1',
      linkedinLink: { primaryLinkUrl: 'https://linkedin.com/in/ada' },
      emails: { primaryEmail: 'ada@acme.com' },
      phones: {
        primaryPhoneNumber: '7700900123',
        primaryPhoneCallingCode: '+44',
      },
      locationName: 'London',
    });

    expect(row).toEqual({
      id: 'person-1',
      name: 'Ada Lovelace',
      title: 'Engineer',
      companyId: 'company-1',
      companyName: 'Acme',
      linkedinUrl: 'https://linkedin.com/in/ada',
      warmPath: '—',
      stage: 'QUEUED',
      email: 'ada@acme.com',
      contactEmail: 'ada@acme.com',
      contactPhone: '+447700900123',
      locationName: 'London',
    });
  });

  it('passes secondary contact details to the drawer when primary fields are blank', () => {
    const person = mapCrmPersonRecordToOutreachPersonRow({
      id: 'person-2',
      emails: { primaryEmail: ' ', additionalEmails: ['', 'ada@example.com'] },
      phones: {
        additionalPhones: [{ number: '7700900123', callingCode: '+44' }],
      },
    });

    expect(
      person && mapOutreachPersonToTableRow(person, 'project-1'),
    ).toMatchObject({
      contactEmail: 'ada@example.com',
      contactPhone: '+447700900123',
    });
  });

  it('returns null when CRM id is missing', () => {
    expect(
      mapCrmCompanyRecordToOutreachCompanyRow({ name: 'No Id' }),
    ).toBeNull();
    expect(mapCrmPersonRecordToOutreachPersonRow({ name: 'No Id' })).toBeNull();
  });
});
