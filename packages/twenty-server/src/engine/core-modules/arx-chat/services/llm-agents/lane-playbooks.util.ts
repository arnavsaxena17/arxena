import { readFileSync } from 'fs';
import { join } from 'path';

// Lane playbooks use the same file format as the master agent's skills (front
// matter with `routes` and `parts`), but they are loaded server-side into the
// stage prompt rather than exposed as a `load_skills` tool. The candidate model
// runs one short turn per inbound message; a mid-turn skill load would add a
// round trip to every WhatsApp reply.
const PLAYBOOKS_DIRECTORY = join(__dirname, 'lane-playbooks');

type Playbook = {
  name: string;
  routes: string[];
  body: string;
};

const parseFrontMatter = (raw: string): { routes: string[]; body: string } => {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw);

  if (!match) {
    return { routes: [], body: raw.trim() };
  }

  const [, frontMatter, body] = match;
  const routes: string[] = [];
  let inRoutes = false;

  for (const line of frontMatter.split('\n')) {
    if (/^routes:/.test(line)) {
      inRoutes = true;
      continue;
    }

    if (/^\S/.test(line) && !/^routes:/.test(line)) {
      inRoutes = false;
    }

    const item = /^\s*-\s*(.+)$/.exec(line);

    if (inRoutes && item) {
      routes.push(item[1].trim().toLowerCase());
    }
  }

  return { routes, body: body.trim() };
};

const PLAYBOOK_FILES = [
  'lane-video-interview.md',
  'lane-screening-chase.md',
  'lane-reschedule.md',
  'lane-offer.md',
] as const;

let cachedPlaybooks: Playbook[] | null = null;

const loadPlaybooks = (): Playbook[] => {
  if (cachedPlaybooks) {
    return cachedPlaybooks;
  }

  cachedPlaybooks = PLAYBOOK_FILES.map((fileName) => {
    const raw = readFileSync(join(PLAYBOOKS_DIRECTORY, fileName), 'utf-8');
    const { routes, body } = parseFrontMatter(raw);

    return { name: fileName.replace(/\.md$/, ''), routes, body };
  });

  return cachedPlaybooks;
};

// The playbooks whose routes match what this turn is about. A turn with no
// match gets none, so the prompt does not grow for an ordinary reply.
export const selectLanePlaybooks = (text: string): string[] => {
  const haystack = text.toLowerCase();

  return loadPlaybooks()
    .filter((playbook) =>
      playbook.routes.some((route) => haystack.includes(route)),
    )
    .map((playbook) => playbook.body);
};

// Every playbook, for a stage whose whole job is one of them
export const getLanePlaybook = (name: string): string | null =>
  loadPlaybooks().find((playbook) => playbook.name === name)?.body ?? null;
