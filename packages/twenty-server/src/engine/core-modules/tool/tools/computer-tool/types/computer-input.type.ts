import { type ComputerStep } from 'src/engine/core-modules/computer/drivers/interfaces/computer-driver.interface';

export type ComputerToolInput = {
  action:
    | 'open'
    | 'click'
    | 'move'
    | 'type'
    | 'key'
    | 'scroll'
    | 'read_text'
    | 'screenshot'
    | 'wait'
    | 'exec'
    | 'eval'
    | 'launch'
    | 'fill_credential'
    | 'snapshot'
    | 'run_steps';
  url?: string;
  x?: number;
  y?: number;
  text?: string;
  keys?: string[];
  amount?: number;
  durationMs?: number;
  command?: string;
  expression?: string;
  app?: string;
  naukriAccountId?: string;
  credentialId?: string;
  credentialField?:
    | 'username'
    | 'password'
    | 'cookie'
    | 'otp'
    | 'apiKey'
    | 'phone';
  selector?: string;
  steps?: ComputerStep[];
  loadingMessage: string;
  completedMessage?: string;
};
