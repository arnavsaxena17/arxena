import { isDefined } from 'twenty-shared/utils';

type GetAdjacentProjectIdArgs = {
  projectIds: string[];
  currentProjectId: string | null;
  direction: 'previous' | 'next';
};

// Wraps around at both ends, like the record page arrows. A current project
// that is not in the list (inactive) steps to the first or last one.
export const getAdjacentProjectId = ({
  projectIds,
  currentProjectId,
  direction,
}: GetAdjacentProjectIdArgs): string | null => {
  const currentIndex = isDefined(currentProjectId)
    ? projectIds.indexOf(currentProjectId)
    : -1;

  const adjacentProjectId =
    direction === 'next'
      ? (projectIds[currentIndex + 1] ?? projectIds[0])
      : (projectIds[currentIndex - 1] ?? projectIds[projectIds.length - 1]);

  return isDefined(adjacentProjectId) && adjacentProjectId !== currentProjectId
    ? adjacentProjectId
    : null;
};
