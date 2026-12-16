import {
  capSimulationDelay,
  describeChatSimulation,
  isChatSimulationEnabled,
  SIMULATION_MAX_DELAY_MS,
} from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import {
  getChatSimulationPhone,
  isChatSimulationContextActive,
  runInChatSimulation,
} from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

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

  it('enables simulation inside the async-local context without the env flag', () => {
    process.env.NODE_ENV = 'development';
    setSimulation(undefined);

    expect(isChatSimulationEnabled()).toBe(false);

    runInChatSimulation(
      () => {
        expect(isChatSimulationContextActive()).toBe(true);
        expect(isChatSimulationEnabled()).toBe(true);
        expect(getChatSimulationPhone()).toBe('919876543210');
      },
      { phone: '+91 98765 43210' },
    );

    expect(isChatSimulationContextActive()).toBe(false);
    expect(getChatSimulationPhone()).toBeNull();
  });

  it('leaves delays untouched when simulation is off', () => {
    process.env.NODE_ENV = 'development';
    setSimulation(undefined);

    expect(capSimulationDelay(24 * 60 * 60 * 1000)).toBe(24 * 60 * 60 * 1000);
  });

  it('caps delays to the simulation ceiling when simulation is on', () => {
    process.env.NODE_ENV = 'development';
    setSimulation('true');

    expect(capSimulationDelay(24 * 60 * 60 * 1000)).toBe(
      SIMULATION_MAX_DELAY_MS,
    );
    expect(capSimulationDelay(1_000)).toBe(1_000);
    expect(capSimulationDelay(-5)).toBe(0);
  });

  it('caps delays inside the async-local context without the env flag', () => {
    process.env.NODE_ENV = 'development';
    setSimulation(undefined);

    runInChatSimulation(() => {
      expect(capSimulationDelay(60_000)).toBe(SIMULATION_MAX_DELAY_MS);
    });
  });
});
