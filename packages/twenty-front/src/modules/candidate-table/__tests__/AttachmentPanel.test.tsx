import { render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import mammoth from 'mammoth';
import { TextDecoder } from 'node:util';

import AttachmentPanel from '@/candidate-table/AttachmentPanel';

const mockFindManyAttachments = jest.fn();

jest.mock('axios');
jest.mock('mammoth', () => ({
  __esModule: true,
  default: { convertToHtml: jest.fn() },
}));
jest.mock('@/candidate-search/hooks/useFindManyAttachments', () => ({
  useFindManyAttachments: () => ({
    findManyAttachments: mockFindManyAttachments,
  }),
}));
jest.mock('@/candidate-table/UploadCV', () => ({ UploadCV: () => null }));
jest.mock('@/candidate-table/AttachmentPdfViewer', () => ({
  AttachmentPdfViewer: () => <div>PDF viewer</div>,
}));

const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const openCv = (name: string, contentType: string, bytes: number[]) => {
  mockFindManyAttachments.mockResolvedValue([
    { id: '1', name, file: [{ url: 'http://localhost/file/1?token=t' }] },
  ]);
  jest.mocked(axios.get).mockResolvedValue({
    data: new Uint8Array(bytes).buffer,
    headers: { 'content-type': contentType },
  });

  render(
    <AttachmentPanel
      isOpen
      onClose={jest.fn()}
      candidateId="candidate"
      candidateName="Jane Doe"
    />,
  );
};

const ZIP_BYTES = [0x50, 0x4b, 0x03, 0x04];
const OLE_BYTES = [0xd0, 0xcf, 0x11, 0xe0];
const PDF_BYTES = [0x25, 0x50, 0x44, 0x46, 0x2d];

describe('AttachmentPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // jsdom has no TextDecoder
    Object.assign(globalThis, { TextDecoder });
    URL.createObjectURL = jest.fn(() => 'blob:cv');
    URL.revokeObjectURL = jest.fn();
    jest
      .mocked(mammoth.convertToHtml)
      .mockResolvedValue({ value: '<p>Docx resume</p>', messages: [] });
    jest.mocked(axios.post).mockResolvedValue({ data: { text: 'Doc resume' } });
  });

  it.each([
    ['cv.docx', DOCX_MIME_TYPE],
    ['cv.docx', 'application/octet-stream'],
    ['cv.doc', 'application/msword'],
  ])(
    'should convert Word zip bytes when %s is served as %s',
    async (name, contentType) => {
      openCv(name, contentType, ZIP_BYTES);

      expect(await screen.findByText('Docx resume')).toBeInTheDocument();
      expect(axios.post).not.toHaveBeenCalled();
    },
  );

  it('should show the text read by the server when the file is an old .doc', async () => {
    openCv('cv.doc', 'application/x-cfb', OLE_BYTES);

    expect(await screen.findByText('Doc resume')).toBeInTheDocument();
    expect(mammoth.convertToHtml).not.toHaveBeenCalled();
  });

  it.each(['cv.pdf', 'cv.doc'])(
    'should open the PDF viewer when %s holds PDF bytes',
    async (name) => {
      openCv(name, 'application/octet-stream', PDF_BYTES);

      expect(await screen.findByText('PDF viewer')).toBeInTheDocument();
    },
  );

  it('should offer a download when the .doc cannot be read', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.mocked(axios.post).mockRejectedValue(new Error('422'));
    openCv('cv.doc', 'application/x-cfb', OLE_BYTES);

    await waitFor(() =>
      expect(
        screen.getByRole('link', { name: 'Download cv.doc' }),
      ).toHaveAttribute('href', 'blob:cv'),
    );
  });
});
