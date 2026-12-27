import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';

import { isNonEmptyString } from '@sniptt/guards';
import { DataSource, In, IsNull, type ObjectLiteral } from 'typeorm';

import { ensureClientContactOnProject } from 'src/engine/core-modules/client-agent/utils/ensure-client-contact-on-project.util';
import { buildCreatedByFromSystem } from 'src/engine/core-modules/actor/utils/build-created-by-from-system.util';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { findDefaultRecruiterId } from 'src/engine/core-modules/client-agent/utils/find-default-recruiter-id.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { LaneNewsService } from 'src/engine/core-modules/recruiter-agent/services/lane-news.service';
import { readLeadFileText } from 'src/engine/core-modules/recruiter-agent/utils/read-lead-file-text.util';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';

export const WHATSAPP_TALENT_POOL_PROJECT_NAME = 'WhatsApp talent pool';

type SavedRecord = ObjectLiteral & { id: string };

export type WhatsappLeadFile = {
  buffer: Buffer;
  filename: string;
};

type LeadHandoff = {
  workspaceId: string;
  phoneE164: string;
  profileName: string | null;
  details: string | null;
  file: WhatsappLeadFile | null;
};

// isFileSaved is false when there was a file and it could not be attached, so
// the caller can keep its copy
export type LeadHandoffResult = { isFileSaved: boolean };

type ClientRequest = {
  workspaceId: string;
  projectId: string;
  clientContactId: string;
  // Who wrote and what this is, for the main agent
  summary: string;
  details: string | null;
  file: WhatsappLeadFile | null;
};

const appendText = (current: unknown, addition: string): string =>
  [current, addition].filter(isNonEmptyString).join('\n');

// Turns a WhatsApp lead into records in the intake workspace, so neither a
// client nor a candidate needs an account.
@Injectable()
export class WhatsappLeadHandoffService {
  private readonly logger = new Logger(WhatsappLeadHandoffService.name);

  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly personResolverService: PersonResolverService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly recruiterApiTokenService: RecruiterApiTokenService,
    private readonly laneNewsService: LaneNewsService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  // Creates the candidate in the talent pool, or adds to the one already there
  async submitCandidate({
    workspaceId,
    phoneE164,
    profileName,
    details,
    file,
  }: LeadHandoff): Promise<LeadHandoffResult> {
    const personId = await this.resolvePersonId({
      workspaceId,
      phoneE164,
      profileName,
    });

    const candidateId = await this.runInWorkspace(workspaceId, async () => {
      const projectId = await this.findOrCreateTalentPool(workspaceId);
      const candidateRepository = await this.getRepository(
        workspaceId,
        'candidate',
      );
      const existing = await candidateRepository.findOne({
        where: { peopleId: personId, projectId },
      });

      if (existing) {
        // A retry after a failure sends the same details again
        if (
          isNonEmptyString(details) &&
          !String(existing.remarks ?? '').includes(details)
        ) {
          await candidateRepository.save({
            id: existing.id,
            remarks: appendText(existing.remarks, details),
          });
        }

        return existing.id;
      }

      const candidate = await candidateRepository.save({
        ...this.buildActors(),
        name: profileName ?? phoneE164,
        peopleId: personId,
        projectId,
        source: 'WhatsApp',
        remarks: details,
      });

      return candidate.id;
    });

    return {
      isFileSaved: await this.attachFile({
        workspaceId,
        file,
        fileCategory: 'TEXT_DOCUMENT',
        target: { targetCandidateId: candidateId, targetPersonId: personId },
      }),
    };
  }

  // Creates the company, the contact and a draft project for one role, and
  // tells the recruiter's agent
  async submitClient({
    workspaceId,
    phoneE164,
    profileName,
    companyName,
    roleTitle,
    details,
    file,
  }: LeadHandoff & {
    companyName: string;
    roleTitle: string;
  }): Promise<LeadHandoffResult> {
    const personId = await this.resolvePersonId({
      workspaceId,
      phoneE164,
      profileName,
    });
    const recruiterId = await findDefaultRecruiterId(
      this.dataSource,
      workspaceId,
    );

    const { projectId, clientContactId } = await this.runInWorkspace(
      workspaceId,
      async () => {
        const companyId = await this.findOrCreateCompany(
          workspaceId,
          companyName,
        );
        const contactId = await this.findOrCreateClientContact({
          workspaceId,
          personId,
          companyId,
          name: profileName ?? phoneE164,
        });
        const projectName = `${companyName}: ${roleTitle}`;
        const projectRepository = await this.getRepository(
          workspaceId,
          'project',
        );
        const project = await projectRepository.save({
          ...this.buildActors(),
          name: projectName,
          searchName: projectName,
          isActive: true,
          projectStatus: 'DRAFT',
          clientRequirements: details,
          clientCompanyId: companyId,
          recruiterId,
        });

        const projectContactId = await ensureClientContactOnProject({
          globalWorkspaceOrmManager: this.globalWorkspaceOrmManager,
          workspaceId,
          clientContactId: contactId,
          projectId: project.id,
          isMain: true,
        });

        return {
          projectId: project.id,
          clientContactId: projectContactId ?? contactId,
        };
      },
    );

    return this.attachJdAndNotify({
      workspaceId,
      projectId,
      clientContactId,
      summary: `${profileName ?? 'Someone'} (${phoneE164}, clientContactId: ${clientContactId}) wrote in for the first time about a role: ${roleTitle} at ${companyName}. The company name is what they typed and nobody has checked it. This draft project was made for it (projectId: ${projectId})`,
      details,
      file,
    });
  }

