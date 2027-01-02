import { type MessageNode } from 'twenty-shared/arx';

import {
  getDeliveryLabel,
  getUnsavedTemplateName,
  isBlockedByClosedWindow,
  splitMessageFile,
} from '@/candidate-table/utils/chatMessageDisplay';

const message = (fields: Partial<MessageNode>) =>
  ({ name: 'botMessage', message: 'Hi', ...fields }) as MessageNode;

const rejected = message({
  createdAt: '2027-01-02T06:00:00Z',
  whatsappDeliveryStatus: 'failed',
  deliveryFailureReason: 'reengagement_window_closed',
});

describe('chatMessageDisplay', () => {
  it('should separate a sent file from its caption', () => {
    expect(
      splitMessageFile('Sharing the JD\n[Attachment: Plant [v2].pdf]'),
    ).toEqual({ text: 'Sharing the JD', file: { name: 'Plant [v2].pdf' } });
    expect(splitMessageFile('Sharing the JD').file).toEqual({ name: null });
    expect(splitMessageFile('Shared the JD here').file).toBeNull();
  });

  it('should spot a template saved by name only', () => {
    expect(getUnsavedTemplateName('[Template: check_interest]')).toBe(
      'check_interest',
    );
    expect(getUnsavedTemplateName('Hi Asha, are you free?')).toBeNull();
  });

  it('should tell delivered from read', () => {
    expect(
      getDeliveryLabel(message({ whatsappDeliveryStatus: 'delivered' })),
    ).toBe('Delivered, not read yet');
    expect(getDeliveryLabel(message({ whatsappDeliveryStatus: 'read' }))).toBe(
      'Read',
    );
  });

  it('should warn about the closed window only while nothing came after it', () => {
    const later = { createdAt: '2027-01-02T06:01:00Z' };

    expect(isBlockedByClosedWindow([rejected])).toBe(true);
    expect(
      isBlockedByClosedWindow([
        rejected,
        message({ ...later, whatsappDeliveryStatus: 'delivered' }),
      ]),
    ).toBe(false);
    expect(
      isBlockedByClosedWindow([
        message({ ...later, name: 'candidateMessage' }),
        rejected,
      ]),
    ).toBe(false);
  });
});
