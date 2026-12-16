import {
  getChatSimulationRecorder,
  registerChatSimulationRecorder,
} from 'src/engine/core-modules/arx-chat/utils/chat-simulation-recorder.util';

describe('chat simulation recorder registry', () => {
  afterEach(() => {
    registerChatSimulationRecorder(null);
  });

  it('returns null until a recorder is registered', () => {
    expect(getChatSimulationRecorder()).toBeNull();
  });

  it('exposes the registered recorder and clears it on unregister', () => {
    const recorder = {
      recordEmail: jest.fn(),
      recordCalendar: jest.fn(),
    };

    registerChatSimulationRecorder(recorder);

    expect(getChatSimulationRecorder()).toBe(recorder);

    registerChatSimulationRecorder(null);

    expect(getChatSimulationRecorder()).toBeNull();
  });
});
