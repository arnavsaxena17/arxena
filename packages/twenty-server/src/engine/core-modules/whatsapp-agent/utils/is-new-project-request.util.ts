// "create a new project …" starts a new requirement. It can still name the
// client of an existing project, so it must not be matched into that
// project's thread: it belongs on the desk.
const NEW_PROJECT_PATTERNS = [
  /\bnew\s+(project|requirement|mandate|role|position|opening|search)\b/i,
  /\b(create|start|open|set\s*up|make|add)\s+(a\s+|another\s+)?project\b/i,
];

export const isNewProjectRequest = (text: string): boolean =>
  NEW_PROJECT_PATTERNS.some((pattern) => pattern.test(text));
