import { act, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { AppPath } from 'twenty-shared/types';

import { OutreachProjectActionsDropdown } from '@/outreach-home/components/OutreachProjectActionsDropdown';

const mockDeleteProject = jest.fn();
const mockNavigateApp = jest.fn();

jest.mock('@/candidate-table/hooks/useDeleteProject', () => ({
  useDeleteProject: () => ({
    deleteProject: mockDeleteProject,
    isDeleting: false,
  }),
}));
jest.mock('@/ui/layout/dropdown/components/Dropdown', () => ({
  Dropdown: ({ dropdownComponents }: { dropdownComponents: ReactNode }) =>
    dropdownComponents,
}));
jest.mock('@/ui/layout/dropdown/components/DropdownContent', () => ({
  DropdownContent: ({ children }: { children: ReactNode }) => children,
}));
jest.mock(
  '@/ui/layout/dropdown/components/DropdownMenuItemsContainer',
  () => ({
    DropdownMenuItemsContainer: ({ children }: { children: ReactNode }) =>
      children,
  }),
);
jest.mock('~/hooks/useNavigateApp', () => ({
  useNavigateApp: () => mockNavigateApp,
}));
jest.mock('@/ui/layout/modal/components/ConfirmationModal', () => ({
  ConfirmationModal: ({
    confirmButtonText,
    onConfirmClick,
  }: {
    confirmButtonText: string;
    onConfirmClick: () => void;
  }): ReactNode => (
    <button onClick={onConfirmClick}>{confirmButtonText}</button>
  ),
}));

const confirmDelete = async (buttonText: string) => {
  const onDeleted = jest.fn();

  render(
    <OutreachProjectActionsDropdown
      projectId="project-id"
      projectName="Project for Testing"
      onDeleted={onDeleted}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: buttonText }));
  });

  return onDeleted;
};

describe('OutreachProjectActionsDropdown', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['Delete Project', false],
    ['Delete Project with Candidates', true],
  ])(
    'should delete and leave the project when "%s" is confirmed',
    async (buttonText, deleteCandidates) => {
      mockDeleteProject.mockResolvedValue(undefined);

      const onDeleted = await confirmDelete(buttonText);

      expect(mockDeleteProject).toHaveBeenCalledWith('project-id', {
        deleteCandidates,
      });
      expect(onDeleted).toHaveBeenCalledTimes(1);
    },
  );

  it('should open the project record when "Open project" is clicked', () => {
    render(
      <OutreachProjectActionsDropdown
        projectId="project-id"
        projectName="Project for Testing"
        onDeleted={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Open project'));

    expect(mockNavigateApp).toHaveBeenCalledWith(AppPath.RecordShowPage, {
      objectNameSingular: 'project',
      objectRecordId: 'project-id',
    });
  });

  it('should stay on the project when the delete fails', async () => {
    mockDeleteProject.mockRejectedValue(new Error('Failed'));

    const onDeleted = await confirmDelete('Delete Project');

    expect(onDeleted).not.toHaveBeenCalled();
  });
});
