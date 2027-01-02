import { Injectable, Logger } from '@nestjs/common';
import {
  flattenCandidateFlags,
  getAttachmentDownloadUrl,
  getResolvedOtherFields,
  graphqlToFetchAllCandidateDataWithFieldValues,
  otherFieldsToFlatRow,
} from 'twenty-shared';
import { FileFolder } from 'twenty-shared/types';

import { canBeResumeFileName } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { FileStorageService } from 'src/engine/core-modules/file-storage/services/file-storage.service';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { streamToBuffer } from 'src/utils/stream-to-buffer';

import { ResumeReadParseUploadService } from './resume-read-parse-upload.service';

export type CandidateAttachmentMeta = {
  id?: string;
  name?: string;
  fullPath?: string;
  downloadUrl?: string | null;
  file?: Array<{ fileId?: string; label?: string; url?: string | null } | null>;
  fileCategory?: string;
  /** @deprecated Prefer fileCategory */
  type?: string;
};

export interface CandidateData {
  id: string;
  name?: string;
  phoneNumber?: string;
  email?: string;
  status?: string;
  jobTitle?: string;
  resume?: string;
  _attachments?: CandidateAttachmentMeta[];
  [key: string]: any;
}

const RESUME_EXTENSIONS = ['.pdf', '.docx', '.doc'];
const MAX_RESUME_CHARS = 40_000;

@Injectable()
export class CandidateDataService {
  private readonly logger = new Logger(CandidateDataService.name);

  constructor(
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly fileStorageService: FileStorageService,
    private readonly resumeReadParseUploadService: ResumeReadParseUploadService,
    private readonly fileService: FileService,
    private readonly workspaceQueryService: WorkspaceQueryService,
  ) {}

  async fetchCandidatesForJob(
    projectId: string,
    selectedRecordIds: string[] = [],
    apiToken: string,
    options?: { includeResumeText?: boolean },
  ): Promise<CandidateData[]> {
    console.log('Fetching candidates for job:', projectId);
    console.log(
      'Selected record IDs for fetching candidates for job for enrichment:',
      projectId,
      selectedRecordIds,
    );
    try {
      const filterParams =
        selectedRecordIds.length > 0
          ? { id: { in: selectedRecordIds } }
          : { projectId: { eq: projectId } };

      const variables = {
        filter: filterParams,
        orderBy: [{ updatedAt: 'DESC' }],
        limit: 60,
      };

      const allCandidates: any[] = [];
      let lastCursor: string | null = null;
      let hasMoreResults = true;

      while (hasMoreResults) {
        if (lastCursor) {
          variables['lastCursor'] = lastCursor;
        }

        const response = await this.staticGraphQLService.executeGraphQL(
          graphqlToFetchAllCandidateDataWithFieldValues,
          variables,
          apiToken,
        );

        if (response.data?.errors) {
          console.error('Error fetching candidates:', response.data.errors);
          break;
        }

        const edges = response.data?.data?.candidates?.edges || [];

        if (!edges.length) {
          break;
        }

        allCandidates.push(...edges.map((edge: any) => edge.node || {}));
        hasMoreResults = edges.length === 60;

        if (edges.length && hasMoreResults) {
          lastCursor = edges[edges.length - 1].cursor;
        } else {
          break;
        }
      }

      console.log(`Fetched ${allCandidates.length} candidates`);

      const processedCandidates = this.processCandidateData(allCandidates);

      if (options?.includeResumeText) {
        const workspaceId =
          await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

        if (!workspaceId) {
          this.logger.warn(
            'Cannot load resume text: workspaceId missing from API token',
          );
          for (const candidate of processedCandidates) {
            delete candidate._attachments;
          }
        } else {
          await this.attachResumeTextToCandidates(
            processedCandidates,
            workspaceId,
          );
        }
      } else {
        for (const candidate of processedCandidates) {
          delete candidate._attachments;
        }
      }

      return processedCandidates;
    } catch (error) {
      console.error('Error fetching candidate data:', error);
      return [];
    }
  }

