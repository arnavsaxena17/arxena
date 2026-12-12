import {
  describeChatSimulation,
  isChatSimulationEnabled,
} from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';

describe('chat simulation flag', () => {
  const originalSimulation = process.env.CHAT_SIMULATION;
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalSimulation === undefined) {
      delete process.env.CHAT_SIMULATION;
    } else {
      process.env.CHAT_SIMULATION = originalSimulation;
    }

    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  const setSimulation = (value: string | undefined) => {
    if (value === undefined) {
      delete process.env.CHAT_SIMULATION;
    } else {
      process.env.CHAT_SIMULATION = value;
    }
  };

  it('is off when unset', () => {
    setSimulation(undefined);

    expect(isChatSimulationEnabled()).toBe(false);
  });

  it.each(['', 'false', '0', 'off', 'no'])(
    'is off for the falsy value %p',
    (value) => {
      setSimulation(value);

      expect(isChatSimulationEnabled()).toBe(false);
    },
  );

  it.each(['true', '1', 'on', 'yes', 'TRUE', ' On '])(
    'is on for the truthy value %p',
    (value) => {
      setSimulation(value);

      expect(isChatSimulationEnabled()).toBe(true);
    },
  );

  it('is refused in production even when requested', () => {
    process.env.NODE_ENV = 'production';
    setSimulation('true');

    expect(isChatSimulationEnabled()).toBe(false);
    expect(describeChatSimulation()).toEqual({
      raw: 'true',
      enabled: false,
      refusedInProduction: true,
    });
  });

  it('describes the current state for the health readout', () => {
    process.env.NODE_ENV = 'development';
    setSimulation('on');

    expect(describeChatSimulation()).toEqual({
      raw: 'on',
      enabled: true,
      refusedInProduction: false,
    });
  });

  it('reports not requested when unset', () => {
    process.env.NODE_ENV = 'development';
    setSimulation(undefined);

    expect(describeChatSimulation()).toEqual({
      raw: null,
      enabled: false,
      refusedInProduction: false,
    });
  });
});
