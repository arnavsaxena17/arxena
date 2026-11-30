// Separate from SESSION_SANDBOX_METADATA_KEY on purpose: the code interpreter
// adopts any sandbox tagged with its key and calls runCode on it, so a shared
// key would make the two tools steal each other's sandboxes.
export const COMPUTER_SESSION_METADATA_KEY = 'twentyComputerSessionId';
