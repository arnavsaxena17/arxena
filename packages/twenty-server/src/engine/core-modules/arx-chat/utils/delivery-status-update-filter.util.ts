// Meta's status webhooks can arrive out of order and run side by side, so the
// update itself must refuse to move a message backwards
const STATUSES_NOT_REPLACED_BY: Record<string, string[]> = {
  sent: ['sent', 'delivered', 'read', 'failed'],
  delivered: ['delivered', 'read'],
  failed: ['delivered', 'read'],
};

export const buildDeliveryStatusUpdateFilter = (
  messageId: string,
  status: string,
) => ({
  and: [
    { id: { eq: messageId } },
    {
      or: [
        { whatsappDeliveryStatus: { is: 'NULL' } },
        {
          not: {
            whatsappDeliveryStatus: {
              in: STATUSES_NOT_REPLACED_BY[status] ?? ['read'],
            },
          },
        },
      ],
    },
  ],
});
