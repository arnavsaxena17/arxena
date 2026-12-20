import { Injectable } from '@nestjs/common';

import { ComputerService } from 'src/engine/core-modules/computer/computer.service';
import { UNPACKED_CHROME_EXTENSION_DIR } from 'src/engine/core-modules/computer/drivers/utils/load-unpacked-chrome-extension.util';
import { NAUKRI_SANDBOX_BROWSER_SCRIPT } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-sandbox-browser.script';

export type NaukriPortal = 'resdex' | 'hiring';

export type NaukriListingSummary = {
  count: number;
  totalResumes?: number | null;
  sid: string;
  sidGroupId: string;
};

export type NaukriPageSizeResult = {
  ok: boolean;
  error?: string | null;
  detail?: string;
  before?: string | null;
  after?: string | null;
  method?: 'already' | 'dropdown' | 'url' | null;
  listing?: NaukriListingSummary | null;
  url?: string;
  otherTabs?: string[];
  // What the dropdown attempt saw, for diagnosing a failed size change
  steps?: string[];
};

export type NaukriResdexPage = NaukriListingSummary & {
  ok: true;
  pageNo: number;
  url: string;
  otherTabs: string[];
  tuples: Record<string, unknown>[];
};

export type NaukriResdexPageFailure = {
  ok: false;
  error: string;
  detail?: string;
  url?: string;
};

export type NaukriHiringPage = {
  ok: true;
  pageNo: number;
  count: number;
  totalResumes: number | null;
  url: string;
  otherTabs: string[];
  // Excel rows: header -> cell text, plus hiringNaukriUrl from the row's link
  rows: Record<string, string>[];
};

const SCRIPT_DIRECTORY = '/tmp/arx-naukri';
const DOWNLOAD_DIRECTORY = `${SCRIPT_DIRECTORY}/downloads`;
const SCRIPT_PATH = `${SCRIPT_DIRECTORY}/naukri_cdp.py`;
const RESULT_PREFIX = 'ARX_RESULT:';

// Drives the recruiter's Naukri tab in the computer sandbox for server tools,
// so page data reaches the server without passing through the model.
@Injectable()
export class NaukriSandboxBrowserService {
  constructor(private readonly computerService: ComputerService) {}

  isEnabled(): boolean {
    return this.computerService.isEnabled();
  }

  async setPageSize(
    {
      portal,
      size,
      tabUrlContains,
    }: { portal: NaukriPortal; size: number; tabUrlContains?: string },
    sessionId: string | undefined,
  ): Promise<NaukriPageSizeResult> {
    return this.runScript<NaukriPageSizeResult>(
      { mode: 'set_page_size', portal, size, tabUrlContains },
      sessionId,
    );
  }

  async captureResdexPage(
    {
      pageNo,
      size,
      tabUrlContains,
    }: { pageNo: number; size: number; tabUrlContains?: string },
    sessionId: string | undefined,
  ): Promise<NaukriResdexPage | NaukriResdexPageFailure> {
    const outPath = `${SCRIPT_DIRECTORY}/resdex-page-${pageNo}-${Date.now()}.json`;
    const summary = await this.runScript<
      | (NaukriListingSummary & {
          ok: true;
          pageNo: number;
          url: string;
          otherTabs?: string[];
        })
      | NaukriResdexPageFailure
    >(
      {
        mode: 'capture_resdex_page',
        portal: 'resdex',
        pageNo,
        size,
        tabUrlContains,
        outPath,
      },
      sessionId,
    );

    if (!summary.ok) {
      return summary;
    }

    const file = await this.computerService.execute(
      { action: 'read_file', path: outPath },
      { sessionId },
    );

    if (file.error !== undefined || file.text === undefined) {
      return {
        ok: false,
        error: 'READ_FAILED',
        detail: file.error ?? 'empty file',
      };
    }

    let tuples: Record<string, unknown>[] = [];

    try {
      const parsed = JSON.parse(file.text) as { tuples?: unknown };

      tuples = Array.isArray(parsed.tuples)
        ? (parsed.tuples as Record<string, unknown>[])
        : [];
    } catch {
      return { ok: false, error: 'BAD_LISTING_JSON' };
    }

    // Best effort: the page files only matter until they are read
    await this.computerService
      .execute({ action: 'exec', command: `rm -f '${outPath}'` }, { sessionId })
      .catch(() => undefined);

    return {
      ...summary,
      otherTabs: summary.otherTabs ?? [],
      tuples,
    };
  }

