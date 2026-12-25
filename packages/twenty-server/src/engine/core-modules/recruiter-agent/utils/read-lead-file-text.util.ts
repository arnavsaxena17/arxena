import { extractOutreachSenderCollateralText } from 'src/engine/core-modules/outreach-command/utils/extract-outreach-sender-collateral-text.util';

const MAX_FILE_TEXT_LENGTH = 6_000;

export const readLeadFileText = async ({
  buffer,
  filename,
}: {
  buffer: Buffer;
  filename: string;
}): Promise<string> => {
  const text = await extractOutreachSenderCollateralText({
    fileName: filename,
    fileBuffer: buffer,
  }).catch(() => '');

  return (
    text.slice(0, MAX_FILE_TEXT_LENGTH) ||
    `(${filename} could not be read as text)`
  );
};
