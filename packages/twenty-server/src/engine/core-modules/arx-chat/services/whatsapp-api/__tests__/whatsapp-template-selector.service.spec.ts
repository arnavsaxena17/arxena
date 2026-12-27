import { WhatsappTemplateSelectorService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template-selector.service';
import { DEFAULT_REENGAGEMENT_TEMPLATE } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template.registry';
import { buildPassthroughMeteredLlm } from 'src/engine/core-modules/metered-llm/__tests__/passthrough-metered-llm';

const buildService = (invoke: jest.Mock) =>
  new WhatsappTemplateSelectorService(buildPassthroughMeteredLlm(invoke));

describe('WhatsappTemplateSelectorService', () => {
  it('should return the only approved candidate without calling the LLM', async () => {
    const invoke = jest.fn();
    const service = buildService(invoke);

    const result = await service.select({
      workspaceId: 'workspace-1',
      purpose: 'reengagement',
      approvedTemplateNames: ['application03_any_source_passive_chat_any'],
    });

    expect(result.templateName).toBe(
      'application03_any_source_passive_chat_any',
    );
    expect(result.usedFallback).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('should never offer a template Meta has not approved', async () => {
    const invoke = jest.fn();
    const service = buildService(invoke);

    const candidates = service.resolveCandidates('reengagement', [
      'application03_any_source_passive_chat_any',
    ]);

    expect(candidates.map((entry) => entry.name)).toEqual([
      'application03_any_source_passive_chat_any',
    ]);
  });

  it('should use the LLM choice when it names an approved template', async () => {
    const invoke = jest.fn().mockResolvedValue({
      content: JSON.stringify({
        templateName: 'application_any_source_passive_chat_any_company',
        confidence: 'high',
        rationale: 'The role is with a named client company.',
      }),
    });
    const service = buildService(invoke);

    const result = await service.select({
      workspaceId: 'workspace-1',
      purpose: 'reengagement',
      approvedTemplateNames: [
        'application03_any_source_passive_chat_any',
        'application_any_source_passive_chat_any_company',
      ],
    });

    expect(result.templateName).toBe(
      'application_any_source_passive_chat_any_company',
    );
    expect(result.confidence).toBe('high');
    expect(result.usedFallback).toBe(false);
  });

  it('should fall back when the LLM names a template that was not offered', async () => {
    const invoke = jest.fn().mockResolvedValue({
      content: JSON.stringify({
        templateName: 'made_up_template',
        confidence: 'high',
        rationale: 'invented',
      }),
    });
    const service = buildService(invoke);

    const result = await service.select({
      workspaceId: 'workspace-1',
      purpose: 'reengagement',
      approvedTemplateNames: [
        'application03_any_source_passive_chat_any',
        'application_any_source_passive_chat_any_company',
      ],
    });

    expect(result.templateName).toBe(DEFAULT_REENGAGEMENT_TEMPLATE);
    expect(result.usedFallback).toBe(true);
    expect(result.confidence).toBe('low');
  });

  it('should fall back when the LLM throws, so recovery never depends on it', async () => {
    const invoke = jest.fn().mockRejectedValue(new Error('model unavailable'));
    const service = buildService(invoke);

    const result = await service.select({
      workspaceId: 'workspace-1',
      purpose: 'reengagement',
      approvedTemplateNames: [
        'application03_any_source_passive_chat_any',
        'application_any_source_passive_chat_any_company',
      ],
    });

    expect(result.templateName).toBe(DEFAULT_REENGAGEMENT_TEMPLATE);
    expect(result.usedFallback).toBe(true);
  });

  it('should fall back when the LLM returns unparseable content', async () => {
    const invoke = jest.fn().mockResolvedValue({ content: 'not json' });
    const service = buildService(invoke);

    const result = await service.select({
      workspaceId: 'workspace-1',
      purpose: 'reengagement',
      approvedTemplateNames: [
        'application03_any_source_passive_chat_any',
        'application_any_source_passive_chat_any_company',
      ],
    });

    expect(result.usedFallback).toBe(true);
  });

  it('should not filter when Meta could not be read, so recovery still runs', () => {
    const service = buildService(jest.fn());

    const candidates = service.resolveCandidates('reengagement', []);

    expect(candidates.length).toBeGreaterThan(0);
  });
});
