import {
  buildWhatsappSignupUrl,
  createClientWhatsappSignupRef,
  createWhatsappSignupRef,
  verifyWhatsappSignupRef,
  verifyWhatsappSignupRefPayload,
} from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-signup-ref.util';

describe('whatsapp-signup-ref.util', () => {
  const phoneE164 = '+919999999999';

  it('round-trips a phone number', () => {
    const signupRef = createWhatsappSignupRef(phoneE164);

    expect(signupRef).not.toBeNull();
    expect(signupRef?.ref).toBe('919999999999');
    expect(verifyWhatsappSignupRef(signupRef!)).toBe(phoneE164);
  });

  it('rejects a tampered signature', () => {
    const signupRef = createWhatsappSignupRef(phoneE164)!;
    const tamperedSig =
      signupRef.sig.slice(0, -1) + (signupRef.sig.endsWith('a') ? 'b' : 'a');

    expect(
      verifyWhatsappSignupRef({ ref: signupRef.ref, sig: tamperedSig }),
    ).toBeNull();
  });

  it('rejects a tampered phone number', () => {
    const signupRef = createWhatsappSignupRef(phoneE164)!;

    expect(
      verifyWhatsappSignupRef({ ref: '918888888888', sig: signupRef.sig }),
    ).toBeNull();
  });

  it('rejects a signature of the wrong length', () => {
    const signupRef = createWhatsappSignupRef(phoneE164)!;

    expect(
      verifyWhatsappSignupRef({
        ref: signupRef.ref,
        sig: signupRef.sig.slice(0, 8),
      }),
    ).toBeNull();
  });

  it('rejects a non-digit ref', () => {
    const signupRef = createWhatsappSignupRef(phoneE164)!;

    expect(
      verifyWhatsappSignupRef({ ref: '91999abc9999', sig: signupRef.sig }),
    ).toBeNull();
  });

  it('rejects missing inputs', () => {
    expect(verifyWhatsappSignupRef({ ref: null, sig: null })).toBeNull();
    expect(verifyWhatsappSignupRef({})).toBeNull();
  });

  it('refuses to mint a ref for a phone that is too short or too long', () => {
    expect(createWhatsappSignupRef('+1234567')).toBeNull();
    expect(createWhatsappSignupRef('+1234567890123456')).toBeNull();
  });

  it('builds the signup link on app.arxena.com', () => {
    expect(
      buildWhatsappSignupUrl({
        frontendUrl: 'https://arxena.com',
        signupRef: { ref: '918411937769', sig: '52e4243fea1bcc63' },
      }),
    ).toBe(
      'https://app.arxena.com/welcome?ref=918411937769&sig=52e4243fea1bcc63',
    );
  });

  it('preserves custom frontend hosts', () => {
    expect(
      buildWhatsappSignupUrl({
        frontendUrl: 'http://localhost:3001/',
        signupRef: { ref: '918411937769', sig: '52e4243fea1bcc63' },
      }),
    ).toBe(
      'http://localhost:3001/welcome?ref=918411937769&sig=52e4243fea1bcc63',
    );
  });

  it('round-trips a client ref with workspace, company and project', () => {
    const workspaceId = '11111111-1111-4111-8111-111111111111';
    const companyId = '22222222-2222-4222-8222-222222222222';
    const projectId = '33333333-3333-4333-8333-333333333333';
    const clientRef = createClientWhatsappSignupRef({
      phoneE164,
      workspaceId,
      companyId,
      projectId,
    });

    expect(clientRef).not.toBeNull();
    expect(clientRef?.ref.startsWith('c1.')).toBe(true);
    expect(verifyWhatsappSignupRefPayload(clientRef!)).toEqual({
      phoneE164,
      role: 'client',
      workspaceId,
      companyId,
      projectId,
    });
    expect(verifyWhatsappSignupRef(clientRef!)).toBe(phoneE164);
  });

  it('reports a recruiter ref as the recruiter role', () => {
    const signupRef = createWhatsappSignupRef(phoneE164)!;

    expect(verifyWhatsappSignupRefPayload(signupRef)).toEqual({
      phoneE164,
      role: 'recruiter',
      workspaceId: null,
      companyId: null,
      projectId: null,
    });
  });

  it('rejects a tampered client ref', () => {
    const clientRef = createClientWhatsappSignupRef({
      phoneE164,
      workspaceId: '11111111-1111-4111-8111-111111111111',
    })!;
    const tamperedRef = clientRef.ref.slice(0, -1) + 'A';

    expect(
      verifyWhatsappSignupRefPayload({ ref: tamperedRef, sig: clientRef.sig }),
    ).toBeNull();
  });

  it('refuses to mint a client ref without a valid workspace id', () => {
    expect(
      createClientWhatsappSignupRef({ phoneE164, workspaceId: 'not-a-uuid' }),
    ).toBeNull();
  });
});
