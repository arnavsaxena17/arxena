import { getAdjacentProjectId } from '@/outreach-home/utils/get-adjacent-project-id.util';

const projectIds = ['first', 'second', 'third'];

describe('getAdjacentProjectId', () => {
  it.each([
    ['second', 'next', 'third'],
    ['second', 'previous', 'first'],
    ['third', 'next', 'first'],
    ['first', 'previous', 'third'],
    ['inactive', 'next', 'first'],
    ['inactive', 'previous', 'third'],
  ] as const)(
    'should go from %s to the %s project, %s',
    (currentProjectId, direction, expected) => {
      expect(
        getAdjacentProjectId({ projectIds, currentProjectId, direction }),
      ).toBe(expected);
    },
  );

  it('should return null when there is no other project', () => {
    expect(
      getAdjacentProjectId({
        projectIds: ['only'],
        currentProjectId: 'only',
        direction: 'next',
      }),
    ).toBeNull();
    expect(
      getAdjacentProjectId({
        projectIds: [],
        currentProjectId: null,
        direction: 'previous',
      }),
    ).toBeNull();
  });
});
