import { BadRequestException, Injectable } from '@nestjs/common';
import * as fs from 'fs';
import OpenAI from 'openai';

import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import { createOpenRouterClient } from 'src/engine/core-modules/llm-chat-model/utils/open-router.util';
import { OPENROUTER_TRANSCRIPTION_MODEL } from 'src/engine/core-modules/metered-llm/utils/transcribe-with-open-router.util';

@Injectable()
export class TranscriptionService {
  private openai: OpenAI;

  constructor(private readonly meteredLlmService: MeteredLlmService) {
    this.openai = createOpenRouterClient();
  }

  async transcribeAudio(
    audioFilePath: string,
    workspaceId: string,
  ): Promise<string> {
    try {
      const resp = await this.meteredLlmService.openAiTranscription(
        { workspaceId, feature: 'AI_TRANSCRIPTION' },
        this.openai,
        {
          model: OPENROUTER_TRANSCRIPTION_MODEL,
          audio: await fs.promises.readFile(audioFilePath),
          filename: audioFilePath,
        },
      );

      const transcript = resp.text;
      console.log('This is the transcript:', transcript);
      // Content moderation check
      // const response = await this.openai.moderations.create({
      //   input: transcript,
      // });

      // if (response.results[0].flagged) {
      //   throw new BadRequestException('Inappropriate content detected. Please try again.');
      // }

      return transcript;
    } catch (error) {
      console.log('Transcription error', error);
      throw new BadRequestException('Error during transcription');
    }
  }
}
