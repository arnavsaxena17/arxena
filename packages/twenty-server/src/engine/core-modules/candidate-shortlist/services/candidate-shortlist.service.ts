import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import path from 'path';

import { Repository } from 'typeorm';

import { type CandidateShortlist } from 'src/engine/core-modules/candidate-shortlist/types/candidate-shortlist.type';
import { ServiceAgreementStatusService } from 'src/engine/core-modules/service-agreement/services/service-agreement-status.service';
import { renderTemplatePdf } from 'src/engine/core-modules/service-agreement/utils/render-template-pdf.util';
import { WhatsappAgentMediaService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-media.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';

const TEMPLATE_PATH = path.join(__dirname, '..', 'templates', 'shortlist.html');

// What the template page exposes
type ShortlistPageWindow = {
  renderShortlist: (values: Record<string, unknown>) => void;
};

@Injectable()
export class CandidateShortlistService {
  constructor(
    private readonly agreementStatusService: ServiceAgreementStatusService,
    private readonly whatsappAgentMediaService: WhatsappAgentMediaService,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
  ) {}

  async generate(
    workspaceId: string,
    shortlist: CandidateShortlist,
  ): Promise<{ fileId: string; filename: string }> {
    const [settings, workspace] = await Promise.all([
      this.agreementStatusService.getSettings(workspaceId),
      this.workspaceRepository.findOneBy({ id: workspaceId }),
    ]);
    // Another agency's shortlist must not carry Arxena's logo
    const isArxena = settings?.templateId === 'arxena';

    const { buffer } = await renderTemplatePdf(TEMPLATE_PATH, (page) =>
      page.evaluate(
        (values) =>
          (globalThis as unknown as ShortlistPageWindow).renderShortlist(
            values,
          ),
        {
          ...shortlist,
          isArxena,
          agency: isArxena ? 'Arxena Inc.' : (workspace?.displayName ?? ''),
          date: new Date().toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            timeZone: 'Asia/Kolkata',
          }),
        },
      ),
    );
    const filename = `Candidate Shortlist - ${shortlist.role.replace(/[^\p{L}\p{N} .&-]/gu, '').trim()}.pdf`;
    const stored = await this.whatsappAgentMediaService.storeAsAgentChatFile({
      buffer,
      filename,
      workspaceId,
    });

    if (!stored) {
      throw new Error('The shortlist was created but could not be saved');
    }

    return { fileId: stored.id, filename };
  }
}
