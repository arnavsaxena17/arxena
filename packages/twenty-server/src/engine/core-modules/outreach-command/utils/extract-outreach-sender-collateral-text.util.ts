import { convert } from 'html-to-text';
import * as mammoth from 'mammoth';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import * as path from 'path';
import * as pdfParse from 'pdf-parse';

const SUPPORTED_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.txt',
  '.md',
  '.markdown',
]);

export const isOutreachSenderCollateralExtensionSupported = (
  fileName: string,
): boolean => {
  const extension = path.extname(fileName).toLowerCase();

  return SUPPORTED_EXTENSIONS.has(extension);
};

export const extractOutreachSenderCollateralText = async ({
  fileName,
  fileBuffer,
}: {
  fileName: string;
  fileBuffer: Buffer;
}): Promise<string> => {
  const extension = path.extname(fileName).toLowerCase();

  if (extension === '.pptx' || extension === '.ppt') {
    throw new Error(
      'PowerPoint extraction is not supported yet. Paste deck talking points as text instead.',
    );
  }

  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new Error(
      `Unsupported file type "${extension || '(none)'}". Use PDF, DOC, DOCX, TXT, or Markdown.`,
    );
  }

  if (extension === '.pdf') {
    const parsed = await pdfParse.default(fileBuffer);

    return (parsed.text ?? '').trim();
  }

  if (
    extension === '.docx' ||
    (extension === '.doc' &&
      fileBuffer.subarray(0, 4).equals(Buffer.from('504b0304', 'hex')))
  ) {
    const result = await mammoth.extractRawText({ buffer: fileBuffer });

    return (result.value ?? '').trim();
  }

  // Some saved .doc files are really web pages, such as CV previews
  if (
    extension === '.doc' &&
    /^\s*<[a-z!]/i.test(fileBuffer.subarray(0, 1024).toString('utf8'))
  ) {
    const text = convert(fileBuffer.toString('utf8'), {
      wordwrap: false,
      // Embedded images would come out as base64 text
      selectors: [{ selector: 'img', format: 'skip' }],
    }).trim();

    if (text.length === 0) {
      throw new Error('Could not extract text from the Word .doc file.');
    }

    return text;
  }

  if (extension === '.doc') {
    const directory = await mkdtemp(path.join(tmpdir(), 'word-text-'));
    const inputPath = path.join(directory, 'document.doc');

    try {
      await writeFile(inputPath, fileBuffer, { mode: 0o600 });
      const isMac = process.platform === 'darwin';
      const { stdout } = await promisify(execFile)(
        isMac ? '/usr/bin/textutil' : 'antiword',
        isMac
          ? ['-format', 'doc', '-convert', 'txt', '-stdout', inputPath]
          : ['-m', 'UTF-8.txt', '-w', '0', inputPath],
        {
          encoding: 'utf8',
          timeout: 10_000,
          maxBuffer: 1024 * 1024,
          cwd: directory,
          env: { PATH: process.env.PATH },
        },
      ).catch(() => ({ stdout: '' }));

      const text = stdout.trim();

      if (text.length === 0) {
        throw new Error('Could not extract text from the Word .doc file.');
      }

      return text;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  return fileBuffer.toString('utf8').trim();
};
