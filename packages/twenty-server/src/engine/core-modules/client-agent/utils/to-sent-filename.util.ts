import { extension } from 'mime-types';

// WhatsApp shows the name as is, and a phone needs the extension to open it
export const toSentFilename = (
  name: string | null | undefined,
  mimeType: string,
): string => {
  const base = name?.trim() || 'Document';
  const fileExtension = extension(mimeType);

  return !fileExtension || /\.[a-z0-9]{2,5}$/i.test(base)
    ? base
    : `${base}.${fileExtension}`;
};
