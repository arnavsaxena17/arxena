import { isPlainObject } from 'twenty-shared/utils';

const parseObject = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(text);

    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
};

// Models sometimes write a list or object argument as text, and then let the
// arguments after it run into that text:
//   {"options": "[{...}], \"question\": \"...\"}"}
// Reading the text as the rest of the object gives every argument back.
export const unnestStringifiedArguments = (input: string): string | null => {
  const args = parseObject(input);

  if (!args) {
    return null;
  }

  let hasChanged = false;
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(args)) {
    const text = typeof value === 'string' ? value.trim() : '';
    const prefix = `{${JSON.stringify(key)}:${text}`;
    const recovered = /^[[{]/.test(text)
      ? (parseObject(`${prefix}}`) ?? parseObject(prefix))
      : null;

    if (recovered) {
      hasChanged = true;
    }

    Object.assign(result, recovered ?? { [key]: value });
  }

  return hasChanged ? JSON.stringify(result) : null;
};
