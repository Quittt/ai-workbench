export type ExecutorType = "codex" | "claude";

export type ConcurrencyMode = "serial" | "parallel";

export type SandboxMode = "read-only" | "workspace-write" | "danger-full-access";

export type PlanStatus = "pending_confirmation" | "approved" | "in_progress" | "completed" | "paused";

export type ExecutionMode = "confirm_then_auto" | "auto" | "manual";

export type TaskStatus =
  | "pending"
  | "running"
  | "awaiting_review"
  | "done"
  | "failed"
  | "skipped";

export interface LogEntry {
  ts: string;
  level: "info" | "event" | "assistant" | "command" | "file" | "stderr" | "error";
  text: string;
}

export interface UsageStats {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  costUsd?: number;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  isGitRepo: boolean;
  gitBranch?: string;
  defaultExecutor: ExecutorType;
  defaultSandbox: SandboxMode;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummary extends Project {
  planCount: number;
  runningCount: number;
  awaitingReviewCount: number;
}

export interface TaskItem {
  id: string;
  order: number;
  title: string;
  description: string;
  prompt: string;
  acceptanceCriteria: string;
  dependsOn: string[];
  executor: ExecutorType;
  sandbox: SandboxMode;
  model?: string;
  reasoningEffort?: string;
  cwd?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  worktreeMerged?: boolean;
  effectiveCwd?: string;
  status: TaskStatus;
  sessionId?: string;
  sessionExecutor?: ExecutorType;
  runCount: number;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  exitCode?: number | null;
  lastMessage?: string;
  errorMessage?: string;
  commandsRun: string[];
  changedFiles: string[];
  gitStatusSummary?: string;
  usage?: UsageStats;
  reviewNotes?: string;
  logs: LogEntry[];
}

export interface Plan {
  id: string;
  projectId: string;
  title: string;
  goal: string;
  workdir: string;
  status: PlanStatus;
  executionMode: ExecutionMode;
  concurrencyMode: ConcurrencyMode;
  maxConcurrency: number;
  useWorktree: boolean;
  defaultExecutor: ExecutorType;
  defaultSandbox: SandboxMode;
  defaultModel?: string;
  defaultReasoningEffort?: string;
  archived?: boolean;
  createdAt: string;
  updatedAt: string;
  tasks: TaskItem[];
}

export interface StoreData {
  version: 2;
  activeProjectId: string | null;
  activePlanId: string | null;
  projects: Project[];
  plans: Plan[];
}

export interface ExecutorBinaryInfo {
  available: boolean;
  path: string | null;
  version: string | null;
  source: "env" | "path" | "windowsapps" | "winget" | "local" | "none";
  error?: string;
}

export interface ExecutorsInfo {
  codex: ExecutorBinaryInfo;
  claude: ExecutorBinaryInfo;
}

export interface PlanSummary {
  id: string;
  projectId: string;
  title: string;
  goal: string;
  workdir: string;
  status: PlanStatus;
  executionMode: ExecutionMode;
  concurrencyMode: ConcurrencyMode;
  maxConcurrency: number;
  useWorktree: boolean;
  defaultExecutor: ExecutorType;
  defaultSandbox: SandboxMode;
  archived?: boolean;
  createdAt: string;
  updatedAt: string;
  counts: {
    total: number;
    pending: number;
    running: number;
    awaiting_review: number;
    done: number;
    failed: number;
    skipped: number;
  };
}

export interface ExecutorUsageTotals {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costUsd: number;
  durationMs: number;
  taskCount: number;
}

export interface AggregatedStats {
  plan: {
    total: ExecutorUsageTotals;
    codex: ExecutorUsageTotals;
    claude: ExecutorUsageTotals;
  };
  global: {
    total: ExecutorUsageTotals;
    codex: ExecutorUsageTotals;
    claude: ExecutorUsageTotals;
    runningInstances: number;
  };
}

export interface DiffFileEntry {
  path: string;
  status: "modified" | "added" | "deleted" | "renamed" | "untracked";
  additions: number;
  deletions: number;
  diff: string;
}

export interface TaskDiffResult {
  taskId: string;
  workdir: string;
  branch?: string;
  isGitRepo: boolean;
  files: DiffFileEntry[];
  summaryText: string;
}

export interface RunningTaskRef {
  planId: string;
  planTitle: string;
  projectId: string;
  projectName: string;
  task: TaskItem;
}
