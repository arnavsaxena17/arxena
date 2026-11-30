import {
  DECISION_MODEL_ID,
  DEFAULT_DECISION_WIRE_MODEL,
} from 'src/engine/metadata-modules/ai/ai-decisions/constants/decisions.const';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

const buildService = (config: Record<string, string | undefined>) =>
  new DecisionsService({ get: (key: string) => config[key] } as never);

describe('DecisionsService', () => {
  describe('resolveWireModel', () => {
    it('resolves the pseudo id to the configured model', () => {
      const service = buildService({ DECISIONS_MODEL: 'liquid/d1.2' });

      expect(service.resolveWireModel(DECISION_MODEL_ID)).toBe('liquid/d1.2');
    });

    it('falls back to the default wire model when nothing is configured', () => {
      const service = buildService({});

      expect(service.resolveWireModel(DECISION_MODEL_ID)).toBe(
        DEFAULT_DECISION_WIRE_MODEL,
      );
      expect(service.resolveWireModel(undefined)).toBe(
        DEFAULT_DECISION_WIRE_MODEL,
      );
    });

    it('passes an explicit slug through untouched', () => {
      const service = buildService({ DECISIONS_MODEL: 'liquid/d1.2' });

      expect(service.resolveWireModel('cloudflare/clef-flash')).toBe(
        'cloudflare/clef-flash',
      );
    });
  });

  describe('isConfigured', () => {
    it('is false without an OpenRouter key', () => {
      expect(buildService({}).isConfigured()).toBe(false);
      expect(buildService({ OPENROUTER_API_KEY: '   ' }).isConfigured()).toBe(
        false,
      );
    });

    it('is true with an OpenRouter key', () => {
      expect(
        buildService({ OPENROUTER_API_KEY: 'sk-or-test' }).isConfigured(),
      ).toBe(true);
    });
  });

  describe('evaluate', () => {
    afterEach(() => jest.restoreAllMocks());

    it('sends the configured model and maps noul answers to booleans', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({
          model: 'liquid/d1.2',
          answers: { isFit: { type: 'noul', noul: 0.82 } },
          usage: { input_tokens: 10, output_tokens: 2, cost: 0.0001 },
        }),
      } as never);
      const service = buildService({
        OPENROUTER_API_KEY: 'sk-or-test',
        DECISIONS_MODEL: 'liquid/d1.2',
      });

      const result = await service.evaluate({
        state: 'A candidate',
        questions: { isFit: { type: 'boolean', instructions: 'Is a fit?' } },
      });

      const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));

      expect(body.model).toBe('liquid/d1.2');
      expect(body.questions.isFit.type).toBe('noul');
      expect(result.answers).toEqual({
        isFit: { type: 'boolean', probability: 0.82 },
      });
      expect(result.usage).toEqual({
        inputTokens: 10,
        outputTokens: 2,
        costUsd: 0.0001,
      });
    });

    it('throws when the API key is missing', async () => {
      const service = buildService({});

      await expect(
        service.evaluate({
          state: 'x',
          questions: { q: { type: 'boolean', instructions: 'y' } },
        }),
      ).rejects.toThrow(/OPENROUTER_API_KEY/);
    });

    it('throws on a non-2xx response', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: false,
        status: 500,
        text: async () => 'boom',
      } as never);
      const service = buildService({ OPENROUTER_API_KEY: 'sk-or-test' });

      await expect(
        service.evaluate({
          state: 'x',
          questions: { q: { type: 'boolean', instructions: 'y' } },
        }),
      ).rejects.toThrow(/status 500/);
    });
  });
});
