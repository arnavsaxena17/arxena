import { FileFolder } from 'twenty-shared/types';

export const EMAIL_ATTACHMENT_FILE_FOLDERS = [
  FileFolder.Workflow,
  FileFolder.FilesField,
  FileFolder.EmailAttachment,
  // Files the agent generated or was sent in chat
  FileFolder.AgentChat,
];
