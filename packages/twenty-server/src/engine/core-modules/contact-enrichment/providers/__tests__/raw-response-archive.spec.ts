import axios from 'axios';

import { ApolloProvider } from 'src/engine/core-modules/contact-enrichment/providers/apollo.provider';
import { ContactOutProvider } from 'src/engine/core-modules/contact-enrichment/providers/contactout.provider';
import { LushaProvider } from 'src/engine/core-modules/contact-enrichment/providers/lusha.provider';
import { PdlProvider } from 'src/engine/core-modules/contact-enrichment/providers/pdl.provider';

jest.mock('axios');

const LINKEDIN_URL = 'https://www.linkedin.com/in/asha-rao';
const environmentService = { get: () => 'secret-key' };

describe('Contact provider raw response archive', () => {
  const archive = jest.fn().mockResolvedValue(null);
  const get = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(axios.create).mockReturnValue({ get } as never);
  });

  it.each([
    ['contactout', ContactOutProvider, { status_code: 200, profile: { x: 1 } }],
    ['pdl', PdlProvider, { status: 200, data: { x: 1 } }],
    ['lusha', LushaProvider, { data: { x: 1 } }],
  ])('should archive the full %s response', async (name, Provider, data) => {
    get.mockResolvedValue({ data });

    await new Provider(
      environmentService as never,
      { archive } as never,
    ).fetchContacts(LINKEDIN_URL);

    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive.mock.calls[0][0]).toMatchObject({
      provider: name,
      response: data,
    });
    expect(JSON.stringify(archive.mock.calls[0][0])).not.toContain(
      'secret-key',
    );
  });

  it('should archive the Apollo match without our key or webhook', async () => {
    const data = { person: { name: 'Asha Rao', headline: 'Plant Head' } };

    jest.mocked(axios.post).mockResolvedValue({ data });

    await new ApolloProvider(
      environmentService as never,
      {} as never,
      { archive } as never,
    ).fetchContacts(LINKEDIN_URL);

    expect(archive.mock.calls[0][0]).toMatchObject({
      provider: 'apollo',
      response: data,
    });
    expect(JSON.stringify(archive.mock.calls[0][0])).not.toContain(
      'secret-key',
    );
  });
});
