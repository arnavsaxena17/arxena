import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { isNonEmptyString } from '@sniptt/guards';
import {
  buildClientLaneEventId,
  type ClientLaneEvent,
} from 'twenty-shared/arx';
import { DataSource, IsNull, type ObjectLiteral } from 'typeorm';

import { buildCreatedByFromSystem } from 'src/engine/core-modules/actor/utils/build-created-by-from-system.util';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { findDefaultRecruiterId } from 'src/engine/core-modules/client-agent/utils/find-default-recruiter-id.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { ClientNewsService } from 'src/engine/core-modules/recruiter-agent/services/client-news.service';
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
  clientName: string | null;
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
    private readonly clientNewsService: ClientNewsService,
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

  // Creates the company, the contact and a draft project for one role, gives a
  // recruiter a task to review them and tells the recruiter's agent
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
          primaryClientContactId: contactId,
          recruiterId,
        });

        // The project is saved, so failing here would make the client repeat
        // themselves and create a second one
        try {
          await this.createReviewTask({
            workspaceId,
            recruiterId,
            projectId: project.id,
            clientContactId: contactId,
            companyName,
            phoneE164,
            details,
          });
        } catch (error) {
          this.logger.error(
            `No review task for WhatsApp project ${project.id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }

        return { projectId: project.id, clientContactId: contactId };
      },
    );

    return this.attachJdAndNotify({
      workspaceId,
      projectId,
      clientContactId,
      clientName: profileName,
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
      const [contactRepository, projectRepository] = await Promise.all([
        this.getRepository(workspaceId, 'clientContact'),
        this.getRepository(workspaceId, 'project'),
      ]);
      const contacts = await contactRepository.find({ where: { personId } });

      if (contacts.length === 0) {
        return null;
      }

      const project = await projectRepository.findOne({
        where: contacts.map(({ id }) => ({ primaryClientContactId: id })),
        order: { createdAt: 'DESC' },
      });

      if (!project) {
        return null;
      }

      if (isNonEmptyString(details)) {
        await projectRepository.save({
          id: project.id,
          clientRequirements: appendText(project.clientRequirements, details),
        });
      }

      const clientContactId: string = project.primaryClientContactId;

      return { projectId: project.id, clientContactId };
    });

    return target
      ? this.attachJdAndNotify({
          workspaceId,
          ...target,
          clientName: profileName,
          details,
          file,
        })
      : null;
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
    clientContactId,
    clientName,
    details,
    file,
  }: ClientRequest): Promise<void> {
    try {
      const event = {
        v: 1 as const,
        clientContactId,
        clientName,
        projectId,
        attention: 'turn' as const,
        at: new Date().toISOString(),
      };
      const events: ClientLaneEvent[] = [];

      if (isNonEmptyString(details)) {
        events.push({
          ...event,
          kind: 'requirement_shared',
          eventId: buildClientLaneEventId({
            clientContactId,
            kind: 'requirement_shared',
            discriminator: `${projectId}:${details}`,
          }),
          requirement: details,
        });
      }

      if (file) {
        events.push({
          ...event,
          kind: 'jd_uploaded',
          eventId: buildClientLaneEventId({
            clientContactId,
            kind: 'jd_uploaded',
            discriminator: `${projectId}:${file.filename}:${file.buffer.length}`,
          }),
          documentText: await readLeadFileText(file),
        });
      }

      await this.clientNewsService.publishEvents({
        workspaceId,
        projectId,
        events,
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

  // The number is verified by WhatsApp; the company is only what they typed
  private async createReviewTask({
    workspaceId,
    recruiterId,
    projectId,
    clientContactId,
    companyName,
    phoneE164,
    details,
  }: {
    workspaceId: string;
    recruiterId: string | null;
    projectId: string;
    clientContactId: string;
    companyName: string;
    phoneE164: string;
    details: string | null;
  }): Promise<void> {
    const [taskRepository, taskTargetRepository] = await Promise.all([
      this.getRepository(workspaceId, 'task'),
      this.getRepository(workspaceId, 'taskTarget'),
    ]);
    const actors = this.buildActors();
    const task = await taskRepository.save({
      ...actors,
      title: `Review new WhatsApp client: ${companyName}`,
      bodyV2: {
        markdown: [
          `${phoneE164} says they are hiring for ${companyName}. The company is not verified: confirm it, then open the draft project.`,
          details,
        ]
          .filter(isNonEmptyString)
          .join('\n\n'),
        blocknote: null,
      },
      status: 'TODO',
      assigneeId: recruiterId,
    });

    await taskTargetRepository.save([
      { ...actors, taskId: task.id, targetProjectId: projectId },
      { ...actors, taskId: task.id, targetClientContactId: clientContactId },
    ]);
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
