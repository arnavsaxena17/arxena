import { AxiosError } from 'axios';

import {
  getUnipileErrorType,
  getUnipileToolErrorMessage,
  isUnipileAlreadyInvitedError,
} from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/utils/unipile-messaging-tool.util';

const buildUnipileError = (data: unknown, status = 422) =>
  new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST',
    undefined,
    undefined,
    {
      status,
      statusText: 'Unprocessable Entity',
      headers: {},
      config: {} as AxiosError['config'],
      data,
    },
  );

describe('getUnipileToolErrorMessage', () => {
  it('prefers Unipile title, detail, and type over the Axios status message', () => {
    const error = new AxiosError(
      'Request failed with status code 422',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        status: 422,
        statusText: 'Unprocessable Entity',
        headers: {},
        config: {} as AxiosError['config'],
        data: {
          status: 422,
          type: 'errors/already_invited_recently',
          title: 'Should delay new invitation to this recipient',
          detail:
            'An invitation has already been sent recently to this recipient. Please try again later.',
        },
      },
    );

    expect(getUnipileToolErrorMessage(error)).toBe(
      'Should delay new invitation to this recipient. An invitation has already been sent recently to this recipient. Please try again later. (errors/already_invited_recently)',
    );
  });

  it('falls back to the Error message when Unipile does not return a body', () => {
    expect(
      getUnipileToolErrorMessage(
        new AxiosError('Request failed with status code 422'),
      ),
    ).toBe('Request failed with status code 422');
  });

  it('falls back to a generic message for unknown errors', () => {
    expect(getUnipileToolErrorMessage({})).toBe(
      'Unipile messaging request failed',
    );
  });
});

describe('isUnipileAlreadyInvitedError', () => {
  it('detects errors/already_invited_recently', () => {
    const error = buildUnipileError({
      type: 'errors/already_invited_recently',
      title: 'Should delay new invitation to this recipient',
    });

    expect(getUnipileErrorType(error)).toBe('errors/already_invited_recently');
    expect(isUnipileAlreadyInvitedError(error)).toBe(true);
  });

  it('detects errors/already_connected', () => {
    expect(
      isUnipileAlreadyInvitedError(
        buildUnipileError({ type: 'errors/already_connected' }),
      ),
    ).toBe(true);
  });

  it('ignores unrelated Unipile error types', () => {
    expect(
      isUnipileAlreadyInvitedError(
        buildUnipileError({ type: 'errors/internal_error' }, 500),
      ),
    ).toBe(false);
  });

  it('ignores non-axios errors', () => {
    expect(isUnipileAlreadyInvitedError(new Error('boom'))).toBe(false);
    expect(isUnipileAlreadyInvitedError({})).toBe(false);
  });
});
