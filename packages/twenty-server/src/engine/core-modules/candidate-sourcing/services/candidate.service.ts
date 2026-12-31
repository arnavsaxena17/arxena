import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  buildCandidateFlagsPatchUpdate,
  buildOtherFieldsFromUnmapped,
  CANDIDATE_BOOLEAN_FLAG_KEYS,
  CandidateCreateInput,
  CandidatesEdge,
  collectOtherFieldKeys,
  CreateManyCandidates,
  getAttachmentDownloadUrl,
  getGraphqlToFindManyProjectsWithCandidateValues,
  graphQLtoCreateOneAttachmentFromFilePath,
  graphqlToFetchAllCandidateData,
  graphQltoUpdateOneCandidate,
  mutationToUpdateOnePerson,
  PageInfo,
  PersonCandidateDraft,
  PersonCreateInput,
  PersonNode,
  Project,
  questionTextToKey,
  resolveIsOrgChartEnabledFromWorkspace,
  toOtherFieldsKey,
} from 'twenty-shared';
import { NameProcessor } from '../../workspace-modifications/object-apis/data/nameProcessor';

import { isNonEmptyString } from '@sniptt/guards';
import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';
import {
  CRM_PERSON_ID_KEY,
  readCrmPersonId,
} from 'src/engine/core-modules/candidate-sourcing/utils/crm-person-id.util';
import {
  generateCompleteMappings,
  mapArxCandidateToPersonNode,
  processArxCandidate,
} from 'src/engine/core-modules/candidate-sourcing/utils/data-transformation-utility';
import { normalizeLinkedInUrl } from 'src/engine/core-modules/candidate-sourcing/utils/linkedin-url.utils';
import {
  CandidateUploadLookup,
  collectLinkedinIdentityKeysFromProfile,
  deduplicateProfilesForUpload,
  extractPhoneRawForUploadDedup,
  extractUploadUrlBucket,
  findExistingCandidateForUpload,
  findExistingPersonByLinkedinIdentity,
  getUploadProfileDedupMapKey,
  indexLinkedinIdentitiesIntoMap,
  linkedinIlikePattern,
  linkedinUrlVariantsForIdentity,
  normalizeUrlForDedup,
} from 'src/engine/core-modules/candidate-sourcing/utils/upload-profile-dedup.utils';
import {
  buildMissingCandidatePatch,
  buildMissingPersonPatch,
} from 'src/engine/core-modules/candidate-sourcing/utils/upload-profile-fill-missing.utils';
import { extractLinkedinProfileId } from 'src/engine/core-modules/outreach-command/utils/extract-linkedin-profile-id.util';
import {
  assignOutreachExperimentVariant,
  readProjectExperimentConfig,
} from 'src/engine/core-modules/outreach-command/utils/outreach-experiment.util';
import {
  buildOutreachQueuedCreateFields,
  isOutreachSourcingEnrollment,
  type LinkedinEnrollmentSignals,
} from 'src/engine/core-modules/outreach-command/utils/outreach-queued-enrollment.util';
import {
  getStoredNumberVariants,
  isDefined,
  isValidCountryCode,
  parsePhoneInput,
  toPhonesField,
  toWhatsappDigits,
} from 'twenty-shared/utils';
import { FileFolder } from 'twenty-shared/types';
import { v4 } from 'uuid';

import axios from 'axios';

import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { FileStorageService } from 'src/engine/core-modules/file-storage/services/file-storage.service';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { JwtWrapperService } from 'src/engine/core-modules/jwt/services/jwt-wrapper.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';
import { type PersonIdentity } from 'src/modules/person-link/types/person-identity.type';
import {
  canIdentifyPerson,
  normalizePersonIdentity,
} from 'src/modules/person-link/utils/normalize-person-identity.util';
import {
  MessagingChannel,
  CANDIDATE_CONVERSATION_STATUS_LABELS,
  CANDIDATE_CONVERSATION_STATUS_VALUES,
} from 'twenty-shared/arx';
import { ProcessCandidatesService } from '../jobs/process-candidates.service';
import { CandidateWorkspaceGraphQLService } from './candidate-workspace-graphql.service';
import { OtherFieldsService } from './other-fields.service';
import { PersonService } from './person.service';

// Forward reference type to avoid circular dependency
type ProcessCandidatesServiceRef = ProcessCandidatesService;

type CvAttachmentReplicateMeta = {
  name: string;
  fileCategory: string;
  file?: { fileId: string; label: string }[];
  fullPath?: string;
};

type UploadExistingCandidateNode = {
  id: string;
  peopleId?: string;
  name?: string;
  jobTitle?: string;
  jobCompanyName?: string;
  avatarUrl?: string;
  linkedinProfileId?: string;
  phoneNumber?: { primaryPhoneNumber?: string } | string;
  email?: { primaryEmail?: string } | string;
  linkedinUrl?: { primaryLinkUrl?: string; primaryLinkLabel?: string };
  hiringNaukriUrl?: { primaryLinkUrl?: string; primaryLinkLabel?: string };
  resdexNaukriUrl?: { primaryLinkUrl?: string; primaryLinkLabel?: string };
  displayPicture?: { primaryLinkUrl?: string; primaryLinkLabel?: string };
  people?: PersonNode;
};

type UploadPersonLinkContext = {
  keyToEmail: Map<string, string>;
  emailToKeys: Map<string, string[]>;
  keyToLinkedin: Map<string, string>;
  linkedinToKeys: Map<string, string[]>;
};

export type FailedUploadProfile = { name: string; error: string };

// import { WebSocketGateway } from 'src/modules/websocket/websocket.gateway';

interface ProcessingContext {
  jobCandidateInfo: {
    jobCandidateObjectId: string;
    jobCandidateObjectName: string;
    path_position: string;
  };
  timestamp: string;
}

const CV_ATTACHMENT_CLAIM_MS = 10 * 60 * 1000;

export type SavedCvAttachment = {
  attachmentId: string;
  fileId: string;
  name: string;
  alreadySaved: boolean;
};

@Injectable()
export class CandidateService {
  private processingStats: {
    totalCandidates: number;
    duplicatesRemoved: number;
    peopleToCreate: number;
    peopleToSkip: number;
    candidatesToCreate: number;
    candidatesToSkip: number;
  } | null = null;

  constructor(
    private readonly personService: PersonService,
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly jwtWrapperService: JwtWrapperService,
    private readonly fileStorageService: FileStorageService,
    private readonly dataProcessingUtils: DataProcessingUtils,
    private readonly candidateWorkspaceGraphQLService: CandidateWorkspaceGraphQLService,
    private readonly otherFieldsService: OtherFieldsService,
    @Inject(forwardRef(() => ProcessCandidatesService))
    private readonly processCandidatesService: ProcessCandidatesServiceRef,
    private readonly attachmentProcessing: AttachmentProcessingService,
    private readonly personResolverService: PersonResolverService,
    private readonly fileService: FileService,
  ) {}

  private async getWorkspaceIdFromToken(apiToken: string): Promise<string> {
    try {
      console.log('Going to get workpsace Id from token');
      let payload;
      try {
        payload = await this.jwtWrapperService.verifyJwtToken(apiToken);
      } catch (verifyError: any) {
        console.warn(
          'Token verification failed, falling back to decode:',
          verifyError.message,
        );
        // Fallback to decode method
        payload = this.jwtWrapperService.decode(apiToken, { json: true });
      }

      if (!payload?.workspaceId) {
        console.error('No workspace ID found in token payload:', payload);
        throw new Error('No workspace ID found in token');
      }
      const workspaceId = payload.workspaceId;
      console.log('REceived workspace id from payload:', workspaceId);
      return workspaceId;
    } catch (error: any) {
      console.error('Error getting workspace ID from token:', error);
      throw new Error(
        `Failed to get workspace ID from token: ${error.message}`,
      );
    }
  }

  private indexCandidateNodeInUploadLookup(
    node: Record<string, unknown> | undefined,
    lookup: CandidateUploadLookup,
  ): void {
    if (!node?.id) {
      return;
    }
    if (typeof node.peopleId === 'string' && node.peopleId !== '') {
      lookup.byPersonId.set(node.peopleId, node);
    }
    const people =
      node.people && typeof node.people === 'object'
        ? (node.people as Record<string, unknown>)
        : undefined;

    const usk =
      (typeof people?.uniqueStringKey === 'string'
        ? people.uniqueStringKey
        : undefined) ||
      (typeof node.uniqueStringKey === 'string'
        ? node.uniqueStringKey
        : undefined);
    if (typeof usk === 'string' && usk.trim() !== '') {
      lookup.byUniqueStringKey.set(usk, node);
    }

    const email =
      (people?.emails as { primaryEmail?: string } | undefined)?.primaryEmail ||
      (node.email as { primaryEmail?: string } | undefined)?.primaryEmail;
    if (typeof email === 'string' && email.trim() !== '') {
      lookup.byEmail.set(email.toLowerCase().trim(), node);
    }

    for (const phone of this.dataProcessingUtils.cleanPhoneNumbers(
      people?.phones,
    )) {
      lookup.byPhone.set(phone, node);
    }

    const linkedinUrl =
      (people?.linkedinLink as { primaryLinkUrl?: string } | undefined)
        ?.primaryLinkUrl ||
      (node.linkedinUrl as { primaryLinkUrl?: string } | undefined)
        ?.primaryLinkUrl;
    indexLinkedinIdentitiesIntoMap(lookup.byLinkedinUrl, node, linkedinUrl);

    const linkedinProfileId =
      (typeof people?.linkedinProfileId === 'string'
        ? people.linkedinProfileId
        : undefined) ||
      (typeof node.linkedinProfileId === 'string'
        ? node.linkedinProfileId
        : undefined);
    if (linkedinProfileId?.trim()) {
      indexLinkedinIdentitiesIntoMap(
        lookup.byLinkedinUrl,
        node,
        linkedinProfileId,
      );
    }

    const hiringUrl =
      (people?.hiringNaukriUrl as { primaryLinkUrl?: string } | undefined)
        ?.primaryLinkUrl ||
      (node.hiringNaukriUrl as { primaryLinkUrl?: string } | undefined)
        ?.primaryLinkUrl;
    if (typeof hiringUrl === 'string' && hiringUrl.trim() !== '') {
      lookup.byHiringNaukriUrl.set(normalizeUrlForDedup(hiringUrl), node);
    }

    const resdexUrl =
      (people?.resdexNaukriUrl as { primaryLinkUrl?: string } | undefined)
        ?.primaryLinkUrl ||
      (node.resdexNaukriUrl as { primaryLinkUrl?: string } | undefined)
        ?.primaryLinkUrl;
    if (typeof resdexUrl === 'string' && resdexUrl.trim() !== '') {
      lookup.byResdexNaukriUrl.set(normalizeUrlForDedup(resdexUrl), node);
    }
  }

