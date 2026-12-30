import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps, useState } from 'react';

import { OutreachRecordTable } from '@/outreach-home/components/record-table/OutreachRecordTable';
import { type OutreachColumnFilter } from '@/outreach-home/utils/outreachColumnFilter';

type Row = { id: string; name: string; company: string };

const rows: Row[] = [
  { id: '1', name: 'Ada', company: 'Modern Insulators' },
  { id: '2', name: 'Ben', company: 'Hindware' },
  { id: '3', name: 'Cy', company: 'Aditya Insulators' },
  { id: '4', name: 'Di', company: '' },
];

const columns = [
  {
    id: 'name',
    label: 'Name',
    width: 200,
    sortValue: (row: Row) => row.name,
    render: (row: Row) => <span data-testid="name">{row.name}</span>,
  },
  {
    id: 'company',
    label: 'Company',
    width: 200,
    sortValue: (row: Row) => row.company,
    render: () => null,
  },
];

const TestTable = () => {
  const [columnFilters, setColumnFilters] = useState<OutreachColumnFilter[]>(
    [],
  );

  return (
    <OutreachRecordTable
      rows={rows}
      columns={columns}
      getRowId={(row) => row.id}
      selectedRowIds={[]}
      onSelectedRowIdsChange={() => undefined}
      columnFilters={columnFilters}
      onColumnFiltersChange={setColumnFilters}
    />
  );
};

const getNames = () =>
  screen.queryAllByTestId('name').map((element) => element.textContent);

const openCompanyMenu = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Filter Company' }));

  return within(screen.getByRole('dialog'));
};

describe('OutreachRecordTable column menu', () => {
  it('should filter to the search results when Enter is pressed', async () => {
    render(<TestTable />);
    const menu = await openCompanyMenu();

    await userEvent.type(
      menu.getByRole('textbox', { name: 'Search values' }),
      'insulator{Enter}',
    );

    expect(getNames()).toEqual(['Ada', 'Cy']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('should keep the current selection when adding search results to it', async () => {
    render(<TestTable />);
    let menu = await openCompanyMenu();

    await userEvent.type(menu.getByRole('textbox'), 'hindware{Enter}');
    expect(getNames()).toEqual(['Ben']);

    menu = await openCompanyMenu();
    await userEvent.type(menu.getByRole('textbox'), 'modern');
    await userEvent.click(
      menu.getByLabelText('Add current selection to filter'),
    );
    await userEvent.click(menu.getByRole('button', { name: 'OK' }));

    expect(getNames()).toEqual(['Ada', 'Ben']);
  });

  it('should not change the table until OK, and never allow an empty result', async () => {
    render(<TestTable />);
    const menu = await openCompanyMenu();

    await userEvent.click(menu.getByLabelText(/Select all/));

    expect(menu.getByRole('button', { name: 'OK' })).toBeDisabled();
    expect(getNames()).toHaveLength(4);

    await userEvent.click(menu.getByLabelText(/Blanks/));
    await userEvent.click(menu.getByRole('button', { name: 'OK' }));

    expect(getNames()).toEqual(['Di']);
  });

  it('should apply and clear a text condition', async () => {
    render(<TestTable />);
    let menu = await openCompanyMenu();

    await userEvent.click(menu.getByRole('button', { name: 'Text filters' }));
    await userEvent.selectOptions(
      menu.getByRole('combobox', { name: 'First condition' }),
      'Begins with',
    );
    await userEvent.type(
      menu.getByRole('textbox', { name: 'First value' }),
      'aditya{Enter}',
    );
    expect(getNames()).toEqual(['Cy']);

    menu = await openCompanyMenu();
    await userEvent.click(menu.getByText('Clear filter from "Company"'));
    expect(getNames()).toHaveLength(4);
  });

  it('should sort from the menu with blanks last', async () => {
    render(<TestTable />);
    const menu = await openCompanyMenu();

    await userEvent.click(menu.getByText('Sort Z to A'));

    expect(getNames()).toEqual(['Ada', 'Ben', 'Cy', 'Di']);
  });
});

describe('OutreachRecordTable default sort', () => {
  const defaultSort = { columnId: 'score', direction: 'desc' } as const;
  const scoreByRowId: Record<string, number> = { '1': 9, '2': 100, '4': 88 };
  const scoreColumn = {
    id: 'score',
    label: 'Score',
    width: 100,
    sortValue: (row: Row) => scoreByRowId[row.id] ?? null,
    render: () => null,
  };

  const renderTable = ({
    columns: tableColumns = columns,
    externalSort,
  }: Partial<ComponentProps<typeof OutreachRecordTable<Row>>>) => (
    <OutreachRecordTable
      rows={rows}
      columns={tableColumns}
      getRowId={(row) => row.id}
      selectedRowIds={[]}
      onSelectedRowIdsChange={() => undefined}
      defaultSort={defaultSort}
      externalSort={externalSort}
    />
  );

  it('should sort by the default once its column is available', () => {
    const { rerender } = render(renderTable({}));
    expect(getNames()).toEqual(['Ada', 'Ben', 'Cy', 'Di']);

    rerender(renderTable({ columns: [...columns, scoreColumn] }));
    expect(getNames()).toEqual(['Ben', 'Di', 'Ada', 'Cy']);
  });

  it('should prefer an external sort and return to the default when it clears', () => {
    const withScore = [...columns, scoreColumn];
    const { rerender } = render(
      renderTable({
        columns: withScore,
        externalSort: { columnId: 'name', direction: 'desc', key: 'a' },
      }),
    );
    expect(getNames()).toEqual(['Di', 'Cy', 'Ben', 'Ada']);

    rerender(
      renderTable({
        columns: withScore,
        externalSort: { columnId: '', direction: 'asc', key: 'b' },
      }),
    );
    expect(getNames()).toEqual(['Ben', 'Di', 'Ada', 'Cy']);
  });
});
