import { Injectable } from '@nestjs/common';

import { DisabledComputerDriver } from 'src/engine/core-modules/computer/drivers/disabled-computer.driver';
import { E2BComputerDriver } from 'src/engine/core-modules/computer/drivers/e2b-computer.driver';
import {
  type ComputerActionRequest,
  type ComputerDriver,
  type ComputerExecutionContext,
  type ComputerExecutionResult,
} from 'src/engine/core-modules/computer/drivers/interfaces/computer-driver.interface';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

@Injectable()
export class ComputerService {
  private driver: ComputerDriver | undefined;

  constructor(private readonly twentyConfigService: TwentyConfigService) {}

  private getDriver(): ComputerDriver {
    if (this.driver) {
      return this.driver;
    }

    if (!this.twentyConfigService.get('COMPUTER_ENABLED')) {
      this.driver = new DisabledComputerDriver(
        'The computer tool is disabled. Set COMPUTER_ENABLED to true to enable it.',
      );

      return this.driver;
    }

    const apiKey = this.twentyConfigService.get('E2B_API_KEY');

    if (!apiKey) {
      this.driver = new DisabledComputerDriver(
        'The computer tool needs E2B_API_KEY to be set.',
      );

      return this.driver;
    }

    this.driver = new E2BComputerDriver({
      apiKey,
      timeoutMs: this.twentyConfigService.get('COMPUTER_TIMEOUT_MS'),
      idleTimeoutMs: this.twentyConfigService.get('COMPUTER_IDLE_TIMEOUT_MS'),
      chromeExtensionsEnabled: this.twentyConfigService.get(
        'COMPUTER_CHROME_EXTENSIONS_ENABLED',
      ),
      chromeExtensionIds: this.twentyConfigService.get(
        'COMPUTER_CHROME_EXTENSION_IDS',
      ),
      chromeExtensionZipPath: this.twentyConfigService.get(
        'COMPUTER_CHROME_EXTENSION_ZIP_PATH',
      ),
      template: this.twentyConfigService.get('COMPUTER_E2B_TEMPLATE'),
    });

    return this.driver;
  }

  isEnabled(): boolean {
    return this.getDriver().isEnabled();
  }

  execute(
    request: ComputerActionRequest,
    context?: ComputerExecutionContext,
  ): Promise<ComputerExecutionResult> {
    return this.getDriver().execute(request, context);
  }

  async extendDesktop(sessionId: string): Promise<void> {
    const timeoutMs = this.twentyConfigService.get(
      'COMPUTER_LOGGED_IN_TIMEOUT_MS',
    );

    await this.getDriver().extendSession?.(sessionId, timeoutMs);
  }

  async sweepExpiredDesktops(): Promise<number> {
    const maxAgeMs = this.twentyConfigService.get(
      'COMPUTER_SESSION_MAX_AGE_MS',
    );

    return (await this.getDriver().sweepExpiredSessions?.(maxAgeMs)) ?? 0;
  }
}
