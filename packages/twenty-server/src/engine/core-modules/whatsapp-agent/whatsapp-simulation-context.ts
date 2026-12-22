import { AsyncLocalStorage } from 'node:async_hooks';

// Simulator mode is a flag, not a per-run correlation id: the lab is the only
// ingress/egress and the conversations are the real CRM conversations. The
// async-local flag covers the synchronous request path; the CHAT_SIMULATION
// env flag covers work that crosses a job boundary.
type SimulationContext = { active: true; phone: string | null };

const storage = new AsyncLocalStorage<SimulationContext>();

export const runInChatSimulation = <T>(
  callback: () => T,
  options?: { phone?: string | null },
): T =>
  storage.run(
    { active: true, phone: options?.phone?.replace(/\D/g, '') ?? null },
    callback,
  );

// A tool that answers over the server's own REST API leaves this process, so
// the flag travels with the request. Without it a lab turn sends for real.
export const CHAT_SIMULATION_HEADER = 'x-chat-simulation';

export const chatSimulationHeaders = (): Record<string, string> => {
  const context = storage.getStore();

  return context?.active === true
    ? { [CHAT_SIMULATION_HEADER]: context.phone ?? 'on' }
    : {};
};

export const isChatSimulationContextActive = (): boolean =>
  storage.getStore()?.active === true;

// The phone the lab is currently speaking as, so a lane can reply to it even
// when it is not bound to a userWorkspace.
export const getChatSimulationPhone = (): string | null =>
  storage.getStore()?.phone ?? null;
