import { CandidateNewsDebounceService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news-debounce.service';

const buildService = () => {
  const cache = {
    listPush: jest.fn().mockResolvedValue(undefined),
    listDrain: jest.fn().mockResolvedValue([]),
    listLength: jest.fn().mockResolvedValue(0),
    setIfAbsent: jest.fn().mockResolvedValue(true),
    del: jest.fn().mockResolvedValue(undefined),
  };
  const messageQueueService = { add: jest.fn().mockResolvedValue(undefined) };

  const service = new CandidateNewsDebounceService(
    cache as never,
    messageQueueService as never,
  );

  return { service, cache, messageQueueService };
};

const turn = {
  workspaceId: 'w1',
  userWorkspaceId: 'uw1',
  threadId: 't1',
};

describe('CandidateNewsDebounceService', () => {
  it('should buffer the lines and schedule one delayed drain', async () => {
    const { service, cache, messageQueueService } = buildService();

    await service.enqueueTurn({ ...turn, lines: ['a', 'b'] });

    expect(cache.listPush).toHaveBeenCalledWith(
      'candidate-news-buffer:t1',
      ['a', 'b'],
      expect.any(Number),
    );
    expect(messageQueueService.add).toHaveBeenCalledTimes(1);
    expect(messageQueueService.add).toHaveBeenCalledWith(
      'CandidateNewsTurnJob',
      { ...turn, simulation: false, phone: null },
      { delay: 90_000 },
    );
  });

  it('should not schedule a second drain while one is claimed', async () => {
    const { service, cache, messageQueueService } = buildService();

    cache.setIfAbsent.mockResolvedValue(false);

    await service.enqueueTurn({ ...turn, lines: ['a'] });

    expect(cache.listPush).toHaveBeenCalledTimes(1);
    expect(messageQueueService.add).not.toHaveBeenCalled();
  });

  it('should not buffer or schedule when there is nothing to say', async () => {
    const { service, cache, messageQueueService } = buildService();

    await service.enqueueTurn({ ...turn, lines: [] });

    expect(cache.listPush).not.toHaveBeenCalled();
    expect(messageQueueService.add).not.toHaveBeenCalled();
  });

  it('should reschedule when a line arrived while the turn was running', async () => {
    const { service, cache, messageQueueService } = buildService();

    cache.listLength.mockResolvedValue(2);

    await service.rescheduleIfBuffered(turn);

    expect(messageQueueService.add).toHaveBeenCalledTimes(1);
  });

  it('should not reschedule when the buffer is empty', async () => {
    const { service, messageQueueService } = buildService();

    await service.rescheduleIfBuffered(turn);

    expect(messageQueueService.add).not.toHaveBeenCalled();
  });

  it('should release the claim when the job cannot be queued', async () => {
    const { service, cache, messageQueueService } = buildService();

    messageQueueService.add.mockRejectedValue(new Error('queue down'));

    await expect(
      service.enqueueTurn({ ...turn, lines: ['a'] }),
    ).rejects.toThrow('queue down');
    expect(cache.del).toHaveBeenCalledWith('candidate-news-scheduled:t1');
  });

  it('should release the claim when the drain runs, so the next line can schedule', async () => {
    const { service, cache } = buildService();

    cache.listDrain.mockResolvedValue(['a']);

    await service.drain('t1');

    expect(cache.del).toHaveBeenCalledWith('candidate-news-scheduled:t1');
  });

  it('should return an empty batch when the drain fails', async () => {
    const { service, cache } = buildService();

    cache.listDrain.mockRejectedValue(new Error('redis down'));

    await expect(service.drain('t1')).resolves.toEqual([]);
  });

  it('should compress the delay and carry the lab phone in simulation', async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalSimulation = process.env.CHAT_SIMULATION;

    process.env.NODE_ENV = 'development';
    process.env.CHAT_SIMULATION = 'true';

    try {
      const { service, messageQueueService } = buildService();

      await service.enqueueTurn({ ...turn, lines: ['a'] });

      expect(messageQueueService.add).toHaveBeenCalledWith(
        'CandidateNewsTurnJob',
        { ...turn, simulation: true, phone: null },
        { delay: 5_000 },
      );
    } finally {
      if (originalNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = originalNodeEnv;
      }

      if (originalSimulation === undefined) {
        delete process.env.CHAT_SIMULATION;
      } else {
        process.env.CHAT_SIMULATION = originalSimulation;
      }
    }
  });
});
