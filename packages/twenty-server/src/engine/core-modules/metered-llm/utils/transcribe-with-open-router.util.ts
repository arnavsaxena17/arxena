import { extname } from 'path';

import type OpenAI from 'openai';

export const OPENROUTER_TRANSCRIPTION_MODEL = 'openai/whisper-1';

const AUDIO_FORMAT_ALIASES: Record<string, string> = {
  oga: 'ogg',
  opus: 'ogg',
  mpeg: 'mp3',
  mpga: 'mp3',
  mp4: 'm4a',
};

export type OpenRouterTranscription = {
  text: string;
  duration?: number;
  usage?: { seconds?: number };
};

// OpenRouter takes the audio as base64 JSON, not the multipart upload that
// the SDK's audio.transcriptions.create sends.
export const transcribeWithOpenRouter = (
  client: OpenAI,
  {
    audio,
    filename,
    model = OPENROUTER_TRANSCRIPTION_MODEL,
    ...options
  }: {
    audio: Buffer;
    filename: string;
    model?: string;
    language?: string;
    prompt?: string;
  },
): Promise<OpenRouterTranscription> => {
  const extension = extname(filename).slice(1).toLowerCase();

  return client.post<unknown, OpenRouterTranscription>(
    '/audio/transcriptions',
    {
      body: {
        model,
        input_audio: {
          data: audio.toString('base64'),
          format: AUDIO_FORMAT_ALIASES[extension] ?? extension,
        },
        ...options,
      },
    },
  );
};
