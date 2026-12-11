const MIN_PROJECT_KEY_LENGTH = 3;

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Whole-word, case-insensitive match on searchName or jobCode (A4.4)
export const findProjectsMentionedInText = <
  TProject extends {
    id: string;
    searchName: string | null;
    jobCode: string | null;
  },
>(
  projects: TProject[],
  text: string,
): TProject[] =>
  projects.filter((project) =>
    [project.searchName, project.jobCode].some((key) => {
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
