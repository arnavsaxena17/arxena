import { AppPath } from 'twenty-shared/types';
import {
  IconArrowUpRight,
  IconDotsVertical,
  IconTrash,
  IconTrashX,
} from 'twenty-ui/icon';
import { LightIconButton } from 'twenty-ui/input';
import { MenuItem } from 'twenty-ui/navigation';

import { useDeleteProject } from '@/candidate-table/hooks/useDeleteProject';
import { Dropdown } from '@/ui/layout/dropdown/components/Dropdown';
import { DropdownContent } from '@/ui/layout/dropdown/components/DropdownContent';
import { DropdownMenuItemsContainer } from '@/ui/layout/dropdown/components/DropdownMenuItemsContainer';
import { useCloseDropdown } from '@/ui/layout/dropdown/hooks/useCloseDropdown';
import { ConfirmationModal } from '@/ui/layout/modal/components/ConfirmationModal';
import { useModal } from '@/ui/layout/modal/hooks/useModal';
import { useNavigateApp } from '~/hooks/useNavigateApp';

type OutreachProjectActionsDropdownProps = {
  projectId: string;
  projectName: string;
  onDeleted: () => void | Promise<void>;
};

export const OutreachProjectActionsDropdown = ({
  projectId,
  projectName,
  onDeleted,
}: OutreachProjectActionsDropdownProps) => {
  const dropdownId = `outreach-project-actions-${projectId}`;
  const deleteProjectModalId = `outreach-delete-project-modal-${projectId}`;
  const deleteProjectWithCandidatesModalId = `outreach-delete-project-with-candidates-modal-${projectId}`;

  const navigateApp = useNavigateApp();
  const { closeDropdown } = useCloseDropdown();
  const { openModal } = useModal();
  const { deleteProject, isDeleting } = useDeleteProject();

  const handleOpenProject = () => {
    closeDropdown(dropdownId);
    navigateApp(AppPath.RecordShowPage, {
      objectNameSingular: 'project',
      objectRecordId: projectId,
    });
  };

  const handleOpenModal = (modalId: string) => {
    closeDropdown(dropdownId);
    openModal(modalId);
  };

  const handleConfirmDelete = async (deleteCandidates: boolean) => {
    try {
      await deleteProject(projectId, { deleteCandidates });
    } catch {
      // useDeleteProject already shows the error; stay on the project
      return;
    }

    await onDeleted();
  };

  return (
    <>
      <Dropdown
        dropdownId={dropdownId}
        dropdownPlacement="bottom-end"
        clickableComponent={
          <LightIconButton
            Icon={IconDotsVertical}
            size="small"
            accent="tertiary"
            aria-label="Project actions"
            disabled={isDeleting}
          />
        }
        dropdownComponents={
          <DropdownContent widthInPixels={280}>
            <DropdownMenuItemsContainer>
              <MenuItem
                onClick={handleOpenProject}
                text="Open project"
                LeftIcon={IconArrowUpRight}
              />
              <MenuItem
                accent="danger"
                onClick={() => handleOpenModal(deleteProjectModalId)}
                text="Delete Project"
                LeftIcon={IconTrash}
              />
              <MenuItem
                accent="danger"
                onClick={() =>
                  handleOpenModal(deleteProjectWithCandidatesModalId)
                }
                text="Delete Project with Candidates"
                LeftIcon={IconTrashX}
              />
            </DropdownMenuItemsContainer>
          </DropdownContent>
        }
      />
      <ConfirmationModal
        modalInstanceId={deleteProjectModalId}
        title="Delete project"
        subtitle={`Delete "${projectName}" and its project dependencies (attachments, templates, etc.)? Candidates in this project will not be deleted.`}
        onConfirmClick={() => void handleConfirmDelete(false)}
        confirmButtonText="Delete Project"
        confirmButtonAccent="danger"
        loading={isDeleting}
      />
      <ConfirmationModal
        modalInstanceId={deleteProjectWithCandidatesModalId}
        title="Delete project with candidates"
        subtitle={`Delete "${projectName}", its dependencies, and soft-delete all candidates in this project? This cannot be easily undone.`}
        onConfirmClick={() => void handleConfirmDelete(true)}
        confirmButtonText="Delete Project with Candidates"
        confirmButtonAccent="danger"
        loading={isDeleting}
      />
    </>
  );
};
