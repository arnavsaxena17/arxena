const MIN_PROJECT_KEY_LENGTH = 3;

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Whole-word, case-insensitive match on searchName or name (A4.4)
export const findProjectsMentionedInText = <
  TProject extends {
    id: string;
    name: string | null;
    searchName: string | null;
  },
>(
  projects: TProject[],
  text: string,
): TProject[] =>
  projects.filter((project) =>
    [project.searchName, project.name].some((key) => {
      const trimmed = key?.trim() ?? '';

      if (trimmed.length < MIN_PROJECT_KEY_LENGTH) {
        return false;
      }

      return new RegExp(
        `(^|[^\\p{L}\\p{N}])${escapeRegExp(trimmed)}($|[^\\p{L}\\p{N}])`,
        'iu',
      ).test(text);
    }),
  );