  // One applies page as the Excel Naukri exports it: the only place the
  // applicants' email and phone appear
  async downloadHiringPage(
    { pageNo, tabUrlContains }: { pageNo: number; tabUrlContains?: string },
    sessionId: string | undefined,
  ): Promise<NaukriHiringPage | NaukriResdexPageFailure> {
    const outPath = `${SCRIPT_DIRECTORY}/hiring-page-${pageNo}-${Date.now()}.json`;
    const summary = await this.runScript<
      Omit<NaukriHiringPage, 'rows'> | NaukriResdexPageFailure
    >(
      {
        mode: 'download_hiring_page',
        portal: 'hiring',
        pageNo,
        tabUrlContains,
        outPath,
        downloadDir: DOWNLOAD_DIRECTORY,
      },
      sessionId,
    );

    if (!summary.ok) {
      return summary;
    }

    const file = await this.computerService.execute(
      { action: 'read_file', path: outPath },
      { sessionId },
    );

    if (file.error !== undefined || file.text === undefined) {
      return {
        ok: false,
        error: 'READ_FAILED',
        detail: file.error ?? 'empty file',
      };
    }

    let rows: Record<string, string>[];

    try {
      const parsed = JSON.parse(file.text) as unknown;

      rows = Array.isArray(parsed) ? (parsed as Record<string, string>[]) : [];
    } catch {
      return { ok: false, error: 'BAD_EXCEL_JSON' };
    }

    await this.computerService
      .execute({ action: 'exec', command: `rm -f '${outPath}'` }, { sessionId })
      .catch(() => undefined);

    return { ...summary, otherTabs: summary.otherTabs ?? [], rows };
  }

  // Logs the sandbox's arx-crx in and puts it in agent mode (no uploads of its
  // own). The token is minted server-side and never passes through the model.
  async seedExtension(
    storage: Record<string, unknown>,
    sessionId: string | undefined,
  ): Promise<{ ok: true; extensionId: string } | NaukriResdexPageFailure> {
    return this.runScript<{ ok: true; extensionId: string }>(
      {
        mode: 'seed_extension',
        extensionDir: UNPACKED_CHROME_EXTENSION_DIR,
        storage,
      },
      sessionId,
    );
  }

  private async runScript<TResult extends { ok: boolean }>(
    args: Record<string, unknown>,
    sessionId: string | undefined,
  ): Promise<TResult | NaukriResdexPageFailure> {
    const encodedScript = Buffer.from(
      NAUKRI_SANDBOX_BROWSER_SCRIPT,
      'utf8',
    ).toString('base64');
    const encodedArgs = Buffer.from(JSON.stringify(args), 'utf8').toString(
      'base64',
    );
    const command = [
      `mkdir -p ${SCRIPT_DIRECTORY}`,
      'python3 -c "import websocket" 2>/dev/null || pip3 install --quiet websocket-client',
      `echo ${encodedScript} | base64 -d > ${SCRIPT_PATH}`,
      `python3 ${SCRIPT_PATH} ${encodedArgs}`,
    ].join(' && ');

    const execution = await this.computerService.execute(
      { action: 'exec', command },
      { sessionId },
    );
    const resultLine = (execution.text ?? '')
      .split('\n')
      .find((line) => line.startsWith(RESULT_PREFIX));

    if (resultLine === undefined) {
      return {
        ok: false,
        error: 'SCRIPT_FAILED',
        detail: (execution.error ?? execution.text ?? execution.summary).slice(
          0,
          600,
        ),
      };
    }

    try {
      return JSON.parse(resultLine.slice(RESULT_PREFIX.length)) as TResult;
    } catch {
      return {
        ok: false,
        error: 'BAD_SCRIPT_OUTPUT',
        detail: resultLine.slice(0, 300),
      };
    }
  }
}
