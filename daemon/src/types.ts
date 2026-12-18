export type ExecutorType = "codex" | "claude";

export type SpaceKind = "general" | "dev" | "research" | "creative" | "knowledge";

export type PlanKind = "workflow" | "quick";

export type ArtifactKind = "markdown" | "image" | "video" | "audio" | "code" | "file";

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

export interface TaskArtifact {
  id: string;
  kind: ArtifactKind;
  name: string;
  relPath: string;
  absPath: string;
  mimeType?: string;
  sizeBytes?: number;
  createdAt: string;
}

export interface WorkflowTemplateTask {
  title: string;
  role?: string;
  description: string;
  prompt: string;
  acceptanceCriteria?: string;
  executor?: ExecutorType;
  sandbox?: SandboxMode;
  dependsOnIndices?: number[];
  injectUpstreamContext?: boolean;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  spaceKind: SpaceKind;
  builtin?: boolean;
  concurrencyMode: ConcurrencyMode;
  maxConcurrency: number;
  useWorktree?: boolean;
  tasks: WorkflowTemplateTask[];
  createdAt?: string;
}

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
  kind?: SpaceKind;
  managedDir?: boolean;
  description?: string;
  isGitRepo: boolean;
  gitBranch?: string;
  defaultExecutor: ExecutorType;
  defaultSandbox: SandboxMode;
  defaultModel?: string;
  defaultReasoningEffort?: string;
  executorModels?: Partial<Record<ExecutorType, string>>;
  executorEfforts?: Partial<Record<ExecutorType, string>>;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummary extends Project {
  planCount: number;
  runningCount: number;
  awaitingReviewCount: number;
}

export interface TaskRuntimeInfo {
  model?: string;
  reasoningEffort?: string;
  mcpServers?: Array<{ name: string; status: string }>;
  skillsCount?: number;
  skills?: string[];
}

export interface TaskItem {
  id: string;
  order: number;
  title: string;
  role?: string;
  description: string;
  prompt: string;
  acceptanceCriteria: string;
  dependsOn: string[];
  injectUpstreamContext?: boolean;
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
  artifacts?: TaskArtifact[];
  gitStatusSummary?: string;
  usage?: UsageStats;
  runtimeInfo?: TaskRuntimeInfo;
  reviewNotes?: string;
  logs: LogEntry[];
}

export interface Plan {
  id: string;
  projectId: string;
  title: string;
  goal: string;
  workdir: string;
  planKind?: PlanKind;
  templateId?: string;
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
  archived?: boolean;
  createdAt: string;
  updatedAt: string;
  tasks: TaskItem[];
}

export interface StoreData {
  version: 2 | 3;
  activeProjectId: string | null;
  activePlanId: string | null;
  projects: Project[];
  plans: Plan[];
  customTemplates?: WorkflowTemplate[];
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

export interface ModelOption {
  id: string;
  label: string;
  description?: string;
  source: "local-config" | "catalog" | "alias";
  defaultEffort?: string;
  supportedEfforts?: string[];
}

export interface LocalMcpServerInfo {
  name: string;
  transport: "stdio" | "http" | "sse" | "unknown";
  target: string;
  scope: "user" | "project";
  enabled: boolean;
}

export interface LocalSkillInfo {
  name: string;
  description?: string;
  scope: "user" | "project" | "shared" | "system";
  path: string;
}

export interface LocalPluginInfo {
  name: string;
  enabled: boolean;
  source?: string;
}

export interface LocalExecutorConfig {
  executor: ExecutorType;
  configFiles: string[];
  defaultModel: string | null;
  defaultReasoningEffort: string | null;
  provider?: string | null;
  baseUrl?: string | null;
  hasAuth: boolean;
  models: ModelOption[];
  supportedReasoningEfforts: string[];
  mcpServers: LocalMcpServerInfo[];
  skills: LocalSkillInfo[];
  plugins: LocalPluginInfo[];
  warnings: string[];
  loadedAt: string;
}

export interface LocalConfigsSnapshot {
  workdir?: string | null;
  codex: LocalExecutorConfig;
  claude: LocalExecutorConfig;
}

export interface PlanSummary {
  id: string;
  projectId: string;
  title: string;
  goal: string;
  workdir: string;
  planKind?: PlanKind;
  templateId?: string;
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
