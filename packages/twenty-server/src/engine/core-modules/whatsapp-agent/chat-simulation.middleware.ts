import { type NextFunction, type Request, type Response } from 'express';

import {
  CHAT_SIMULATION_HEADER,
  runInChatSimulation,
} from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

export const chatSimulationMiddleware = (
  request: Request,
  _response: Response,
  next: NextFunction,
): void => {
  const header = request.headers[CHAT_SIMULATION_HEADER];

  // A caller must never be able to silence or redirect a live workspace
  if (typeof header !== 'string' || process.env.NODE_ENV === 'production') {
    next();

    return;
  }

  runInChatSimulation(() => next(), {
    phone: header.replace(/\D/g, '') || null,
  });
};
