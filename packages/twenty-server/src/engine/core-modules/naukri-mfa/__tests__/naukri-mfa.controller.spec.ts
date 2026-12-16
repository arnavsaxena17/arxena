import { type Request, type Response } from 'express';

import { NaukriMfaController } from 'src/engine/core-modules/naukri-mfa/controllers/naukri-mfa.controller';
import { type NaukriMfaSession } from 'src/engine/core-modules/naukri-mfa/types/naukri-mfa.types';

type MockResponse = {
  headers: Record<string, string>;
  statusCode: number;
  body: unknown;
  set: jest.Mock;
  status: jest.Mock;
  send: jest.Mock;
  json: jest.Mock;
};

const buildResponse = (): MockResponse => {
  const headers: Record<string, string> = {};
  const response: MockResponse = {
    headers,
    statusCode: 0,
    body: undefined,
    set: jest.fn((name: string, value: string) => {
      headers[name] = value;
      return response;
    }),
    status: jest.fn((code: number) => {
      response.statusCode = code;
      return response;
    }),
    send: jest.fn((body: unknown) => {
      response.body = body;
      return response;
    }),
    json: jest.fn((body: unknown) => {
      response.body = body;
      return response;
    }),
  };

  return response;
};

const request = { ip: '203.0.113.10' } as Request;

const pendingSession: NaukriMfaSession = {
  workspaceId: 'workspace-1',
  workspaceMemberId: 'member-1',
  threadId: 'thread-1',
  naukriToken: 'naukri-token',
  frames: ['frame-1', 'frame-2', 'frame-3'],
  status: 'PENDING',
  createdAt: Date.now(),
  expiresAt: Date.now() + 300_000,
};

const buildController = () => {
  const sessionService = {
    get: jest.fn(),
  };
  const naukriMfaService = {
    refreshStatus: jest.fn(),
  };
  const publicTokenLinkService = {
    assertWithinRateLimit: jest.fn(async () => undefined),
    applyNoStoreHeaders: jest.fn((response: Response) => {
      response.set('Cache-Control', 'no-store');
    }),
  };

  const controller = new NaukriMfaController(
    sessionService as never,
    naukriMfaService as never,
    publicTokenLinkService as never,
  );

  return { controller, sessionService, naukriMfaService, publicTokenLinkService };
};

describe('NaukriMfaController', () => {
  it('renders the scan page for a pending session', async () => {
    const { controller, sessionService } = buildController();
    const response = buildResponse();

    sessionService.get.mockResolvedValue(pendingSession);

    await controller.renderScanPage('share-token', request, response as never);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toContain('text/html');
    expect(response.headers['Cache-Control']).toBe('no-store');
    expect(response.headers['Content-Security-Policy']).toContain(
      "script-src 'unsafe-inline'",
    );
    expect(response.headers['X-Robots-Tag']).toBe('noindex, nofollow');
    expect(String(response.body)).toContain('Approve Naukri login');
  });

  it('returns 404 for an unknown or expired token', async () => {
    const { controller, sessionService } = buildController();
    const response = buildResponse();

    sessionService.get.mockResolvedValue(null);

    await controller.renderScanPage('share-token', request, response as never);

    expect(response.statusCode).toBe(404);
    expect(String(response.body)).toContain('Code expired or already used');
  });

  it('returns 410 once the session is no longer pending', async () => {
    const { controller, sessionService } = buildController();
    const response = buildResponse();

    sessionService.get.mockResolvedValue({
      ...pendingSession,
      status: 'SUCCESS',
    });

    await controller.renderScanPage('share-token', request, response as never);

    expect(response.statusCode).toBe(410);
    expect(String(response.body)).toContain('Already approved');
  });

  it('returns 429 when the page is opened too often', async () => {
    const { controller, publicTokenLinkService } = buildController();
    const response = buildResponse();

    publicTokenLinkService.assertWithinRateLimit.mockRejectedValue(
      new Error('limit'),
    );

    await controller.renderScanPage('share-token', request, response as never);

    expect(response.statusCode).toBe(429);
    expect(String(response.body)).toContain('Too many attempts');
  });

  it('reports the refreshed status as JSON', async () => {
    const { controller, sessionService, naukriMfaService } = buildController();
    const response = buildResponse();

    sessionService.get.mockResolvedValue(pendingSession);
    naukriMfaService.refreshStatus.mockResolvedValue({
      ...pendingSession,
      status: 'SUCCESS',
    });

    await controller.getStatus('share-token', request, response as never);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toContain('application/json');
    expect(response.body).toEqual({
      status: 'SUCCESS',
      expiresAt: pendingSession.expiresAt,
    });
  });

  it('reports EXPIRED for an unknown token without calling Naukri', async () => {
    const { controller, sessionService, naukriMfaService } = buildController();
    const response = buildResponse();

    sessionService.get.mockResolvedValue(null);

    await controller.getStatus('share-token', request, response as never);

    expect(response.body).toEqual({ status: 'EXPIRED', expiresAt: 0 });
    expect(naukriMfaService.refreshStatus).not.toHaveBeenCalled();
  });
});
