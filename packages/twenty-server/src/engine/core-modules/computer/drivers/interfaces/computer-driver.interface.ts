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
  // Internal only (not in the computer tool schema): read a sandbox file whole,
  // for server tools that capture more than exec's capped stdout can carry
  | 'read_file';

export type ComputerActionRequest = {
  action: ComputerAction;
  url?: string;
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
  // CSS selector of the input to fill for action=fill_credential
  selector?: string;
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
