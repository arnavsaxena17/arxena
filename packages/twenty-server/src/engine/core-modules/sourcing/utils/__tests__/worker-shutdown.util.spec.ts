import {
  isShuttingDown,
  watchForShutdown,
} from 'src/engine/core-modules/sourcing/utils/worker-shutdown.util';

describe('watchForShutdown', () => {
  it('should note the first signal and leave nothing to swallow the second', () => {
    const listenersBefore = process.listenerCount('SIGTERM');

    watchForShutdown();
    expect(isShuttingDown()).toBe(false);

    process.emit('SIGTERM', 'SIGTERM');

    expect(isShuttingDown()).toBe(true);
    expect(process.listenerCount('SIGTERM')).toBe(listenersBefore);
  });
});