  // Adds to the client's latest project. Returns null when they have none left.
  async addToClientRequest({
    workspaceId,
    phoneE164,
    profileName,
    details,
    file,
  }: LeadHandoff): Promise<LeadHandoffResult | null> {
    const personId = await this.resolvePersonId({
      workspaceId,
      phoneE164,
      profileName,
    });

    const target = await this.runInWorkspace(workspaceId, async () => {
      const latest = await this.findLatestClientProject(workspaceId, personId);

      if (!latest) {
        return null;
      }

      const { project, clientContactId } = latest;

      if (isNonEmptyString(details)) {
        const projectRepository = await this.getRepository(
          workspaceId,
          'project',
        );

        await projectRepository.save({
          id: project.id,
          clientRequirements: appendText(project.clientRequirements, details),
        });
      }

      return { projectId: project.id, clientContactId };
    });

    return target
      ? this.attachJdAndNotify({
          workspaceId,
          ...target,
          summary: `${profileName ?? 'The client'} (${phoneE164}, clientContactId: ${target.clientContactId}) sent more on their role (projectId: ${target.projectId})`,
          details,
          file,
        })
      : null;
  }

  // Passes a client's message to the recruiter's agent. Unlike a submission
  // nothing is saved, so a failure is thrown: the client must not be told it
  // was passed on. Returns false when they have no project.
  async passToRecruiter({
    workspaceId,
    phoneE164,
    profileName,
    note,
  }: Pick<LeadHandoff, 'workspaceId' | 'phoneE164' | 'profileName'> & {
    note: string;
  }): Promise<boolean> {
    const request = await this.findLatestClientRequest({
      workspaceId,
      phoneE164,
      profileName,
    });

    if (!request) {
      return false;
    }

    const isPublished = await this.laneNewsService.publish({
      workspaceId,
      projectId: request.projectId,
      lane: 'client',
      events: [
        {
          // A client may send the same reminder twice, and both count
          id: `${request.projectId}:pass_to_recruiter:${randomUUID()}`,
          text: `${profileName ?? 'The client'} (${phoneE164}, clientContactId: ${request.clientContactId}) wrote about their role (projectId: ${request.projectId}): "${note}"`,
        },
      ],
    });

    if (!isPublished) {
      throw new Error('The recruiter could not be reached');
    }

    return true;
  }

  // The latest role this number sent, or null when it has sent none
  async findLatestClientRequest({
    workspaceId,
    phoneE164,
    profileName,
  }: Pick<LeadHandoff, 'workspaceId' | 'phoneE164' | 'profileName'>): Promise<{
    projectId: string;
    clientContactId: string;
  } | null> {
    const personId = await this.resolvePersonId({
      workspaceId,
      phoneE164,
      profileName,
    });

    return this.runInWorkspace(workspaceId, async () => {
      const latest = await this.findLatestClientProject(workspaceId, personId);

      return latest
        ? {
            projectId: latest.project.id,
            clientContactId: latest.clientContactId,
          }
        : null;
    });
  }

  private async findLatestClientProject(
    workspaceId: string,
    personId: string,
  ): Promise<{ project: SavedRecord; clientContactId: string } | null> {
    const [contactRepository, projectRepository] = await Promise.all([
      this.getRepository(workspaceId, 'clientContact'),
      this.getRepository(workspaceId, 'project'),
    ]);
    const contacts = await contactRepository.find({ where: { personId } });
    const projectIds = contacts
      .map(({ projectId }) => projectId)
      .filter(isNonEmptyString);
    const project =
      projectIds.length === 0
        ? null
        : await projectRepository.findOne({
            where: { id: In(projectIds) },
            order: { createdAt: 'DESC' },
          });
    const contact = contacts.find(({ projectId }) => projectId === project?.id);

    return project && contact ? { project, clientContactId: contact.id } : null;
  }

  private async attachJdAndNotify(
    request: ClientRequest,
  ): Promise<LeadHandoffResult> {
    const isFileSaved = await this.attachFile({
      workspaceId: request.workspaceId,
      file: request.file,
      fileCategory: 'TEXT_DOCUMENT',
      target: { targetProjectId: request.projectId },
    });

    await this.notifyRecruiter(request);

    return { isFileSaved };
  }

