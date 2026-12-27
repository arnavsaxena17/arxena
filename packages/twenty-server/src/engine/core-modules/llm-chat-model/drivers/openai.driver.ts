import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';

import { OPENROUTER_BASE_URL, OPENROUTER_CHAT_MODEL } from 'src/engine/core-modules/llm-chat-model/utils/open-router.util';
import { LLMChatModelDriver } from 'src/engine/core-modules/llm-chat-model/drivers/interfaces/llm-prompt-template-driver.interface';

export class OpenAIDriver implements LLMChatModelDriver {
  private chatModel: BaseChatModel;

  constructor() {
    const apiKey = process.env.OPENROUTER_API_KEY;

    if (!apiKey) {
      throw new Error(
        'OpenRouter API key is not configured. Set OPENROUTER_API_KEY.',
      );
    }

    this.chatModel = new ChatOpenAI({
      model: OPENROUTER_CHAT_MODEL,
      apiKey,
      configuration: { baseURL: OPENROUTER_BASE_URL },
    }).bind({
      response_format: {
        type: 'json_object',
      },
    }) as unknown as BaseChatModel;
  }

  getJSONChatModel() {
    return this.chatModel;
  }
}