  private chunkArray<T>(items: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      out.push(items.slice(i, i + size));
    }
    return out;
  }

  /**
   * Loads existing candidates for this job keyed by uniqueStringKey, email, phone, and profile URLs
   * so uploads do not create duplicates when uniqueStringKey is name-only but phone/email/URL match.
   */
  async batchCheckExistingCandidates(
    profiles: PersonCandidateDraft[],
    projectId: string,
    apiToken: string,
  ): Promise<CandidateUploadLookup> {
    const lookup: CandidateUploadLookup = {
      byPersonId: new Map(),
      byUniqueStringKey: new Map(),
      byEmail: new Map(),
      byPhone: new Map(),
      byLinkedinUrl: new Map(),
      byHiringNaukriUrl: new Map(),
      byResdexNaukriUrl: new Map(),
    };

    const ingestNodes = (nodes: unknown[]) => {
      for (const node of nodes) {
        this.indexCandidateNodeInUploadLookup(
          node as Record<string, unknown>,
          lookup,
        );
      }
    };

    const runCandidatesQuery = async (filter: Record<string, unknown>) => {
      const variables = { filter, limit: 200 };
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        variables,
        apiToken,
      );
      const candidates = response?.data?.data?.candidates as
        | { edges: CandidatesEdge[]; pageInfo: PageInfo }
        | undefined;
      const edges = candidates?.edges || [];
      return edges.map((e) => e.node).filter(Boolean);
    };

    const usks = [
      ...new Set(
        profiles
          .map((p) => p.uniqueStringKey)
          .filter((k): k is string => Boolean(k && k.trim())),
      ),
    ];
    for (const part of this.chunkArray(usks, 30)) {
      if (part.length === 0) {
        continue;
      }
      const nodes = await runCandidatesQuery({
        and: [
          { projectId: { eq: projectId } },
          { people: { uniqueStringKey: { in: part } } },
        ],
      });
      ingestNodes(nodes);
    }

    const crmPersonIds = [
      ...new Set(profiles.map(readCrmPersonId).filter(isDefined)),
    ];
    for (const part of this.chunkArray(crmPersonIds, 30)) {
      ingestNodes(
        await runCandidatesQuery({
          and: [{ projectId: { eq: projectId } }, { peopleId: { in: part } }],
        }),
      );
    }

    const emails = new Set<string>();
    const phones = new Set<string>();
    const linkedins = new Set<string>();
    const linkedinIdentities = new Set<string>();
    const hirings = new Set<string>();
    const resdexs = new Set<string>();

    for (const p of profiles) {
      const emailData = this.dataProcessingUtils.parseEmails(
        p.emailAddress ?? p.emailAddresses,
      );
      if (emailData.primaryEmail && emailData.primaryEmail.trim() !== '') {
        emails.add(emailData.primaryEmail.toLowerCase().trim());
      }
      const [phone] = this.dataProcessingUtils.cleanPhoneNumbers(
        extractPhoneRawForUploadDedup(p),
      );
      if (phone) {
        getStoredNumberVariants(phone).forEach((variant) =>
          phones.add(variant),
        );
      }
      const urls = extractUploadUrlBucket(p);
      if (urls.linkedinNorm) {
        linkedins.add(urls.linkedinNorm);
      }
      for (const identity of collectLinkedinIdentityKeysFromProfile(p)) {
        linkedinIdentities.add(identity);
        for (const variant of linkedinUrlVariantsForIdentity(identity)) {
          linkedins.add(variant);
        }
      }
      if (urls.hiringNorm) {
        hirings.add(urls.hiringNorm);
      }
      if (urls.resdexNorm) {
        resdexs.add(urls.resdexNorm);
      }
    }

    for (const part of this.chunkArray([...emails], 30)) {
      if (part.length === 0) {
        continue;
      }
      const nodes = await runCandidatesQuery({
        and: [
          { projectId: { eq: projectId } },
          { people: { emails: { primaryEmail: { in: part } } } },
        ],
      });
      ingestNodes(nodes);
    }

    for (const part of this.chunkArray([...phones], 30)) {
      if (part.length === 0) {
        continue;
      }
      const nodes = await runCandidatesQuery({
        and: [
          { projectId: { eq: projectId } },
          { people: { phones: { primaryPhoneNumber: { in: part } } } },
        ],
      });
      ingestNodes(nodes);
    }

    for (const part of this.chunkArray([...linkedins], 30)) {
      if (part.length === 0) {
        continue;
      }
      const nodes = await runCandidatesQuery({
        and: [
          { projectId: { eq: projectId } },
          { people: { linkedinLink: { primaryLinkUrl: { in: part } } } },
        ],
      });
      ingestNodes(nodes);
    }

    for (const part of this.chunkArray([...linkedinIdentities], 8)) {
      if (part.length === 0) {
        continue;
      }
      const orFilters = part
        .map((identity) => linkedinIlikePattern(identity))
        .filter(Boolean)
        .map((pattern) => ({
          people: { linkedinLink: { primaryLinkUrl: { ilike: pattern } } },
        }));
      if (orFilters.length === 0) {
        continue;
      }
      const nodes = await runCandidatesQuery({
        and: [
          { projectId: { eq: projectId } },
          orFilters.length === 1 ? orFilters[0] : { or: orFilters },
        ],
      });
      ingestNodes(nodes);
    }

    for (const part of this.chunkArray([...hirings], 30)) {
      if (part.length === 0) {
        continue;
      }
      const nodes = await runCandidatesQuery({
        and: [
          { projectId: { eq: projectId } },
          { people: { hiringNaukriUrl: { primaryLinkUrl: { in: part } } } },
        ],
      });
      ingestNodes(nodes);
    }

    for (const part of this.chunkArray([...resdexs], 30)) {
      if (part.length === 0) {
        continue;
      }
      const nodes = await runCandidatesQuery({
        and: [
          { projectId: { eq: projectId } },
          { people: { resdexNaukriUrl: { primaryLinkUrl: { in: part } } } },
        ],
      });
      ingestNodes(nodes);
    }

    console.log(
      'Candidate upload lookup sizes — usk:',
      lookup.byUniqueStringKey.size,
      'email:',
      lookup.byEmail.size,
      'phone:',
      lookup.byPhone.size,
      'li:',
      lookup.byLinkedinUrl.size,
      'hiring:',
      lookup.byHiringNaukriUrl.size,
      'resdex:',
      lookup.byResdexNaukriUrl.size,
    );

    return lookup;
  }

  private async processBatches(
    data: PersonCandidateDraft[],
    jobObject: Project,
    tracking: any,
    origin: string,
    apiToken: string,
  ): Promise<{
    manyPersonObjects: PersonCreateInput[];
    manyCandidateObjects: CandidateCreateInput[];
    allPersonObjects: PersonNode[];
  }> {
    const results = {
      manyPersonObjects: [] as PersonCreateInput[],
      allPersonObjects: [] as PersonNode[],
      manyCandidateObjects: [] as CandidateCreateInput[],
    };

    if (!jobObject) {
      throw new Error('jobObject is undefined in processBatches');
    }

    if (!jobObject.id) {
      throw new Error(
        `jobObject.id is undefined in processBatches. jobObject: ${JSON.stringify(jobObject)}`,
      );
    }

    const uniqueStringKeys = data
      .map((p) => p?.uniqueStringKey)
      .filter(Boolean);

    console.log(
      'These are the unique string keys that are received::',
      uniqueStringKeys,
    );

    const existingCandidatesLookup = await this.batchCheckExistingCandidates(
      data,
      jobObject.id,
      apiToken,
    );

    await this.processPeopleBatch(
      data,
      uniqueStringKeys,
      results,
      tracking,
      apiToken,
      existingCandidatesLookup,
    );

    // Filter data to only include new candidates (match by URL, phone, email, then uniqueStringKey)
    const newCandidatesData = data.filter((profile) => {
      return !findExistingCandidateForUpload(
        existingCandidatesLookup,
        profile,
        this.dataProcessingUtils,
      );
    });

    // Update processing stats for candidates
    if (this.processingStats) {
      this.processingStats.candidatesToCreate += newCandidatesData.length;
      this.processingStats.candidatesToSkip +=
        data.length - newCandidatesData.length;
    }

    console.log(`Candidates to create: ${newCandidatesData.length}`);
    console.log(
      `Candidates to skip (existing): ${data.length - newCandidatesData.length}`,
    );

    const recruiterId = jobObject.recruiterId;
    try {
      await this.processCandidatesBatch(
        data,
        jobObject,
        results,
        tracking,
        origin,
        apiToken,
        existingCandidatesLookup,
      );
    } catch (error: any) {
      console.error('Error in processCandidatesBatch:', error);
      throw error;
    }

    // otherFields are set on candidate at creation time in processCandidatesBatch

    // Handle CV uploads for candidates that have CV file paths
    await this.processCvUploadsForCandidates(
      data,
      results,
      tracking,
      origin,
      apiToken,
    );

    if (recruiterId) {
      try {
        await this.refreshTableData(recruiterId, apiToken);
      } catch (error: any) {
        console.log('Error in refreshTableData:', error);
      }
    }
    return results;
  }

  /**
   * Process CV uploads for candidates that have CV file paths in their data
   */
  private async processCvUploadsForCandidates(
    data: PersonCandidateDraft[],
    results: any,
    tracking: any,
    origin: string,
    apiToken: string,
  ): Promise<void> {
    try {
      for (let i = 0; i < data.length; i++) {
        const profile = data[i];
        const cvFilePath = (profile as any)._cvFilePath;

        if (cvFilePath) {
          const uniqueStringKey = profile.uniqueStringKey;
          const candidateId = tracking.candidateIdMap.get(uniqueStringKey);

          if (candidateId) {
            console.log(
              `Processing CV upload for candidate ${candidateId} with file: ${cvFilePath}`,
            );
            try {
              await this.createCvAttachment(
                cvFilePath,
                candidateId,
                origin,
                apiToken,
              );
              console.log(
                `Successfully uploaded CV for candidate ${candidateId}`,
              );
            } catch (error: any) {
              console.error(
                `Error uploading CV for candidate ${candidateId}:`,
                error,
              );
            }
          } else {
            console.warn(
              `No candidate ID found for uniqueStringKey ${uniqueStringKey}, cannot upload CV`,
            );
          }
        }
      }
    } catch (error: any) {
      console.error('Error processing CV uploads for candidates:', error);
      // Don't throw - we don't want to fail the whole batch if CV upload fails
    }
  }

  // Helper method to process a chunk of candidates
  async processChunk(
    candidates: PersonCandidateDraft[],
    projectId: string,
    jobName: any,
    timestamp: any,
    origin: string,
    apiToken: any,
    chunkNumber: number,
    totalChunks: any,
  ): Promise<{
    candidateIds: string[];
    failedProfiles: FailedUploadProfile[];
  }> {
    console.log(
      `Processing chunk ${chunkNumber}/${totalChunks} with ${candidates.length} candidates`,
    );
    try {
      console.log(
        `Processing mini-chunk of ${candidates.length}  of ${candidates.length})`,
      );
      console.log(
        `Processing mini-chunk uniqueStringKey of ${candidates.map((x) => x.uniqueStringKey)})`,
      );
      console.log(
        'Number of unique key strings in the mini-chunk:',
        candidates.map((x) => x.uniqueStringKey).length,
      );

      // Deduplicate by profile URL (resdex / hiring / linkedin), then phone, email, then uniqueStringKey
      let deduplicatedProfiles = deduplicateProfilesForUpload(
        candidates,
        this.dataProcessingUtils,
      );

      deduplicatedProfiles = deduplicatedProfiles.map((p, idx) => {
        if (p.uniqueStringKey && p.uniqueStringKey.trim() !== '') {
          return p;
        }
        const generated = getUploadProfileDedupMapKey(
          p,
          this.dataProcessingUtils,
        );
        if (generated === 'anon:empty') {
          return {
            ...p,
            uniqueStringKey: `upload_missing_${chunkNumber}_${idx}`,
          };
        }
        return { ...p, uniqueStringKey: generated };
      });

      const duplicatesRemoved = candidates.length - deduplicatedProfiles.length;
      console.log(
        `Deduplicated and filtered ${candidates.length} candidates to ${deduplicatedProfiles.length} valid unique profiles`,
      );
      console.log(
        `Removed ${duplicatesRemoved} duplicates or empty uniqueStringKey entries`,
      );

      // Track duplicates for summary
      if (!this.processingStats) {
        this.processingStats = {
          totalCandidates: 0,
          duplicatesRemoved: 0,
          peopleToCreate: 0,
          peopleToSkip: 0,
          candidatesToCreate: 0,
          candidatesToSkip: 0,
        };
      }
      this.processingStats.totalCandidates += candidates.length;
      this.processingStats.duplicatesRemoved += duplicatesRemoved;

      // Try up to 3 times with exponential backoff
      let success = false;
      let attempt = 0;
      const MAX_ATTEMPTS = 2;

      let createdCandidateIds: string[] = [];
      let failedProfiles: FailedUploadProfile[] = [];
      while (!success && attempt < MAX_ATTEMPTS) {
        try {
          attempt++;
          const rateLimitResult = await this.processProfilesWithRateLimiting(
            deduplicatedProfiles,
            projectId,
            jobName,
            timestamp,
            origin,
            apiToken,
          );
          createdCandidateIds = rateLimitResult.createdCandidateIds ?? [];
          failedProfiles = rateLimitResult.failedProfiles;
          success = true;
        } catch (error: any) {
          console.log('error has been thrown and will do this in another shot');
          if (attempt >= MAX_ATTEMPTS) {
            throw error; // Re-throw on final attempt
          }
          // Exponential backoff delay
          const delay = Math.pow(2, attempt) * 1000;

          console.log(`Attempt ${attempt} failed, retrying in ${delay}ms...`);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
      // Add delay between GraphQL requests to avoid overloading the API
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return { candidateIds: createdCandidateIds, failedProfiles };
    } catch (error: any) {
      console.error(
        `Error processing mini-chunk in chunk ${chunkNumber}:`,
        error,
      );
      return {
        candidateIds: [],
        failedProfiles: candidates.map((candidate) =>
          this.describeFailedProfile(candidate, error),
        ),
      };
    }
  }

  async processProfilesWithRateLimiting(
    data: PersonCandidateDraft[],
    projectId: string,
    jobName: string,
    timestamp: string,
    origin: string,
    apiToken: string,
  ): Promise<{
    manyPersonObjects: PersonCreateInput[];
    manyCandidateObjects: CandidateCreateInput[];
    allPersonObjects: PersonNode[];
    timestamp: string;
    createdCandidateIds: string[];
    failedProfiles: FailedUploadProfile[];
  }> {
    console.log('Queue has begun to be processed. ');

    // Reset processing stats for new batch
    this.resetProcessingStats();

    try {
      const jobObject =
        await this.candidateWorkspaceGraphQLService.getJobDetails(
          projectId,
          jobName,
          apiToken,
        );

      if (!jobObject || !jobObject.id) {
        throw new Error(
          `Project not found or invalid for projectId: ${projectId}, jobName: ${jobName}`,
        );
      }
      const tracking = {
        personIdMap: new Map<string, string>(),
        candidateIdMap: new Map<string, string>(),
        patchedPersonIds: new Set<string>(),
        failedProfiles: [] as FailedUploadProfile[],
      };
      console.log(
        'This is tracking of uniqueStringKey in process Profiles WithRateLimiting:',
        data.map((x) => x.uniqueStringKey),
      );
      const results = await this.processBatches(
        data,
        jobObject,
        tracking,
        origin,
        apiToken,
      );

      const recruiterId = jobObject.recruiterId;
      console.log('recruiterId:', recruiterId);

      // Display processing summary
      this.displayProcessingSummary();

      const createdCandidateIds = Array.from(tracking.candidateIdMap.values());

      return {
        ...results,
        timestamp,
        createdCandidateIds,
        failedProfiles: tracking.failedProfiles,
      };
    } catch (error: any) {
      console.error('Error in profile processing:', error);
      throw error;
    }
  }

  private displayProcessingSummary(): void {
    if (!this.processingStats) {
      console.log('No processing statistics available');
      return;
    }

    console.log('\n' + '='.repeat(60));
    console.log('📊 CANDIDATE PROCESSING SUMMARY');
    console.log('='.repeat(60));
    console.log(
      `📥 Total candidates processed: ${this.processingStats.totalCandidates}`,
    );
    console.log(
      `🔄 Duplicates removed: ${this.processingStats.duplicatesRemoved}`,
    );
    console.log('');
    console.log('👥 PEOPLE:');
    console.log(
      `   ✅ People to create: ${this.processingStats.peopleToCreate}`,
    );
    console.log(
      `   ⏭️  People to skip (existing): ${this.processingStats.peopleToSkip}`,
    );
    console.log('');
    console.log('🎯 CANDIDATES:');
    console.log(
      `   ✅ Candidates to create: ${this.processingStats.candidatesToCreate}`,
    );
    console.log(
      `   ⏭️  Candidates to skip (existing): ${this.processingStats.candidatesToSkip}`,
    );
    console.log('');
    console.log('📈 SUMMARY:');
    console.log(
      `   Total unique profiles: ${this.processingStats.totalCandidates - this.processingStats.duplicatesRemoved}`,
    );
    console.log(
      `   New people created: ${this.processingStats.peopleToCreate}`,
    );
    console.log(
      `   New candidates created: ${this.processingStats.candidatesToCreate}`,
    );
    console.log('='.repeat(60) + '\n');
  }

  private resetProcessingStats(): void {
    this.processingStats = {
      totalCandidates: 0,
      duplicatesRemoved: 0,
      peopleToCreate: 0,
      peopleToSkip: 0,
      candidatesToCreate: 0,
      candidatesToSkip: 0,
    };
  }

  private async refreshTableData(recruiterId: string, apiToken: string) {
    const serverBaseUrl =
      process.env.SERVER_BASE_URL || 'http://localhost:3000';
    await axios.post(
      `${serverBaseUrl}/candidate-sourcing/refresh-table-data`,
      { recruiterId },
      { headers: { Authorization: `Bearer ${apiToken}` } },
    );
  }
  private async processPeopleBatch(
    batch: PersonCandidateDraft[],
    uniqueStringKeys: string[],
    results: any,
    tracking: any,
    apiToken: string,
    candidatesLookup: CandidateUploadLookup,
  ) {
    try {
      console.log('This is tracking in processPeopleBatch:', tracking);

      const personDetailsMap =
        await this.personService.batchGetPersonDetailsByStringKeys(
          uniqueStringKeys,
          apiToken,
        );

      const linkedinIdentities = [
        ...new Set(
          batch.flatMap((profile) =>
            collectLinkedinIdentityKeysFromProfile(profile),
          ),
        ),
      ];
      let personByLinkedin = new Map<string, PersonNode>();
      if (linkedinIdentities.length > 0) {
        try {
          personByLinkedin =
            await this.personService.batchGetPersonDetailsByLinkedinIdentities(
              linkedinIdentities,
              apiToken,
            );
        } catch (error: any) {
          console.log(
            'Error during LinkedIn person pre-check:',
            (error as any)?.message || error,
          );
        }
      }

      console.log('Person Details Map size:', personDetailsMap.size);
      console.log(
        'Person Details Map keys:',
        Array.from(personDetailsMap.keys()),
      );
      console.log('Person LinkedIn Map size:', personByLinkedin.size);
      const peopleToCreate: PersonCreateInput[] = [];
      const peopleKeys: string[] = [];
      let peopleToSkip = 0;

      for (const profile of batch) {
        const key = profile?.uniqueStringKey;

        if (!key) continue;

        // This row names its Person; the Candidate step links exactly that one
        if (readCrmPersonId(profile)) {
          peopleToSkip++;
          continue;
        }

        // Nothing says who this is. Creating a blank Person helps nobody; the
        // Candidate step reports the row as failed
        if (
          !canIdentifyPerson(
            normalizePersonIdentity(this.buildUploadPersonIdentity(profile)),
          )
        ) {
          continue;
        }

        // One bad profile must not abort the rest of the upload batch
        try {
          const existingCandForPerson = findExistingCandidateForUpload(
            candidatesLookup,
            profile,
            this.dataProcessingUtils,
          ) as UploadExistingCandidateNode | undefined;
          const personByKey = personDetailsMap?.get(key);
          const personByLi = findExistingPersonByLinkedinIdentity(
            profile,
            personByLinkedin,
          );
          if (existingCandForPerson?.peopleId) {
            tracking.personIdMap.set(key, existingCandForPerson.peopleId);
            const existingPerson =
              (personByKey?.id === existingCandForPerson.peopleId
                ? personByKey
                : null) ||
              (personByLi?.id === existingCandForPerson.peopleId
                ? personByLi
                : null) ||
              existingCandForPerson.people;
            await this.fillMissingPersonFields(
              existingPerson,
              profile,
              tracking,
              apiToken,
            );
            peopleToSkip++;
            continue;
          }

          const reusablePerson =
            personByKey?.id && personByKey?.name?.firstName
              ? personByKey
              : personByLi?.id
                ? personByLi
                : null;

          if (!reusablePerson) {
            console.log(
              'Person object not found or incomplete, creating new person for key:',
              profile?.uniqueStringKey,
            );
            const personNode = mapArxCandidateToPersonNode(profile);
            peopleToCreate.push(personNode);
            peopleKeys.push(key);
            results.manyPersonObjects.push(personNode);
          } else {
            console.log(
              'Using existing person for key:',
              profile?.uniqueStringKey,
              'personId:',
              reusablePerson.id,
              personByLi?.id === reusablePerson.id
                ? '(linkedin match)'
                : '(uniqueStringKey match)',
            );
            results.allPersonObjects.push(reusablePerson);
            tracking.personIdMap.set(key, reusablePerson.id);
            await this.fillMissingPersonFields(
              reusablePerson,
              profile,
              tracking,
              apiToken,
            );
            peopleToSkip++;
          }
        } catch (error: any) {
          console.warn(
            `Skipping person profile ${key} after error:`,
            (error as { message?: string })?.message || error,
          );
        }
      }

      // Update processing stats
      if (this.processingStats) {
        this.processingStats.peopleToCreate += peopleToCreate.length;
        this.processingStats.peopleToSkip += peopleToSkip;
      }

      console.log('People to create:', peopleToCreate.length);
      console.log('People to skip (existing):', peopleToSkip);
      if (peopleToCreate.length > 0) {
        await this.createPeopleWithDuplicateHandling(
          peopleToCreate,
          peopleKeys,
          tracking,
          apiToken,
        );
      }

      console.log(
        'Final tracking.personIdMap after people processing:',
        tracking.personIdMap,
      );
      console.log(
        'Final tracking.personIdMap size:',
        tracking.personIdMap.size,
      );
    } catch (error: any) {
      console.log('Error processing people batch1:', error.data);
      console.log('Error processing people batch2:', error.message);
    }
  }

  private async fillMissingPersonFields(
    existingPerson:
      | PersonNode
      | PersonCreateInput
      | Record<string, unknown>
      | null
      | undefined,
    incomingProfileOrPerson: PersonCandidateDraft | PersonCreateInput,
    tracking: { patchedPersonIds?: Set<string> },
    apiToken: string,
  ): Promise<void> {
    const personId = (existingPerson as { id?: string } | null | undefined)?.id;
    if (!personId) {
      return;
    }
    if (!tracking.patchedPersonIds) {
      tracking.patchedPersonIds = new Set<string>();
    }
    if (tracking.patchedPersonIds.has(personId)) {
      return;
    }

    const incomingPerson =
      incomingProfileOrPerson &&
      typeof incomingProfileOrPerson === 'object' &&
      ('linkedinLink' in incomingProfileOrPerson ||
        'emails' in incomingProfileOrPerson)
        ? incomingProfileOrPerson
        : mapArxCandidateToPersonNode(incomingProfileOrPerson);
    const patch = buildMissingPersonPatch(
      existingPerson as Record<string, unknown>,
      incomingPerson as Record<string, unknown>,
    );
    if (Object.keys(patch).length === 0) {
      return;
    }

    try {
      await this.staticGraphQLService.executeGraphQL(
        mutationToUpdateOnePerson,
        { idToUpdate: personId, input: patch },
        apiToken,
      );
      tracking.patchedPersonIds.add(personId);
      console.log(
        `Filled missing person fields for ${personId}:`,
        Object.keys(patch),
      );
    } catch (error: any) {
      console.log(
        `Error filling missing person fields for ${personId}:`,
        (error as any)?.message || error,
      );
    }
  }

  private async fillMissingCandidateFields(
    existingCandidate: UploadExistingCandidateNode,
    incomingCandidate: Record<string, unknown>,
    personId: string | undefined,
    tracking: { patchedPersonIds?: Set<string> },
    incomingProfile: PersonCandidateDraft,
    apiToken: string,
  ): Promise<void> {
    const candidatePatch = buildMissingCandidatePatch(
      existingCandidate as unknown as Record<string, unknown>,
      {
        ...incomingCandidate,
        ...(personId && !existingCandidate.peopleId
          ? { peopleId: personId }
          : {}),
      },
    );

    if (Object.keys(candidatePatch).length > 0) {
      try {
        await this.staticGraphQLService.executeGraphQL(
          graphQltoUpdateOneCandidate,
          { idToUpdate: existingCandidate.id, input: candidatePatch },
          apiToken,
        );
        console.log(
          `Filled missing candidate fields for ${existingCandidate.id}:`,
          Object.keys(candidatePatch),
        );
      } catch (error: any) {
        console.log(
          `Error filling missing candidate fields for ${existingCandidate.id}:`,
          (error as any)?.message || error,
        );
      }
    }

    const resolvedPersonId = existingCandidate.peopleId || personId;
    if (!resolvedPersonId) {
      return;
    }
    await this.fillMissingPersonFields(
      existingCandidate.people,
      incomingProfile,
      tracking,
      apiToken,
    );
  }

  /**
   * Creates people while tolerating email and LinkedIn identity collisions.
   *
   * The person table enforces uniqueness on primaryEmail, but callers only
   * skip creation based on uniqueStringKey. A person that already exists under
   * a different key (or a duplicate email / LinkedIn identity inside the same
   * batch) would otherwise make the atomic bulk insert roll back the ENTIRE
   * batch, leaving every unrelated new person (and their candidates) with no
   * linked person.
   *
   * Strategy:
   *   1. Reuse people that already exist in the DB by email or LinkedIn.
   *   2. Drop duplicate emails / LinkedIn identities within the batch
   *      (linked after creation).
   *   3. Attempt a single bulk insert (fast path).
   *   4. If the bulk insert fails, insert row-by-row so a single duplicate
   *      cannot sink the rest of the batch, recovering existing ids by email
   *      or LinkedIn.
   */
  private async createPeopleWithDuplicateHandling(
    peopleToCreate: PersonCreateInput[],
    peopleKeys: string[],
    tracking: any,
    apiToken: string,
  ): Promise<void> {
    const emails = peopleToCreate
      .map((person) => (person.emails?.primaryEmail || '').toLowerCase().trim())
      .filter(Boolean);
    const linkedinIdentities = [
      ...new Set(
        peopleToCreate.flatMap((person) =>
          collectLinkedinIdentityKeysFromProfile(
            person as unknown as Record<string, unknown>,
          ),
        ),
      ),
    ];

    let existingByEmail = new Map<string, any>();
    if (emails.length > 0) {
      try {
        existingByEmail =
          await this.personService.batchGetPersonDetailsByEmails(
            emails,
            apiToken,
          );
      } catch (error: any) {
        console.log(
          'Error during email pre-check before createPeople:',
          (error as any)?.message || error,
        );
      }
    }

    let existingByLinkedin = new Map<string, PersonNode>();
    if (linkedinIdentities.length > 0) {
      try {
        existingByLinkedin =
          await this.personService.batchGetPersonDetailsByLinkedinIdentities(
            linkedinIdentities,
            apiToken,
          );
      } catch (error: any) {
        console.log(
          'Error during LinkedIn pre-check before createPeople:',
          (error as any)?.message || error,
        );
      }
    }

    const toInsertPeople: PersonCreateInput[] = [];
    const toInsertKeys: string[] = [];
    const linkContext: UploadPersonLinkContext = {
      keyToEmail: new Map<string, string>(),
      emailToKeys: new Map<string, string[]>(),
      keyToLinkedin: new Map<string, string>(),
      linkedinToKeys: new Map<string, string[]>(),
    };
    const emailsQueuedForInsert = new Set<string>();
    const linkedinsQueuedForInsert = new Set<string>();

    for (let i = 0; i < peopleToCreate.length; i++) {
      const person = peopleToCreate[i];
      const key = peopleKeys[i];
      const email = (person.emails?.primaryEmail || '').toLowerCase().trim();
      const identityKeys = collectLinkedinIdentityKeysFromProfile(
        person as unknown as Record<string, unknown>,
      );
      const canonicalLinkedin = identityKeys[0] || '';

      if (email) {
        linkContext.keyToEmail.set(key, email);
        const keysForEmail = linkContext.emailToKeys.get(email) || [];
        keysForEmail.push(key);
        linkContext.emailToKeys.set(email, keysForEmail);
      }
      if (canonicalLinkedin) {
        linkContext.keyToLinkedin.set(key, canonicalLinkedin);
      }
      for (const identityKey of identityKeys) {
        const keysForLinkedin =
          linkContext.linkedinToKeys.get(identityKey) || [];
        keysForLinkedin.push(key);
        linkContext.linkedinToKeys.set(identityKey, keysForLinkedin);
      }

      const existingPerson =
        (email ? existingByEmail.get(email) : null) ||
        findExistingPersonByLinkedinIdentity(
          person as unknown as Record<string, unknown>,
          existingByLinkedin,
        );
      if (existingPerson?.id) {
        this.linkPersonIdToRelatedKeys(
          key,
          existingPerson.id,
          linkContext,
          tracking,
        );
        await this.fillMissingPersonFields(
          existingPerson,
          person,
          tracking,
          apiToken,
        );
        console.log(
          `Identity pre-check: reusing existing person for key ${key}: ${existingPerson.id}`,
        );
        if (this.processingStats) {
          this.processingStats.peopleToCreate = Math.max(
            0,
            this.processingStats.peopleToCreate - 1,
          );
          this.processingStats.peopleToSkip += 1;
        }
        continue;
      }

      if (email && emailsQueuedForInsert.has(email)) {
        console.log(
          `Email pre-check: duplicate email within batch for key ${key} (${email}), will link after creation`,
        );
        if (this.processingStats) {
          this.processingStats.peopleToCreate = Math.max(
            0,
            this.processingStats.peopleToCreate - 1,
          );
        }
        continue;
      }

      if (
        canonicalLinkedin &&
        linkedinsQueuedForInsert.has(canonicalLinkedin)
      ) {
        console.log(
          `LinkedIn pre-check: duplicate LinkedIn within batch for key ${key} (${canonicalLinkedin}), will link after creation`,
        );
        if (this.processingStats) {
          this.processingStats.peopleToCreate = Math.max(
            0,
            this.processingStats.peopleToCreate - 1,
          );
        }
        continue;
      }

      if (email) {
        emailsQueuedForInsert.add(email);
      }
      if (canonicalLinkedin) {
        linkedinsQueuedForInsert.add(canonicalLinkedin);
      }
      toInsertPeople.push(person);
      toInsertKeys.push(key);
    }

    if (toInsertPeople.length === 0) {
      console.log('No new people to insert after email/LinkedIn pre-check');
      return;
    }

    const bulkSucceeded = await this.bulkCreateAndLinkPeople(
      toInsertPeople,
      toInsertKeys,
      linkContext,
      tracking,
      apiToken,
    );

    if (bulkSucceeded) {
      return;
    }

    console.log(
      `Bulk createPeople failed, creating ${toInsertPeople.length} people individually`,
    );
    await this.createPeopleIndividually(
      toInsertPeople,
      toInsertKeys,
      linkContext,
      tracking,
      apiToken,
    );
  }

  private async bulkCreateAndLinkPeople(
    people: PersonCreateInput[],
    keys: string[],
    linkContext: UploadPersonLinkContext,
    tracking: any,
    apiToken: string,
  ): Promise<boolean> {
    try {
      const response = await this.personService.createPeople(people, apiToken);
      const createdPeople = response?.data?.data?.createPeople;

      if (Array.isArray(createdPeople) && createdPeople.length > 0) {
        createdPeople.forEach((person: any, idx: number) => {
          if (!person?.id) {
            console.log(
              `No ID found for created person at index ${idx}:`,
              JSON.stringify(person, null, 2),
            );
            return;
          }

          const returnedKey = person?.uniqueStringKey || keys[idx];
          this.linkPersonIdToRelatedKeys(
            returnedKey,
            person.id,
            linkContext,
            tracking,
          );
        });
        return true;
      }

      if (response?.data?.errors) {
        console.log(
          'Bulk createPeople returned errors:',
          response.data.errors?.map((error: any) => error?.message).join('; '),
        );
        return false;
      }

      console.log(
        'Bulk createPeople returned no data and no errors, treating as failure',
      );
      return false;
    } catch (error: any) {
      console.log(
        'Bulk createPeople threw an error:',
        (error as any)?.message || error,
      );
      return false;
    }
  }

  private async createPeopleIndividually(
    people: PersonCreateInput[],
    keys: string[],
    linkContext: UploadPersonLinkContext,
    tracking: any,
    apiToken: string,
  ): Promise<void> {
    for (let i = 0; i < people.length; i++) {
      const person = people[i];
      const key = keys[i];

      if (tracking.personIdMap.has(key)) {
        continue;
      }

      try {
        const response = await this.personService.createPeople(
          [person],
          apiToken,
        );
        const createdPerson = response?.data?.data?.createPeople?.[0];

        if (createdPerson?.id) {
          this.linkPersonIdToRelatedKeys(
            key,
            createdPerson.id,
            linkContext,
            tracking,
          );
          console.log(
            `Individually created person for key ${key}: ${createdPerson.id}`,
          );
          continue;
        }

        console.log(
          `Individual createPeople failed for key ${key}, attempting to find existing person`,
        );
        await this.recoverExistingPersonId(
          key,
          person,
          linkContext,
          tracking,
          apiToken,
        );
      } catch (error: any) {
        console.log(
          `Error creating person individually for key ${key}:`,
          (error as any)?.message || error,
        );
        await this.recoverExistingPersonId(
          key,
          person,
          linkContext,
          tracking,
          apiToken,
        );
      }
    }
  }

  private async recoverExistingPersonId(
    key: string,
    person: PersonCreateInput,
    linkContext: UploadPersonLinkContext,
    tracking: any,
    apiToken: string,
  ): Promise<void> {
    const email = (linkContext.keyToEmail.get(key) || '').toLowerCase().trim();
    const linkedinIdentity = linkContext.keyToLinkedin.get(key) || '';
    console.log(
      `Attempting to find existing person for key: ${key}, email: ${email}, linkedin: ${linkedinIdentity}`,
    );
    try {
      let existingPerson: PersonNode | null = null;

      if (email) {
        const existingByEmail =
          await this.personService.batchGetPersonDetailsByEmails(
            [email],
            apiToken,
          );
        existingPerson =
          existingByEmail.get(email.toLowerCase().trim()) || null;
      }

      if (!existingPerson && linkedinIdentity) {
        const existingByLinkedin =
          await this.personService.batchGetPersonDetailsByLinkedinIdentities(
            collectLinkedinIdentityKeysFromProfile(
              person as unknown as Record<string, unknown>,
            ),
            apiToken,
          );
        existingPerson =
          findExistingPersonByLinkedinIdentity(
            person as unknown as Record<string, unknown>,
            existingByLinkedin,
          ) || null;
      }

      if (!existingPerson) {
        const existingByKey =
          await this.personService.batchGetPersonDetailsByStringKeys(
            [key],
            apiToken,
          );
        existingPerson = existingByKey.get(key) || null;
      }

      if ((existingPerson as PersonNode | null)?.id) {
        const personId = (existingPerson as PersonNode).id;
        this.linkPersonIdToRelatedKeys(key, personId, linkContext, tracking);
        console.log(`Found existing person for ${key}: ${personId}`);
      } else {
        console.log(
          `No existing person found for ${key} after creation failure`,
        );
      }
    } catch (error: any) {
      console.log(
        `Error finding existing person for ${key}:`,
        (error as any)?.message || error,
      );
    }
  }

  /**
   * Links a resolved personId to a key and to any other keys in the same batch
   * that shared the same email or LinkedIn identity (intra-batch duplicates
   * that were not inserted).
   */
  private linkPersonIdToRelatedKeys(
    key: string,
    personId: string,
    linkContext: UploadPersonLinkContext,
    tracking: any,
  ): void {
    if (key) {
      tracking.personIdMap.set(key, personId);
    }

    const relatedKeys = new Set<string>();
    const normalizedEmail = (linkContext.keyToEmail.get(key) || '')
      .toLowerCase()
      .trim();
    if (normalizedEmail) {
      for (const relatedKey of linkContext.emailToKeys.get(normalizedEmail) ||
        []) {
        relatedKeys.add(relatedKey);
      }
    }

    const linkedinIdentity = linkContext.keyToLinkedin.get(key) || '';
    if (linkedinIdentity) {
      for (const relatedKey of linkContext.linkedinToKeys.get(
        linkedinIdentity,
      ) || []) {
        relatedKeys.add(relatedKey);
      }
    }
    for (const [identity, keys] of linkContext.linkedinToKeys.entries()) {
      if (keys.includes(key) || identity === linkedinIdentity) {
        for (const relatedKey of keys) {
          relatedKeys.add(relatedKey);
        }
      }
    }

    for (const relatedKey of relatedKeys) {
      if (!tracking.personIdMap.has(relatedKey)) {
        tracking.personIdMap.set(relatedKey, personId);
        console.log(`Linked personId ${personId} to related key ${relatedKey}`);
      }
    }
  }

  private async processCandidatesBatch(
    batch: PersonCandidateDraft[],
    jobObject: Project,
    results: any,
    tracking: any,
    origin: string,
    apiToken: string,
    candidatesLookup: CandidateUploadLookup,
  ) {
    try {
      console.log('Starting processCandidatesBatch with jobObject:', jobObject);
      if (!jobObject) {
        throw new Error('jobObject is undefined in processCandidatesBatch');
      }
      if (!jobObject.id) {
        throw new Error(
          `jobObject.id is undefined in processCandidatesBatch. jobObject: ${JSON.stringify(jobObject)}`,
        );
      }
      const recruiterId = jobObject.recruiterId;
      if (!recruiterId) {
        console.warn('No recruiterId found in jobObject');
      }

      console.log('This is tracking in processCandidatesBatch:', tracking);

      console.log(
        'Checking candidates with keys:',
        batch.map((p) => p?.uniqueStringKey),
      );
      console.log('Using precomputed candidates lookup for upload batch');
      const workspaceId = await this.getWorkspaceIdFromToken(apiToken);
      console.log('Workspace ID:', workspaceId);

      const whatsapp_key =
        (await this.workspaceQueryService.getWorkspaceApiKey(
          workspaceId,
          'whatsapp_key',
        )) ||
        process.env.DEFAULT_WHATSAPP_CLIENT ||
        'whatsapp-unipile';
      console.log('whatsapp_key:', whatsapp_key);

      const candidatesToCreate: CandidateCreateInput[] = [];
      const candidateKeys: string[] = [];

      for (const profile of batch) {
        const key = profile?.uniqueStringKey;

        if (!key) continue;

        // One bad profile must not abort the rest of the upload batch
        try {
          console.log('This is the candidates uniqueStringKey:', key);
          // console.log("This is the candidates candidatesMap:", candidatesMap);
          let existingCandidate = findExistingCandidateForUpload(
            candidatesLookup,
            profile,
            this.dataProcessingUtils,
          ) as UploadExistingCandidateNode | undefined;
          let personId = tracking.personIdMap.get(key);

          console.log(`- personId: ${personId}`);
          console.log(
            `- existingCandidate: ${existingCandidate ? 'found' : 'not found'}`,
          );

          // Reached when the batch create refused this Person, or the row names
          // an existing one
          if (!personId) {
            personId = await this.resolveUploadPerson(
              profile,
              workspaceId,
              tracking,
              apiToken,
            );
            tracking.personIdMap.set(key, personId);

            if (!existingCandidate) {
              existingCandidate = await this.findProjectCandidateByPersonId(
                personId,
                jobObject.id,
                apiToken,
              );
            }
          }

          console.log(`- Final personId: ${personId}`);
          console.log(
            `- Will create candidate: ${!existingCandidate ? 'YES' : 'NO'}`,
          );

          // If a spreadsheet-import candidate already exists but is not linked to a person, link it now.
          if (
            existingCandidate &&
            profile?.creationSource === 'spreadsheet_import' &&
            personId &&
            !existingCandidate?.peopleId
          ) {
            try {
              console.log(
                `Linking existing candidate ${existingCandidate.id} to person ${personId} (spreadsheet import).`,
              );
              await this.staticGraphQLService.executeGraphQL(
                graphQltoUpdateOneCandidate,
                {
                  idToUpdate: existingCandidate.id,
                  input: { peopleId: personId },
                },
                apiToken,
              );
            } catch (error: any) {
              console.warn(
                `Failed linking existing candidate ${existingCandidate.id} to person ${personId}:`,
                error?.message || error,
              );
            }
          }

          // Every new candidate has a Person by now: a row without one has thrown
          if (!existingCandidate) {
            const { unmappedCandidateObject } = await generateCompleteMappings(
              profile,
              jobObject,
            );
            const { candidateNode } = await processArxCandidate(
              profile,
              jobObject,
              whatsapp_key,
            );
            const otherFields = buildOtherFieldsFromUnmapped(
              unmappedCandidateObject.filter(
                (field) => field.key !== CRM_PERSON_ID_KEY,
              ),
            );
            const enrollOutreach = isOutreachSourcingEnrollment(
              origin,
              jobObject,
            );
            const experimentConfig = readProjectExperimentConfig(
              jobObject as {
                outreachConfig?: unknown;
                experimentConfig?: string | null;
              },
            );
            const linkedinProfileIdForVariant =
              extractLinkedinProfileId(
                (
                  profile as PersonCandidateDraft & {
                    linkedinProfileId?: string;
                  }
                ).linkedinProfileId,
              ) ||
              extractLinkedinProfileId(profile.linkedinUrl) ||
              extractLinkedinProfileId(profile.profileUrl) ||
              '';
            const experimentVariant =
              enrollOutreach &&
              experimentConfig?.status === 'running' &&
              linkedinProfileIdForVariant
                ? assignOutreachExperimentVariant({
                    seed: linkedinProfileIdForVariant,
                    split: experimentConfig.split,
                  })
                : null;

            const candidateWithOtherFields = {
              ...candidateNode,
              peopleId: personId,
              otherFields,
              // Sales outreach to LinkedIn leads runs and reports on LinkedIn
              ...(enrollOutreach && linkedinProfileIdForVariant
                ? { messagingChannel: MessagingChannel.LINKEDIN_CONNECT }
                : {}),
              ...(enrollOutreach
                ? buildOutreachQueuedCreateFields({
                    ...(profile as PersonCandidateDraft &
                      LinkedinEnrollmentSignals),
                    linkedinUrl: profile.linkedinUrl,
                    profileUrl: profile.profileUrl,
                    linkedinProfileId: (
                      profile as PersonCandidateDraft & {
                        linkedinProfileId?: string;
                      }
                    ).linkedinProfileId,
                    experimentVariant,
                  })
                : {}),
            };
            candidatesToCreate.push(candidateWithOtherFields);
            candidateKeys.push(key);
            results.manyCandidateObjects.push(candidateWithOtherFields);
            console.log(
              `- Candidate personId: ${candidateWithOtherFields.peopleId}`,
            );
          } else if (existingCandidate) {
            const { candidateNode } = await processArxCandidate(
              profile,
              jobObject,
              whatsapp_key,
            );
            await this.fillMissingCandidateFields(
              existingCandidate,
              candidateNode as unknown as Record<string, unknown>,
              personId,
              tracking,
              profile,
              apiToken,
            );
            tracking.candidateIdMap.set(key, existingCandidate?.id);
          }
        } catch (error: any) {
          console.warn(
            `Skipping candidate profile ${key} after error:`,
            (error as { message?: string })?.message || error,
          );
          tracking.failedProfiles.push(
            this.describeFailedProfile(profile, error),
          );
        }
      }

      console.log('Candidates to create:', candidatesToCreate.length);
      console.log('Candidates candidateKeys:', candidateKeys);
      console.log('tracking.candidateIdMap:', tracking.candidateIdMap);

      if (candidatesToCreate.length > 0) {
        console.log(`Creating ${candidatesToCreate.length} candidates...`);
        const response = await this.createCandidates(
          candidatesToCreate,
          apiToken,
        );

        if (response?.data?.data?.createCandidates) {
          response.data.data.createCandidates.forEach(
            (candidate: { id: any }, idx: any) => {
              console.log(
                `Setting candidateId for key ${candidateKeys[idx]}: ${candidate?.id}`,
              );
              if (candidate?.id) {
                tracking.candidateIdMap.set(candidateKeys[idx], candidate.id);
              }
            },
          );
        } else {
          console.log('No candidates were created in the response');
        }

        // The batch is saved all or nothing: when it is refused, save the rows
        // one by one so that one bad row does not cost the others
        const errorByKey = new Map<string, string>();
        const batchError = response?.data?.errors?.[0]?.message;

        if (batchError && candidatesToCreate.length > 1) {
          for (const [index, candidate] of candidatesToCreate.entries()) {
            const rowResponse = await this.createCandidates(
              [candidate],
              apiToken,
            );
            const createdId =
              rowResponse?.data?.data?.createCandidates?.[0]?.id;

            if (createdId) {
              tracking.candidateIdMap.set(candidateKeys[index], createdId);
            } else {
              errorByKey.set(
                candidateKeys[index],
                rowResponse?.data?.errors?.[0]?.message ?? batchError,
              );
            }
          }
        }

        // createCandidates logs and swallows its errors, so look at what is
        // missing rather than at the response
        for (const key of candidateKeys) {
          const profile = batch.find(
            ({ uniqueStringKey }) => uniqueStringKey === key,
          );

          if (profile && !tracking.candidateIdMap.has(key)) {
            tracking.failedProfiles.push(
              this.describeFailedProfile(
                profile,
                errorByKey.get(key) ??
                  batchError ??
                  'The candidate could not be created',
              ),
            );
          }
        }
      } else {
        console.log(
          'No candidates to create - candidatesToCreate array is empty',
        );
      }
    } catch (error: any) {
      console.log('Error processing candidates batch:1', error.data);
      console.log('Error processing candidates batch:2', error);
      console.log('Error processing candidates batch:3', error?.response?.data);
      console.log('Error processing candidates batch:4', error.message);
    }
  }

  private async resolveUploadPerson(
    profile: PersonCandidateDraft,
    workspaceId: string,
    tracking: { patchedPersonIds?: Set<string> },
    apiToken: string,
  ): Promise<string> {
    const resolution = await this.personResolverService.resolveOne({
      workspaceId,
      identity: this.buildUploadPersonIdentity(profile),
    });

    if (resolution.outcome === 'missing') {
      throw new Error('No name, email, phone or LinkedIn to create a Person');
    }

    if (resolution.outcome === 'created') {
      // The resolver stores identity only; add title, location and the rest
      await this.fillMissingPersonFields(
        { id: resolution.personId },
        profile,
        tracking,
        apiToken,
      );
    }

    return resolution.personId;
  }

  private buildUploadPersonIdentity(
    profile: PersonCandidateDraft,
  ): PersonIdentity {
    const person = mapArxCandidateToPersonNode(profile);

    return {
      personId: readCrmPersonId(profile),
      uniqueStringKey: person.uniqueStringKey,
      name:
        `${person.name?.firstName ?? ''} ${person.name?.lastName ?? ''}`.trim() ||
        profile.fullName,
      email: person.emails?.primaryEmail,
      // Uploads keep the country code but drop its "+"
      phone: person.phones?.primaryPhoneNumber
        ? `+${person.phones.primaryPhoneNumber.replace(/^\+/, '')}`
        : null,
      linkedinUrl: person.linkedinLink?.primaryLinkUrl,
      companyName: person.jobCompanyName,
    };
  }

  private async findProjectCandidateByPersonId(
    personId: string,
    projectId: string,
    apiToken: string,
  ): Promise<UploadExistingCandidateNode | undefined> {
    const response = await this.staticGraphQLService.executeGraphQL(
      graphqlToFetchAllCandidateData,
      {
        filter: {
          and: [
            { projectId: { eq: projectId } },
            { peopleId: { eq: personId } },
          ],
        },
        limit: 1,
      },
      apiToken,
    );

    return response?.data?.data?.candidates?.edges?.[0]?.node;
  }

  private describeFailedProfile(
    profile: PersonCandidateDraft,
    error: unknown,
  ): FailedUploadProfile {
    return {
      name:
        profile.fullName ||
        `${profile.firstName ?? ''} ${profile.lastName ?? ''}`.trim() ||
        'Unnamed profile',
      error: error instanceof Error ? error.message : String(error),
    };
  }

  async createCandidates(
    manyCandidateObjects: CandidateCreateInput[],
    apiToken: string,
  ): Promise<any> {
    console.log('Creating candidates, count:', manyCandidateObjects?.length);
    // An empty name is refused by the CRM; left out, it defaults to blank
    const graphqlVariables = {
      data: manyCandidateObjects.map(({ name, ...candidate }) =>
        isNonEmptyString(name) ? { name, ...candidate } : candidate,
      ),
    };
    try {
      const response = await this.staticGraphQLService.executeGraphQL(
        CreateManyCandidates,
        graphqlVariables,
        apiToken,
      );

      return response;
    } catch (error: any) {
      console.log('Error in creating candidates1', error?.data);
      console.log('Error in creating candidates2', error?.message);
      console.log('Error in creating candidates3', error);
    }
  }

  async updateCandidateFieldValue(
    candidateId: string,
    fieldName: string,
    value: any,
    apiToken: string,
  ): Promise<any> {
    try {
      console.log('Going to update otherFields field:', fieldName);

      if (fieldName === 'mobilePhone') {
        return this.handlePhoneNumberUpdate(candidateId, value, apiToken);
      }

      const candidate = await this.otherFieldsService.fetchCandidateById(
        candidateId,
        apiToken,
      );

      const merged = await this.otherFieldsService.patchCandidateOtherFields(
        candidateId,
        { [toOtherFieldsKey(fieldName)]: value },
        apiToken,
        candidate
          ? this.otherFieldsService.resolveOtherFields(candidate)
          : undefined,
      );

      return { success: true, otherFields: merged };
    } catch (error: any) {
      console.error('Error updating candidate field value:', error);
      throw error;
    }
  }

  async handlePhoneNumberUpdate(
    candidateId: string,
    value: string,
    apiToken: string,
  ): Promise<any> {
    try {
      console.log(
        'Going to update phone number for candidate:',
        candidateId,
        value,
      );
      const candidateResponse = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        { filter: { id: { eq: candidateId } } },
        apiToken,
      );

      const candidateNode =
        candidateResponse?.data?.data?.candidates?.edges[0]?.node;
      const personId = candidateNode?.peopleId;
      const currentCountry =
        candidateNode?.people?.phones?.primaryPhoneCountryCode;
      const typedPhone = String(value ?? '').trim();
      // A number typed without a country stays in the person's current one
      const e164 = parsePhoneInput(
        typedPhone,
        isValidCountryCode(currentCountry ?? '') ? currentCountry : undefined,
      );

      if (!personId) {
        return {
          success: false,
          message: 'Person id missing for phoneNumber',
        };
      }

      if (typedPhone !== '' && e164 === null) {
        throw new BadRequestException(
          `${typedPhone} is not a valid phone number. Include the country code, for example +91 98765 43210`,
        );
      }

      await this.updatePersonPhoneNumber(
        personId,
        // The country is saved with the number: a new number under the old
        // country would reach a stranger
        {
          ...(e164
            ? toPhonesField(e164)
            : {
                primaryPhoneNumber: '',
                primaryPhoneCallingCode: '',
                primaryPhoneCountryCode: '',
              }),
          // Left out, the save clears them
          additionalPhones:
            candidateNode?.people?.phones?.additionalPhones ?? undefined,
        },
        apiToken,
      );

      return { success: true };
    } catch (error: any) {
      console.error('Error updating phone number fields:', error);
      throw error;
    }
  }

  /**
   * Update person phone number
   */
  private async updatePersonPhoneNumber(
    personId: string,
    phoneData: {
      primaryPhoneNumber: string;
      primaryPhoneCountryCode?: string;
      primaryPhoneCallingCode?: string;
      additionalPhones?: Array<{
        number: string;
        callingCode: string;
        countryCode: string;
      }>;
    },
    apiToken: string,
  ): Promise<any> {
    const personUpdateData = {
      phones: {
        primaryPhoneNumber: phoneData.primaryPhoneNumber,
        ...(isDefined(phoneData.primaryPhoneCountryCode) && {
          primaryPhoneCountryCode: phoneData.primaryPhoneCountryCode,
        }),
        ...(isDefined(phoneData.primaryPhoneCallingCode) && {
          primaryPhoneCallingCode: phoneData.primaryPhoneCallingCode,
        }),
        ...(phoneData.additionalPhones && {
          additionalPhones: phoneData.additionalPhones,
        }),
      },
    };

    return await this.staticGraphQLService.executeGraphQL(
      mutationToUpdateOnePerson,
      { idToUpdate: personId, input: personUpdateData },
      apiToken,
    );
  }

  /**
   * Handle phone number update with structured data (primary + additional phones)
   */
  async handlePhoneNumberUpdateWithStructure(
    candidateId: string,
    phoneData: {
      primaryPhoneNumber: string;
      primaryPhoneCountryCode: string;
      primaryPhoneCallingCode: string;
      additionalPhones: Array<{
        number: string;
        callingCode: string;
        countryCode: string;
      }>;
    },
    apiToken: string,
  ): Promise<any> {
    try {
      console.log('Updating phone number with structure:', phoneData);

      const candidateResponseForPerson =
        await this.staticGraphQLService.executeGraphQL(
          graphqlToFetchAllCandidateData,
          { filter: { id: { eq: candidateId } } },
          apiToken,
        );

      const personId =
        candidateResponseForPerson?.data?.data?.candidates?.edges[0]?.node
          ?.peopleId;

      if (!personId) {
        return {
          success: false,
          message: 'Person id missing for phoneNumber',
        };
      }

      const personResponse = await this.updatePersonPhoneNumber(
        personId,
        phoneData,
        apiToken,
      );
      console.log('Person phone update response:', personResponse?.data?.data);

      // Handle whitelist update for WhatsApp if phone number changed
      if (phoneData.primaryPhoneNumber) {
        // await this.updateWhatsAppWhitelist('', phoneData.primaryPhoneNumber, apiToken);
      }

      return { success: true };
    } catch (error: any) {
      console.error('Error updating phone number with structure:', error);
      throw error;
    }
  }

  /**
   * Handle email update with structured data (primary + additional emails)
   */
  async handleEmailUpdateWithStructure(
    candidateId: string,
    personId: string | null,
    emailData: {
      primaryEmail: string;
      additionalEmails: string[];
    },
    apiToken: string,
  ): Promise<any> {
    try {
      console.log('Updating email with structure:', emailData);

      if (!personId) {
        return {
          success: false,
          message: 'Person id missing for email',
        };
      }

      try {
        const personUpdateData = {
          emails: {
            primaryEmail: emailData.primaryEmail,
            additionalEmails: emailData.additionalEmails,
          },
        };

        const personResponse = await this.staticGraphQLService.executeGraphQL(
          mutationToUpdateOnePerson,
          { idToUpdate: personId, input: personUpdateData },
          apiToken,
        );

        console.log(
          'Person email update response:',
          personResponse?.data?.data,
        );
      } catch (error: any) {
        console.error('Error updating person email with structure:', error);
        if (
          error.message &&
          error.message.includes(
            'duplicate key value violates unique constraint',
          )
        ) {
          console.warn(
            `Email ${emailData.primaryEmail} already exists for another person. Skipping person email update.`,
          );
        } else {
          console.error('Non-constraint error updating person email:', error);
          throw error;
        }
      }

      return { success: true };
    } catch (error: any) {
      console.error('Error updating email with structure:', error);
      throw error;
    }
  }
  /**
   * Updates a direct field on a candidate
   */
  async updateCandidateField(
    personId: string,
    candidateId: string,
    fieldName: string,
    value: any,
    apiToken: string,
    origin: string,
  ): Promise<any> {
    try {
      // Format the value based on field type
      let formattedValue = value;
      console.log(
        'Going to update candidate field:::',
        fieldName,
        candidateId,
        personId,
        value,
      );

      if (value === null || value === undefined) {
        console.log('value is null or undefined, returning');
        formattedValue = null;
      }
      // Datatable checkbox toggles send real booleans; only coerce string "true"/"false"
      if (typeof formattedValue === 'string') {
        const lowerCasedValue = formattedValue.toLowerCase();

        if (lowerCasedValue === 'true' || lowerCasedValue === 'false') {
          formattedValue = lowerCasedValue === 'true';
        }
      }

      const otherFieldsKey = toOtherFieldsKey(fieldName);

      const candidateFlagFields = new Set<string>([
        ...CANDIDATE_BOOLEAN_FLAG_KEYS,
        'lastEngagementChatControl',
      ]);

      // Membership / run-state fields that still live on Candidate
      const directFields = [
        'remarks',
        'candConversationStatus',
        'messagingChannel',
      ];

      const isDirectField = directFields.includes(fieldName);
      // Identity fields write to Person only
      if (fieldName === 'email') {
        if (!personId) {
          return { success: false, message: 'Person id missing for email' };
        }

        try {
          await this.staticGraphQLService.executeGraphQL(
            mutationToUpdateOnePerson,
            {
              idToUpdate: personId,
              input: { emails: { primaryEmail: formattedValue } },
            },
            apiToken,
          );
        } catch (error: any) {
          console.error('Error updating person email:', error);
          if (
            error.message &&
            error.message.includes(
              'duplicate key value violates unique constraint',
            )
          ) {
            console.warn(
              `Email ${formattedValue} already exists for another person. Skipping person email update.`,
            );
            return {
              success: true,
              message:
                'Email already exists for another person, skipped person update',
            };
          }
          console.error('Non-constraint error updating person email:', error);
          throw error;
        }

        return { success: true, message: 'Email updated successfully' };
      }

      if (
        fieldName === 'hiringNaukriUrl' ||
        fieldName === 'resdexNaukriUrl' ||
        fieldName === 'displayPicture'
      ) {
        if (!personId) {
          return {
            success: false,
            message: `Person id missing for ${fieldName}`,
          };
        }

        const linkValue =
          typeof formattedValue === 'string'
            ? {
                primaryLinkLabel: formattedValue,
                primaryLinkUrl: formattedValue,
              }
            : formattedValue;

        return this.staticGraphQLService.executeGraphQL(
          mutationToUpdateOnePerson,
          { idToUpdate: personId, input: { [fieldName]: linkValue } },
          apiToken,
        );
      }

      if (fieldName === 'avatarUrl') {
        if (!personId) {
          return { success: false, message: 'Person id missing for avatarUrl' };
        }

        return this.staticGraphQLService.executeGraphQL(
          mutationToUpdateOnePerson,
          { idToUpdate: personId, input: { avatarUrl: formattedValue } },
          apiToken,
        );
      }

      if (fieldName === 'jobTitle') {
        if (!personId) {
          return { success: false, message: 'Person id missing for jobTitle' };
        }

        const response = await this.staticGraphQLService.executeGraphQL(
          mutationToUpdateOnePerson,
          { idToUpdate: personId, input: { jobTitle: formattedValue } },
          apiToken,
        );
        console.log('response for job title update::', response?.data?.data);

        return response?.data?.data;
      }

      if (fieldName === 'jobCompanyName') {
        if (!personId) {
          return {
            success: false,
            message: 'Person id missing for jobCompanyName',
          };
        }

        return this.staticGraphQLService.executeGraphQL(
          mutationToUpdateOnePerson,
          {
            idToUpdate: personId,
            input: { jobCompanyName: formattedValue },
          },
          apiToken,
        );
      }

      if (fieldName === 'locationName' || fieldName === 'location') {
        if (!personId) {
          return {
            success: false,
            message: 'Person id missing for locationName',
          };
        }

        return this.staticGraphQLService.executeGraphQL(
          mutationToUpdateOnePerson,
          {
            idToUpdate: personId,
            input: { locationName: formattedValue },
          },
          apiToken,
        );
      }

      if (
        fieldName === 'mobilePhone' ||
        fieldName === 'phone' ||
        fieldName === 'phoneNumber'
      ) {
        return this.handlePhoneNumberUpdate(
          candidateId,
          formattedValue,
          apiToken,
        );
      }

      // Identity: LinkedIn URL lives on Person.linkedinLink
      if (fieldName === 'linkedinUrl') {
        console.log('Updating linkedinLink on Person');

        const normalizedLinkedInUrl = normalizeLinkedInUrl(
          formattedValue || '',
        );
        const linkValue = {
          primaryLinkLabel: normalizedLinkedInUrl,
          primaryLinkUrl: normalizedLinkedInUrl,
        };

        if (!personId) {
          return {
            success: false,
            message: 'Person id missing for linkedinUrl',
          };
        }

        const personResponse = await this.staticGraphQLService.executeGraphQL(
          mutationToUpdateOnePerson,
          { idToUpdate: personId, input: { linkedinLink: linkValue } },
          apiToken,
        );
        console.log(
          'Person linkedinLink update response:',
          personResponse?.data?.data,
        );

        return personResponse?.data?.data;
      }

      if (candidateFlagFields.has(fieldName)) {
        const candidateResponse =
          await this.staticGraphQLService.executeGraphQL(
            graphqlToFetchAllCandidateData,
            { filter: { id: { eq: candidateId } } },
            apiToken,
          );
        const candidateNode = (
          candidateResponse?.data?.data?.candidates as
            | { edges: CandidatesEdge[] }
            | undefined
        )?.edges[0]?.node;

        const response = await this.staticGraphQLService.executeGraphQL(
          graphQltoUpdateOneCandidate,
          {
            idToUpdate: candidateId,
            input: buildCandidateFlagsPatchUpdate(candidateNode, {
              [fieldName]: formattedValue,
            }),
          },
          apiToken,
        );

        return response?.data?.data;
      }

      // Custom fields are stored in candidate.otherFields
      if (!isDirectField) {
        console.log('Updating as otherFields value');
        return this.updateCandidateFieldValue(
          candidateId,
          otherFieldsKey,
          formattedValue,
          apiToken,
        );
      }

      console.log('formattedValue in updateCandidateField::', formattedValue);
      console.log('Updating as direct field');
      let updateData: Record<string, any> = {};

      // Special handling for candConversationStatus to map label back to key
      if (
        fieldName === 'candConversationStatus' &&
        typeof formattedValue === 'string'
      ) {
        // Labels from the shared list, plus the raw values
        const CANDIDATE_CONVERSATION_STATUS_LABELS_REVERSE: Record<
          string,
          string
        > = {
          ...Object.fromEntries(
            Object.entries(CANDIDATE_CONVERSATION_STATUS_LABELS).map(
              ([value, label]) => [label, value],
            ),
          ),
          ...Object.fromEntries(
            CANDIDATE_CONVERSATION_STATUS_VALUES.map((value) => [value, value]),
          ),
        };

        const statusKey =
          CANDIDATE_CONVERSATION_STATUS_LABELS_REVERSE[formattedValue];
        if (statusKey) {
          updateData[fieldName] = statusKey;
          // The old reason does not explain a status set by hand
          updateData.rejectionReason = null;
        } else {
          console.warn(`Unknown status label: ${formattedValue}`);
          updateData[fieldName] = formattedValue;
        }
      } else {
        updateData[fieldName] = formattedValue;
      }

      const variables = {
        idToUpdate: candidateId,
        input: updateData,
      };
      const response = await this.staticGraphQLService.executeGraphQL(
        graphQltoUpdateOneCandidate,
        variables,
        apiToken,
      );

      if (response?.data?.errors && response.data.errors.length > 0) {
        console.error(
          `[CandidateService] GraphQL errors in updateCandidateField for field "${fieldName}":`,
          response.data.errors,
        );
        console.error(
          `[CandidateService] Candidate ID: ${candidateId}, Field: ${fieldName}, Value:`,
          formattedValue,
        );
        console.error(
          `[CandidateService] Variables sent:`,
          JSON.stringify(variables, null, 2),
        );
      }

      return response?.data;
    } catch (error: any) {
      console.error('Error updating candidate field:', error);
      throw error;
    }
  }
  async getCandidateFieldsByProjectId(
    projectId: string,
    apiToken: string,
  ): Promise<any> {
    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const workspaceKeys =
        await this.workspaceQueryService.getWorkspaceKeys(workspaceId);
      const isOrgChartEnabled = resolveIsOrgChartEnabledFromWorkspace(
        workspaceKeys?.is_org_chart_enabled,
      );
      const query =
        getGraphqlToFindManyProjectsWithCandidateValues(isOrgChartEnabled);

      const variables = {
        filter: { id: { eq: projectId } },
        orderBy: [{ position: 'AscNullsFirst' }],
        limit: 100,
      };

      const response = await this.staticGraphQLService.executeGraphQL(
        query,
        variables,
        apiToken,
      );

      const candidates =
        response.data.data?.projects?.edges?.[0]?.node?.candidates?.edges?.map(
          (edge: { node: unknown }) => edge.node,
        ) ?? [];
      const chatQuestions = await this.otherFieldsService.fetchJobChatQuestions(
        projectId,
        apiToken,
      );
      const fieldKeys = collectOtherFieldKeys(candidates);
      const questionKeys = chatQuestions.map((question) =>
        questionTextToKey(question),
      );

      return Array.from(new Set([...fieldKeys, ...questionKeys]));
    } catch (error: any) {
      console.error('Error fetching candidate fields by job ID:', error);
      throw error;
    }
  }

  async processContactData(
    contactData: any,
    origin: string,
    apiToken: string,
  ): Promise<void> {
    try {
      console.log('Processing contact data:', contactData);

      if (!contactData.json_data) {
        console.log('No json_data found in contact data');
        return;
      }

      const jsonData = JSON.parse(contactData.json_data);
      console.log('Parsed JSON data:', jsonData);

      // Extract candidate profile type
      const candidateProfile = jsonData.candidate_profile || '';
      console.log('Candidate profile type:', candidateProfile);

      // Process resume/CV data if available
      await this.processResumeData(contactData, jsonData, origin, apiToken);

      // Update candidate profile information based on source
      if (
        candidateProfile.includes('resdex') ||
        candidateProfile.includes('naukri')
      ) {
        console.log('Processing Naukri/Resdex profile data');
        await this.updateResdexProfileInfo(
          contactData,
          jsonData,
          origin,
          apiToken,
        );
      } else {
        console.log('Processing generic profile data');
        await this.updateGenericProfileInfo(
          contactData,
          jsonData,
          origin,
          apiToken,
        );
      }

      console.log('Contact data processed successfully');
    } catch (error: any) {
      console.error('Error processing contact data:', error);
      throw error;
    }
  }

  private async processResumeData(
    contactData: any,
    jsonData: any,
    origin: string,
    apiToken: string,
  ): Promise<void> {
    try {
      if (contactData.direct_download) {
        console.log(
          'Skipping server-side CV download — extension already uploaded file (direct_download=true)',
        );
        return;
      }

      // Extract resume-related data
      const htmlCV = jsonData.htmlCV || '';
      const cookies = jsonData.cookies || '';
      const url = jsonData.url || '';
      const userAgent =
        jsonData['user-agent'] ||
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/88.0.4324.150 Safari/537.36';
      const extension = jsonData.extension || 'unsure';
      const fileName = jsonData.file_name || '';

      console.log('Processing resume data:', { url, fileName });

      // Generate unique key for candidate identification
      const uniqueStringKey = this.generateUniqueStringKey(
        jsonData.full_name,
        jsonData.company_name,
      );
      console.log('Generated unique string key:', uniqueStringKey);

      // Process CV download/upload logic
      let localFilePath = '';
      let workspaceId = '';

      try {
        workspaceId = await this.getWorkspaceIdFromToken(apiToken);
      } catch (workspaceError: any) {
        console.warn(
          'Could not resolve workspace ID for resume archival:',
          workspaceError.message,
        );
      }

      if (url && !url.includes('undefined')) {
        console.log('Attempting to download CV from URL:', url);
        localFilePath = await this.downloadAndSaveCV(
          url,
          cookies,
          userAgent,
          extension,
          fileName,
          origin,
          workspaceId,
        );
      }

      if (!localFilePath && htmlCV) {
        console.log('Converting HTML CV to PDF');
        localFilePath = await this.convertHtmlCvToPdf(
          htmlCV,
          fileName,
          workspaceId,
        );
      }

      if (localFilePath) {
        try {
          console.log('Uploading CV to Twenty:', localFilePath);
          await this.uploadCVToTwentyWithFallback(
            localFilePath,
            uniqueStringKey,
            contactData,
            origin,
            apiToken,
          );
        } finally {
          await this.cleanupTemporaryFile(localFilePath);
        }
      }
    } catch (error: any) {
      console.error('Error processing resume data:', error);
      // Don't throw - continue with other processing
    }
  }

  private async updateResdexProfileInfo(
    contactData: any,
    jsonData: any,
    origin: string,
    apiToken: string,
  ): Promise<void> {
    try {
      // Extract phone number and clean it
      const phoneNumber =
        contactData.phone_number_current_page || jsonData.phone_number || '';
      const cleanPhoneNumber = this.cleanPhoneNumber(phoneNumber);
      console.log('Cleaned phone number:', cleanPhoneNumber);

      // Extract email
      const email = contactData.email || jsonData.email_address || '';
      console.log('Email after cleaned:', email);

      // Extract other profile data
      const noticePeriod =
        contactData.notice_period || jsonData.notice_period || '';
      // Preserve the full profile URL for better matching - don't truncate query parameters
      // The original code was splitting on '&' which made URLs too generic and matched wrong candidates
      let profileUrl =
        contactData.profile_url ||
        jsonData.profile_url ||
        jsonData.window_url ||
        '';
      // Only remove trailing empty query parameters (like &sid= with no value after the =)
      if (profileUrl.endsWith('&sid=') || profileUrl.match(/&sid=$/)) {
        profileUrl = profileUrl.replace(/&sid=$/, '');
      }

      // Extract job information from contactData
      const popupData = contactData.popup_data || {};
      let targetProjectId =
        popupData.projectId ||
        popupData.twenty_job_id ||
        popupData.job_id ||
        '';
      const targetJobName = popupData.job_name || '';

      // If we have jobName but no projectId, try to find the job by name
      if (targetJobName && !targetProjectId) {
        try {
          console.log(`Attempting to find job by name: ${targetJobName}`);
          const job = await this.candidateWorkspaceGraphQLService.getJobDetails(
            '',
            targetJobName,
            apiToken,
          );
          if (job && job.id) {
            targetProjectId = job.id;
            console.log(`Found job by name, projectId: ${targetProjectId}`);
          }
        } catch (error: any) {
          console.warn(
            `Could not find job by name "${targetJobName}":`,
            error.message,
          );
        }
      }

      // Generate unique key and name data
      const fullName = jsonData.full_name || '';
      const companyName = jsonData.company_name || '';
      const uniqueStringKey = this.generateUniqueStringKey(
        fullName,
        companyName,
      );
      const nameProcessor = new NameProcessor();
      const nameData = nameProcessor.processName(fullName);

      console.log('Processing profile update for:', {
        uniqueStringKey,
        profileUrl,
        targetProjectId,
        targetJobName,
      });

      // Find existing candidates by unique key or profile URL
      const allCandidates = await this.findCandidatesByuniqueStringKeyOrUrl(
        uniqueStringKey,
        profileUrl,
        apiToken,
      );

      // Filter candidates by target job if job ID is specified
      let candidatesInTargetJob: any[] = [];
      if (targetProjectId && allCandidates && allCandidates.length > 0) {
        candidatesInTargetJob = allCandidates.filter((candidate) => {
          const candidateProjectId = candidate.projectId;
          return candidateProjectId === targetProjectId;
        });
        console.log(
          `Found ${candidatesInTargetJob.length} candidates in target job ${targetProjectId} out of ${allCandidates.length} total candidates`,
        );
      } else {
        candidatesInTargetJob = allCandidates || [];
      }

      if (candidatesInTargetJob && candidatesInTargetJob.length > 0) {
        // Update candidates in the target job
        for (const candidate of candidatesInTargetJob) {
          // Get person ID for this candidate
          const candidateData = await this.getCandidateWithPersonId(
            candidate.id,
            apiToken,
          );
          const personId = candidateData?.peopleId || null;

          const candidateProjectId = candidate.projectId;
          console.log('Updating candidate with personId:', {
            candidateId: candidate.id,
            personId,
            projectId: candidateProjectId,
          });

          await this.updateCandidateProfile(
            candidate.id,
            personId,
            {
              phoneNumber: cleanPhoneNumber,
              email: email,
              noticePeriod: noticePeriod,
              profileUrl: profileUrl,
              firstName: nameData.first_name,
              lastName: nameData.last_name,
            },
            apiToken,
          );
        }
      } else {
        // No candidate found in target job - create new one
        if (allCandidates && allCandidates.length > 0) {
          console.log(
            `Found ${allCandidates.length} candidate(s) but none in target job ${targetProjectId || targetJobName}. Creating new candidate in target job.`,
          );
        } else {
          console.log(
            'No existing candidates found for update, creating new candidate',
          );
        }

        // Include phone, email, and profile info in candidate data - will be processed in queue
        const enhancedJsonData = {
          ...jsonData,
          phone_number: cleanPhoneNumber,
          email_address: email,
          notice_period: noticePeriod,
          profile_url: profileUrl,
          first_name: nameData.first_name,
          last_name: nameData.last_name,
        };
        // Create candidate using upload-profiles-to-crm flow - phone/email/profile info included in data
        await this.createCandidateFromContactData(
          contactData,
          enhancedJsonData,
          origin,
          apiToken,
        );
        console.log(
          'Candidate queued for creation with phone, email, and profile info - will be processed in queue',
        );
      }
    } catch (error: any) {
      console.error('Error updating Resdex profile info:', error);
      throw error;
    }
  }

  private async updateGenericProfileInfo(
    contactData: any,
    jsonData: any,
    origin: string,
    apiToken: string,
  ): Promise<void> {
    try {
      const phoneNumber = contactData.phone_number_current_page || '';
      const email = contactData.email || '';
      const profileUrl = contactData.profile_url || '';

      console.log('Processing generic profile update:', {
        phoneNumber,
        email,
        profileUrl,
      });

      let candidatesFound = false;

      if (phoneNumber && phoneNumber.length > 2 && !email) {
        const candidates = await this.findCandidatesByProfileUrl(
          profileUrl,
          apiToken,
        );
        if (candidates && candidates.length > 0) {
          candidatesFound = true;
          await this.updateCandidateByPhoneNumber(
            phoneNumber,
            profileUrl,
            apiToken,
          );
        }
      } else if (
        email &&
        email.length > 1 &&
        email.includes('@') &&
        email.includes('.')
      ) {
        const candidates = await this.findCandidatesByProfileUrl(
          profileUrl,
          apiToken,
        );
        if (candidates && candidates.length > 0) {
          candidatesFound = true;
          await this.updateCandidateByEmail(email, profileUrl, apiToken);
        }
      }

      // If no candidates found, create new candidate
      if (!candidatesFound) {
        console.log(
          'No existing candidates found for update, creating new candidate',
        );
        // Include phone/email in candidate data - will be processed in queue
        const enhancedJsonData = {
          ...jsonData,
          phone_number: phoneNumber,
          email_address: email,
        };
        await this.createCandidateFromContactData(
          contactData,
          enhancedJsonData,
          origin,
          apiToken,
        );
        console.log(
          'Candidate queued for creation with phone/email - will be processed in queue',
        );
      }
    } catch (error: any) {
      console.error('Error updating generic profile info:', error);
      throw error;
    }
  }

  private generateUniqueStringKey(
    fullName: string,
    companyName: string,
  ): string {
    // Use NameProcessor for consistent uniqueStringKey generation
    const nameProcessor = new NameProcessor();
    return nameProcessor.getUniqueStringKeyFromFullNameCompanyNameData(
      fullName,
      companyName,
    );
  }

  /**
   * Create candidate from contact data using upload-profiles-to-crm flow
   */
  private async createCandidateFromContactData(
    contactData: any,
    jsonData: any,
    origin: string,
    apiToken: string,
    cvFilePath?: string,
  ): Promise<void> {
    try {
      console.log('Creating candidate from contact data:', contactData);

      // Extract job information from contactData
      const popupData = contactData.popup_data || {};
      let projectId =
        popupData.projectId ||
        popupData.twenty_job_id ||
        popupData.job_id ||
        '';
      let jobName = popupData.projectName || popupData.job_name || '';
      const recruiterId = popupData.recruiterId || '';

      // If we have jobName but no projectId, try to find the job by name
      if (jobName && !projectId) {
        try {
          console.log(`Attempting to find job by name: ${jobName}`);
          const job = await this.candidateWorkspaceGraphQLService.getJobDetails(
            '',
            jobName,
            apiToken,
          );
          if (job && job.id) {
            projectId = job.id;
            console.log(`Found job by name, projectId: ${projectId}`);
          }
        } catch (error: any) {
          console.warn(
            `Could not find job by name "${jobName}":`,
            error.message,
          );
        }
      }

      // If still no projectId or jobName, try to use default_job
      if (!projectId && !jobName) {
        jobName = 'default_job';
        try {
          console.log('Attempting to find default_job');
          const job = await this.candidateWorkspaceGraphQLService.getJobDetails(
            '',
            'default_job',
            apiToken,
          );
          if (job && job.id) {
            projectId = job.id;
            console.log(`Found default_job, projectId: ${projectId}`);
          }
        } catch (error: any) {
          console.warn('Could not find default_job:', error.message);
        }
      }

      if (!projectId || !jobName) {
        console.warn(
          'Missing job information (projectId or jobName), cannot create candidate',
          {
            projectId,
            jobName,
            popupData,
          },
        );
        return;
      }

      // Get recruiter ID if not provided
      let actualRecruiterId = recruiterId;
      if (!actualRecruiterId) {
        try {
          const currentUser = await new WorkspaceMemberArxService(
            this.staticGraphQLService,
          ).getCurrentUser(
            apiToken,
            process.env.SERVER_BASE_URL || 'http://localhost:3000',
          );
          actualRecruiterId = currentUser?.workspaceMember?.id || '';
        } catch (error: any) {
          console.warn('Could not get recruiter ID:', error.message);
        }
      }

      // Determine data source based on profile URL or candidate profile
      const profileUrl =
        contactData.profile_url ||
        jsonData.profile_url ||
        jsonData.window_url ||
        '';
      const candidateProfile = jsonData.candidate_profile || '';
      let dataSource = 'profile_data_naukri';

      if (
        candidateProfile.includes('resdex') ||
        profileUrl.includes('resdex')
      ) {
        dataSource = 'profile_data_naukri';
      } else if (
        candidateProfile.includes('hiring') ||
        profileUrl.includes('hiring')
      ) {
        dataSource = 'profile_data_naukri';
      } else if (profileUrl.includes('linkedin')) {
        dataSource = 'linkedin_premium';
      } else {
        dataSource = 'data_upload';
      }

      // Format candidate data as raw data for processing
      const candidateData: any = {
        ...jsonData,
        profile_url: profileUrl,
        candidate_profile: candidateProfile,
        phone_number:
          contactData.phone_number_current_page || jsonData.phone_number || '',
        email: contactData.email || jsonData.email_address || '',
      };

      // Include CV file path if provided (will be processed after candidate creation)
      if (cvFilePath) {
        candidateData._cvFilePath = cvFilePath;
        candidateData._cvFileName = cvFilePath.split('/').pop() || 'resume.pdf';
        console.log('Including CV file path in candidate data:', cvFilePath);
      }

      const timestamp = new Date().toISOString();
      const uploadSessionId = v4();

      const inferredOrigin =
        origin ||
        contactData.origin ||
        popupData.origin ||
        popupData.workspaceDomain ||
        popupData.domain ||
        popupData.job_domain ||
        '';

      console.log('Creating candidate with data:', {
        dataSource,
        projectId,
        jobName,
        recruiterId: actualRecruiterId,
      });

      // Queue candidate for processing using upload-profiles-to-crm flow
      if (this.processCandidatesService.isDataSourceSupported(dataSource)) {
        await this.processCandidatesService.queueRawDataForProcessing(
          [candidateData],
          dataSource,
          projectId,
          jobName,
          actualRecruiterId,
          timestamp,
          inferredOrigin,
          apiToken,
          uploadSessionId,
        );
      } else {
        // Fallback to legacy processing
        await this.processCandidatesService.send(
          [candidateData],
          projectId,
          jobName,
          timestamp,
          apiToken,
          actualRecruiterId,
          inferredOrigin,
        );
      }

      console.log('Successfully queued candidate for creation');
    } catch (error: any) {
      console.error('Error creating candidate from contact data:', error);
      // Don't throw - we don't want to fail the whole update process
    }
  }

  private cleanPhoneNumber(phoneNumber: string): string {
    // Use enhanced phone number cleaning utility
    if (!phoneNumber) return '';
    return this.dataProcessingUtils.cleanPhoneNumber(phoneNumber);
  }

  private getResumeTempDir(subfolder: string): string {
    return path.join(os.tmpdir(), 'twenty-server', subfolder);
  }

  private async cleanupTemporaryFile(filePath: string): Promise<void> {
    if (!filePath) {
      return;
    }

    try {
      await fs.promises.unlink(filePath);
    } catch (error: any) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(`Failed to clean up temporary file ${filePath}:`, error);
      }
    }
  }

  private async archiveResumeFile(params: {
    workspaceId?: string;
    folderName: string;
    fileName: string;
    mimeType?: string;
    file: Buffer;
  }): Promise<void> {
    if (!params.workspaceId) {
      return;
    }

    await this.fileStorageService.write({
      file: params.file,
      name: params.fileName,
      mimeType: params.mimeType || 'application/octet-stream',
      folder: `workspace-${params.workspaceId}/candidate_cv_archives/${params.folderName}`,
    });
  }

  private async downloadAndSaveCV(
    url: string,
    cookies: string,
    userAgent: string,
    extension: string,
    fileName: string,
    origin: string,
    workspaceId?: string,
  ): Promise<string> {
    try {
      console.log('Downloading CV from URL:', url);

      if (!url || url.includes('undefined')) {
        console.log('Invalid URL for CV download:', url);
        return '';
      }

      const outputDir = this.getResumeTempDir('all_resumes');
      await fs.promises.mkdir(outputDir, { recursive: true });

      // Prepare headers
      const headers: any = {
        'User-Agent': userAgent,
        Accept:
          'application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,*/*',
      };

      if (cookies) {
        headers['Cookie'] = cookies;
      }

      // Add specific headers for different platforms
      if (url.includes('hiring.naukri')) {
        headers['appid'] = '4';
        headers['systemid'] = 'naukriIndia';

        // Clean up hiring.naukri URLs
        if (
          url.includes(
            'hiring.naukri.com/cloudgateway-rm/rm-document-services/v0/download/applications/',
          )
        ) {
          const appId = url.match(/applications\/([^?]+)/)?.[1] ?? '';
          const projectId = url.match(/projectId=([^&]+)/)?.[1] ?? '';
          url = `https://hiring.naukri.com/cloudgateway-rm/rm-document-services/v0/download/applications/${appId}?projectId=${projectId}&applyType=`;
        } else if (url.includes('searchId')) {
          const cleanUrl = url.split('searchId')[0];
          const projectIdPart = url.split('projectId')[1];
          if (projectIdPart) {
            url = `${cleanUrl.slice(0, -1)}?projectId=${projectIdPart.substring(1)}`;
          }
        }
      } else if (url.includes('resdex.naukri')) {
        headers['appid'] = '112';
        headers['systemid'] = 'naukriIndia';

        // Don't clean resdex URLs - they require all query parameters (resId, uname, sid)
        // Removing these parameters causes 400 Bad Request errors
      }

      console.log('Making request to download CV with headers:', headers);

      // Make the download request
      const response = await axios({
        method: 'GET',
        url: url,
        headers: headers,
        responseType: 'arraybuffer',
        timeout: 30000, // 30 second timeout
        maxRedirects: 5,
      });

      if (response.status !== 200) {
        console.error('Failed to download CV, status:', response.status);
        return '';
      }

      // Determine file extension
      let fileExtension = extension;
      if (extension === 'unsure') {
        const contentDisposition = response.headers['content-disposition'];
        if (contentDisposition) {
          const extensionMatch = contentDisposition.match(/\.(\w+)$/);
          if (extensionMatch) {
            fileExtension = extensionMatch[1];
          }
        } else {
          // Fallback to content-type
          const contentType = response.headers['content-type'];
          const contentTypeStr =
            typeof contentType === 'string' ? contentType : '';
          if (contentTypeStr.includes('pdf')) {
            fileExtension = 'pdf';
          } else if (contentTypeStr.includes('wordprocessingml')) {
            fileExtension = 'docx';
          } else if (contentTypeStr.includes('msword')) {
            fileExtension = 'doc';
          } else {
            fileExtension = 'pdf'; // Default
          }
        }
      }

      // Get filename from response headers if available
      const responseFileName = response.headers['filename'];
      if (responseFileName) {
        fileName = responseFileName;
        const extensionMatch = fileName.match(/\.(\w+)$/);
        if (extensionMatch) {
          fileExtension = extensionMatch[1];
        }
      } else {
        fileName = `${fileName}.${fileExtension}`;
      }

      const filePath = path.join(outputDir, fileName);

      const responseBuffer = Buffer.from(response.data);

      await this.archiveResumeFile({
        workspaceId,
        folderName: 'all_resumes',
        fileName,
        mimeType:
          typeof response.headers['content-type'] === 'string'
            ? response.headers['content-type']
            : undefined,
        file: responseBuffer,
      });

      await fs.promises.writeFile(
        filePath,
        new Uint8Array(
          responseBuffer.buffer,
          responseBuffer.byteOffset,
          responseBuffer.byteLength,
        ),
      );

      console.log('Successfully downloaded CV to:', filePath);
      return filePath;
    } catch (error: any) {
      console.error('Error downloading CV:', error);
      return '';
    }
  }

  private async convertHtmlCvToPdf(
    htmlCV: string,
    fileName: string,
    workspaceId?: string,
  ): Promise<string> {
    try {
      console.log('Converting HTML CV to PDF:', fileName);

      if (!htmlCV) {
        console.log('No HTML CV content provided');
        return '';
      }

      const outputDir = this.getResumeTempDir('all_resumes_pdfs');

      await fs.promises.mkdir(outputDir, { recursive: true });

      // Parse HTML CV if it's JSON
      let htmlContent = htmlCV;
      try {
        const parsedHtml = JSON.parse(htmlCV);
        htmlContent = parsedHtml.htmlCv || htmlCV;
      } catch (e) {
        // If parsing fails, use as-is
        htmlContent = htmlCV;
      }

      // Create styled HTML with proper CSS
      const styledHtml = `
        <html>
          <head>
            <meta charset="UTF-8">
            <style>
              body {
                font-family: Arial, sans-serif;
                margin: 0;
                padding: 10px;
              }
              span {
                display: inline-block;
              }
              .resume-content {
                max-width: 800px;
                margin: 0 auto;
              }
            </style>
          </head>
          <body>
            <div class="resume-content">
              ${this.unescapeHtml(htmlContent)}
            </div>
          </body>
        </html>
      `;

      const outputFile = path.join(outputDir, `${fileName}.pdf`);
      console.log('Output file path:', outputFile);

      // Use puppeteer for HTML to PDF conversion (more reliable than pdfkit)
      const puppeteer = require('puppeteer');
      const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });

      const page = await browser.newPage();
      await page.setContent(styledHtml, { waitUntil: 'networkidle0' });

      await page.pdf({
        path: outputFile,
        format: 'A4',
        margin: {
          top: '10mm',
          right: '10mm',
          bottom: '10mm',
          left: '10mm',
        },
      });

      await browser.close();

      const pdfBuffer = await fs.promises.readFile(outputFile);

      await this.archiveResumeFile({
        workspaceId,
        folderName: 'all_resumes_pdfs',
        fileName: `${fileName}.pdf`,
        mimeType: 'application/pdf',
        file: pdfBuffer,
      });

      console.log('Successfully converted HTML CV to PDF:', outputFile);
      return outputFile;
    } catch (error: any) {
      console.error('Error converting HTML CV to PDF:', error);
      return '';
    }
  }

  private unescapeHtml(htmlString: string): string {
    const htmlEntities: { [key: string]: string } = {
      '&amp;': '&',
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&#39;': "'",
      '&#x27;': "'",
      '&#x2F;': '/',
      '&#x60;': '`',
      '&#x3D;': '=',
    };

    return htmlString.replace(/&[#\w]+;/g, (entity) => {
      return htmlEntities[entity] || entity;
    });
  }

  async uploadCVToTwentyWithFallback(
    filePath: string,
    uniqueStringKey: string,
    contactData: any,
    origin: string,
    apiToken: string,
  ): Promise<void> {
    try {
      console.log('Uploading CV to Twenty with fallback:', {
        filePath,
        uniqueStringKey,
      });

      if (!filePath || !uniqueStringKey) {
        console.error('Missing required parameters for CV upload');
        return;
      }

      // Attach the CV to EVERY candidate that shares this identity (same uniqueStringKey,
      // email/phone, or profile URL) across all jobs — not just the first match.
      const candidateIds = await this.resolveAllMatchingCandidateIds(
        uniqueStringKey,
        contactData,
        apiToken,
      );

      if (!candidateIds || candidateIds.length === 0) {
        console.log(
          'No candidates found by unique string key, email/phone, or profile URL, cannot upload CV',
        );
        return;
      }

      console.log('Found candidates for CV upload:', candidateIds);

      // Upload CV for each candidate ID
      for (const candidateId of candidateIds) {
        try {
          await this.createCvAttachment(
            filePath,
            candidateId,
            origin,
            apiToken,
          );
          console.log('Successfully uploaded CV for candidate:', candidateId);
        } catch (error: any) {
          console.error(
            'Error uploading CV for candidate:',
            candidateId,
            error,
          );
          // Continue with other candidates even if one fails
        }
      }

      console.log('CV upload process completed for all candidates');
    } catch (error: any) {
      console.error('Error in uploadCVToTwent yWithFallback:', error);
      throw error;
    }
  }

  private async findCandidatesByuniqueStringKeyOrUrl(
    uniqueStringKey: string,
    profileUrl: string,
    apiToken: string,
  ): Promise<any[]> {
    try {
      console.log('Finding candidates by unique key or URL:', {
        uniqueStringKey,
        profileUrl,
      });

      // First try to find by unique string key
      let candidates: any[] = [];

      if (uniqueStringKey) {
        const candidateIds = await this.getCandidateIdsByUniqueStringKey(
          uniqueStringKey,
          apiToken,
        );
        if (candidateIds.length > 0) {
          // Get full candidate data for the found IDs
          const candidateGraphqlQuery = {
            filter: {
              id: { in: candidateIds },
            },
            orderBy: [{ position: 'AscNullsFirst' }],
          };

          const response = await this.staticGraphQLService.executeGraphQL(
            graphqlToFetchAllCandidateData,
            candidateGraphqlQuery,
            apiToken,
          );

          const candidatesData = response?.data?.data?.candidates as
            | {
                edges: CandidatesEdge[];
                pageInfo: PageInfo;
              }
            | undefined;

          if (candidatesData?.edges) {
            candidates = candidatesData.edges
              .map((edge) => edge?.node)
              .filter(Boolean);
          }
        }
      }

      // If no candidates found by unique key, try profile URL
      if (candidates.length === 0 && profileUrl) {
        candidates = await this.findCandidatesByProfileUrl(
          profileUrl,
          apiToken,
        );
      }

      console.log('Found candidates by unique key or URL:', candidates.length);
      return candidates;
    } catch (error: any) {
      console.error('Error finding candidates by unique key or URL:', error);
      return [];
    }
  }

  private async getCandidateWithPersonId(
    candidateId: string,
    apiToken: string,
  ): Promise<any> {
    try {
      const graphqlQuery = {
        filter: {
          id: { eq: candidateId },
        },
      };

      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        graphqlQuery,
        apiToken,
      );

      const candidate = response?.data?.data?.candidates?.edges?.[0]?.node;
      return candidate;
    } catch (error: any) {
      console.error('Error getting candidate with person ID:', error);
      return null;
    }
  }

  private async updateCandidateProfile(
    candidateId: string,
    personId: string | null,
    profileData: any,
    apiToken: string,
  ): Promise<void> {
    // Use existing updateCandidateField method for each field
    try {
      if (profileData.phoneNumber) {
        await this.updateCandidateField(
          personId || '',
          candidateId,
          'phoneNumber',
          profileData.phoneNumber,
          apiToken,
          'contact_update',
        );
      }
      if (profileData.email) {
        await this.updateCandidateField(
          personId || '',
          candidateId,
          'email',
          profileData.email,
          apiToken,
          'contact_update',
        );
      }
      // Add other field updates as needed
    } catch (error: any) {
      console.error('Error updating candidate profile:', error);
      throw error;
    }
  }

  private async updateCandidateByPhoneNumber(
    phoneNumber: string,
    profileUrl: string,
    apiToken: string,
  ): Promise<void> {
    try {
      console.log('Updating candidate by phone number:', {
        phoneNumber,
        profileUrl,
      });

      const cleanedPhone = this.cleanPhoneNumber(phoneNumber);

      // An empty value would clear the phone the person already has
      if (!cleanedPhone) {
        console.log('Invalid phone number provided');
        return;
      }

      // Find candidates by profile URL
      const candidates = await this.findCandidatesByProfileUrl(
        profileUrl,
        apiToken,
      );

      if (!candidates || candidates.length === 0) {
        console.log(
          'No candidates found for profile URL to update phone number',
        );
        return;
      }

      // Update phone number for each candidate found
      for (const candidate of candidates) {
        try {
          console.log('Updating phone number for candidate:', candidate.id);
          await this.updateCandidateField(
            candidate.peopleId || '',
            candidate.id,
            'phoneNumber',
            cleanedPhone,
            apiToken,
            'extension_update',
          );
          console.log(
            'Successfully updated phone number for candidate:',
            candidate.id,
          );
        } catch (error: any) {
          console.error(
            'Error updating phone number for candidate:',
            candidate.id,
            error,
          );
        }
      }
    } catch (error: any) {
      console.error('Error updating candidate by phone number:', error);
      throw error;
    }
  }

  private async updateCandidateByEmail(
    email: string,
    profileUrl: string,
    apiToken: string,
  ): Promise<void> {
    try {
      console.log('Updating candidate by email:', { email, profileUrl });

      if (!email || !email.includes('@') || !email.includes('.')) {
        console.log('Invalid email provided');
        return;
      }

      // Find candidates by profile URL
      const candidates = await this.findCandidatesByProfileUrl(
        profileUrl,
        apiToken,
      );

      if (!candidates || candidates.length === 0) {
        console.log('No candidates found for profile URL to update email');
        return;
      }

      // Update email for each candidate found
      for (const candidate of candidates) {
        try {
          console.log('Updating email for candidate:', candidate.id);
          await this.updateCandidateField(
            candidate.peopleId || '',
            candidate.id,
            'email',
            email,
            apiToken,
            'extension_update',
          );
          console.log(
            'Successfully updated email for candidate:',
            candidate.id,
          );
        } catch (error: any) {
          console.error(
            'Error updating email for candidate:',
            candidate.id,
            error,
          );
        }
      }
    } catch (error: any) {
      console.error('Error updating candidate by email:', error);
      throw error;
    }
  }

  async processCvUploadToTwenty(
    contactData: any,
    filePath: string,
    uniqueStringKey: string,
    apiToken: string,
    origin: string,
  ): Promise<void> {
    try {
      console.log('Processing CV upload to Twenty:', {
        filePath,
        uniqueStringKey,
      });

      // Get person object from contact data (similar to get_person_id_from_resdex_data)
      const personObj = await this.getPersonFromContactData(
        contactData,
        apiToken,
        uniqueStringKey,
      );

      // If no candidates found, create candidate first
      if (!personObj) {
        console.log(
          'No existing candidates found for CV upload, creating candidate first',
        );

        // Parse json_data if available
        let jsonData = {};
        if (contactData.json_data) {
          try {
            jsonData = JSON.parse(contactData.json_data);
          } catch (error: any) {
            console.warn('Error parsing json_data:', error);
          }
        }

        // Create candidate using upload-profiles-to-crm flow with CV file path
        // CV upload will be handled automatically in the queue after candidate creation
        await this.createCandidateFromContactData(
          contactData,
          jsonData,
          origin,
          apiToken,
          filePath,
        );

        console.log(
          'Candidate with CV queued for processing - CV will be uploaded after candidate creation',
        );
        return; // CV upload will happen in the queue
      }

      // If candidate exists, upload CV directly
      const uploadPersonObj = personObj || { uniqueStringKey: uniqueStringKey };
      await this.uploadCvFileToTwenty(
        filePath,
        uploadPersonObj,
        '',
        uniqueStringKey,
        origin,
        apiToken,
        contactData || {},
      );

      console.log('Successfully uploaded CV to Twenty');
    } catch (error: any) {
      console.error('Error in processCvUploadToTwenty:', error);
      throw error;
    }
  }

  private async getPersonFromContactData(
    contactData: any,
    apiToken: string,
    uniqueStringKey?: string,
  ): Promise<any> {
    try {
      // First, try to find by uniqueStringKey if provided (most reliable identifier)
      if (uniqueStringKey && uniqueStringKey.trim() !== '') {
        console.log(
          'Searching for person with uniqueStringKey:',
          uniqueStringKey,
        );

        const graphqlQuery = {
          filter: {
            uniqueStringKey: { eq: uniqueStringKey },
          },
          orderBy: [{ position: 'AscNullsFirst' }],
        };

        const response = await this.staticGraphQLService.executeGraphQL(
          graphqlToFetchAllCandidateData,
          graphqlQuery,
          apiToken,
        );

        const candidates = response?.data?.data?.candidates as
          | {
              edges: CandidatesEdge[];
              pageInfo: PageInfo;
            }
          | undefined;

        if (candidates?.edges && candidates.edges.length > 0) {
          console.log('Found candidate with uniqueStringKey');
          return candidates.edges[0]?.node;
        }
      }

      // Fall back to profile URL search if uniqueStringKey search didn't find anything
      let profileUrl = '';

      if (contactData.profile_url) {
        profileUrl = contactData.profile_url;
      } else if (contactData.json_data) {
        const jsonData = JSON.parse(contactData.json_data);
        profileUrl =
          jsonData.profile_url ||
          jsonData.window_url ||
          jsonData.candidate_profile ||
          '';
      }
      console.log('profileUrl: ', profileUrl);

      if (!profileUrl) {
        console.log('No valid profile URL found, trying email/phone fallback');
        return await this.getCandidateNodeByEmailOrPhone(contactData, apiToken);
      }

      // Try searching with full URL first (most accurate match)
      console.log('Searching for person with full profile URL:', profileUrl);
      let candidates = await this.findCandidatesByProfileUrl(
        profileUrl,
        apiToken,
      );

      if (candidates && candidates.length > 0) {
        console.log('Found candidates with full URL');
        return candidates[0]; // Return the first matching candidate
      }

      // If no match with full URL, try with base URL (without query parameters)
      // Extract base URL by removing query string
      try {
        const urlObj = new URL(profileUrl);
        const baseUrl = urlObj.origin + urlObj.pathname;
        if (baseUrl !== profileUrl) {
          console.log('Trying search with base URL:', baseUrl);
          candidates = await this.findCandidatesByProfileUrl(baseUrl, apiToken);

          if (candidates && candidates.length > 0) {
            console.log('Found candidates with base URL');
            return candidates[0];
          }
        }
      } catch (urlError) {
        console.warn('Error parsing URL for base URL extraction:', urlError);
        // Continue with other search strategies
      }

      // For resdex URLs, also try searching with just the domain + path prefix
      // This handles cases where query params might vary
      if (profileUrl.includes('resdex.naukri.com')) {
        const resdexBaseUrl = 'https://resdex.naukri.com/v3/preview';
        console.log('Trying search with resdex base URL:', resdexBaseUrl);
        candidates = await this.findCandidatesByProfileUrl(
          resdexBaseUrl,
          apiToken,
        );

        if (candidates && candidates.length > 0) {
          console.log('Found candidates with resdex base URL');
          return candidates[0];
        }
      }

      console.log(
        'No candidates found with any URL search method, trying email/phone fallback',
      );
      return await this.getCandidateNodeByEmailOrPhone(contactData, apiToken);
    } catch (error: any) {
      console.error('Error getting person from contact data:', error);
      return null;
    }
  }

  async findCandidatesByProfileUrl(
    profileUrl: string,
    apiToken: string,
  ): Promise<any[]> {
    try {
      console.log('Finding candidates by profile URL:', profileUrl);

      // Stored LinkedIn URLs are normalized (https://linkedin.com/in/...); callers often pass
      // http://www.linkedin.com/... or linkedin.com/in/... — normalize so ilike matches DB rows.
      const linkedinLookupUrl =
        profileUrl.includes('linkedin.com') &&
        !profileUrl.toLowerCase().includes('resdex') &&
        !profileUrl.toLowerCase().includes('hiring')
          ? normalizeLinkedInUrl(profileUrl).trim() || profileUrl.trim()
          : profileUrl.trim();

      // Try different URL field queries based on profile URL type
      let graphqlQuery;

      if (profileUrl.includes('resdex')) {
        graphqlQuery = {
          filter: {
            people: {
              resdexNaukriUrl: {
                primaryLinkUrl: { ilike: `%${profileUrl}%` },
              },
            },
          },
          orderBy: [{ position: 'AscNullsFirst' }],
        };
      } else if (profileUrl.includes('hiring')) {
        graphqlQuery = {
          filter: {
            people: {
              hiringNaukriUrl: {
                primaryLinkUrl: { ilike: `%${profileUrl}%` },
              },
            },
          },
          orderBy: [{ position: 'AscNullsFirst' }],
        };
      } else if (profileUrl.includes('linkedin')) {
        graphqlQuery = {
          filter: {
            people: {
              linkedinLink: {
                primaryLinkUrl: { ilike: `%${linkedinLookupUrl}%` },
              },
            },
          },
          orderBy: [{ position: 'AscNullsFirst' }],
        };
      } else {
        // Generic profile URL search
        graphqlQuery = {
          filter: {
            or: [
              {
                people: {
                  resdexNaukriUrl: {
                    primaryLinkUrl: { ilike: `%${profileUrl}%` },
                  },
                },
              },
              {
                people: {
                  hiringNaukriUrl: {
                    primaryLinkUrl: { ilike: `%${profileUrl}%` },
                  },
                },
              },
              {
                people: {
                  linkedinLink: {
                    primaryLinkUrl: { ilike: `%${linkedinLookupUrl}%` },
                  },
                },
              },
            ],
          },
          orderBy: [{ position: 'AscNullsFirst' }],
        };
      }

      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        graphqlQuery,
        apiToken,
      );

      const candidates = response?.data?.data?.candidates as
        | {
            edges: CandidatesEdge[];
            pageInfo: PageInfo;
          }
        | undefined;

      if (!candidates?.edges || candidates.edges.length === 0) {
        console.log('No candidates found for profile URL:', profileUrl);
        return [];
      }

      const candidateList = candidates.edges
        .map((edge) => edge?.node)
        .filter(Boolean);
      console.log('Found candidates:', candidateList.length);
      return candidateList;
    } catch (error: any) {
      console.error('Error finding candidates by profile URL:', error);
      return [];
    }
  }

  private async uploadCvFileToTwenty(
    filePath: string,
    personObj: any,
    candidateId: string,
    uniqueStringKey: string,
    origin: string,
    apiToken: string,
    contactData?: any,
  ): Promise<void> {
    try {
      console.log('Uploading CV file to Twenty:', {
        filePath,
        uniqueStringKey,
      });

      // This would implement the actual file upload logic
      // Similar to the uploadCVtoTwenty method in the Flask code

      if (!filePath || !uniqueStringKey) {
        console.error('Missing required parameters for CV upload');
        return;
      }

      // Attach the CV to EVERY candidate that shares this identity (same uniqueStringKey,
      // email/phone, or profile URL) across all jobs — not just the first match.
      let candidateIds = await this.resolveAllMatchingCandidateIds(
        uniqueStringKey,
        contactData,
        apiToken,
      );

      // If no candidate matches at all, create one, then re-resolve the full union.
      if (!candidateIds || candidateIds.length === 0) {
        console.log(
          'No candidates found by unique string key, email/phone, or profile URL, creating candidate first',
        );

        // Parse json_data if available
        let jsonData = {};
        if (contactData?.json_data) {
          try {
            jsonData = JSON.parse(contactData.json_data);
          } catch (error: any) {
            console.warn('Error parsing json_data:', error);
          }
        }

        // Create candidate using upload-profiles-to-crm flow
        await this.createCandidateFromContactData(
          contactData || {},
          jsonData,
          origin || '',
          apiToken,
        );

        // Wait for candidate to be created, then try to find it again
        console.log('Waiting for candidate creation to complete...');
        await new Promise((resolve) => setTimeout(resolve, 3000));

        // Re-resolve the full union after creation.
        candidateIds = await this.resolveAllMatchingCandidateIds(
          uniqueStringKey,
          contactData,
          apiToken,
        );

        if (!candidateIds || candidateIds.length === 0) {
          console.warn(
            'Candidate may still be processing, will retry CV upload later',
          );
          return;
        }
      }

      // Extract email address and phone number from contact data for updating candidate
      let emailToUpdate = '';
      let phoneToUpdate = '';
      if (contactData?.json_data) {
        try {
          const jsonData = JSON.parse(contactData.json_data);
          emailToUpdate = jsonData.email_address || jsonData.email || '';
          phoneToUpdate = jsonData.phone_number || jsonData.phone || '';
          console.log(
            'Extracted email from contact data for update:',
            emailToUpdate,
          );
          console.log(
            'Extracted phone from contact data for update:',
            phoneToUpdate,
          );
        } catch (error: any) {
          console.error(
            'Error parsing json_data for contact extraction:',
            error,
          );
        }
      }

      // Upload file and create attachments for each candidate
      for (const candidateId of candidateIds) {
        await this.createCvAttachment(filePath, candidateId, origin, apiToken);

        // Update candidate email if we have email data
        if (emailToUpdate) {
          try {
            console.log(
              'Updating email for candidate:',
              candidateId,
              'with email:',
              emailToUpdate,
            );

            // Get candidate details to find personId
            const candidateDetails = await this.getCandidateDetails(
              candidateId,
              apiToken,
            );
            const personId = candidateDetails?.peopleId || null;

            // Update email using structured email update
            await this.handleEmailUpdateWithStructure(
              candidateId,
              personId,
              {
                primaryEmail: emailToUpdate,
                additionalEmails: [],
              },
              apiToken,
            );

            console.log(
              'Successfully updated email for candidate:',
              candidateId,
            );
          } catch (error: any) {
            console.error(
              'Error updating email for candidate:',
              candidateId,
              error,
            );
            // Don't fail the CV upload if email update fails
          }
        }

        // Update candidate phone if we have phone data
        if (phoneToUpdate) {
          try {
            console.log(
              'Updating phone for candidate:',
              candidateId,
              'with phone:',
              phoneToUpdate,
            );

            // Parse phone number using data processing utils
            const phoneData =
              this.dataProcessingUtils.parsePhoneNumbers(phoneToUpdate);

            if (phoneData.primaryPhoneNumber) {
              // Update phone using structured phone update
              await this.handlePhoneNumberUpdateWithStructure(
                candidateId,
                phoneData,
                apiToken,
              );

              console.log(
                'Successfully updated phone for candidate:',
                candidateId,
              );
            } else {
              console.log(
                'No valid phone number found after parsing:',
                phoneToUpdate,
              );
            }
          } catch (error: any) {
            console.error(
              'Error updating phone for candidate:',
              candidateId,
              error,
            );
            // Don't fail the CV upload if phone update fails
          }
        }
      }

      console.log('Successfully uploaded CV for all candidates');
    } catch (error: any) {
      console.error('Error uploading CV file to Twenty:', error);
      throw error;
    }
  }

  private async getCandidateIdsByUniqueStringKey(
    uniqueStringKey: string,
    apiToken: string,
  ): Promise<string[]> {
    try {
      console.log(
        'Getting candidate IDs by unique string key:',
        uniqueStringKey,
      );

      const graphqlQuery = {
        filter: {
          people: { uniqueStringKey: { eq: uniqueStringKey } },
        },
        orderBy: [{ position: 'AscNullsFirst' }],
      };

      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        graphqlQuery,
        apiToken,
      );

      const candidates = response?.data?.data?.candidates as
        | {
            edges: CandidatesEdge[];
            pageInfo: PageInfo;
          }
        | undefined;

      if (!candidates?.edges || candidates.edges.length === 0) {
        console.log(
          'No candidates found for unique string key:',
          uniqueStringKey,
        );
        return [];
      }

      const candidateIds = candidates.edges
        .map((edge) => edge?.node?.id)
        .filter(Boolean);

      console.log('Found candidate IDs:', candidateIds);
      return candidateIds;
    } catch (error: any) {
      console.error('Error getting candidate IDs by unique string key:', error);
      return [];
    }
  }

  /**
   * Extract stable contact identifiers (emails, phones) from contact data or a user profile.
   * Handles the extension's stringified json_data as well as parsed-CV / userProfile shapes.
   */
  private extractContactIdentifiers(contactData: any): {
    emails: string[];
    phones: string[];
  } {
    const emailCandidates: any[] = [];
    const phoneCandidates: any[] = [];

    const collectFrom = (obj: any): void => {
      if (!obj || typeof obj !== 'object') {
        return;
      }
      emailCandidates.push(
        obj.emailAddresses,
        obj.emailAddress,
        obj['Email ID'],
        obj['Email (emails)'],
        obj['Email (email)'],
        obj.emails,
        obj.email,
        obj.email_address,
        obj.emailId,
      );
      phoneCandidates.push(
        obj.phoneNumbers,
        obj.phoneNumber,
        obj['Phone Number'],
        obj['Phone number (phones)'],
        obj['Phone number (phoneNumber)'],
        obj.phones,
        obj.phone,
        obj.phone_number,
        obj.phone_numbers,
      );
    };

    collectFrom(contactData);

    if (contactData?.json_data) {
      try {
        const jsonData =
          typeof contactData.json_data === 'string'
            ? JSON.parse(contactData.json_data)
            : contactData.json_data;
        collectFrom(jsonData);
      } catch (error: any) {
        console.warn(
          'extractContactIdentifiers: failed to parse json_data',
          error,
        );
      }
    }

    const emails = new Set<string>();
    for (const raw of emailCandidates) {
      if (!raw) {
        continue;
      }
      for (const cleaned of this.dataProcessingUtils.cleanEmailAddresses(raw)) {
        if (cleaned) {
          emails.add(cleaned);
        }
      }
    }

    const phones = new Set<string>();
    for (const raw of phoneCandidates) {
      if (!raw) {
        continue;
      }
      for (const cleaned of this.dataProcessingUtils.cleanPhoneNumbers(raw)) {
        if (cleaned) {
          phones.add(cleaned);
        }
      }
    }

    return { emails: [...emails], phones: [...phones] };
  }

  /**
   * Fallback candidate lookup used during CV tagging when the name-based uniqueStringKey
   * finds nothing. Spreadsheet-imported candidates are keyed on stable contact identifiers
   * (spreadsheet_import|email:<email> / spreadsheet_import|phone:<phone>) rather than name+company,
   * so a name-based CV key never matches them. Here we match on the CV's email/phone directly,
   * including the spreadsheet_import key format.
   */
  private async findCandidateIdsByEmailOrPhone(
    contactData: any,
    apiToken: string,
  ): Promise<string[]> {
    try {
      const { emails, phones } = this.extractContactIdentifiers(contactData);

      if (emails.length === 0 && phones.length === 0) {
        console.log(
          'findCandidateIdsByEmailOrPhone: no email/phone identifiers found in contact data',
        );
        return [];
      }

      console.log('findCandidateIdsByEmailOrPhone: matching by identifiers', {
        emails,
        phones,
      });

      const orConditions: any[] = [];

      // Reconstruct the exact spreadsheet_import key format used at import time.
      const spreadsheetKeys = [
        ...emails.map((email) => `spreadsheet_import|email:${email}`),
        ...phones.map(
          (phone) => `spreadsheet_import|phone:${toWhatsappDigits(phone)}`,
        ),
      ];
      if (spreadsheetKeys.length > 0) {
        orConditions.push({
          people: { uniqueStringKey: { in: spreadsheetKeys } },
        });
      }

      // Match any candidate whose Person carries this email/phone
      if (emails.length > 0) {
        orConditions.push({
          people: { emails: { primaryEmail: { in: emails } } },
        });
      }
      if (phones.length > 0) {
        orConditions.push({
          people: {
            phones: {
              primaryPhoneNumber: {
                in: phones.flatMap(getStoredNumberVariants),
              },
            },
          },
        });
      }

      const graphqlQuery = {
        filter: { or: orConditions },
        orderBy: [{ position: 'AscNullsFirst' }],
      };

      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        graphqlQuery,
        apiToken,
      );

      const candidates = response?.data?.data?.candidates as
        | {
            edges: CandidatesEdge[];
            pageInfo: PageInfo;
          }
        | undefined;

      if (!candidates?.edges || candidates.edges.length === 0) {
        console.log(
          'findCandidateIdsByEmailOrPhone: no candidates matched by email/phone',
        );
        return [];
      }

      const candidateIds = candidates.edges
        .filter((edge) => {
          const person = edge?.node?.people;

          // The query compares the number without its country
          return (
            emails.includes(person?.emails?.primaryEmail ?? '') ||
            spreadsheetKeys.includes(person?.uniqueStringKey ?? '') ||
            this.dataProcessingUtils
              .cleanPhoneNumbers(person?.phones)
              .some((phone) => phones.includes(phone))
          );
        })
        .map((edge) => edge?.node?.id)
        .filter(Boolean) as string[];
      const uniqueIds = [...new Set(candidateIds)];
      console.log(
        'findCandidateIdsByEmailOrPhone: matched candidate IDs',
        uniqueIds,
      );
      return uniqueIds;
    } catch (error: any) {
      console.error(
        'findCandidateIdsByEmailOrPhone: error matching by email/phone',
        error,
      );
      return [];
    }
  }

  /**
   * Return the first candidate node matched by email/phone (spreadsheet_import key format included),
   * or null. Used as a last-resort match before creating a brand new candidate for a CV upload.
   */
  private async getCandidateNodeByEmailOrPhone(
    contactData: any,
    apiToken: string,
  ): Promise<any> {
    const candidateIds = await this.findCandidateIdsByEmailOrPhone(
      contactData,
      apiToken,
    );
    if (!candidateIds || candidateIds.length === 0) {
      return null;
    }
    return await this.getCandidateDetails(candidateIds[0], apiToken);
  }

  /**
   * Extract a profile URL from contact data (handles both the flattened shape and the
   * extension's stringified json_data).
   */
  private extractProfileUrl(contactData: any): string {
    if (!contactData) {
      return '';
    }
    if (contactData.profile_url) {
      return contactData.profile_url;
    }
    if (contactData.json_data) {
      try {
        const jsonData =
          typeof contactData.json_data === 'string'
            ? JSON.parse(contactData.json_data)
            : contactData.json_data;
        return (
          jsonData.profile_url ||
          jsonData.window_url ||
          jsonData.candidate_profile ||
          ''
        );
      } catch (error: any) {
        console.warn('extractProfileUrl: failed to parse json_data', error);
      }
    }
    return '';
  }

  /**
   * Resolve EVERY candidate a CV should attach to: the union of candidates matching the CV's
   * uniqueStringKey, its email/phone (incl. the spreadsheet_import|email:/|phone: key format),
   * and its profile URL. A single person can have multiple candidate records across jobs, so a
   * resume must be tagged to all of them — not just the first match found.
   */
  private async resolveAllMatchingCandidateIds(
    uniqueStringKey: string,
    contactData: any,
    apiToken: string,
  ): Promise<string[]> {
    const matchedIds = new Set<string>();

    // 1) Exact uniqueStringKey match (shared across jobs for the same name-based key).
    if (uniqueStringKey && uniqueStringKey.trim() !== '') {
      const keyMatches = await this.getCandidateIdsByUniqueStringKey(
        uniqueStringKey,
        apiToken,
      );
      keyMatches.forEach((id) => matchedIds.add(id));
    }

    // 2) Email / phone match (covers spreadsheet_import-keyed candidates and any candidate
    //    carrying the same primary email/phone, regardless of source).
    const emailPhoneMatches = await this.findCandidateIdsByEmailOrPhone(
      contactData,
      apiToken,
    );
    emailPhoneMatches.forEach((id) => matchedIds.add(id));

    // 3) Profile URL match (LinkedIn / Naukri / Resdex identity).
    const profileUrl = this.extractProfileUrl(contactData);
    if (profileUrl) {
      const urlMatches = await this.findCandidatesByProfileUrl(
        profileUrl,
        apiToken,
      );
      (urlMatches || []).forEach((candidate) => {
        if (candidate?.id) {
          matchedIds.add(candidate.id);
        }
      });
    }

    const ids = [...matchedIds];
    console.log(
      'resolveAllMatchingCandidateIds: union of matched candidate IDs',
      {
        uniqueStringKey,
        count: ids.length,
        ids,
      },
    );
    return ids;
  }

  async getCandidateDetails(
    candidateId: string,
    apiToken: string,
  ): Promise<any> {
    try {
      console.log('Getting candidate details for:', candidateId);

      const graphqlQuery = {
        filter: {
          id: { eq: candidateId },
        },
      };

      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        graphqlQuery,
        apiToken,
      );

      const candidates = response?.data?.data?.candidates as
        | {
            edges: CandidatesEdge[];
            pageInfo: PageInfo;
          }
        | undefined;

      if (!candidates?.edges || candidates.edges.length === 0) {
        console.log('No candidate found for ID:', candidateId);
        return null;
      }

      const candidate = candidates.edges[0]?.node;
      console.log('Found candidate details:', candidate?.id);
      return candidate;
    } catch (error: any) {
      console.error('Error getting candidate details:', error);
      return null;
    }
  }

  /**
   * Backfill / repair: ensure the resume(s) attached to any one candidate are present on EVERY
   * candidate that shares its identity (same email / phone / uniqueStringKey / profile URL) across
   * jobs. Collects the union of attachments across all matching candidates and creates the missing
   * attachment records (pointing at the same stored file), so the resume is visible on each profile.
   */
  async replicateCvAttachmentsAcrossMatchingCandidates(
    candidateId: string,
    apiToken: string,
  ): Promise<{ matchedCandidateIds: string[]; attachmentsCreated: number }> {
    console.log('replicateCvAttachments: starting for candidate', candidateId);

    const seedCandidate = await this.getCandidateDetails(candidateId, apiToken);
    if (!seedCandidate) {
      console.warn(
        'replicateCvAttachments: seed candidate not found',
        candidateId,
      );
      return { matchedCandidateIds: [], attachmentsCreated: 0 };
    }

    const primaryEmail = seedCandidate?.people?.emails?.primaryEmail || '';
    const primaryPhone =
      seedCandidate?.people?.phones?.primaryPhoneNumber || '';
    const uniqueStringKey = seedCandidate?.people?.uniqueStringKey || '';
    const profileUrl =
      seedCandidate?.people?.linkedinLink?.primaryLinkUrl ||
      seedCandidate?.people?.resdexNaukriUrl?.primaryLinkUrl ||
      seedCandidate?.people?.hiringNaukriUrl?.primaryLinkUrl ||
      '';

    const contactData = {
      emailAddress: primaryEmail,
      phoneNumber: primaryPhone,
      profile_url: profileUrl,
    };

    const matchedCandidateIds = await this.resolveAllMatchingCandidateIds(
      uniqueStringKey,
      contactData,
      apiToken,
    );

    // Always include the seed candidate itself.
    if (!matchedCandidateIds.includes(candidateId)) {
      matchedCandidateIds.push(candidateId);
    }

    if (matchedCandidateIds.length < 2) {
      console.log(
        'replicateCvAttachments: fewer than 2 matching candidates, nothing to replicate',
        matchedCandidateIds,
      );
      return { matchedCandidateIds, attachmentsCreated: 0 };
    }

    // Fetch full data (including attachments) for all matched candidates.
    const response = await this.staticGraphQLService.executeGraphQL(
      graphqlToFetchAllCandidateData,
      {
        filter: { id: { in: matchedCandidateIds } },
        orderBy: [{ position: 'AscNullsFirst' }],
      },
      apiToken,
    );
    const edges = response?.data?.data?.candidates?.edges || [];

    const attachmentByPath = new Map<string, CvAttachmentReplicateMeta>();
    const existingPathsByCandidate = new Map<string, Set<string>>();

    for (const edge of edges) {
      const node = edge?.node;
      if (!node?.id) {
        continue;
      }
      const paths = new Set<string>();
      for (const attEdge of node.attachments?.edges || []) {
        const att = attEdge?.node;
        const dedupKey = this.getAttachmentDedupKey(att);
        if (!dedupKey) {
          continue;
        }
        paths.add(dedupKey);
        if (!attachmentByPath.has(dedupKey)) {
          attachmentByPath.set(
            dedupKey,
            this.buildCvAttachmentReplicateMeta(att, dedupKey),
          );
        }
      }
      existingPathsByCandidate.set(node.id, paths);
    }

    if (attachmentByPath.size === 0) {
      console.log(
        'replicateCvAttachments: no attachments found on any matching candidate',
      );
      return { matchedCandidateIds, attachmentsCreated: 0 };
    }

    let attachmentsCreated = 0;
    for (const cid of matchedCandidateIds) {
      const existing = existingPathsByCandidate.get(cid) || new Set<string>();
      for (const [dedupKey, meta] of attachmentByPath) {
        if (existing.has(dedupKey)) {
          continue;
        }
        try {
          await this.createAttachmentRecordForCandidate(cid, meta, apiToken);
          attachmentsCreated++;
          console.log(
            `replicateCvAttachments: created attachment on candidate ${cid} for ${dedupKey}`,
          );
        } catch (error: any) {
          console.error(
            `replicateCvAttachments: failed to create attachment on candidate ${cid}`,
            error,
          );
        }
      }
    }

    console.log('replicateCvAttachments: done', {
      matchedCandidateIds,
      attachmentsCreated,
    });
    return { matchedCandidateIds, attachmentsCreated };
  }

  private getAttachmentDedupKey(
    att:
      | {
          file?: Array<{
            fileId?: string | null;
            url?: string | null;
          } | null> | null;
          fullPath?: string | null;
        }
      | null
      | undefined,
  ): string | null {
    const fileId = att?.file?.[0]?.fileId;
    if (typeof fileId === 'string' && fileId.length > 0) {
      return `fileId:${fileId}`;
    }
    const downloadUrl = getAttachmentDownloadUrl(att);
    if (downloadUrl) {
      return this.normalizeAttachmentPath(downloadUrl);
    }
    return null;
  }

  private buildCvAttachmentReplicateMeta(
    att: {
      name?: string | null;
      fileCategory?: string | null;
      file?: Array<{
        fileId?: string | null;
        label?: string | null;
        url?: string | null;
      } | null> | null;
      fullPath?: string | null;
    },
    dedupKey: string,
  ): CvAttachmentReplicateMeta {
    const fileEntry = att.file?.[0];
    const downloadUrl = getAttachmentDownloadUrl({
      file: att.file,
      fullPath: att.fullPath,
    });
    const normalizedPath = downloadUrl
      ? this.normalizeAttachmentPath(downloadUrl)
      : dedupKey;
    const name = att.name || normalizedPath.split('/').pop() || 'resume.pdf';

    if (fileEntry?.fileId) {
      return {
        name,
        fileCategory: att.fileCategory || 'TEXT_DOCUMENT',
        file: [
          {
            fileId: fileEntry.fileId,
            label: fileEntry.label || name,
          },
        ],
      };
    }

    return {
      name,
      fileCategory: att.fileCategory || 'TEXT_DOCUMENT',
      fullPath: normalizedPath,
    };
  }

  /**
   * Normalize an attachment download URL into stable relative form (e.g. `attachment/<uuid>.pdf`).
   *
   * The GraphQL API returns fullPath as a freshly-signed absolute URL
   * (e.g. `https://host/files/attachment/<uuid>.pdf?token=...`). Storing that verbatim is wrong:
   * the embedded token expires and is re-appended on every read, so the value is unstable (breaking
   * dedup) and produces broken, double-tokened download URLs. We strip the query string and the
   * `.../files/` origin prefix so the value matches legacy storage layout for transitional rows.
   */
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

  /**
   * Create an attachment record for a candidate pointing at an already-stored file (no re-upload).
   */
  private async createAttachmentRecordForCandidate(
    candidateId: string,
    meta: CvAttachmentReplicateMeta,
    apiToken: string,
  ): Promise<void> {
    if (meta.file?.length) {
      await this.attachmentProcessing.createAttachmentFromUploadedFile(
        {
          input: {
            name: meta.name,
            file: meta.file,
            fileCategory: meta.fileCategory,
            targetCandidateId: candidateId,
          },
        },
        apiToken,
      );
      return;
    }

    if (meta.fullPath) {
      await this.staticGraphQLService.executeGraphQL(
        graphQLtoCreateOneAttachmentFromFilePath,
        {
          input: {
            name: meta.name,
            fullPath: meta.fullPath,
            fileCategory: meta.fileCategory,
            targetCandidateId: candidateId,
          },
        },
        apiToken,
      );
    }
  }

  /**
   * Paginate through candidates (optionally filtered), including attachments + identity fields.
   */
  private async fetchCandidatesPaginated(
    filter: any,
    apiToken: string,
  ): Promise<any[]> {
    const results: any[] = [];
    const limit = 50;
    let lastCursor: string | null = null;
    let hasNextPage = true;
    let safety = 0;

    while (hasNextPage && safety < 100000) {
      safety++;
      const variables: any = { limit };
      if (filter) {
        variables.filter = filter;
      }
      if (lastCursor) {
        variables.lastCursor = lastCursor;
      }

      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        variables,
        apiToken,
      );

      const candidates = response?.data?.data?.candidates as
        | {
            edges: CandidatesEdge[];
            pageInfo: PageInfo;
          }
        | undefined;

      const edges = candidates?.edges || [];
      for (const edge of edges) {
        if (edge?.node) {
          results.push(edge.node);
        }
      }

      hasNextPage = candidates?.pageInfo?.hasNextPage || false;
      lastCursor = candidates?.pageInfo?.endCursor || null;
      if (!lastCursor) {
        break;
      }
    }

    return results;
  }

  private async fetchAllCandidatesForBackfill(
    apiToken: string,
  ): Promise<any[]> {
    const results = await this.fetchCandidatesPaginated(undefined, apiToken);
    console.log(
      `bulkBackfillCvAttachments: fetched ${results.length} candidates (workspace)`,
    );
    return results;
  }

  /**
   * Collect normalized identity tokens (emails, phones, and uniqueStringKeys — including the
   * reconstructed spreadsheet_import key format) from a set of candidates.
   */
  private collectIdentityTokens(candidates: any[]): {
    emails: string[];
    phones: string[];
    keys: string[];
  } {
    const emails = new Set<string>();
    const phones = new Set<string>();
    const keys = new Set<string>();

    for (const candidate of candidates) {
      const emailRaw = candidate?.people?.emails?.primaryEmail || '';
      const email = emailRaw ? String(emailRaw).toLowerCase().trim() : '';
      if (email) {
        emails.add(email);
        keys.add(`spreadsheet_import|email:${email}`);
      }

      const [phone] = this.dataProcessingUtils.cleanPhoneNumbers(
        candidate?.people?.phones,
      );
      if (phone) {
        phones.add(phone);
        keys.add(`spreadsheet_import|phone:${toWhatsappDigits(phone)}`);
      }

      if (candidate?.people?.uniqueStringKey) {
        keys.add(candidate.people.uniqueStringKey);
      }
    }

    return { emails: [...emails], phones: [...phones], keys: [...keys] };
  }

  /**
   * Fetch candidates across the workspace that match any of the given identity tokens.
   */
  private async fetchCandidatesByIdentityTokens(
    tokens: { emails: string[]; phones: string[]; keys: string[] },
    apiToken: string,
  ): Promise<any[]> {
    const byId = new Map<string, any>();

    const runFilter = async (filter: any): Promise<void> => {
      const nodes = await this.fetchCandidatesPaginated(filter, apiToken);
      for (const node of nodes) {
        if (node?.id) {
          byId.set(node.id, node);
        }
      }
    };

    for (const part of this.chunkArray(tokens.emails, 30)) {
      if (part.length > 0) {
        await runFilter({
          people: { emails: { primaryEmail: { in: part } } },
        });
      }
    }
    for (const part of this.chunkArray(tokens.keys, 30)) {
      if (part.length > 0) {
        await runFilter({ people: { uniqueStringKey: { in: part } } });
      }
    }
    for (const part of this.chunkArray(tokens.phones, 30)) {
      if (part.length > 0) {
        await runFilter({
          people: {
            phones: {
              primaryPhoneNumber: {
                in: part.flatMap(getStoredNumberVariants),
              },
            },
          },
        });
      }
    }

    return [...byId.values()];
  }

  /**
   * Ensure every write-target candidate in a group has the union of the group's CV attachments.
   * writeTargetIds = null means write to all members. Returns the number of attachment records created.
   */
  private async replicateAttachmentsWithinGroup(
    members: any[],
    writeTargetIds: Set<string> | null,
    dryRun: boolean,
    apiToken: string,
  ): Promise<number> {
    const attachmentByPath = new Map<string, CvAttachmentReplicateMeta>();
    for (const member of members) {
      for (const attEdge of member.attachments?.edges || []) {
        const att = attEdge?.node;
        const dedupKey = this.getAttachmentDedupKey(att);
        if (!dedupKey) {
          continue;
        }
        if (!attachmentByPath.has(dedupKey)) {
          attachmentByPath.set(
            dedupKey,
            this.buildCvAttachmentReplicateMeta(att, dedupKey),
          );
        }
      }
    }

    if (attachmentByPath.size === 0) {
      return 0;
    }

    let created = 0;
    for (const member of members) {
      if (writeTargetIds && !writeTargetIds.has(member.id)) {
        continue;
      }
      const existing = new Set<string>(
        (member.attachments?.edges || [])
          .map((edge: { node?: Record<string, unknown> }) =>
            this.getAttachmentDedupKey(
              edge?.node as {
                file?: Array<{
                  fileId?: string | null;
                  url?: string | null;
                } | null> | null;
                fullPath?: string | null;
              },
            ),
          )
          .filter((dedupKey: string | null): dedupKey is string =>
            Boolean(dedupKey),
          ),
      );
      for (const [dedupKey, meta] of attachmentByPath) {
        if (existing.has(dedupKey)) {
          continue;
        }
        if (dryRun) {
          created++;
          console.log(
            `bulkBackfillCvAttachments[dryRun]: would attach ${dedupKey} to candidate ${member.id}`,
          );
          continue;
        }
        try {
          await this.createAttachmentRecordForCandidate(
            member.id,
            meta,
            apiToken,
          );
          created++;
          console.log(
            `bulkBackfillCvAttachments: attached ${dedupKey} to candidate ${member.id}`,
          );
        } catch (error: any) {
          console.error(
            `bulkBackfillCvAttachments: failed to attach ${dedupKey} to candidate ${member.id}`,
            error,
          );
        }
      }
    }

    return created;
  }

  /**
   * One-time repair: group candidates that share an identity (email / phone / uniqueStringKey —
   * transitively, via union-find) and ensure every member has all of the group's CV/resume
   * attachments.
   *
   * - No projectId: scans the whole workspace and makes every group fully consistent.
   * - With projectId: sources CVs from cross-job siblings but only WRITES to the target job's candidates,
   *   fetching just those candidates plus their identity siblings (2-hop) for efficiency.
   *
   * Use dryRun to preview counts without writing.
   */
  async bulkBackfillCvAttachments(
    apiToken: string,
    dryRun = false,
    projectId?: string,
  ): Promise<{
    candidatesScanned: number;
    groupsWithReplication: number;
    attachmentsCreated: number;
    dryRun: boolean;
    projectId: string | null;
  }> {
    console.log(
      `bulkBackfillCvAttachments: starting (dryRun=${dryRun}, projectId=${projectId || 'ALL'})`,
    );

    let members: any[];
    let writeTargetIds: Set<string> | null = null;

    if (projectId) {
      const jobCandidates = await this.fetchCandidatesPaginated(
        { projectId: { eq: projectId } },
        apiToken,
      );
      writeTargetIds = new Set(
        jobCandidates
          .map((candidate) => candidate?.id)
          .filter(Boolean) as string[],
      );
      console.log(
        `bulkBackfillCvAttachments: job ${projectId} has ${writeTargetIds.size} candidates`,
      );

      // Expand to identity siblings (up to 2 hops) so cross-job CVs are sourced correctly.
      const byId = new Map<string, any>();
      for (const candidate of jobCandidates) {
        if (candidate?.id) {
          byId.set(candidate.id, candidate);
        }
      }

      let frontier = jobCandidates;
      for (let hop = 0; hop < 2; hop++) {
        const tokens = this.collectIdentityTokens(frontier);
        const siblings = await this.fetchCandidatesByIdentityTokens(
          tokens,
          apiToken,
        );
        const newOnes: any[] = [];
        for (const sibling of siblings) {
          if (sibling?.id && !byId.has(sibling.id)) {
            byId.set(sibling.id, sibling);
            newOnes.push(sibling);
          }
        }
        if (newOnes.length === 0) {
          break;
        }
        frontier = newOnes;
      }

      members = [...byId.values()];
      console.log(
        `bulkBackfillCvAttachments: job scope resolved to ${members.length} candidates (incl. siblings)`,
      );
    } else {
      members = await this.fetchAllCandidatesForBackfill(apiToken);
    }

    // Union-find over candidate ids.
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      let root = x;
      while (parent.get(root) !== root) {
        root = parent.get(root) as string;
      }
      let cur = x;
      while (parent.get(cur) !== root) {
        const next = parent.get(cur) as string;
        parent.set(cur, root);
        cur = next;
      }
      return root;
    };
    const union = (a: string, b: string): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) {
        parent.set(ra, rb);
      }
    };

    for (const candidate of members) {
      if (candidate?.id) {
        parent.set(candidate.id, candidate.id);
      }
    }

    // Link candidates that share any identity token.
    const tokenToCandidate = new Map<string, string>();
    for (const candidate of members) {
      if (!candidate?.id) {
        continue;
      }
      const tokens: string[] = [];

      const emailRaw = candidate?.people?.emails?.primaryEmail || '';
      const email = emailRaw ? String(emailRaw).toLowerCase().trim() : '';
      if (email) {
        tokens.push(`email:${email}`);
      }

      const [phone] = this.dataProcessingUtils.cleanPhoneNumbers(
        candidate?.people?.phones,
      );
      if (phone) {
        tokens.push(`phone:${phone}`);
      }

      if (candidate?.people?.uniqueStringKey) {
        tokens.push(`key:${candidate.people.uniqueStringKey}`);
      }

      for (const token of tokens) {
        const existing = tokenToCandidate.get(token);
        if (existing) {
          union(candidate.id, existing);
        } else {
          tokenToCandidate.set(token, candidate.id);
        }
      }
    }

    // Group candidates by their union-find root.
    const groups = new Map<string, any[]>();
    for (const candidate of members) {
      if (!candidate?.id) {
        continue;
      }
      const root = find(candidate.id);
      if (!groups.has(root)) {
        groups.set(root, []);
      }
      (groups.get(root) as any[]).push(candidate);
    }

    let groupsWithReplication = 0;
    let attachmentsCreated = 0;

    for (const groupMembers of groups.values()) {
      if (groupMembers.length < 2) {
        continue;
      }
      // When scoped to a job, skip groups that contain no write-target candidate.
      if (
        writeTargetIds &&
        !groupMembers.some((member) => writeTargetIds!.has(member.id))
      ) {
        continue;
      }

      const created = await this.replicateAttachmentsWithinGroup(
        groupMembers,
        writeTargetIds,
        dryRun,
        apiToken,
      );
      if (created > 0) {
        groupsWithReplication++;
        attachmentsCreated += created;
      }
    }

    const summary = {
      candidatesScanned: members.length,
      groupsWithReplication,
      attachmentsCreated,
      dryRun,
      projectId: projectId || null,
    };
    console.log('bulkBackfillCvAttachments: done', summary);
    return summary;
  }

  private static readonly cvAttachmentClaims = new Map<string, number>();

  // Compared by content: a real CV can carry the same name as an older file
  private async findSameCvAttachment(
    candidateId: string,
    content: Buffer,
    apiToken: string,
  ): Promise<SavedCvAttachment | null> {
    const workspaceId = await this.getWorkspaceIdFromToken(apiToken);
    const attachments =
      await this.attachmentProcessing.fetchAttachmentsByTarget(
        { targetCandidateId: candidateId },
        apiToken,
      );

    for (const attachment of attachments) {
      const fileId = attachment.file?.[0]?.fileId;

      if (!fileId || !/\.(pdf|docx?)$/i.test(attachment.name)) {
        continue;
      }

      const saved = await this.fileService.getFileContentById({
        fileId,
        workspaceId,
        fileFolder: FileFolder.FilesField,
      });

      if (saved?.buffer.equals(content)) {
        return {
          attachmentId: attachment.id,
          fileId,
          name: attachment.name,
          alreadySaved: true,
        };
      }
    }

    return null;
  }

  async createCvAttachment(
    filePath: string,
    candidateId: string,
    _origin: string,
    apiToken: string,
    personId?: string,
  ): Promise<SavedCvAttachment | null> {
    if (!filePath || !candidateId) {
      console.error('Missing required parameters for CV attachment');

      return null;
    }

    const fileName = filePath.split('/').pop() || 'resume.pdf';
    const { localPath, cleanup } = await this.resolveCvFileToLocalPath(
      filePath,
      fileName,
    );

    try {
      const content = await fs.promises.readFile(localPath);

      // arx-crx posts the same CV more than once per profile (direct and
      // fallback paths), often under a second apart
      const claimKey = `${candidateId}|${createHash('sha256').update(content).digest('hex')}`;
      const claimedAt = CandidateService.cvAttachmentClaims.get(claimKey);

      if (
        isDefined(claimedAt) &&
        Date.now() - claimedAt < CV_ATTACHMENT_CLAIM_MS
      ) {
        console.log('CV attachment already being created:', fileName);

        return await this.findSameCvAttachment(candidateId, content, apiToken);
      }
      CandidateService.cvAttachmentClaims.set(claimKey, Date.now());

      try {
        const existing = await this.findSameCvAttachment(
          candidateId,
          content,
          apiToken,
        );

        if (existing) {
          return existing;
        }

        const uploaded = await this.attachmentProcessing.uploadAttachmentFile(
          localPath,
          apiToken,
          fileName,
        );

        if (!uploaded?.fileId) {
          throw new Error('Failed to upload CV file to FILES field');
        }

        const response =
          await this.attachmentProcessing.createAttachmentFromUploadedFile(
            {
              input: {
                name: fileName,
                file: [{ fileId: uploaded.fileId, label: fileName }],
                fileCategory: 'TEXT_DOCUMENT',
                targetCandidateId: candidateId,
                ...(personId ? { targetPersonId: personId } : {}),
              },
            },
            apiToken,
          );
        const attachmentId = response?.data?.data?.createAttachment?.id;

        if (!attachmentId) {
          throw new Error('Failed to create the CV attachment record');
        }

        return {
          attachmentId,
          fileId: uploaded.fileId,
          name: fileName,
          alreadySaved: false,
        };
      } catch (error) {
        // A failed save must not block the next try
        CandidateService.cvAttachmentClaims.delete(claimKey);
        console.error('Error creating CV attachment:', error);
        throw error;
      }
    } finally {
      if (cleanup) {
        await fs.promises
          .rm(path.dirname(localPath), { recursive: true, force: true })
          .catch(() => undefined);
      }
    }
  }

  private async resolveCvFileToLocalPath(
    filePath: string,
    fileName: string,
  ): Promise<{ localPath: string; cleanup: boolean }> {
    if (fs.existsSync(filePath)) {
      return { localPath: filePath, cleanup: false };
    }

    const lastSlashIndex = filePath.lastIndexOf('/');
    const folderPath =
      lastSlashIndex >= 0 ? filePath.substring(0, lastSlashIndex) : '';
    const storageFileName =
      lastSlashIndex >= 0 ? filePath.substring(lastSlashIndex + 1) : filePath;

    console.log('Reading CV from storage for FILES upload:', {
      folderPath,
      filename: storageFileName,
    });

    const fileStream = await this.fileStorageService.read({
      folderPath,
      filename: storageFileName,
    });

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-upload-'));
    const localPath = path.join(tempDir, fileName);
    const writeStream = fs.createWriteStream(localPath);

    await new Promise<void>((resolve, reject) => {
      fileStream.pipe(writeStream);
      writeStream.on('finish', () => resolve());
      writeStream.on('error', reject);
      fileStream.on('error', reject);
    });

    return { localPath, cleanup: true };
  }

  async updateTableData(recruiterId: string, apiToken: string): Promise<void> {
    try {
      console.log('Updating table data for recruiter:', recruiterId);

      // This method should implement table data refresh logic
      // For now, we'll implement a basic version that could trigger data refresh

      // Here you would implement logic to:
      // 1. Refresh candidate data in tables
      // 2. Update any cached data
      // 3. Trigger any necessary data synchronization

      console.log('Table data updated successfully');
    } catch (error: any) {
      console.error('Error updating table data:', error);
      throw error;
    }
  }
}
