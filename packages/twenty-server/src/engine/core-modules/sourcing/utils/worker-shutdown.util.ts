// A long search runs for as many minutes as it needs, but a restart must not
// wait for it: it stops after the page it is on and leaves a saved position.
let stopping = false;
let watching = false;

export const watchForShutdown = (): void => {
  if (watching) {
    return;
  }

  watching = true;

  // Only where Nest already handles the signals, or a first Ctrl+C would be
  // swallowed
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    if (process.listenerCount(signal) > 0) {
      process.once(signal, () => {
        stopping = true;
      });
    }
  }
};

export const isShuttingDown = (): boolean => stopping;
