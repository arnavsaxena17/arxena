// The key a query is counted under. It has to be the query's MEANING, not its
// text: a model regenerating a JSON body reorders keys and reindents it, and
// telling it a query it just ran is new would inflate the collected count.
export const canonicalizeQuery = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value
      .map(canonicalizeQuery)
      .sort((left, right) =>
        JSON.stringify(left).localeCompare(JSON.stringify(right)),
      );
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [
          key,
          canonicalizeQuery((value as Record<string, unknown>)[key]),
        ]),
    );
  }

  return value;
};

export const fingerprintQuery = (sourceId: string, raw: string): string => {
  try {
    return `${sourceId}|${JSON.stringify(canonicalizeQuery(JSON.parse(raw)))}`;
  } catch {
    return `${sourceId}|${raw.replace(/\s+/g, ' ').trim()}`;
  }
};
