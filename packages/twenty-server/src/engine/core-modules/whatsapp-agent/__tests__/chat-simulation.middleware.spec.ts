import { type Request, type Response } from 'express';

import { chatSimulationMiddleware } from 'src/engine/core-modules/whatsapp-agent/chat-simulation.middleware';
import {
  chatSimulationHeaders,
  getChatSimulationPhone,
  isChatSimulationContextActive,
  runInChatSimulation,
} from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

const handle = (headers: Record<string, string>) => {
  const seen = { active: false, phone: null as string | null };

  chatSimulationMiddleware(
    { headers } as unknown as Request,
    {} as Response,
    () => {
      seen.active = isChatSimulationContextActive();
      seen.phone = getChatSimulationPhone();
    },
  );

  return seen;
};

describe('chatSimulationMiddleware', () => {
  const nodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = nodeEnv;
  });

  it('should keep a lab turn simulated in the request its tool makes', () => {
    const headers = runInChatSimulation(chatSimulationHeaders, {
      phone: '+91 90000 00000',
    });

    expect(handle(headers)).toEqual({ active: true, phone: '919000000000' });
  });

  it('should send for real when the turn did not come from the lab', () => {
    expect(chatSimulationHeaders()).toEqual({});
    expect(handle({})).toEqual({ active: false, phone: null });
  });

  it('should ignore the header in production', () => {
    process.env.NODE_ENV = 'production';

    expect(handle({ 'x-chat-simulation': '919000000000' }).active).toBe(false);
  });
});
