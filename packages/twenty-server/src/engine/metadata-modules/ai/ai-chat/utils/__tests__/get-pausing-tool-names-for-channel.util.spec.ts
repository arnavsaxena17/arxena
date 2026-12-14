import {
  ASK_QUESTION_TOOL_NAME,
  PROPOSE_TOOL_CALL_TOOL_NAME,
  REQUEST_FORM_TOOL_NAME,
} from 'twenty-shared/ai';

import { getPausingToolNamesForChannel } from 'src/engine/metadata-modules/ai/ai-chat/utils/get-pausing-tool-names-for-channel.util';

describe('getPausingToolNamesForChannel', () => {
  // A pausing tool parks the thread until it is answered, so a channel with no
  // way to answer it must not be offered it: the thread would stay parked and
  // every later message would queue behind it.
  it('should expose only ask_question on WhatsApp', () => {
    expect(getPausingToolNamesForChannel('whatsapp')).toEqual([
      ASK_QUESTION_TOOL_NAME,
    ]);
  });

  it('should expose every pausing tool on the in-app channels', () => {
    expect(getPausingToolNamesForChannel('recordPage')).toEqual([
      ASK_QUESTION_TOOL_NAME,
      REQUEST_FORM_TOOL_NAME,
      PROPOSE_TOOL_CALL_TOOL_NAME,
    ]);
  });

  it('should expose every pausing tool when there is no browsing context', () => {
    expect(getPausingToolNamesForChannel(null)).toContain(
      PROPOSE_TOOL_CALL_TOOL_NAME,
    );
  });
});
