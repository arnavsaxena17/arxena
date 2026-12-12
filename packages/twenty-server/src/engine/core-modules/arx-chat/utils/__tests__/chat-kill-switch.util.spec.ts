import {
  describeChatKillSwitch,
  getChatKillSwitchScopes,
  isChatKilled,
} from 'src/engine/core-modules/arx-chat/utils/chat-kill-switch.util';

describe('chat kill switch', () => {
  const original = process.env.CHAT_KILL_SWITCH;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.CHAT_KILL_SWITCH;
    } else {
      process.env.CHAT_KILL_SWITCH = original;
    }
  });

  const setSwitch = (value: string | undefined) => {
    if (value === undefined) {
      delete process.env.CHAT_KILL_SWITCH;
    } else {
      process.env.CHAT_KILL_SWITCH = value;
    }
  };

  it('kills nothing when unset', () => {
    setSwitch(undefined);

    expect(isChatKilled('outbound')).toBe(false);
    expect(isChatKilled('inbound')).toBe(false);
    expect(isChatKilled('agent')).toBe(false);
    expect(getChatKillSwitchScopes().size).toBe(0);
  });

  it.each(['', 'false', '0', 'off', 'no'])(
    'kills nothing for the falsy value %p',
    (value) => {
      setSwitch(value);

      expect(isChatKilled('outbound')).toBe(false);
      expect(isChatKilled('inbound')).toBe(false);
      expect(isChatKilled('agent')).toBe(false);
    },
  );

  it.each(['true', '1', 'on', 'yes', 'all', '*', 'TRUE', ' All '])(
    'kills every scope for the truthy value %p',
    (value) => {
      setSwitch(value);

      expect(isChatKilled('outbound')).toBe(true);
      expect(isChatKilled('inbound')).toBe(true);
      expect(isChatKilled('agent')).toBe(true);
    },
  );

  it('kills only the listed scopes', () => {
    setSwitch('outbound');

    expect(isChatKilled('outbound')).toBe(true);
    expect(isChatKilled('inbound')).toBe(false);
    expect(isChatKilled('agent')).toBe(false);
  });

  it('supports comma-separated scopes with whitespace', () => {
    setSwitch(' inbound , agent ');

    expect(isChatKilled('outbound')).toBe(false);
    expect(isChatKilled('inbound')).toBe(true);
    expect(isChatKilled('agent')).toBe(true);
  });

  it('ignores unknown scope names', () => {
    setSwitch('outbound,bogus');

    expect(isChatKilled('outbound')).toBe(true);
    expect(isChatKilled('inbound')).toBe(false);
    expect(getChatKillSwitchScopes().size).toBe(1);
  });

  it('describes the current state for the health readout', () => {
    setSwitch('agent');

    expect(describeChatKillSwitch()).toEqual({
      raw: 'agent',
      killed: true,
      scopes: { outbound: false, inbound: false, agent: true },
    });
  });

  it('reports not killed when unset', () => {
    setSwitch(undefined);

    expect(describeChatKillSwitch()).toEqual({
      raw: null,
      killed: false,
      scopes: { outbound: false, inbound: false, agent: false },
    });
  });
});
