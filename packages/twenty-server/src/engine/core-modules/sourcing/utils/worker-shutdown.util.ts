// A long search runs for as many minutes as it needs, but a restart must not
// wait for it: it stops after the page it is on and leaves a saved position.
let stopping = false;

// Call once at boot, right after enableShutdownHooks. Nest ends its shutdown by
// sending the signal again, so a listener added after the first one would
// swallow it and the worker would never exit.
export const watchForShutdown = (): void => {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      stopping = true;
    });
  }
};

export const isShuttingDown = (): boolean => stopping;
