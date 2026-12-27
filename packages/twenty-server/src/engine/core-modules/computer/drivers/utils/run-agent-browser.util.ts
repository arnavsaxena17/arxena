import { type Sandbox } from '@e2b/desktop';
import { isNonEmptyString } from '@sniptt/guards';

import { isDefined } from 'twenty-shared/utils';

import { type ComputerStep } from 'src/engine/core-modules/computer/drivers/interfaces/computer-driver.interface';
import { SELECT_ACTIVE_PAGE_SCRIPT } from 'src/engine/core-modules/computer/drivers/utils/read-screen-text.util';

const AGENT_BROWSER_VERSION = '0.45.1';
const AGENT_BROWSER_SHA256 =
  '02a8212b11c45807eea77cee4dd3cd394f5b7574106d3b7f9d289fc23b934603';

const STEP_TIMEOUT_MS = 8_000;
const MAX_WAIT_STEP_MS = 10_000;
const SETTLE_SECONDS = 0.4;
const MAX_CONTROLS_CHARS = 8_000;
// Room for a site's menus and still the form's error messages below them
const MAX_PAGE_TEXT_CHARS = 4_000;

// Every call names Chrome's port: without it agent-browser starts a blank
// browser of its own when it cannot find one. It also begins on whichever tab
// Chrome lists first, so the tab in front is matched by its Chrome id. A tab
// that is already selected is left alone, because selecting it again discards
// the refs of the last snapshot.
const AGENT_BROWSER_PRELUDE = `${SELECT_ACTIVE_PAGE_SCRIPT}
import base64
import hashlib
import os

BINARY = "/tmp/agent-browser-${AGENT_BROWSER_VERSION}"

def finish(payload):
    print("RESULT:" + json.dumps(payload))
    sys.exit(0)

if not os.path.exists(BINARY):
    try:
        content = urllib.request.urlopen("https://github.com/vercel-labs/agent-browser/releases/download/v${AGENT_BROWSER_VERSION}/agent-browser-linux-x64", timeout=60).read()
    except Exception as error:
        finish({"error": "agent-browser could not be downloaded: " + str(error)[:200]})
    if hashlib.sha256(content).hexdigest() != "${AGENT_BROWSER_SHA256}":
        finish({"error": "agent-browser failed its checksum"})
    with open(BINARY + ".part", "wb") as binary:
        binary.write(content)
    os.chmod(BINARY + ".part", 0o755)
    os.replace(BINARY + ".part", BINARY)

def call(arguments, commands=None):
    completed = subprocess.run(
        [BINARY, "--session", "cdp-%d" % port, "--cdp", str(port), *arguments, "--json"],
        input=json.dumps(commands) if commands else None,
        capture_output=True,
        text=True,
        env={**os.environ, "AGENT_BROWSER_DEFAULT_TIMEOUT": "${STEP_TIMEOUT_MS}"},
    )
    try:
        return json.loads(completed.stdout)
    except ValueError:
        finish({"error": (completed.stderr or completed.stdout or "agent-browser gave no answer")[:500]})

def run_batch(commands):
    rows = call(["batch", "--bail", "--omit-command"], commands)
    if isinstance(rows, dict):
        finish({"error": str(rows.get("error"))[:500]})
    return rows

listed = call(["tab"])
if not listed.get("success"):
    finish({"error": str(listed.get("error"))[:500]})
tab = next((tab for tab in listed["data"]["tabs"] if tab["targetId"] == page["id"]), None)
if tab is None:
    finish({"error": "The page in front is not a tab agent-browser can use."})
if not tab["active"]:
    call(["tab", tab["tabId"]])
`;

const encodeJson = (value: unknown): string =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64');

const buildBatchScript = (
  commands: string[][],
): string => `${AGENT_BROWSER_PRELUDE}
finish({"rows": run_batch(json.loads(base64.b64decode("${encodeJson(commands)}")))})
`;

const toShellCommand = (script: string): string =>
  `echo ${Buffer.from(script, 'utf8').toString('base64')} | base64 -d | python3 -`;

type BatchRow = {
  success: boolean;
  error?: string | null;
  result?: { snapshot?: string; result?: unknown } | null;
};

type ScriptResult = { rows?: BatchRow[]; error?: string };

const parseResults = (stdout: string): ScriptResult[] =>
  stdout
    .split('\n')
    .filter((line) => line.startsWith('RESULT:'))
    .map((line) => JSON.parse(line.slice('RESULT:'.length)) as ScriptResult);

