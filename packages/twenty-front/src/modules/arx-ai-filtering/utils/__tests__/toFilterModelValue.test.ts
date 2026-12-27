import {
  getFilterModelOptions,
  toFilterModelValue,
} from '@/arx-ai-filtering/utils/toFilterModelValue';

describe('toFilterModelValue', () => {
  it.each([
    ['typesafe-ai/jev', 'decisions'],
    ['gpt6luna', 'deepseek/deepseek-v4.1-flash-1214'],
    ['an-old-search-model', 'deepseekwebsearch'],
    ['openrouter/openai/gpt-6-luna', 'openai/gpt-6-luna'],
    ['anthropic/claude-sonnet-5', 'anthropic/claude-sonnet-5'],
  ])('should show %s as %s', (savedModel, expected) => {
    expect(toFilterModelValue(savedModel)).toBe(expected);
  });

  it('should offer a saved model that is not in the list', () => {
    expect(getFilterModelOptions('vendor/custom')).toContainEqual({
      label: 'vendor/custom',
      value: 'vendor/custom',
    });
  });
});
