// Puts the values we sent into an approved template's {{1}}..{{n}}, which is
// the text the candidate reads
export const renderTemplateBody = (
  body: string,
  parameters: string[],
): string =>
  body.replace(
    /{{\s*(\d+)\s*}}/g,
    (placeholder, position) => parameters[Number(position) - 1] ?? placeholder,
  );