// Returns why the step cannot run, or the agent-browser command it stands for
export const toAgentBrowserCommand = (
  step: ComputerStep,
): { command: string[] } | { error: string } => {
  const { do: operation, target, value } = step;
  // A leading dash would be read as an option
  const hasTarget = isNonEmptyString(target) && !target.startsWith('-');

  switch (operation) {
    case 'fill':
    case 'type':
    case 'select':
      return hasTarget && isDefined(value)
        ? { command: [operation, target, value] }
        : { error: `${operation} needs target and value` };
    case 'click':
    case 'check':
    case 'uncheck':
      return hasTarget
        ? { command: [operation, target] }
        : { error: `${operation} needs target` };
    case 'press':
      return isNonEmptyString(value) && !value.startsWith('-')
        ? { command: ['press', value] }
        : { error: 'press needs value, the key name' };
    case 'wait_for':
      return hasTarget
        ? { command: ['wait', target, '--timeout', String(STEP_TIMEOUT_MS)] }
        : { error: 'wait_for needs target' };
    case 'wait_for_text':
      return isNonEmptyString(value)
        ? {
            command: [
              'wait',
              '--text',
              value,
              '--timeout',
              String(STEP_TIMEOUT_MS),
            ],
          }
        : { error: 'wait_for_text needs value' };
    case 'wait_ms': {
      const durationMs = Number(value);

      return Number.isFinite(durationMs) && durationMs > 0
        ? {
            command: [
              'wait',
              String(Math.round(Math.min(durationMs, MAX_WAIT_STEP_MS))),
            ],
          }
        : { error: 'wait_ms needs value, a number of milliseconds' };
    }
  }
};

const clip = (text: string, maxChars: number, note: string): string =>
  text.length > maxChars ? `${text.slice(0, maxChars)}\n… (${note})` : text;

const describeSnapshot = (result: ScriptResult | undefined): string => {
  const [controls, pageText] = result?.rows ?? [];

  if (!controls?.success) {
    return `controls unavailable: ${result?.error ?? controls?.error ?? 'no page is open'}`;
  }

  const text = pageText?.result?.result;

  return [
    `controls:\n${clip(
      controls.result?.snapshot ?? '',
      MAX_CONTROLS_CHARS,
      'clipped; snapshot with a selector lists one part of the page',
    )}`,
    isNonEmptyString(text)
      ? `page text:\n${clip(text, MAX_PAGE_TEXT_CHARS, 'clipped; read_text returns all of it')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
};

const describeSteps = (
  steps: ComputerStep[],
  rows: BatchRow[],
): { report: string; error?: string } => {
  const failedIndex = rows.findIndex((row) => !row.success);
  const lines = rows.map((row, index) => {
    const step = steps[index];
    const label = [`${index + 1}.`, step.do, step.target]
      .filter(Boolean)
      .join(' ');

    return row.success ? `${label}: ok` : `${label}: FAILED, ${row.error}`;
  });

  if (failedIndex === -1) {
    return { report: lines.join('\n') };
  }

  const skipped = steps.length - rows.length;

  return {
    report: [
      ...lines,
      skipped > 0 ? `${skipped} later step(s) did not run` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    error: `step ${failedIndex + 1} failed: ${rows[failedIndex].error}`,
  };
};

const NO_PAGE_ERROR = 'No page is open in the browser. Use open first.';

export type AgentBrowserResult = {
  text?: string;
  windowTitle?: string;
  error?: string;
};

const readWindowTitle = (stdout: string): string | undefined =>
  stdout
    .split('\n')
    .filter((line) => line.startsWith('WINDOW:'))
    .at(-1)
    ?.slice('WINDOW:'.length)
    .trim() || undefined;

const buildSnapshotScript = (selector?: string): string =>
  buildBatchScript([
    ['snapshot', '-i', ...(isNonEmptyString(selector) ? ['-s', selector] : [])],
    ['eval', 'document.body.innerText'],
  ]);

export const snapshotPage = async (
  sandbox: Sandbox,
  { selector, timeoutMs }: { selector?: string; timeoutMs: number },
): Promise<AgentBrowserResult> => {
  const execution = await sandbox.commands.run(
    toShellCommand(buildSnapshotScript(selector)),
    { timeoutMs },
  );
  const [result] = parseResults(execution.stdout);
  const failure = !isDefined(result)
    ? NO_PAGE_ERROR
    : (result.error ?? result.rows?.find((row) => !row.success)?.error);

  return {
    windowTitle: readWindowTitle(execution.stdout),
    ...(isDefined(failure)
      ? { error: failure }
      : { text: describeSnapshot(result) }),
  };
};

// The snapshot afterwards is a second script in the same command, so it looks
// up the page in front again: a step may have opened another tab.
export const runPageSteps = async (
  sandbox: Sandbox,
  { steps, timeoutMs }: { steps: ComputerStep[]; timeoutMs: number },
): Promise<AgentBrowserResult> => {
  const commands: string[][] = [];

  // Checked before anything runs, so a malformed step never leaves a form half
  // filled
  for (const [index, step] of steps.entries()) {
    const converted = toAgentBrowserCommand(step);

    if ('error' in converted) {
      return { error: `step ${index + 1}: ${converted.error}. No step ran.` };
    }

    commands.push(converted.command);
  }

  const execution = await sandbox.commands.run(
    `${toShellCommand(buildBatchScript(commands))}; sleep ${SETTLE_SECONDS}; ${toShellCommand(buildSnapshotScript())}`,
    { timeoutMs },
  );
  const [stepsResult, snapshotResult] = parseResults(execution.stdout);

  if (!isDefined(stepsResult) || isDefined(stepsResult.error)) {
    return { error: stepsResult?.error ?? NO_PAGE_ERROR };
  }

  const { report, error } = describeSteps(steps, stepsResult.rows ?? []);

  return {
    windowTitle: readWindowTitle(execution.stdout),
    text: `steps:\n${report}\n\n${describeSnapshot(snapshotResult)}`,
    error,
  };
};
