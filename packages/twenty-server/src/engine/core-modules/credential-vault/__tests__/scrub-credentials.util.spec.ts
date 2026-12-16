import { scrubCredentialsFromText } from '../utils/scrub-credentials.util';

describe('scrubCredentialsFromText', () => {
  it('redacts a labeled password', () => {
    const result = scrubCredentialsFromText('my password: hunter2');

    expect(result.detected).toBe(true);
    expect(result.text).not.toContain('hunter2');
    expect(result.text).toContain('[REDACTED]');
  });

  it('redacts a labeled api key with quotes', () => {
    const result = scrubCredentialsFromText('api_key="sk-abc123"');

    expect(result.detected).toBe(true);
    expect(result.text).not.toContain('sk-abc123');
  });

  it('redacts a cookie header value', () => {
    const result = scrubCredentialsFromText(
      'li_at=AQEDAT1234567890abcdef; JSESSIONID=ajax:1234567890',
    );

    expect(result.detected).toBe(true);
    expect(result.text).not.toContain('AQEDAT1234567890abcdef');
    expect(result.text).not.toContain('ajax:1234567890');
  });

  it('redacts a JWT', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnopqrstuvwxyz';

    const result = scrubCredentialsFromText(`token ${jwt}`);

    expect(result.detected).toBe(true);
    expect(result.text).not.toContain(jwt);
  });

  it('leaves ordinary text alone', () => {
    const result = scrubCredentialsFromText(
      'Find me 5 backend engineers in Bangalore for the Desk project',
    );

    expect(result.detected).toBe(false);
    expect(result.text).toBe(
      'Find me 5 backend engineers in Bangalore for the Desk project',
    );
  });

  it('does not redact a long slug without digits', () => {
    const slug = 'senior-backend-engineer-bangalore-remote-hybrid';

    const result = scrubCredentialsFromText(slug);

    expect(result.detected).toBe(false);
    expect(result.text).toBe(slug);
  });
});
