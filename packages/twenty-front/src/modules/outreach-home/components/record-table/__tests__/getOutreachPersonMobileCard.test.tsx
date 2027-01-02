import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { getOutreachPersonMobileCard } from '@/outreach-home/components/record-table/getOutreachPersonMobileCard';
import { OutreachRecordCardList } from '@/outreach-home/components/record-table/OutreachRecordCardList';
import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';

jest.mock('@lingui/core/macro', () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values),
}));

const asha: OutreachPersonRow = {
  id: '1',
  name: 'Asha Rao',
  title: 'Plant Head',
  companyId: '',
  companyName: 'Acme Glass',
  linkedinUrl: '',
  warmPath: '—',
  stage: 'QUEUED',
  candConversationStatus: 'NEEDS_RECRUITER',
  contactPhone: '+91 98765-43210',
  email: '',
  locationName: 'Pune',
  chatNote: 'Interested, wants a call this evening.',
  lastMessage: {
    text: 'Please call after 6',
    isFromCandidate: true,
    at: new Date().toISOString(),
  },
  otherFields: {
    fitmentScore: 91,
    inferred_years_experience: 22,
    inferred_salary: 1825000,
    notice_period: '1 Months',
    experience: [
      { company: { name: 'Acme Glass' } },
      { company: { name: 'Beta Tiles' } },
      { company: null },
    ],
  },
};

const renderList = (rows: OutreachPersonRow[], onRowClick = jest.fn()) => {
  render(
    <OutreachRecordCardList
      rows={rows}
      getRowId={({ id }) => id}
      getCard={getOutreachPersonMobileCard}
      selectedRowIds={[]}
      onSelectedRowIdsChange={jest.fn()}
      onRowClick={onRowClick}
    />,
  );

  return onRowClick;
};

describe('getOutreachPersonMobileCard', () => {
  it('should show background, chat note and last message', () => {
    renderList([asha]);

    expect(screen.getByText('Needs Recruiter')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Fit 91 · 22 yrs · Salary 1,825,000 · Notice 1 Months · Pune',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Earlier: Beta Tiles')).toBeInTheDocument();
    expect(
      screen.getByText('Interested, wants a call this evening.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Please call after 6/)).toBeInTheDocument();
  });

  it('should dial from the call button without opening the person', async () => {
    const onRowClick = renderList([asha]);
    const callLink = screen.getByRole('link', { name: 'Call Asha Rao' });

    expect(callLink).toHaveAttribute('href', 'tel:+919876543210');
    await userEvent.click(callLink);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('should not mount every card of a long list', () => {
    renderList(
      Array.from({ length: 120 }, (_, index) => ({
        ...asha,
        id: String(index),
      })),
    );

    expect(screen.getAllByRole('link')).toHaveLength(50);
  });
});
