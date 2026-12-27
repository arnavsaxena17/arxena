import {
  AVAILABLE_MODELS,
  DEFAULT_FILTER_MODEL,
  WEB_SEARCH_FILTER_MODEL,
} from '@/arx-ai-filtering/right-side/constants';

const DECISION_MODELS = ['decisions', 'jev', 'typesafe-ai/jev'];

// Saved filters can hold model names that are no longer offered. Shows the
// model the server runs for them, so the select is never blank or wrong.
export const toFilterModelValue = (savedModel: string): string => {
  if (DECISION_MODELS.includes(savedModel)) {
    return 'decisions';
  }

  if (/search|web/i.test(savedModel)) {
    return WEB_SEARCH_FILTER_MODEL;
  }

  const model = savedModel.replace(/^openrouter\//, '');

  return model.includes('/') ? model : DEFAULT_FILTER_MODEL;
};

// Adds a saved OpenRouter id that is not in the list, such as one set by the
// agent, as its own option
export const getFilterModelOptions = (savedModel: string) => {
  const value = toFilterModelValue(savedModel);

  return AVAILABLE_MODELS.some((model) => model.value === value)
    ? AVAILABLE_MODELS
    : [...AVAILABLE_MODELS, { label: value, value }];
};
