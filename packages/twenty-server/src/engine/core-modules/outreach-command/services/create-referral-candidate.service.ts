import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { type ObjectLiteral } from 'typeorm';

import { readOutreachMemberAssignmentConfig } from 'src/engine/core-modules/outreach-command/utils/outreach-member-assignment.util';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';

export type CreateReferralCandidateInput = {
  referralName?: string;
  referralEmail?: string;
  referralPhone?: string;
  jobCompanyName?: string;
  projectId?: string;
  referrerName?: string;
  referrerCandidateId?: string;
};

type Row = ObjectLiteral & { id: string };

// EMAIL_SENT is not a sequencer entry stage, so the new record does not start
// its own cold cadence; the referral intro is sent by the reply workflow.
const REFERRAL_SEQUENCE_STAGE = 'EMAIL_SENT';

@Injectable()
export class CreateReferralCandidateService {
  private readonly logger = new Logger(CreateReferralCandidateService.name);

  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly personResolverService: PersonResolverService,
  ) {}

  async execute({
    workspaceId,
    input,
  }: {
    workspaceId: string;
    input: CreateReferralCandidateInput;
  }): Promise<{
    success: boolean;
    referralCandidateId: string;
    personId: string;
    created: boolean;
    error: string;
  }> {
    const name = input.referralName?.trim() ?? '';
    const email = input.referralEmail?.trim() ?? '';
    const phone = input.referralPhone?.trim() ?? '';
    const projectId = input.projectId?.trim() ?? '';
    const fail = (error: string) => ({
      success: false,
      referralCandidateId: '',
      personId: '',
      created: false,
      error,
    });

    if (
      !isNonEmptyString(name) ||
      (!isNonEmptyString(email) && !isNonEmptyString(phone))
    ) {
      return fail('Referral needs a name and an email or phone');
    }

    if (!isNonEmptyString(projectId)) {
      return fail('projectId is required');
    }

    try {
      return await this.globalWorkspaceOrmManager.executeInWorkspaceContext(
        async () => {
          const repo = (objectName: string) =>
            this.globalWorkspaceOrmManager.getRepository<Row>(
              workspaceId,
              objectName,
              { shouldBypassPermissionChecks: true },
            );
          const candidateRepo = await repo('candidate');

          const { personId } = await this.personResolverService.resolveOne({
            workspaceId,
            identity: {
              name,
              email,
              phone,
              companyName: input.jobCompanyName,
            },
          });

          if (!isNonEmptyString(personId)) {
            return fail('Could not find or create a Person for the referral');
          }

          const existing = await candidateRepo.findOne({
            where: { peopleId: personId, projectId },
          });

          if (existing) {
            return {
              success: true,
              referralCandidateId: existing.id,
              personId,
              created: false,
              error: '',
            };
          }

          const inheritedOwner = await this.resolveInheritedOwner({
            referrerCandidateId: input.referrerCandidateId,
            projectId,
            repo,
          });
          const candidate = await candidateRepo.save({
            name,
            peopleId: personId,
            projectId,
            outreachSequenceStage: REFERRAL_SEQUENCE_STAGE,
            ...(inheritedOwner
              ? {
                  outreachWorkspaceMemberId: inheritedOwner,
                  outreachAssignedAt: new Date().toISOString(),
                  outreachAssignmentReason: 'referral',
                }
              : {}),
          });

          if (isNonEmptyString(input.referrerName?.trim())) {
            const note = await (
              await repo('note')
            ).save({
              title: `Referred by ${input.referrerName?.trim()}`,
              bodyV2: {
                markdown: `Referred by ${input.referrerName?.trim()} (candidate ${input.referrerCandidateId?.trim() || 'unknown'}).`,
              },
            });

            await (
              await repo('noteTarget')
            ).save({
              noteId: note.id,
              targetCandidateId: candidate.id,
            });
          }

          return {
            success: true,
            referralCandidateId: candidate.id,
            personId,
            created: true,
            error: '',
          };
        },
        buildSystemAuthContext(workspaceId),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      this.logger.error(`create-referral-candidate failed: ${message}`);

      return fail(message);
    }
  }

  // The referred person stays with the member who got the referral, unless the
  // project opts out. Only stored here; the sequencer reads it when pinning is on.
  private async resolveInheritedOwner({
    referrerCandidateId,
    projectId,
    repo,
  }: {
    referrerCandidateId?: string;
    projectId: string;
    repo: (objectName: string) => Promise<{
      findOne: (options: {
        where: Record<string, unknown>;
      }) => Promise<Row | null>;
    }>;
  }): Promise<string | null> {
    const referrerId = referrerCandidateId?.trim() ?? '';

    if (!isNonEmptyString(referrerId)) {
      return null;
    }

    const referrer = await (
      await repo('candidate')
    ).findOne({
      where: { id: referrerId },
    });
    const owner = (
      referrer?.outreachWorkspaceMemberId as string | null | undefined
    )?.trim();

    if (!isNonEmptyString(owner)) {
      return null;
    }

    const project = await (
      await repo('project')
    ).findOne({
      where: { id: projectId },
    });

    return readOutreachMemberAssignmentConfig(project?.outreachConfig)
      .referralInheritsOwner
      ? owner
      : null;
  }
}