  /**
   * Load CV attachment text onto each candidate as `resume` for AI filter context.
   * Files are stored at `workspace-{workspaceId}/{folder}/{filename}` (local or S3).
   */
  async attachResumeTextToCandidates(
    candidates: CandidateData[],
    workspaceId: string,
  ): Promise<void> {
    for (const candidate of candidates) {
      try {
        const resumeText = await this.loadResumeTextForCandidate(
          candidate,
          workspaceId,
        );
        if (resumeText) {
          candidate.resume = resumeText;
          this.logger.log(
            `Attached resume text for candidate ${candidate.id} (${resumeText.length} chars)`,
          );
        } else {
          this.logger.warn(
            `No readable resume attachment found for candidate ${candidate.id}`,
          );
        }
      } catch (error) {
        this.logger.warn(
          `Failed to load resume for candidate ${candidate.id}: ${(error as Error).message}`,
        );
      } finally {
        delete candidate._attachments;
      }
    }
  }

  private async loadResumeTextForCandidate(
    candidate: CandidateData,
    workspaceId: string,
  ): Promise<string | null> {
    const attachment = this.pickResumeAttachment(candidate._attachments || []);
    if (!attachment) {
      return null;
    }

    const downloadUrl = getAttachmentDownloadUrl(attachment);
    if (!downloadUrl) {
      return null;
    }

    const normalizedPath = this.normalizeAttachmentPath(downloadUrl);
    const fileName =
      attachment.name || normalizedPath.split('/').pop() || 'resume.pdf';

    if (!this.resumeReadParseUploadService.isSupportedResumeFormat(fileName)) {
      this.logger.warn(
        `Unsupported resume format for candidate ${candidate.id}: ${fileName}`,
      );
      return null;
    }

    const fileId = attachment.file?.[0]?.fileId;
    const buffer = fileId
      ? (
          await this.fileService.getFileContentById({
            fileId,
            workspaceId,
            fileFolder: FileFolder.FilesField,
          })
        )?.buffer
      : await this.readLegacyResume(candidate.id, normalizedPath, workspaceId);

    if (!buffer) {
      return null;
    }

    const content =
      await this.resumeReadParseUploadService.readResumeFromBuffer(
        buffer,
        fileName,
      );

    if (!content.text?.trim()) {
      return null;
    }

    return this.truncateResumeText(content.text);
  }

  // Attachments saved before file ids only have a storage path
  private async readLegacyResume(
    candidateId: string,
    normalizedPath: string,
    workspaceId: string,
  ): Promise<Buffer> {
    const lastSlashIndex = normalizedPath.lastIndexOf('/');
    const relativeFolderPath =
      lastSlashIndex >= 0 ? normalizedPath.substring(0, lastSlashIndex) : '';
    const storageFileName =
      lastSlashIndex >= 0
        ? normalizedPath.substring(lastSlashIndex + 1)
        : normalizedPath;

    // Match FileService.getFileStream / FileUploadService storage layout
    const folderPath = relativeFolderPath.startsWith('workspace-')
      ? relativeFolderPath
      : `workspace-${workspaceId}/${relativeFolderPath}`;

    this.logger.log(
      `Loading resume for candidate ${candidateId} from ${folderPath}/${storageFileName}`,
    );

    const fileStream = await this.fileStorageService.read({
      folderPath,
      filename: storageFileName,
    });

    return streamToBuffer(fileStream);
  }

  private pickResumeAttachment(
    attachments: CandidateAttachmentMeta[],
  ): CandidateAttachmentMeta | null {
    const withPath = attachments.filter(
      (attachment) =>
        canBeResumeFileName(attachment.name) &&
        Boolean(getAttachmentDownloadUrl(attachment)),
    );
    if (withPath.length === 0) {
      return null;
    }

    // The one filed as the CV, over anything else the person sent
    const savedAsCv = withPath.find(({ name }) => name?.includes('CV.'));

    if (savedAsCv) {
      return savedAsCv;
    }

    const byExtension = withPath.find((attachment) => {
      const name = (
        attachment.name ||
        attachment.downloadUrl ||
        attachment.fullPath ||
        ''
      ).toLowerCase();
      return RESUME_EXTENSIONS.some((ext) => name.includes(ext));
    });

    if (byExtension) {
      return byExtension;
    }

    const byCategory = withPath.find((att) => {
      const category = (att.fileCategory || att.type || '').toLowerCase();
      return (
        category.includes('text') ||
        category.includes('pdf') ||
        category.includes('doc') ||
        category.includes('resume') ||
        category.includes('cv')
      );
    });

    return byCategory || withPath[0];
  }

