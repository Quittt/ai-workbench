import type {
  AggregatedStats,
  ArtifactKind,
  ConcurrencyMode,
  ExecutorsInfo,
  ExecutorType,
  LocalConfigsSnapshot,
  LocalExecutorConfig,
  LocalMcpServerInfo,
  LocalPluginInfo,
  LocalSkillInfo,
  LogEntry,
  ModelOption,
  Plan,
  PlanKind,
  PlanStatus,
  PlanSummary,
  ProjectSummary,
  RunningTaskRef,
  SandboxMode,
  SpaceKind,
  TaskArtifact,
  TaskDiffResult,
  TaskItem,
  TaskRuntimeInfo,
  TaskStatus,
  WorkflowTemplate,
  WorkflowTemplateTask,
} from "../../daemon/src/types.js";

export type {
  AggregatedStats,
  ArtifactKind,
  ConcurrencyMode,
  ExecutorsInfo,
  ExecutorType,
  LocalConfigsSnapshot,
  LocalExecutorConfig,
  LocalMcpServerInfo,
  LocalPluginInfo,
  LocalSkillInfo,
  LogEntry,
  ModelOption,
  Plan,
  PlanKind,
  PlanStatus,
  PlanSummary,
  ProjectSummary,
  RunningTaskRef,
  SandboxMode,
  SpaceKind,
  TaskArtifact,
  TaskDiffResult,
  TaskItem,
  TaskRuntimeInfo,
  TaskStatus,
  WorkflowTemplate,
  WorkflowTemplateTask,
};

export interface SpaceKindMetaInfo {
  kind: SpaceKind;
  label: string;
  shortLabel: string;
  description: string;
  defaultUseWorktree: boolean;
}

export interface WorkbenchSnapshot {
  workbenchUrl: string;
  dataDir: string;
  projects: ProjectSummary[];
  plans: PlanSummary[];
  templates: WorkflowTemplate[];
  spaceKinds?: Record<SpaceKind, SpaceKindMetaInfo>;
  activeProjectId: string | null;
  activeProject?: ProjectSummary | null;
  activePlanId: string | null;
  activePlan: Plan | null;
  activePlanIsGitRepo: boolean;
  scopedWorkdir?: string | null;
  executors: ExecutorsInfo;
  localConfigs: LocalConfigsSnapshot;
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
    role?: string;
    description: string;
    prompt: string;
    acceptanceCriteria: string;
    executor: ExecutorType;
    sandbox: SandboxMode;
    dependsOnIndices: number[];
    injectUpstreamContext?: boolean;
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
  getState: (
    planId?: string | null,
    projectId?: string | null,
    opts?: { workdir?: string | null; ensureProject?: boolean }
  ) => {
    const q = new URLSearchParams();
    if (planId) q.set("planId", planId);
    if (projectId) q.set("projectId", projectId);
    if (opts?.workdir) q.set("workdir", opts.workdir);
    if (opts?.ensureProject) q.set("ensureProject", "1");
    const qs = q.toString();
    return req<WorkbenchSnapshot>(`/api/state${qs ? `?${qs}` : ""}`);
  },
  probeExecutors: () =>
    req<{ executors: ExecutorsInfo; localConfigs: LocalConfigsSnapshot }>("/api/executors/probe", { method: "POST" }),
  getLocalConfigs: (workdir?: string | null) => {
    const q = workdir ? `?workdir=${encodeURIComponent(workdir)}` : "";
    return req<{ localConfigs: LocalConfigsSnapshot }>(`/api/local-configs${q}`);
  },
  refreshLocalConfigs: (workdir?: string | null) =>
    req<{ executors: ExecutorsInfo; localConfigs: LocalConfigsSnapshot }>("/api/local-configs/refresh", {
      method: "POST",
      body: JSON.stringify({ workdir: workdir || undefined }),
    }),
  createProject: (body: {
    name?: string;
    path?: string;
    kind?: SpaceKind;
    managedDir?: boolean;
    description?: string;
    defaultExecutor?: ExecutorType;
    defaultSandbox?: SandboxMode;
  }) =>
    req<{ project: ProjectSummary; snapshot: WorkbenchSnapshot }>("/api/projects", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateProject: (
    projectId: string,
    patch: Partial<{
      name: string;
      kind: SpaceKind;
      description: string;
      defaultExecutor: ExecutorType;
      defaultSandbox: SandboxMode;
    }>
  ) =>
    req<{ project: ProjectSummary; snapshot: WorkbenchSnapshot }>(
      `/api/projects/${encodeURIComponent(projectId)}`,
      { method: "PATCH", body: JSON.stringify(patch) }
    ),
  selectProject: (projectId: string | null) =>
    req<WorkbenchSnapshot>("/api/projects/select", { method: "POST", body: JSON.stringify({ projectId }) }),
  deleteProject: (projectId: string) =>
    req<WorkbenchSnapshot>(`/api/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" }),
  createQuickTask: (body: {
    projectId?: string;
    title?: string;
    role?: string;
    prompt: string;
    executor?: ExecutorType;
    sandbox?: SandboxMode;
    model?: string;
    reasoningEffort?: string;
    autoRun?: boolean;
  }) =>
    req<{
      createdTaskId: string;
      started: boolean;
      startError?: string;
      snapshot: WorkbenchSnapshot;
    }>("/api/quick-tasks", { method: "POST", body: JSON.stringify(body) }),
  saveTemplate: (body: {
    name: string;
    description?: string;
    spaceKind: SpaceKind;
    concurrencyMode: ConcurrencyMode;
    maxConcurrency: number;
    useWorktree?: boolean;
    tasks: WorkflowTemplateTask[];
  }) =>
    req<{ template: WorkflowTemplate; snapshot: WorkbenchSnapshot }>("/api/templates", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteTemplate: (templateId: string) =>
    req<{ ok: boolean; snapshot: WorkbenchSnapshot }>(
      `/api/templates/${encodeURIComponent(templateId)}`,
      { method: "DELETE" }
    ),
  createPlanFromTemplate: (body: Record<string, unknown>) =>
    req<{ plan: Plan; snapshot: WorkbenchSnapshot }>("/api/plans/from-template", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  draftPlan: (body: {
    projectId?: string;
    workdir?: string;
    goal: string;
    spaceKind?: SpaceKind;
    executor: ExecutorType;
    defaultExecutor?: ExecutorType;
    defaultSandbox?: SandboxMode;
    model?: string;
    reasoningEffort?: string;
  }) => req<{ draft: DraftedPlan }>("/api/plans/draft", { method: "POST", body: JSON.stringify(body) }),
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
  scanTaskArtifacts: (taskId: string) =>
    req<{ artifacts: TaskArtifact[]; snapshot: WorkbenchSnapshot }>(
      `/api/tasks/${encodeURIComponent(taskId)}/scan-artifacts`,
      { method: "POST" }
    ),
  getTaskFileText: (taskId: string, relPath: string) =>
    req<{ name: string; relPath: string; sizeBytes: number; truncated: boolean; content: string }>(
      `/api/files/text?taskId=${encodeURIComponent(taskId)}&relPath=${encodeURIComponent(relPath)}`
    ),
  taskFileRawUrl: (taskId: string, relPath: string, download = false) =>
    `/api/files/raw?taskId=${encodeURIComponent(taskId)}&relPath=${encodeURIComponent(relPath)}${
      download ? "&download=1" : ""
    }`,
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
