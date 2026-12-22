import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { MergeProjectPeopleTool } from 'src/engine/core-modules/sourcing/merge-projects/merge-project-people.tool';

const MAIN = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CONTEXT = { workspaceId: 'w', projectId: MAIN } as never;

const person = (
  id: string,
  name: string,
  otherFields: Record<string, unknown> = {},
): OutreachEphemeralPerson => ({
  id,
  name,
  title: 'Plant Head',
  companyId: '',
  companyName: 'Kiln Works',
  linkedinUrl: '',
  warmPath: '',
  stage: '',
  email: '',
  otherFields,
});

const setup = (
  tabs: Record<string, OutreachEphemeralPerson[]>,
  crm: Record<string, unknown[]> = {},
) => {
  const set = jest.fn();
  const tool = new MergeProjectPeopleTool(
    {
      get: jest.fn(async (_workspaceId: string, projectId: string) =>
        tabs[projectId] === undefined
          ? undefined
          : { people: tabs[projectId], projectId },
      ),
      set,
    } as never,
    {
      getAll: jest.fn(
        async ({ projectId }: { projectId: string }) => crm[projectId] ?? [],
      ),
    } as never,
  );

  return { tool, set };
};

describe('MergeProjectPeopleTool', () => {
  it('should add only new people, without the other project verdict', async () => {
    const { tool, set } = setup({
      [MAIN]: [person('a', 'Asha Verma', { fitmentOutcome: 'pass' })],
      [OTHER]: [
        person('x', 'Asha Verma', { fitmentOutcome: 'fail' }),
        person('b', 'Ravi Nair', {
          fitmentOutcome: 'pass',
          fitmentCriteria: 'old',
          sourcingRejectedBy: { by: 'judge' },
          phoneNumber: '1',
        }),
      ],
    });

    const result = await tool.execute(
      { action: 'copy', fromProjectIds: [OTHER] },
      CONTEXT,
    );

    expect(result.result).toEqual({
      newPeople: 1,
      sources: [{ projectId: OTHER, people: 2, alreadyHere: 1, new: 1 }],
    });

    const written: OutreachEphemeralPerson[] = set.mock.calls[0][2];

    expect(written.map((row) => row.name)).toEqual(['Asha Verma', 'Ravi Nair']);
    expect(written[0].otherFields).toEqual({ fitmentOutcome: 'pass' });
    expect(written[1].otherFields).toEqual({
      phoneNumber: '1',
      copiedFromProjectId: OTHER,
    });
  });

  it('should match a person on the saved key when the employer changed', async () => {
    const { tool, set } = setup({
      [MAIN]: [person('a', 'Asha Verma', { uniqueStringKey: 'k' })],
      [OTHER]: [
        {
          ...person('x', 'Asha V', { uniqueStringKey: 'k' }),
          companyName: 'Tiles Co',
        },
      ],
    });

    await tool.execute({ action: 'copy', fromProjectIds: [OTHER] }, CONTEXT);

    expect(set).not.toHaveBeenCalled();
  });

  it('should bring CRM people whose tab has expired', async () => {
    const { tool, set } = setup(
      { [MAIN]: [] },
      {
        [OTHER]: [
          { id: 'c1', source: 'crm', name: 'Ravi Nair', companyName: 'Kiln' },
        ],
      },
    );

    await tool.execute({ action: 'copy', fromProjectIds: [OTHER] }, CONTEXT);

    expect(set.mock.calls[0][2]).toEqual([
      expect.objectContaining({ id: 'copied-c1', name: 'Ravi Nair' }),
    ]);
  });

  it('should leave out a saved record that holds only a name', async () => {
    const { tool, set } = setup(
      { [MAIN]: [person('a', 'Ravi Nair')] },
      { [OTHER]: [{ id: 'c1', source: 'crm', name: 'Ravi Nair' }] },
    );

    await tool.execute({ action: 'copy', fromProjectIds: [OTHER] }, CONTEXT);

    expect(set).not.toHaveBeenCalled();
  });

  it('should change nothing on preview', async () => {
    const { tool, set } = setup({ [OTHER]: [person('b', 'Ravi Nair')] });

    const result = await tool.execute(
      { action: 'preview', fromProjectIds: [OTHER] },
      CONTEXT,
    );

    expect(result.result).toMatchObject({ newPeople: 1 });
    expect(set).not.toHaveBeenCalled();
  });
});
