import {
  type ComputerActionRequest,
  type ComputerDriver,
  type ComputerExecutionContext,
  type ComputerExecutionResult,
} from 'src/engine/core-modules/computer/drivers/interfaces/computer-driver.interface';

export class DisabledComputerDriver implements ComputerDriver {
  constructor(private readonly reason: string) {}

  isEnabled(): boolean {
    return false;
  }

  async execute(
    _request: ComputerActionRequest,
    _context?: ComputerExecutionContext,
  ): Promise<ComputerExecutionResult> {
    return { summary: this.reason, files: [], error: this.reason };
  }

  async releaseSession(): Promise<void> {}

  async extendSession(): Promise<void> {}

  async sweepExpiredSessions(): Promise<number> {
    return 0;
  }
}
