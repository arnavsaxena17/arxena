const CV_EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  'application/pdf': '.pdf',
  // A PDF saved from Illustrator
  'application/illustrator': '.pdf',
  'application/x-cfb': '.doc',
  // Word opens RTF saved as .doc, and the CV readers skip other extensions
  'application/rtf': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    '.docx',
};

// The MIME type must come from the file's bytes. A bare application/msword is
// only a guess from the name, so it is not a CV.
export const getCvFileExtension = (mimeType: string): string | undefined =>
  CV_EXTENSION_BY_MIME_TYPE[mimeType];
