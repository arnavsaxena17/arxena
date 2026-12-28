import { fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { ProjectCard } from '@/candidate-table/ProjectCard';

const mockDeleteProject = jest.fn().mockResolvedValue(undefined);

jest.mock('@/candidate-table/hooks/useDeleteProject', () => ({
  useDeleteProject: () => ({
    deleteProject: mockDeleteProject,
    isDeleting: false,
  }),
}));
jest.mock('@/candidate-table/hooks/useProjectStatusToggle', () => ({
  useProjectStatusToggle: () => ({ toggleJobStatus: jest.fn() }),
}));
jest.mock('@/object-metadata/hooks/useApolloCoreClient', () => ({
  useApolloCoreClient: () => undefined,
}));
jest.mock('@apollo/client/react', () => ({
  ...jest.requireActual('@apollo/client/react'),
  useMutation: () => [jest.fn()],
}));
jest.mock('@/ui/feedback/snack-bar-manager/hooks/useSnackBar', () => ({
  useSnackBar: () => ({ enqueueErrorSnackBar: jest.fn() }),
}));
jest.mock('@/ai/components/RecordLink', () => ({ RecordLink: () => null }));
jest.mock('@/ui/layout/dropdown/components/Dropdown', () => ({
  Dropdown: () => null,
}));
// Portalled like the real modal, so clicks still bubble through the React tree
jest.mock('@/ui/layout/modal/components/ConfirmationModal', () => ({
  ConfirmationModal: ({
    confirmButtonText,
    onConfirmClick,
  }: {
    confirmButtonText: string;
    onConfirmClick: () => void;
  }): ReactNode =>
    createPortal(
      <button onClick={onConfirmClick}>{confirmButtonText}</button>,
      document.body,
    ),
}));

const renderProjectCard = () =>
  render(
    <MemoryRouter initialEntries={['/projects']}>
      <Routes>
        <Route
          path="/projects"
          element={
            <ProjectCard
              id="project-id"
              name="Project for Testing"
              createdAt="2026-12-01T00:00:00.000Z"
              isActive
            />
          }
        />
        <Route path="/outreach-home" element={<div>Project page</div>} />
      </Routes>
    </MemoryRouter>,
  );

describe('ProjectCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDeleteProject.mockResolvedValue(undefined);
  });

  it.each([
    ['Delete Project', false],
    ['Delete Project with Candidates', true],
  ])(
    'should stay on the projects page when "%s" is confirmed',
    (buttonText, deleteCandidates) => {
      renderProjectCard();

      fireEvent.click(screen.getByText(buttonText));

      expect(mockDeleteProject).toHaveBeenCalledWith('project-id', {
        deleteCandidates,
      });
      expect(screen.queryByText('Project page')).not.toBeInTheDocument();
    },
  );

  it('should open the project when the card is clicked', () => {
    renderProjectCard();

    fireEvent.click(screen.getByText('Project for Testing'));

    expect(screen.getByText('Project page')).toBeInTheDocument();
  });
});
