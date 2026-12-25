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
    | 'fill_credential';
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
  loadingMessage: string;
  completedMessage?: string;
};
