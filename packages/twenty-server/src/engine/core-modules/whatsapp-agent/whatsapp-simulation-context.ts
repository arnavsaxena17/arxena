import { AsyncLocalStorage } from 'node:async_hooks';

type SimulationContext = { runId: string };

const storage = new AsyncLocalStorage<SimulationContext>();

export const runInWhatsappSimulation = <T>(
  runId: string,
  callback: () => T,
): T => storage.run({ runId }, callback);

export const getWhatsappSimulationRunId = (): string | null =>
  storage.getStore()?.runId ?? null;

export const isWhatsappSimulationActive = (): boolean =>
  getWhatsappSimulationRunId() !== null;
