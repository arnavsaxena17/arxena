import {
  capSimulationDelay,
  describeChatSimulation,
  isChatSimulationEnabled,
  isLinkedinSendSimulated,
  isSimulatedMediaId,
  isWhatsappSendSimulated,
  SIMULATION_MIN_SCALED_DELAY_MS,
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

  it('should shrink delays in proportion and keep their order when simulation is on', () => {
    process.env.NODE_ENV = 'development';
    setSimulation('true');

    const hour = 60 * 60 * 1000;

    expect(capSimulationDelay(hour)).toBe(60_000);
    expect(capSimulationDelay(48 * hour)).toBe(48 * 60_000);
    expect(capSimulationDelay(2 * 60_000)).toBe(SIMULATION_MIN_SCALED_DELAY_MS);
    expect(capSimulationDelay(1_000)).toBe(1_000);
    expect(capSimulationDelay(-5)).toBe(0);
    expect(capSimulationDelay(hour + 1)).toBe(60_000);
  });

  it('shrinks delays inside the async-local context without the env flag', () => {
    process.env.NODE_ENV = 'development';
    setSimulation(undefined);

    runInChatSimulation(() => {
      expect(capSimulationDelay(60_000)).toBe(SIMULATION_MIN_SCALED_DELAY_MS);
    });
  });
});

describe('chat simulation allowlist', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      CHAT_SIMULATION: 'true',
      CHAT_SIMULATION_ALLOWLIST: '917021977981, +91 98202 97156',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it.each(['917021977981', '+917021977981', '7021977981', '919820297156'])(
    'should send for real to allowlisted %s',
    (phone) => {
      expect(isWhatsappSendSimulated(phone)).toBe(false);
    },
  );

  it.each(['919999999999', '17021977981', '1977981', '', null, undefined])(
    'should simulate a send to %s',
    (phone) => {
      expect(isWhatsappSendSimulated(phone)).toBe(true);
    },
  );

  it('should simulate every send when the allowlist is unset', () => {
    delete process.env.CHAT_SIMULATION_ALLOWLIST;

    expect(isWhatsappSendSimulated('917021977981')).toBe(true);
  });

  it('should stay simulated in a lab conversation with an allowlisted phone', () => {
    runInChatSimulation(
      () => expect(isWhatsappSendSimulated('917021977981')).toBe(true),
      {
        phone: '919800000102',
      },
    );
  });

  it('should send for real from a job that only inherited the env flag', () => {
    runInChatSimulation(
      () => expect(isWhatsappSendSimulated('917021977981')).toBe(false),
      {
        phone: null,
      },
    );
  });

  it('should only fake media that the lab invented', () => {
    expect(isSimulatedMediaId('lab_doc_1')).toBe(true);
    expect(isSimulatedMediaId('1135690179465351')).toBe(false);
  });
});

describe('LinkedIn sends in simulation', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      CHAT_SIMULATION: 'true',
      CHAT_SIMULATION_ALLOWLIST: '919876543210',
      CHAT_SIMULATION_LINKEDIN_ALLOWLIST:
        'https://www.linkedin.com/in/asha-rao/',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it.each([
    ['https://linkedin.com/in/asha-rao', false],
    ['asha-rao', false],
    ['https://linkedin.com/in/asha-rao-2', true],
    ['919876543210', true],
    ['', true],
    [undefined, true],
  ])('should capture a send to %p: %p', (profile, isCaptured) => {
    expect(isLinkedinSendSimulated(profile)).toBe(isCaptured);
  });

  it('should capture every profile when the allowlist is empty', () => {
    delete process.env.CHAT_SIMULATION_LINKEDIN_ALLOWLIST;

    expect(isLinkedinSendSimulated('')).toBe(true);
    expect(isLinkedinSendSimulated('asha-rao')).toBe(true);
  });
});