  // The recruiter's agent turns this into a WhatsApp message. The records exist
  // by now, so a failure must not reach the client.
  private async notifyRecruiter({
    workspaceId,
    projectId,
    summary,
    details,
    file,
  }: ClientRequest): Promise<void> {
    try {
      const facts = [
        ...(isNonEmptyString(details) ? [`They wrote: "${details}"`] : []),
        ...(file
          ? [
              `They sent the file "${file.filename}", which is on the project. Its text: ${(await readLeadFileText(file)) ?? '(could not be read)'}`,
            ]
          : []),
      ];

      if (facts.length === 0) {
        return;
      }

      await this.laneNewsService.publish({
        workspaceId,
        projectId,
        lane: 'client',
        events: [
          {
            id: `${projectId}:${details ?? ''}:${file ? `${file.filename}:${file.buffer.length}` : ''}`,
            text: `${summary}. ${facts.join(' ')}`,
          },
        ],
      });
    } catch (error) {
      this.logger.error(
        `The recruiter was not told about WhatsApp project ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async resolvePersonId({
    workspaceId,
    phoneE164,
    profileName,
  }: Pick<
    LeadHandoff,
    'workspaceId' | 'phoneE164' | 'profileName'
  >): Promise<string> {
    const { personId } = await this.personResolverService.resolveOne({
      workspaceId,
      identity: { phone: phoneE164, name: profileName },
    });

    if (!personId) {
      throw new Error('Could not identify a person from the WhatsApp number');
    }

    return personId;
  }

  private async findOrCreateTalentPool(workspaceId: string): Promise<string> {
    const projectRepository = await this.getRepository(workspaceId, 'project');
    const existing = await projectRepository.findOne({
      where: { name: WHATSAPP_TALENT_POOL_PROJECT_NAME },
      order: { createdAt: 'ASC' },
    });

    if (existing) {
      return existing.id;
    }

    const project = await projectRepository.save({
      ...this.buildActors(),
      name: WHATSAPP_TALENT_POOL_PROJECT_NAME,
      searchName: WHATSAPP_TALENT_POOL_PROJECT_NAME,
      isActive: true,
    });

    return project.id;
  }

  private async findOrCreateCompany(
    workspaceId: string,
    companyName: string,
  ): Promise<string> {
    const companyRepository = await this.getRepository(workspaceId, 'company');
    const existing = await companyRepository
      .createQueryBuilder('company')
      .where('LOWER(company.name) = LOWER(:companyName)', { companyName })
      .orderBy('company.createdAt', 'ASC')
      .getOne();

    if (existing) {
      return existing.id;
    }

    const company = await companyRepository.save({
      ...this.buildActors(),
      name: companyName,
    });

    return company.id;
  }

  private async findOrCreateClientContact({
    workspaceId,
    personId,
    companyId,
    name,
  }: {
    workspaceId: string;
    personId: string;
    companyId: string;
    name: string;
  }): Promise<string> {
    const contactRepository = await this.getRepository(
      workspaceId,
      'clientContact',
    );
    const existing = await contactRepository.findOne({
      where: { personId, companyId },
    });

    if (existing) {
      return existing.id;
    }

    // A recruiter may have added this contact before knowing the company
    const withoutCompany = await contactRepository.findOne({
      where: { personId, companyId: IsNull() },
    });

    if (withoutCompany) {
      await contactRepository.save({ id: withoutCompany.id, companyId });

      return withoutCompany.id;
    }

    const contact = await contactRepository.save({
      ...this.buildActors(),
      name,
      personId,
      companyId,
    });

    return contact.id;
  }

  private async attachFile({
    workspaceId,
    file,
    fileCategory,
    target,
  }: {
    workspaceId: string;
    file: WhatsappLeadFile | null;
    fileCategory: string;
    target: {
      targetCandidateId?: string;
      targetPersonId?: string;
      targetProjectId?: string;
    };
  }): Promise<boolean> {
    if (!file) {
      return true;
    }

    // The record exists by now, so a file problem must not undo the submission
    try {
      const apiToken = await this.recruiterApiTokenService.getToken({
        workspaceId,
      });

      if (!apiToken) {
        throw new Error('the workspace has no API key');
      }

      const attachment = await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).createAttachmentFromBuffer(
        { buffer: file.buffer, name: file.filename, fileCategory, ...target },
        apiToken,
      );

      if (!attachment) {
        throw new Error('the upload returned no attachment');
      }

      return true;
    } catch (error) {
      this.logger.error(
        `WhatsApp intake file was not attached in workspace ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return false;
    }
  }

  private buildActors() {
    const systemActor = buildCreatedByFromSystem();

    return { createdBy: systemActor, updatedBy: systemActor };
  }

  private getRepository(workspaceId: string, objectName: string) {
    return this.globalWorkspaceOrmManager.getRepository<SavedRecord>(
      workspaceId,
      objectName,
      { shouldBypassPermissionChecks: true },
    );
  }

  private runInWorkspace<TResult>(
    workspaceId: string,
    callback: () => Promise<TResult>,
  ): Promise<TResult> {
    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      callback,
      buildSystemAuthContext(workspaceId),
    );
  }
}
