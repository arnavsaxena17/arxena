export type AgentTaskSnapshot = {
  id: string;
  status?: string | null;
  dueAt?: string | Date | null;
  createdBy?: { source?: string | null } | null;
  deletedAt?: string | Date | null;
};

// A task the agent made for itself, still to do, with a due date: the only
// kind that wakes the agent (C2)
export const isWakeableAgentTask = (
  task: AgentTaskSnapshot | null | undefined,
): task is AgentTaskSnapshot & { dueAt: string | Date } =>
  !!task &&
  task.createdBy?.source === 'AGENT' &&
  task.status === 'TODO' &&
  !task.deletedAt &&
  !!task.dueAt &&
  !Number.isNaN(new Date(task.dueAt).getTime());
