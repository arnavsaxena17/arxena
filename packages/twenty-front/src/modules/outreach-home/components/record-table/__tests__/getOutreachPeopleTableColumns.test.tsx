import { render, screen } from '@testing-library/react';

import { getOutreachPeopleTableColumns } from '@/outreach-home/components/record-table/getOutreachPeopleTableColumns';
import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';

jest.mock('@lingui/core/macro', () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values),
}));

const botChat: OutreachPersonRow = {
  id: '1',
  name: 'Asha Rao',
  title: '',
  companyId: '',
  companyName: '',
  linkedinUrl: '',
  warmPath: '—',
  stage: 'WHATSAPP_SENT',
  isInOutreachSequence: false,
  candConversationStatus: 'TALKING',
  email: '',
};

const columns = getOutreachPeopleTableColumns({
  companiesByTabId: {},
  onOpenPerson: jest.fn(),
});
const column = (id: string) => columns.find((item) => item.id === id)!;

describe('getOutreachPeopleTableColumns', () => {
  it('should show a bot chat as a chat status, not an outreach stage', () => {
    expect(column('candConversationStatus').sortValue?.(botChat)).toBe(
      'Talking',
    );
    expect(column('stage').sortValue?.(botChat)).toBe('');
  });

  it('should mark a started chat next to the name', () => {
    const { rerender } = render(<>{column('name').render(botChat)}</>);

    expect(screen.getByRole('img', { name: /Talking/ })).toBeInTheDocument();

    rerender(
      <>
        {column('name').render({
          ...botChat,
          candConversationStatus: 'NOT_CONTACTED',
        })}
      </>,
    );

    expect(screen.queryByRole('img', { name: /Chat/ })).toBeNull();
  });
});
