import { useMemo } from 'react';
import { isDefined } from 'twenty-shared/utils';
import { IconChevronDown, IconChevronUp } from 'twenty-ui/icon';
import { IconButton } from 'twenty-ui/input';

import { projectsState } from '@/candidate-table/states/states';
import { getAdjacentProjectId } from '@/outreach-home/utils/get-adjacent-project-id.util';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';

type OutreachProjectNavigationButtonsProps = {
  projectId: string | null;
  onNavigate: (projectId: string) => void;
};

export const OutreachProjectNavigationButtons = ({
  projectId,
  onNavigate,
}: OutreachProjectNavigationButtonsProps) => {
  const projects = useAtomStateValue(projectsState);

  // Same list and order as the Projects section of the sidebar
  const projectIds = useMemo(
    () =>
      projects
        .filter((project) => project.isActive)
        .map((project) => project.id),
    [projects],
  );

  const previousProjectId = getAdjacentProjectId({
    projectIds,
    currentProjectId: projectId,
    direction: 'previous',
  });
  const nextProjectId = getAdjacentProjectId({
    projectIds,
    currentProjectId: projectId,
    direction: 'next',
  });

  return (
    <>
      <IconButton
        Icon={IconChevronUp}
        variant="secondary"
        size="small"
        ariaLabel="Previous project"
        disabled={!isDefined(previousProjectId)}
        onClick={() =>
          isDefined(previousProjectId) && onNavigate(previousProjectId)
        }
      />
      <IconButton
        Icon={IconChevronDown}
        variant="secondary"
        size="small"
        ariaLabel="Next project"
        disabled={!isDefined(nextProjectId)}
        onClick={() => isDefined(nextProjectId) && onNavigate(nextProjectId)}
      />
    </>
  );
};
