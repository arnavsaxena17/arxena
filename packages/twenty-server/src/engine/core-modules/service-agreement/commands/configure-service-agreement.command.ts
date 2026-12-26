import { Logger } from '@nestjs/common';

import { promises as fs } from 'fs';

import { Command, CommandRunner, Option } from 'nest-commander';

import { KeyValuePairType } from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import { KeyValuePairService } from 'src/engine/core-modules/key-value-pair/key-value-pair.service';
import { SERVICE_AGREEMENT_SETTINGS_KEY } from 'src/engine/core-modules/service-agreement/constants/service-agreement-settings-key.constant';
import { getAgreementTemplatePath } from 'src/engine/core-modules/service-agreement/services/agreement-pdf.service';
import { type ServiceAgreementSettings } from 'src/engine/core-modules/service-agreement/types/service-agreement.type';

type ConfigureServiceAgreementOptions = {
  workspaceId: string;
  template?: string;
  clientSending?: boolean;
  term?: Record<string, string>;
  checkModel?: string;
};

@Command({
  name: 'workspace:configure-service-agreement',
  description:
    'Choose the service agreement a workspace sends to its clients, its terms, and whether the client chat may send it',
})
export class ConfigureServiceAgreementCommand extends CommandRunner {
  private readonly logger = new Logger(ConfigureServiceAgreementCommand.name);

  constructor(private readonly keyValuePairService: KeyValuePairService) {
    super();
  }

  @Option({
    flags: '-w, --workspace-id <workspaceId>',
    description: 'Workspace ID (required)',
    required: true,
  })
  parseWorkspaceId(value: string): string {
    return value;
  }

  @Option({
    flags: '--template <template>',
    description: 'Folder name under service-agreement/templates, e.g. arxena',
  })
  parseTemplate(value: string): string {
    return value;
  }

  @Option({
    flags: '--client-sending <on|off>',
    description:
      'on: the client chat sends the agreement itself. off: only the recruiter does (default)',
  })
  parseClientSending(value: string): boolean {
    if (value !== 'on' && value !== 'off') {
      throw new Error('--client-sending must be on or off');
    }

    return value === 'on';
  }

  @Option({
    flags: '--term <name=value>',
    description: 'A term in the template, e.g. notice=30. Repeat for more.',
  })
  parseTerm(
    value: string,
    previous: Record<string, string> = {},
  ): Record<string, string> {
    const separator = value.indexOf('=');

    if (separator < 1) {
      throw new Error('--term must look like name=value');
    }

    return {
      ...previous,
      [value.slice(0, separator)]: value.slice(separator + 1),
    };
  }

  @Option({
    flags: '--check-model <modelId>',
    description:
      'Model that checks signed copies. It must read PDFs and images. Default: the workspace smart model',
  })
  parseCheckModel(value: string): string {
    return value;
  }

  override async run(
    _passedParams: string[],
    options: ConfigureServiceAgreementOptions,
  ): Promise<void> {
    const identity = {
      type: KeyValuePairType.USER_VARIABLE,
      userId: null,
      workspaceId: options.workspaceId,
      key: SERVICE_AGREEMENT_SETTINGS_KEY,
    };
    const [current] = (await this.keyValuePairService.get(identity)) as Array<{
      value: Partial<ServiceAgreementSettings> | null;
    }>;
    const templateId = options.template ?? current?.value?.templateId;

    if (!templateId) {
      throw new Error('Pass --template the first time');
    }

    await fs.access(getAgreementTemplatePath(templateId));

    const settings: ServiceAgreementSettings = {
      templateId,
      isClientSendingEnabled:
        options.clientSending ??
        current?.value?.isClientSendingEnabled ??
        false,
      checkModelId: options.checkModel ?? current?.value?.checkModelId ?? null,
      terms: { ...current?.value?.terms, ...options.term },
    };

    await this.keyValuePairService.set({ ...identity, value: settings });
    this.logger.log(`Saved: ${JSON.stringify(settings)}`);
  }
}
