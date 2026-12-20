import { type Sandbox } from '@e2b/desktop';

const NOVNC_PORT = 6080;

export const buildComputerStreamUrl = (sandbox: Sandbox): string =>
  `https://${sandbox.getHost(NOVNC_PORT)}/vnc.html?autoconnect=true&resize=scale`;

// Starts the noVNC stream so a person can watch or take over the desktop.
// A paused desktop resumes with x11vnc still running, and the SDK then refuses
// to start again and refuses getUrl() on this fresh connection, so the URL is
// built from the host instead. Returns undefined when the stream cannot start;
// the desktop itself still works without it.
export const startComputerStream = async (
  sandbox: Sandbox,
): Promise<string | undefined> => {
  try {
    await sandbox.stream.start({ port: NOVNC_PORT });
  } catch (error) {
    const alreadyRunning =
      error instanceof Error && error.message.includes('already running');

    if (!alreadyRunning) {
      return undefined;
    }
  }

  return buildComputerStreamUrl(sandbox);
};
