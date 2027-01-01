import { MessagingControls } from 'src/engine/core-modules/arx-chat/services/messaging-controls';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import {
  AttachmentProcessingService,
  canBeResumeFileName,
} from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { CandidateNode, ChatControlsObjType, Project } from 'twenty-shared';
const CV_FILE_NAME_PATTERN = /\.(pdf|docx?|rtf)$/i;

export class ToolCallsProcessing {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
  ) {}
  async shareJDtoCandidate(
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    console.log(
      'This is the person for which we are trying to send the JD:',
      candidate,
    );
    const candidateId = candidate?.id;

    console.log('Filtered candidate:', candidate);

    console.log(
      'This is the candidateID for which we are trying to send the JD:',
      candidateId,
    );
    const projectId = candidateJob?.id;

    console.log(
      'This is the projectId for which we are trying to send the JD:',
      projectId,
    );

    const jobAttachments =
      (await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).fetchJdAttachmentByProjectId(projectId, apiToken)) ?? [];

    // console.log('Project Attachments:', jobAttachments);
    const attachment = jobAttachments?.node;

    if (!attachment) {
      console.log('No attachments found for this job');
      return 'Could not share the JD: this project has no JD attachment. Tell the recruiter the project needs a JD attached, with "JD" or "job description" in the file name.';
    }

    await new MessagingControls(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
    ).sendJDViaWhatsapp(
      candidate,
      candidateJob,
      attachment,
      chatControl,
      apiToken,
    );

    return 'Shared the JD with the candidate.';
  }
  async sendDocumentToCandidate(
    inputs: { attachmentId?: string; name?: string; caption?: string },
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    const candidateId = candidate?.id;
    const projectId = candidateJob?.id;

    if (!candidateId) {
      return 'Could not send the document: candidate not found.';
    }

    const attachmentProcessing = new AttachmentProcessingService(
      this.staticGraphQLService,
    );

    let attachment: Record<string, unknown> | undefined;

    if (inputs?.attachmentId) {
      const tagged = await attachmentProcessing.fetchAttachmentsByTarget(
        { targetCandidateId: candidateId },
        apiToken,
      );
      attachment = tagged.find((item) => item.id === inputs.attachmentId);
    }

    if (!attachment) {
      const tagged = await attachmentProcessing.fetchAttachmentsByTarget(
        { targetCandidateId: candidateId },
        apiToken,
      );
      const wantedName = inputs?.name?.trim().toLowerCase();

      attachment = wantedName
        ? tagged.find((item) =>
            (item.name ?? '').toLowerCase().includes(wantedName),
          )
        : tagged[0];
    }

    if (!attachment) {
      return 'Could not send the document: no matching attachment is tagged to this candidate. Ask the recruiter to share the document first.';
    }

    await new MessagingControls(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
    ).sendJDViaWhatsapp(
      candidate,
      candidateJob,
      attachment as never,
      chatControl,
      apiToken,
    );

    return `Sent the document "${attachment.name ?? 'document'}" to the candidate.`;
  }

  // Received files are already on the candidate's record under whatever name
  // they came with. The chat says which one is the CV.
  async saveCandidateCv(
    inputs: { fileName?: string },
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string> {
    const attachmentProcessing = new AttachmentProcessingService(
      this.staticGraphQLService,
    );
    const wantedName = inputs?.fileName?.trim().toLowerCase();
    const files = (
      await attachmentProcessing.fetchAttachmentsByTarget(
        { targetCandidateId: candidate.id },
        apiToken,
      )
    ).filter(
      ({ name }) =>
        CV_FILE_NAME_PATTERN.test(name ?? '') && canBeResumeFileName(name),
    );
    // Newest first, so a name used twice means the latest one
    const file = wantedName
      ? files.find(({ name }) => name.toLowerCase() === wantedName)
      : files.length === 1
        ? files[0]
        : undefined;

    if (!file) {
      return files.length === 0
        ? 'Not saved: no PDF or Word file from the candidate is on their record. Ask them to send the CV here as a PDF or Word file.'
        : `Not saved yet: which file is the CV? Call save_cv again with its fileName. Files, newest first: ${files
            .map(({ name, createdAt }) => `"${name}" (added ${createdAt})`)
            .join(', ')}`;
    }

    const extension = file.name.slice(file.name.lastIndexOf('.'));
    const cvName = `${candidate.name?.trim() || 'Candidate'} - CV${extension}`;

    if (file.name === cvName) {
      return `"${cvName}" is already saved as their CV, added ${file.createdAt}. If they sent a newer file after that, it did not arrive: ask them to send it again.`;
    }

    const isSaved = await attachmentProcessing.updateAttachment(
      file.id,
      {
        name: cvName,
        ...(candidate.peopleId ? { targetPersonId: candidate.peopleId } : {}),
      },
      apiToken,
    );

    if (!isSaved) {
      throw new Error(`Attachment ${file.id} was not updated`);
    }

    return `Saved "${file.name}" (added ${file.createdAt}) as their CV.`;
  }
}
