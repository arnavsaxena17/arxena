import { buildDeliveryStatusUpdateFilter } from 'src/engine/core-modules/arx-chat/utils/delivery-status-update-filter.util';

const canReplace = (current: string, next: string) => {
  const conditions = buildDeliveryStatusUpdateFilter('message-1', next).and[1]
    .or?.[1] as { not: { whatsappDeliveryStatus: { in: string[] } } };

  return !conditions.not.whatsappDeliveryStatus.in.includes(current);
};

describe('buildDeliveryStatusUpdateFilter', () => {
  it.each([
    ['created', 'sent', true],
    ['sent', 'delivered', true],
    ['delivered', 'read', true],
    ['sent', 'failed', true],
    ['delivered', 'sent', false],
    ['read', 'delivered', false],
    ['failed', 'sent', false],
    ['delivered', 'failed', false],
  ])('should let %s become %s: %s', (current, next, expected) => {
    expect(canReplace(current, next)).toBe(expected);
  });
});
