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
  projectId?: string;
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
  executorModels?: Partial<Record<ExecutorType, string>>;
  executorEfforts?: Partial<Record<ExecutorType, string>>;
  createdAt: string;
  updatedAt: string;
  tasks: TaskItem[];
}

export interface StoreData {
  version: 1;
  activePlanId: string | null;
  plans: Plan[];
}

export interface ExecutorBinaryInfo {
  available: boolean;
  path: string | null;
  version: string | null;
  source: "env" | "path" | "windowsapps" | "winget" | "local" | "none";
  error?: string;
}

export type CodexBinaryInfo = ExecutorBinaryInfo;

export interface ExecutorsInfo {
  codex: ExecutorBinaryInfo;
  claude: ExecutorBinaryInfo;
}

export interface PlanSummary {
  id: string;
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
