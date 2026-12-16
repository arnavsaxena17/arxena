import {
  ARXENA_GABARITO_WOFF2_DATA_URI,
  ARXENA_INTER_WOFF2_DATA_URI,
} from '../constants/arxena-brand-fonts.const';
import { ARXENA_ICON_DATA_URI } from '../constants/arxena-brand-icon.const';
import {
  buildCredentialVaultFormPage,
  buildCredentialVaultResultPage,
} from '../utils/build-credential-vault-page.util';

const expiresAt = new Date('2026-12-16T08:05:48.676Z');

describe('buildCredentialVaultFormPage', () => {
  const html = buildCredentialVaultFormPage({
    token: 'token-1',
    service: 'naukri',
    label: 'Naukri Recruiter login',
    fields: ['username', 'password'],
    reason: null,
    expiresAt,
  });

  it('renders the white-on-black Arxena mark in the brand header', () => {
    expect(html).toContain(ARXENA_ICON_DATA_URI);
    expect(html).toContain('alt="Arxena"');
    expect(html).toContain('<span>Arxena</span>');
  });

  it('exposes the expiry timestamp for the countdown timer', () => {
    expect(html).toContain(`data-expires-at="${expiresAt.getTime()}"`);
    expect(html).toContain('id="expiry"');
    expect(html).toContain('Link expires in');
  });

  it('embeds the Arxena Gabarito and Inter fonts', () => {
    expect(html).toContain(ARXENA_GABARITO_WOFF2_DATA_URI);
    expect(html).toContain(ARXENA_INTER_WOFF2_DATA_URI);
    expect(html).toContain("font-family:'Arxena Gabarito'");
    expect(html).toContain("font-family:'Arxena Inter'");
  });

  it('shows the service name and human-readable steps', () => {
    expect(html).toContain('<p class="meta">naukri</p>');
    expect(html).toContain('Enter the credential above and press Save securely.');
  });
});

describe('buildCredentialVaultResultPage', () => {
  it('renders the Arxena brand header', () => {
    const html = buildCredentialVaultResultPage({
      title: 'Saved securely',
      message: 'You can close this window.',
    });

    expect(html).toContain(ARXENA_ICON_DATA_URI);
    expect(html).toContain('<title>Saved securely · Arxena</title>');
  });
});
