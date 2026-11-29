import type {
  AggregatedStats,
  ConcurrencyMode,
  ExecutorsInfo,
  ExecutorType,
  LogEntry,
  Plan,
  PlanStatus,
  PlanSummary,
  ProjectSummary,
  RunningTaskRef,
  SandboxMode,
  TaskDiffResult,
  TaskItem,
  TaskStatus,
} from "../../daemon/src/types.js";

export type {
  AggregatedStats,
  ConcurrencyMode,
  ExecutorsInfo,
  ExecutorType,
  LogEntry,
  Plan,
  PlanStatus,
  PlanSummary,
  ProjectSummary,
  RunningTaskRef,
  SandboxMode,
  TaskDiffResult,
  TaskItem,
  TaskStatus,
};

export interface WorkbenchSnapshot {
  workbenchUrl: string;
  dataDir: string;
  projects: ProjectSummary[];
  plans: PlanSummary[];
  activeProjectId: string | null;
  activePlanId: string | null;
  activePlan: Plan | null;
  activePlanIsGitRepo: boolean;
  executors: ExecutorsInfo;
  runningTaskIds: string[];
  globalActiveTasks: RunningTaskRef[];
  stats: AggregatedStats;
  serverTime: string;
}

export interface DraftedPlan {
  title: string;
  goal: string;
  tasks: Array<{
    title: string;
    description: string;
    prompt: string;
    acceptanceCriteria: string;
    executor: ExecutorType;
    sandbox: SandboxMode;
    dependsOnIndices: number[];
  }>;
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  getState: (planId?: string | null, projectId?: string | null) => {
    const q = new URLSearchParams();
    if (planId) q.set("planId", planId);
    if (projectId) q.set("projectId", projectId);
    const qs = q.toString();
    return req<WorkbenchSnapshot>(`/api/state${qs ? `?${qs}` : ""}`);
  },
  probeExecutors: () => req<{ executors: ExecutorsInfo }>("/api/executors/probe", { method: "POST" }),
  createProject: (body: { name?: string; path: string; defaultExecutor?: ExecutorType; defaultSandbox?: SandboxMode }) =>
    req<{ snapshot: WorkbenchSnapshot }>("/api/projects", { method: "POST", body: JSON.stringify(body) }),
  selectProject: (projectId: string | null) =>
    req<WorkbenchSnapshot>("/api/projects/select", { method: "POST", body: JSON.stringify({ projectId }) }),
  deleteProject: (projectId: string) =>
    req<WorkbenchSnapshot>(`/api/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" }),
  draftPlan: (body: { workdir: string; goal: string; executor: ExecutorType; defaultExecutor?: ExecutorType; defaultSandbox?: SandboxMode }) =>
    req<{ draft: DraftedPlan }>("/api/plans/draft", { method: "POST", body: JSON.stringify(body) }),
  createPlan: (body: Record<string, unknown>) =>
    req<{ plan: Plan; snapshot: WorkbenchSnapshot }>("/api/plans", { method: "POST", body: JSON.stringify(body) }),
  selectPlan: (planId: string) =>
    req<WorkbenchSnapshot>("/api/plans/select", { method: "POST", body: JSON.stringify({ planId }) }),
  deletePlan: (planId: string) =>
    req<WorkbenchSnapshot>(`/api/plans/${encodeURIComponent(planId)}`, { method: "DELETE" }),
  updatePlanConfig: (planId: string, patch: Record<string, unknown>) =>
    req<WorkbenchSnapshot>(`/api/plans/${encodeURIComponent(planId)}/config`, { method: "PATCH", body: JSON.stringify(patch) }),
  setPlanStatus: (planId: string, status: PlanStatus) =>
    req<WorkbenchSnapshot>(`/api/plans/${encodeURIComponent(planId)}/status`, { method: "POST", body: JSON.stringify({ status }) }),
  addTask: (planId: string, body: Record<string, unknown>) =>
    req<{ createdTaskId: string; snapshot: WorkbenchSnapshot }>(`/api/plans/${encodeURIComponent(planId)}/tasks`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  runReadyInPlan: (planId: string) =>
    req<{ startedIds: string[]; startedTitles: string[]; snapshot: WorkbenchSnapshot }>(
      `/api/plans/${encodeURIComponent(planId)}/run-ready`,
      { method: "POST" }
    ),
  stopAllInPlan: (planId: string) =>
    req<{ stoppedIds: string[]; snapshot: WorkbenchSnapshot }>(
      `/api/plans/${encodeURIComponent(planId)}/stop-all`,
      { method: "POST" }
    ),
  getTaskLogs: (taskId: string) =>
    req<{ task: TaskItem; isRunning: boolean }>(`/api/tasks/${encodeURIComponent(taskId)}/logs`),
  getTaskDiff: (taskId: string) =>
    req<TaskDiffResult>(`/api/tasks/${encodeURIComponent(taskId)}/diff`),
  updateTask: (taskId: string, patch: Record<string, unknown>) =>
    req<{ task: TaskItem; snapshot: WorkbenchSnapshot }>(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteTask: (taskId: string) =>
    req<WorkbenchSnapshot>(`/api/tasks/${encodeURIComponent(taskId)}`, { method: "DELETE" }),
  runTask: (taskId: string, opts?: Record<string, unknown>) =>
    req<{ task: TaskItem; finished: boolean; snapshot: WorkbenchSnapshot }>(
      `/api/tasks/${encodeURIComponent(taskId)}/run`,
      { method: "POST", body: JSON.stringify(opts ?? {}) }
    ),
  stopTask: (taskId: string) =>
    req<{ stopped: boolean; snapshot: WorkbenchSnapshot }>(
      `/api/tasks/${encodeURIComponent(taskId)}/stop`,
      { method: "POST" }
    ),
  mergeWorktree: (taskId: string, cleanupAfterMerge = true) =>
    req<{ ok: boolean; message: string; snapshot: WorkbenchSnapshot }>(
      `/api/tasks/${encodeURIComponent(taskId)}/merge-worktree`,
      { method: "POST", body: JSON.stringify({ cleanupAfterMerge }) }
    ),
  cleanupWorktree: (taskId: string, deleteBranch = false) =>
    req<{ ok: boolean; message: string; snapshot: WorkbenchSnapshot }>(
      `/api/tasks/${encodeURIComponent(taskId)}/cleanup-worktree`,
      { method: "POST", body: JSON.stringify({ deleteBranch }) }
    ),
};

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatDuration(ms?: number): string {
  if (!ms || ms < 0) return "-";
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return `${m}m ${rem}s`;
}

export function formatClock(iso?: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString("zh-CN", { hour12: false });
  } catch {
    return "";
  }
}

export function shortVersion(ver: string | null | undefined): string {
  if (!ver) return "";
  const cleaned = ver
    .replace(/^codex-cli\s+/i, "")
    .replace(/\s*\(Claude Code\)\s*$/i, "")
    .trim();
  return `v${cleaned.split("-")[0] || cleaned}`;
}
