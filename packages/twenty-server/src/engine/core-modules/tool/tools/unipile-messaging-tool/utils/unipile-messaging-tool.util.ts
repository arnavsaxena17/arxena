import { isNonEmptyString } from '@sniptt/guards';
import { isAxiosError } from 'axios';
import { parsePhone, toWhatsappJid } from 'twenty-shared/utils';

import { LinkedinUnipileMessagingService } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile/linkedin-unipile-messaging.service';
import { WhatsappUnipileMessagingService } from 'src/engine/core-modules/arx-chat/services/whatsapp-unipile/whatsapp-unipile-messaging.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

// Low-level Unipile send methods only need env credentials; CRM deps are unused.
const unusedWorkspaceQueryService = null as unknown as WorkspaceQueryService;
const unusedStaticGraphQLService = null as unknown as StaticGraphQLService;

export const createLinkedinUnipileMessagingServiceForTools = () =>
  new LinkedinUnipileMessagingService(
    unusedWorkspaceQueryService,
    unusedStaticGraphQLService,
  );

export const createWhatsappUnipileMessagingServiceForTools = () =>
  new WhatsappUnipileMessagingService(
    unusedWorkspaceQueryService,
    unusedStaticGraphQLService,
  );

export const LINKEDIN_CONNECTION_REQUEST_MAX_MESSAGE_LENGTH = 300;

export const truncateLinkedinConnectionRequestMessage = (
  message: string,
): string => {
  if (message.length <= LINKEDIN_CONNECTION_REQUEST_MAX_MESSAGE_LENGTH) {
    return message;
  }

  return message.slice(0, LINKEDIN_CONNECTION_REQUEST_MAX_MESSAGE_LENGTH);
};

export const buildWhatsappAttendeeIdFromPhone = (
  phone: string,
): string | null => {
  const e164 = parsePhone(phone);

  return e164 ? toWhatsappJid(e164) : null;
};

const formatUnipileApiErrorBody = (data: unknown): string | undefined => {
  if (isNonEmptyString(data)) {
    return data.trim();
  }

  if (typeof data !== 'object' || data === null) {
    return undefined;
  }

  const body = data as Record<string, unknown>;
  const title = isNonEmptyString(body.title) ? body.title.trim() : undefined;
  const detail = isNonEmptyString(body.detail) ? body.detail.trim() : undefined;
  const message = isNonEmptyString(body.message)
    ? body.message.trim()
    : undefined;
  const type = isNonEmptyString(body.type) ? body.type.trim() : undefined;

  const parts: string[] = [];

  if (title) {
    parts.push(title);
  }

  if (detail && detail !== title) {
    parts.push(detail);
  }

  if (message && message !== title && message !== detail) {
    parts.push(message);
  }

  const summary = parts.join('. ');

  if (summary && type) {
    return `${summary} (${type})`;
  }

  return summary || type;
};

export const getUnipileToolErrorMessage = (error: unknown): string => {
  if (isAxiosError(error)) {
    const fromBody = formatUnipileApiErrorBody(error.response?.data);

    if (fromBody) {
      return fromBody;
    }
  }

  if (error instanceof Error && isNonEmptyString(error.message)) {
    return error.message;
  }

  return 'Unipile messaging request failed';
};

// Unipile rejects a duplicate invite with a 422 whose `type` is one of these.
// The recipient already has a pending invitation (or is already connected), so
// retrying is pointless and the caller should treat it as a benign no-op
// instead of failing the workflow run.
const UNIPILE_ALREADY_INVITED_ERROR_TYPES = new Set([
  'errors/already_invited_recently',
  'errors/already_connected',
]);

export const getUnipileErrorType = (error: unknown): string | undefined => {
  if (!isAxiosError(error)) {
    return undefined;
  }

  const data = error.response?.data;

  if (typeof data !== 'object' || data === null) {
    return undefined;
  }

  const type = (data as Record<string, unknown>).type;

  return isNonEmptyString(type) ? type.trim() : undefined;
};

export const isUnipileAlreadyInvitedError = (error: unknown): boolean => {
  const type = getUnipileErrorType(error);

  return (
    isNonEmptyString(type) && UNIPILE_ALREADY_INVITED_ERROR_TYPES.has(type)
  );
};
