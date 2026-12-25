// Shared by the three get_job_status views. Only naming and matching live
// here: what each audience may read is decided by its own queries.

export const PROJECT_STATUSES = [
  'DRAFT',
  'OPEN',
  'ON_HOLD',
  'CLOSED',
  'FILLED',
] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export type JobStatusProject = {
  id: string;
  name: string | null;
  searchName: string | null;
  projectStatus: string | null;
  isActive: boolean | null;
};

// Enough to tell two jobs with the same name apart
export type JobChoice = {
  id: string;
  name: string;
  location: string | null;
  status: ProjectStatus;
  // Recruiters only: a client must not learn unshared totals
  candidates?: number;
};

export type JobStatusItem = {
  id: string;
  title: string | null;
  text?: string | null;
  audience?: RecordAudience;
  status?: string | null;
  dueAt?: string | null;
  about?: string | null;
};

export const RECORD_AUDIENCES = ['RECRUITER', 'CLIENT', 'CANDIDATE'] as const;

export type RecordAudience = (typeof RECORD_AUDIENCES)[number];

export const jobLabel = (project: {
  id: string;
  name: string | null;
  searchName: string | null;
}): string => project.searchName?.trim() || project.name?.trim() || project.id;

// Projects created before projectStatus existed only have isActive
export const resolveProjectStatus = (project: {
  projectStatus: string | null;
  isActive: boolean | null;
}): ProjectStatus => {
  const isEnded =
    project.projectStatus === 'CLOSED' || project.projectStatus === 'FILLED';

  if (project.isActive === false && !isEnded) {
    return 'CLOSED';
  }

  return (
    PROJECT_STATUSES.find((status) => status === project.projectStatus) ??
    'OPEN'
  );
};

// Anything that is not explicitly labelled is for recruiters only
export const parseAudience = (value: unknown): RecordAudience =>
  RECORD_AUDIENCES.find((audience) => audience === value) ?? 'RECRUITER';

const FILLER_WORDS = new Set([
  'the',
  'a',
  'an',
  'job',
  'role',
  'position',
  'project',
  'of',
  'for',
  'in',
  'at',
  'status',
]);

const toWords = (value: string): string[] =>
  value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);

// "job ops head" finds "Ops Head — Modern Insulators — Abu Road". An exact
// name wins over a partial one, so asking for "Ops Head" by its full name is
// never ambiguous.
export const matchJobsByName = <
  TProject extends { name: string | null; searchName: string | null },
>(
  projects: TProject[],
  query: string,
): TProject[] => {
  const allWords = toWords(query);
  const words = allWords.filter((word) => !FILLER_WORDS.has(word));

  if (words.length === 0) {
    return [];
  }

  const names = (project: TProject): string[] =>
    [project.searchName, project.name].filter(
      (name): name is string => !!name?.trim(),
    );
  const exact = projects.filter((project) =>
    names(project).some(
      (name) => toWords(name).join(' ') === allWords.join(' '),
    ),
  );

  if (exact.length > 0) {
    return exact;
  }

  return projects.filter((project) =>
    names(project).some((name) => {
      const nameWords = new Set(toWords(name));

      return words.every((word) => nameWords.has(word));
    }),
  );
};
