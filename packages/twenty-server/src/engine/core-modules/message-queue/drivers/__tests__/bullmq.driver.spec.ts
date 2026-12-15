import { BullMQDriver } from 'src/engine/core-modules/message-queue/drivers/bullmq.driver';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';

const buildDriver = () => {
  const queue = {
    getJobs: jest.fn().mockResolvedValue([]),
    add: jest.fn().mockResolvedValue(undefined),
  };

  const driver = new BullMQDriver({} as never, {} as never, {} as never);

  driver.register(MessageQueue.aiStreamQueue);
  (driver as unknown as { queueMap: Record<string, typeof queue> }).queueMap[
    MessageQueue.aiStreamQueue
  ] = queue;

  return { driver, queue };
};

describe('BullMQDriver add dedupe', () => {
  it('should skip a job whose id is already delayed', async () => {
    const { driver, queue } = buildDriver();

    queue.getJobs.mockResolvedValue([
      {
        id: 'task-wake-t1-1797309000000-8f907ffc-a056-480a-9a0c-5686d891419d',
      },
    ]);

    await driver.add(
      MessageQueue.aiStreamQueue,
      'AgentTaskWakeJob',
      { taskId: 't1' },
      { id: 'task-wake-t1-1797309000000', delay: 60_000 },
    );

    expect(queue.getJobs).toHaveBeenCalledWith(['waiting', 'delayed']);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('should add the job when no pending job has the same id', async () => {
    const { driver, queue } = buildDriver();

    await driver.add(
      MessageQueue.aiStreamQueue,
      'AgentTaskWakeJob',
      { taskId: 't1' },
      { id: 'task-wake-t1-1797309000000', delay: 60_000 },
    );

    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});
