export type ComputerAction =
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
  | 'run_steps'
  // Internal only (not in the computer tool schema): read a sandbox file whole,
  // for server tools that capture more than exec's capped stdout can carry
  | 'read_file';

export type ComputerStep = {
  do:
    | 'fill'
    | 'type'
    | 'click'
    | 'select'
    | 'check'
    | 'uncheck'
    | 'press'
    | 'wait_for'
    | 'wait_for_text'
    | 'wait_ms';
  // A snapshot ref such as "@e3", a CSS selector, or "text=Save"
  target?: string;
  value?: string;
};

export type ComputerActionRequest = {
  action: ComputerAction;
  url?: string;
  // For action=open: switch to a tab already on this url instead of loading it
  // again. Left off for logins, which must load.
  reuseOpenTab?: boolean;
  x?: number;
  y?: number;
  text?: string;
  keys?: string[];
  amount?: number;
  durationMs?: number;
  // Shell command for action=exec, run inside the sandbox
  command?: string;
  // JavaScript expression for action=eval, run in the frontmost page
  expression?: string;
  // Application name for action=launch, e.g. "naukri-launcher"
  app?: string;
  // Secret value for action=fill_credential. Resolved server-side from the
  // vault and never returned to the model.
  credentialValue?: string;
  // CSS selector: the input for action=fill_credential, or the part of the
  // page to list for action=snapshot
  selector?: string;
  // Page steps for action=run_steps, run in order until one fails
  steps?: ComputerStep[];
  // Absolute sandbox path for action=read_file
  path?: string;
};

export type ComputerOutputFile = {
  filename: string;
  content: Buffer;
  mimeType: string;
};

export type ComputerExecutionResult = {
  summary: string;
  // Visible text of the focused window, read over CDP when available and
  // falling back to the accessibility tree. This is the cheap observation path:
  // it costs a few KB of text instead of an image.
  text?: string;
  windowTitle?: string;
  // noVNC page where a person can watch or take over the desktop
  streamUrl?: string;
  files: ComputerOutputFile[];
  error?: string;
};

export type ComputerExecutionContext = {
  sessionId?: string;
};

export interface ComputerDriver {
  isEnabled(): boolean;
  execute(
    request: ComputerActionRequest,
    context?: ComputerExecutionContext,
  ): Promise<ComputerExecutionResult>;
  releaseSession?(sessionId: string): Promise<void>;
  extendSession?(sessionId: string, timeoutMs: number): Promise<void>;
  sweepExpiredSessions?(maxAgeMs: number): Promise<number>;
}
