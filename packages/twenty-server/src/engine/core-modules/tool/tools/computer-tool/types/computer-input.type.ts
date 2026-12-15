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
    | 'launch';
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
  loadingMessage: string;
  completedMessage?: string;
};