  private normalizeAttachmentPath(fullPath: string): string {
    if (!fullPath) {
      return fullPath;
    }
    let path = fullPath.split('?')[0];
    const filesMarker = '/files/';
    const filesIdx = path.indexOf(filesMarker);
    if (filesIdx >= 0) {
      path = path.substring(filesIdx + filesMarker.length);
    }
    return path;
  }

  private truncateResumeText(text: string): string {
    if (text.length <= MAX_RESUME_CHARS) {
      return text;
    }
    return `${text.slice(0, MAX_RESUME_CHARS)}\n\n[Resume truncated for token limits]`;
  }

  private processCandidateData(rawCandidates: any[]): CandidateData[] {
    return rawCandidates.map((candidate) => {
      const jobTitleFromCandidate =
        (candidate.people &&
          typeof candidate.people.jobTitle === 'string' &&
          candidate.people.jobTitle.trim()) ||
        '';
      const attachments: CandidateAttachmentMeta[] = (
        candidate.attachments?.edges || []
      )
        .map((edge: any) => edge?.node)
        .filter(Boolean)
        .map((node: Record<string, unknown>) => ({
          id: node.id as string | undefined,
          name: node.name as string | undefined,
          fullPath: node.fullPath as string | undefined,
          downloadUrl: getAttachmentDownloadUrl(node),
          file: node.file as CandidateAttachmentMeta['file'],
          fileCategory: node.fileCategory as string | undefined,
          type: node.fileCategory as string | undefined,
        }));

      const flattenedCandidate = flattenCandidateFlags(candidate);

      const baseData: CandidateData = {
        id: candidate.id,
        name: candidate.name || 'N/A',
        phoneNumber: candidate.people?.phones?.primaryPhoneNumber || 'N/A',
        email: candidate.people?.emails?.primaryEmail || 'N/A',
        jobTitle: jobTitleFromCandidate || 'N/A',
        chatCount: candidate.chatCount || 'N/A',
        hiringNaukriUrl: candidate.people?.hiringNaukriUrl || 'N/A',
        lastEngagementChatControl:
          flattenedCandidate.lastEngagementChatControl || 'N/A',
        resdexNaukriUrl: candidate.people?.resdexNaukriUrl || 'N/A',
        source: candidate.source || 'N/A',
        startChat: flattenedCandidate.startChat || 'N/A',
        startChatCompleted: flattenedCandidate.startChatCompleted || 'N/A',
        startMeetingSchedulingChat:
          flattenedCandidate.startMeetingSchedulingChat || 'N/A',
        startMeetingSchedulingChatCompleted:
          flattenedCandidate.startMeetingSchedulingChatCompleted || 'N/A',
        startVideoInterviewChat:
          flattenedCandidate.startVideoInterviewChat || 'N/A',
        startVideoInterviewChatCompleted:
          flattenedCandidate.startVideoInterviewChatCompleted || 'N/A',
        stopChat: flattenedCandidate.stopChat || 'N/A',
        linkedinUrl: candidate.people?.linkedinLink?.primaryLinkUrl || 'N/A',
        _attachments: attachments,
      };

      const baseDataKeys = new Set(Object.keys(baseData));
      const resolvedOtherFields = getResolvedOtherFields(candidate);
      const flatOtherFields = otherFieldsToFlatRow(resolvedOtherFields);

      for (const [fieldName, fieldValue] of Object.entries(flatOtherFields)) {
        if (baseDataKeys.has(fieldName)) {
          continue;
        }

        baseData[fieldName] = fieldValue;
      }

      // Use headline/job_title from custom fields when jobTitle is still N/A (for org chart std_grade/std_function)
      const titleFromField =
        (typeof baseData.headline === 'string' && baseData.headline.trim()) ||
        (typeof baseData.job_title === 'string' && baseData.job_title.trim()) ||
        (typeof baseData.linkedin_headline === 'string' &&
          baseData.linkedin_headline.trim()) ||
        '';
      if (
        titleFromField &&
        (baseData.jobTitle === 'N/A' || !baseData.jobTitle)
      ) {
        baseData.jobTitle = titleFromField;
      }

      return baseData;
    });
  }
}
