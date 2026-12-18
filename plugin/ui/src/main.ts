import "./styles.css";
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod";

/* ============================================================================
   1. Types (Aligned with daemon/src/types.ts & plugin/server/src/types.ts)
   ============================================================================ */

type ExecutorType = "codex" | "claude";
type SpaceKind = "general" | "dev" | "research" | "creative" | "knowledge";
type PlanKind = "workflow" | "quick";
type ArtifactKind = "markdown" | "image" | "video" | "audio" | "code" | "file";
type ConcurrencyMode = "serial" | "parallel";
type SandboxMode = "read-only" | "workspace-write" | "danger-full-access";
type PlanStatus = "pending_confirmation" | "approved" | "in_progress" | "completed" | "paused";
type TaskStatus = "pending" | "running" | "awaiting_review" | "done" | "failed" | "skipped";
type DetailTab = "deliverables" | "logs" | "changes" | "config";
type LogFilter = "all" | "assistant" | "command" | "file" | "error";

interface LogEntry {
  ts: string;
  level: string;
  text: string;
}

interface UsageStats {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  costUsd?: number;
}

interface TaskArtifact {
  id: string;
  kind: ArtifactKind;
  name: string;
  relPath: string;
  absPath: string;
  mimeType?: string;
  sizeBytes?: number;
  createdAt: string;
}

interface WorkflowTemplateTask {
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

interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  spaceKind: SpaceKind;
  builtin?: boolean;
  concurrencyMode: ConcurrencyMode;
  maxConcurrency: number;
  useWorktree?: boolean;
  tasks: WorkflowTemplateTask[];
}

interface ModelOption {
  id: string;
  label: string;
  description?: string;
  source?: string;
  defaultEffort?: string;
  supportedEfforts?: string[];
}

interface LocalExecutorConfig {
  executor: ExecutorType;
  defaultModel: string | null;
  defaultReasoningEffort: string | null;
  models: ModelOption[];
  supportedReasoningEfforts: string[];
}

interface LocalConfigsSnapshot {
  workdir?: string | null;
  codex: LocalExecutorConfig;
  claude: LocalExecutorConfig;
}

interface ProjectSummary {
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
  planCount: number;
  runningCount: number;
  awaitingReviewCount: number;
}

interface TaskItem {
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
  reviewNotes?: string;
  logs: LogEntry[];
  logCount?: number;
}

interface PlanSummary {
  id: string;
  projectId?: string;
  title: string;
  goal: string;
  workdir: string;
  planKind?: PlanKind;
  templateId?: string;
  status: PlanStatus;
  concurrencyMode: ConcurrencyMode;
  maxConcurrency: number;
  useWorktree: boolean;
  defaultExecutor: ExecutorType;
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

interface Plan {
  id: string;
  projectId?: string;
  title: string;
  goal: string;
  workdir: string;
  planKind?: PlanKind;
  templateId?: string;
  status: PlanStatus;
  executionMode: string;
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

interface ExecutorBinaryInfo {
  available: boolean;
  path: string | null;
  version: string | null;
  source: string;
  error?: string;
}

interface ExecutorsInfo {
  codex: ExecutorBinaryInfo;
  claude: ExecutorBinaryInfo;
}

interface BoardSnapshot {
  workbenchUrl?: string;
  projects: ProjectSummary[];
  plans: PlanSummary[];
  templates: WorkflowTemplate[];
  activeProjectId: string | null;
  activeProject: ProjectSummary | null;
  activePlanId: string | null;
  activePlan: Plan | null;
  activePlanIsGitRepo?: boolean;
  scopedWorkdir?: string | null;
  sessionWorkdir?: string | null;
  executors: ExecutorsInfo;
  localConfigs?: LocalConfigsSnapshot;
  codexInfo?: ExecutorBinaryInfo;
  runningTaskIds: string[];
  serverTime?: string;
}

type ModalState =
  | { type: "none" }
  | { type: "quick_task"; selectedRole: string }
  | { type: "template"; spaceFilter: "all" | SpaceKind; selectedTemplateId: string }
  | { type: "new_plan" }
  | { type: "add_task" }
  | { type: "bind_workdir" };

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: "danger" | "primary";
  busy: boolean;
  onConfirm: () => Promise<void>;
}

/* ============================================================================
   2. Domain Constants & Localization
   ============================================================================ */

const STATUS_LABELS: Record<string, string> = {
  pending_confirmation: "待确认",
  approved: "已确认",
  in_progress: "执行中",
  paused: "已暂停",
  completed: "已完成",
  pending: "待执行",
  running: "执行中",
  awaiting_review: "待验收",
  done: "已完成",
  failed: "失败",
  skipped: "已跳过",
};

const FALLBACK_EFFORTS: Record<ExecutorType, string[]> = {
  codex: ["low", "medium", "high", "xhigh"],
  claude: ["low", "medium", "high", "max"],
};

const SANDBOX_LABELS: Record<SandboxMode, string> = {
  "workspace-write": "读写当前空间（推荐）",
  "read-only": "仅只读分析",
  "danger-full-access": "完全系统权限",
};

const SANDBOX_SHORT: Record<SandboxMode, string> = {
  "workspace-write": "读写空间",
  "read-only": "只读",
  "danger-full-access": "完全权限",
};

const SPACE_META: Record<SpaceKind, { short: string; label: string; roles: string[] }> = {
  general: {
    short: "通用",
    label: "通用全能",
    roles: ["通用助手", "魔鬼代言人", "务实顾问", "数据分析"],
  },
  dev: {
    short: "研发",
    label: "软件研发",
    roles: ["架构师", "研发工程师", "测试验收", "Code Reviewer"],
  },
  research: {
    short: "调研写作",
    label: "调研写作",
    roles: ["行业研究员", "对比分析师", "资深主编", "事实审校"],
  },
  creative: {
    short: "创意媒体",
    label: "创意媒体",
    roles: ["创意编剧", "分镜导演", "提示词专家", "配乐总监"],
  },
  knowledge: {
    short: "知识库",
    label: "知识库",
    roles: ["知识整理师", "复盘教练", "行动拆解助理"],
  },
};

/* ============================================================================
   3. Inline SVG Icon System (14px / 16px, stroke-width 1.6, zero Emoji)
   ============================================================================ */

type IconName =
  | "space-general"
  | "space-dev"
  | "space-research"
  | "space-creative"
  | "space-knowledge"
  | "chevronDown"
  | "externalLink"
  | "settings"
  | "refresh"
  | "zap"
  | "plus"
  | "x"
  | "play"
  | "stop"
  | "check"
  | "copy"
  | "fileText"
  | "image"
  | "film"
  | "music"
  | "code"
  | "file"
  | "folder"
  | "gitBranch"
  | "gitMerge"
  | "trash"
  | "layers"
  | "arrowDown"
  | "messageSquare"
  | "rotateCcw"
  | "terminal";

const ICON_PATHS: Record<IconName, string> = {
  "space-general":
    '<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><rect x="14" y="14" width="7" height="7" rx="1.2"/>',
  "space-dev":
    '<polyline points="8 6 2 12 8 18"/><polyline points="16 6 22 12 16 18"/><line x1="14" y1="4" x2="10" y2="20"/>',
  "space-research":
    '<path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H12v17H4.5A2.5 2.5 0 0 0 2 22V5.5z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H12v17h7.5a2.5 2.5 0 0 1 2.5 2V5.5z"/>',
  "space-creative":
    '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5a1.5 1.5 0 0 0-2.1 0L7 18"/>',
  "space-knowledge":
    '<path d="M4 4h16v16H4z"/><path d="M9 4v7l3-2 3 2V4"/>',
  chevronDown: '<polyline points="6 9 12 15 18 9"/>',
  externalLink:
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  refresh:
    '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  fileText:
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
  image:
    '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  film: '<rect x="2" y="4" width="20" height="16" rx="2"/><line x1="7" y1="4" x2="7" y2="20"/><line x1="17" y1="4" x2="17" y2="20"/>',
  music:
    '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  folder:
    '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  gitBranch:
    '<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  gitMerge:
    '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>',
  trash:
    '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  layers:
    '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  arrowDown: '<line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>',
  messageSquare:
    '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  rotateCcw:
    '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
};

function icon(name: IconName, size = 14): string {
  return `<svg class="svg-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`;
}

function spaceIconName(kind?: SpaceKind): IconName {
  if (kind === "dev") return "space-dev";
  if (kind === "research") return "space-research";
  if (kind === "creative") return "space-creative";
  if (kind === "knowledge") return "space-knowledge";
  return "space-general";
}

function artifactIconName(kind: ArtifactKind): IconName {
  if (kind === "markdown") return "fileText";
  if (kind === "image") return "image";
  if (kind === "video") return "film";
  if (kind === "audio") return "music";
  if (kind === "code") return "code";
  return "file";
}

/* ============================================================================
   4. Formatting & Safe Helpers
   ============================================================================ */

function escapeHtml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function execLabel(exec: ExecutorType | undefined): string {
  return exec === "claude" ? "Claude Code" : "Codex";
}

function execShort(exec: ExecutorType | undefined): string {
  return exec === "claude" ? "Claude" : "Codex";
}

function formatStepNo(order: number): string {
  return String(order).padStart(2, "0");
}

function formatDuration(ms?: number): string {
  if (!ms || ms < 0) return "";
  if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(iso?: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString("zh-CN", { hour12: false });
  } catch {
    return "";
  }
}

function shortVersion(ver: string | null | undefined, fallback: string): string {
  if (!ver) return fallback;
  const cleaned = ver
    .replace(/^codex-cli\s+/i, "")
    .replace(/\s*\(Claude Code\)\s*$/i, "")
    .trim();
  const short = cleaned.split("-")[0] || cleaned;
  return `v${short}`;
}

function toFileUri(workdir: string, relOrAbs: string): string {
  let full = relOrAbs;
  if (!/^[a-zA-Z]:[\\/]/.test(full) && !full.startsWith("/")) {
    const sep = workdir.includes("\\") ? "\\" : "/";
    full = `${workdir.replace(/[\\/]+$/, "")}${sep}${full.replace(/^[\\/]+/, "")}`;
  }
  const normalized = full.replace(/\\/g, "/");
  return normalized.startsWith("/") ? `file://${normalized}` : `file:///${normalized}`;
}

function getSpaceKind(proj?: ProjectSummary | null): SpaceKind {
  if (proj?.kind && proj.kind in SPACE_META) return proj.kind;
  if (proj?.isGitRepo) return "dev";
  return "general";
}

function isCurrentSpaceGit(): boolean {
  if (snapshot?.activePlan) {
    return Boolean(snapshot.activePlanIsGitRepo);
  }
  return Boolean(snapshot?.activeProject?.isGitRepo);
}

function getCurrentBoundWorkdir(): string {
  return (
    snapshot?.activePlan?.workdir ||
    snapshot?.activeProject?.path ||
    snapshot?.scopedWorkdir ||
    snapshot?.sessionWorkdir ||
    ""
  );
}

function buildWorkbenchUrl(): string {
  const base = snapshot?.workbenchUrl || "http://127.0.0.1:4318";
  const q = new URLSearchParams();
  if (snapshot?.activeProjectId) q.set("project", snapshot.activeProjectId);
  if (snapshot?.activePlan?.id) q.set("plan", snapshot.activePlan.id);
  const wd = getCurrentBoundWorkdir();
  if (wd) q.set("workdir", wd);
  const qs = q.toString();
  return qs ? `${base}/?${qs}` : base;
}

function getReadyTasks(plan: Plan): TaskItem[] {
  const doneSet = new Set(
    plan.tasks.filter((t) => t.status === "done" || t.status === "skipped").map((t) => t.id)
  );
  return plan.tasks.filter(
    (t) => t.status === "pending" && t.dependsOn.every((dep) => doneSet.has(dep))
  );
}

function getLocalCfg(exec: ExecutorType): LocalExecutorConfig | undefined {
  return snapshot?.localConfigs?.[exec];
}

function getEffortOptions(exec: ExecutorType, modelId?: string): string[] {
  const cfg = getLocalCfg(exec);
  const foundModel = modelId ? cfg?.models?.find((m) => m.id === modelId) : undefined;
  if (foundModel?.supportedEfforts && foundModel.supportedEfforts.length > 0) {
    return foundModel.supportedEfforts;
  }
  if (cfg?.supportedReasoningEfforts && cfg.supportedReasoningEfforts.length > 0) {
    return cfg.supportedReasoningEfforts;
  }
  return FALLBACK_EFFORTS[exec];
}

function renderStatusHtml(status: string, exec?: ExecutorType): string {
  const isRun = status === "running";
  const label = isRun && exec ? `${execShort(exec)} 执行中` : STATUS_LABELS[status] ?? status;
  const needsPill =
    status === "running" ||
    status === "awaiting_review" ||
    status === "failed" ||
    status === "pending_confirmation" ||
    status === "paused";
  if (needsPill) {
    return `<span class="status-pill ${escapeHtml(status)}"><span class="status-dot ${escapeHtml(status)}" aria-hidden="true"></span>${escapeHtml(label)}</span>`;
  }
  return `<span class="status-inline"><span class="status-dot ${escapeHtml(status)}" aria-hidden="true"></span>${escapeHtml(label)}</span>`;
}

/* ============================================================================
   5. Lightweight XSS-Safe Editorial Markdown Renderer
   ============================================================================ */

let mdCodeBlocks: string[] = [];

function renderInlineMarkdown(raw: string): string {
  const pattern =
    /(`[^`\n]+`)|(!\[([^\]]*)\]\(([^)\s]+)\))|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(\*([^*\n]+)\*)/g;
  let out = "";
  let lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = pattern.exec(raw)) !== null) {
    if (m.index > lastIndex) {
      out += escapeHtml(raw.slice(lastIndex, m.index));
    }
    if (m[1]) {
      out += `<code class="md-inline-code">${escapeHtml(m[1].slice(1, -1))}</code>`;
    } else if (m[2]) {
      const alt = escapeHtml(m[3] || "图片");
      const src = m[4] || "";
      if (/^https?:\/\//i.test(src)) {
        out += `<button type="button" class="md-link" data-open-url="${escapeHtml(src)}">[图片: ${alt}]</button>`;
      } else {
        out += `<button type="button" class="md-file-link" data-open-file="${escapeHtml(src)}" title="在编辑器打开图片">[图片: ${alt}]</button>`;
      }
    } else if (m[5]) {
      const label = escapeHtml(m[6]);
      const href = m[7] || "";
      if (/^(https?:\/\/|mailto:)/i.test(href)) {
        out += `<button type="button" class="md-link" data-open-url="${escapeHtml(href)}">${label}</button>`;
      } else if (!/^(javascript|data|vbscript):/i.test(href) && !href.startsWith("#")) {
        out += `<button type="button" class="md-file-link" data-open-file="${escapeHtml(href)}" title="在编辑器侧栏打开 ${escapeHtml(href)}">${label}</button>`;
      } else {
        out += label;
      }
    } else if (m[8]) {
      out += `<strong>${renderInlineMarkdown(m[9])}</strong>`;
    } else if (m[10]) {
      out += `<del>${escapeHtml(m[11])}</del>`;
    } else if (m[12]) {
      out += `<em>${escapeHtml(m[13])}</em>`;
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < raw.length) {
    out += escapeHtml(raw.slice(lastIndex));
  }
  return out;
}

function isTableDivider(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) return false;
  const cells = trimmed
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function renderMarkdownSafe(content: string): string {
  mdCodeBlocks = [];
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = trimmed.match(/^```([\w.+-]*)/);
    if (fence) {
      const lang = fence[1] || "text";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const codeText = codeLines.join("\n");
      const codeIdx = mdCodeBlocks.push(codeText) - 1;
      blocks.push(
        `<div class="md-code-block"><div class="md-code-head"><span>${escapeHtml(lang)}</span><button type="button" class="btn btn-ghost btn-xs" data-copy-code="${codeIdx}">${icon("copy", 12)}<span>复制</span></button></div><pre><code>${escapeHtml(codeText)}</code></pre></div>`
      );
      continue;
    }

    // Headings (mapped h1->h3..h4->h6 to keep valid outline)
    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const tagLevel = Math.min(heading[1].length + 2, 6);
      blocks.push(`<h${tagLevel}>${renderInlineMarkdown(heading[2])}</h${tagLevel}>`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push("<hr />");
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const thead = headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join("");
      const tbody = rows
        .map(
          (row) =>
            `<tr>${headers.map((_, ci) => `<td>${renderInlineMarkdown(row[ci] ?? "")}</td>`).join("")}</tr>`
        )
        .join("");
      blocks.push(`<div class="md-table-wrap"><table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        `<blockquote>${qLines.map((ql) => `<p>${renderInlineMarkdown(ql)}</p>`).join("")}</blockquote>`
      );
      continue;
    }

    // Unordered list / decorative task list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: Array<{ text: string; indent: number; checked?: boolean }> = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const mIndent = lines[i].match(/^(\s*)[-*+]\s+(.*)$/);
        const indent = Math.min(Math.floor((mIndent?.[1]?.length ?? 0) / 2), 3);
        const rawItem = mIndent?.[2] ?? lines[i].trim().replace(/^[-*+]\s+/, "");
        const checkMatch = rawItem.match(/^\[([ xX])\]\s+(.+)$/);
        if (checkMatch) {
          items.push({ text: checkMatch[2], indent, checked: checkMatch[1].toLowerCase() === "x" });
        } else {
          items.push({ text: rawItem, indent });
        }
        i += 1;
      }
      const hasTask = items.some((it) => it.checked !== undefined);
      blocks.push(
        `<ul class="${hasTask ? "md-task-list" : ""}">${items
          .map((it) => {
            const pad = it.indent > 0 ? ` style="margin-left:${it.indent * 14}px"` : "";
            if (it.checked !== undefined) {
              return `<li class="md-task-item"${pad}><span class="md-check-mark ${it.checked ? "checked" : ""}" aria-hidden="true">${it.checked ? "✓" : ""}</span><span>${renderInlineMarkdown(it.text)}</span></li>`;
            }
            return `<li${pad}>${renderInlineMarkdown(it.text)}</li>`;
          })
          .join("")}</ul>`
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(`<ol>${items.map((it) => `<li>${renderInlineMarkdown(it)}</li>`).join("")}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^```/.test(lines[i].trim()) &&
      !/^#{1,6}\s+/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith(">") &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
      !(lines[i].trim().includes("|") && i + 1 < lines.length && isTableDivider(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(`<p>${renderInlineMarkdown(paraLines.join(" "))}</p>`);
  }

  return `<div class="md-prose">${blocks.join("")}</div>`;
}

/* ============================================================================
   6. Application State & Persistent DOM References
   ============================================================================ */

const app = new App({ name: "ai-workbench", version: "2.2.0" }, {});

let snapshot: BoardSnapshot | null = null;
let panelProjectId: string | null = null;
let panelPlanId: string | null = null;
let panelModelExec: ExecutorType = "codex";
let selectedTaskId: string | null = null;
let selectedTaskFullLogs: LogEntry[] | null = null;
let activeTab: DetailTab = "deliverables";
let logFilter: LogFilter = "all";
let drawerOpen = false;
let switcherOpen = false;
let reviewNoteExpanded = false;
let artifactsExpanded = false;
let configDirty = false;
let configLoadedForTaskId: string | null = null;
let unreadDeliverablesTaskId: string | null = null;
let canSendMessage = false;
let refreshing = false;
let hostConnectState: "connecting" | "connected" | "disconnected" = "connecting";

let modalState: ModalState = { type: "none" };
let confirmState: ConfirmState | null = null;
let lastFocusBeforeOverlay: HTMLElement | null = null;
let lastFocusBeforeSwitcher: HTMLElement | null = null;

let pollTimer: number | null = null;
let inFlightPoll = false;
const busyActions = new Set<string>();
const prevTaskStatuses = new Map<string, TaskStatus>();

let toastSeq = 0;
let toastTimer: number | null = null;
let currentToast: { id: number; kind: "info" | "success" | "error"; text: string } | null = null;

// Incremental log stream state
let renderedLogTaskId: string | null = null;
let renderedLogFilter: LogFilter = "all";
let renderedLogSourceCount = 0;
let renderedVisibleCount = 0;
let logStickyBottom = true;
let unreadLogCount = 0;

// Per-region render fingerprints to guarantee zero redundant DOM rewrites
const lastKeys: Record<string, string> = {};

// Persistent mount slots (resolved once in boot)
let elTopbar!: HTMLElement;
let elToast!: HTMLElement;
let elDrawer!: HTMLElement;
let elPlanbar!: HTMLElement;
let elWorkspace!: HTMLElement;
let elSteps!: HTMLElement;
let elDetailHeader!: HTMLElement;
let elDetailTabs!: HTMLElement;
let elPanelDeliverables!: HTMLElement;
let elPanelLogs!: HTMLElement;
let elLogBanners!: HTMLElement;
let elLogToolbar!: HTMLElement;
let elLogViewport!: HTMLElement;
let elJumpBottom!: HTMLButtonElement;
let elResumeBar!: HTMLElement;
let elResumeInput!: HTMLTextAreaElement;
let elResumeSend!: HTMLButtonElement;
let elFreshRerun!: HTMLButtonElement;
let elPanelChanges!: HTMLElement;
let elPanelConfig!: HTMLElement;
let elEmpty!: HTMLElement;
let elSwitcher!: HTMLElement;
let elOverlay!: HTMLElement;

/* ============================================================================
   7. Toast, Lock & Server Tool Helpers
   ============================================================================ */

function showToast(kind: "info" | "success" | "error", text: string) {
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  const id = ++toastSeq;
  currentToast = { id, kind, text };
  renderToastOnly();

  // Error toasts stay persistent until manually dismissed; info/success auto-clear
  if (kind !== "error") {
    toastTimer = window.setTimeout(() => {
      if (currentToast?.id === id) {
        currentToast = null;
        renderToastOnly();
      }
    }, 4500);
  }
}

function dismissToast() {
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  currentToast = null;
  renderToastOnly();
}

function renderToastOnly() {
  if (!elToast) return;
  if (!currentToast) {
    elToast.textContent = "";
    return;
  }
  const roleAttr = currentToast.kind === "error" ? 'role="alert"' : 'role="status"';
  elToast.innerHTML = `
    <div class="toast-bar ${currentToast.kind}" ${roleAttr}>
      <span class="toast-text">${escapeHtml(currentToast.text)}</span>
      <button type="button" class="btn btn-ghost btn-xs" data-action="dismiss-toast" aria-label="关闭通知">${icon("x", 12)}</button>
    </div>
  `;
}

async function callTool(name: string, args: Record<string, unknown> = {}) {
  return await app.callServerTool({ name, arguments: args });
}

function extractToolError(res: { isError?: boolean; content?: Array<{ type?: string; text?: string }> }, fallback: string): string {
  const txt = res.content?.find((c) => typeof c.text === "string")?.text;
  return txt || fallback;
}

async function runLockedAction(key: string, fn: () => Promise<void>): Promise<void> {
  if (busyActions.has(key)) return;
  busyActions.add(key);
  syncAllRegions();
  try {
    await fn();
  } catch (err) {
    showToast("error", err instanceof Error ? err.message : String(err));
  } finally {
    busyActions.delete(key);
    syncAllRegions();
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

async function sendToPlanner(text: string) {
  if (!canSendMessage) return;
  try {
    await app.sendMessage({
      role: "user",
      content: [{ type: "text", text }],
    });
    showToast("info", "已将指令发送给对话中的规划者。");
  } catch (err) {
    showToast("error", `发送消息失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function openFileInPane(workdir: string, filePath: string) {
  try {
    const uri = toFileUri(workdir, filePath);
    await (
      app.request as (
        req: { method: string; params?: Record<string, unknown> },
        schema: z.ZodTypeAny
      ) => Promise<unknown>
    )(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: { tabType: "fileView", uri },
      },
      z.object({ isError: z.boolean().optional() }).passthrough()
    );
  } catch {
    const copied = await copyToClipboard(filePath);
    showToast("info", copied ? `已复制文件路径：${filePath}` : `文件位置：${filePath}`);
  }
}

async function openExternalUrl(url: string) {
  if (hostConnectState === "connected") {
    try {
      await app.openLink({ url });
      return;
    } catch {
      // Fallback below
    }
  }
  const win = window.open(url, "_blank", "noopener,noreferrer");
  if (!win) {
    const copied = await copyToClipboard(url);
    showToast("info", copied ? `已复制链接：${url}` : `请在浏览器打开：${url}`);
  }
}

/* ============================================================================
   8. Task Selection, Snapshot Reconciliation & Polling
   ============================================================================ */

function getSelectedTask(): TaskItem | null {
  const plan = snapshot?.activePlan;
  if (!plan || plan.tasks.length === 0) return null;
  if (selectedTaskId) {
    const found = plan.tasks.find((t) => t.id === selectedTaskId);
    if (found) return found;
  }
  const running = plan.tasks.find((t) => t.status === "running");
  const awaiting = plan.tasks.find((t) => t.status === "awaiting_review");
  const fallback = running || awaiting || plan.tasks[0];
  selectedTaskId = fallback.id;
  return fallback;
}

function chooseDefaultTabForTask(task: TaskItem): DetailTab {
  if (task.status === "running") return "logs";
  const hasOutput = Boolean(task.lastMessage?.trim() || (task.artifacts && task.artifacts.length > 0));
  if (hasOutput) return "deliverables";
  if (isCurrentSpaceGit() && task.changedFiles.length > 0) return "changes";
  return "logs";
}

function selectTask(taskId: string, opts?: { switchTab?: boolean }) {
  if (selectedTaskId === taskId) return;
  selectedTaskId = taskId;
  selectedTaskFullLogs = null;
  reviewNoteExpanded = false;
  artifactsExpanded = false;
  configDirty = false;
  configLoadedForTaskId = null;
  if (unreadDeliverablesTaskId === taskId) unreadDeliverablesTaskId = null;
  const task = getSelectedTask();
  if (task && opts?.switchTab !== false) {
    activeTab = chooseDefaultTabForTask(task);
  }
  syncAllRegions();
  // Gently center selected step pill horizontally on narrow strip without touching vertical scroll
  if (elSteps.scrollWidth > elSteps.clientWidth) {
    const pill = elSteps.querySelector<HTMLElement>(`[data-select-task="${CSS.escape(taskId)}"]`);
    if (pill) {
      const targetLeft = pill.offsetLeft - (elSteps.clientWidth - pill.offsetWidth) / 2;
      elSteps.scrollLeft = Math.max(0, targetLeft);
    }
  }
  void pollState(true, true);
}

function applySnapshot(next: unknown) {
  if (!next || typeof next !== "object") return;
  const obj = next as Record<string, unknown>;
  const data = (obj.board ?? obj) as Partial<BoardSnapshot>;
  if (!("plans" in data)) return;

  const prevTaskId = selectedTaskId;
  const prevPlanId = snapshot?.activePlan?.id ?? null;
  const fallbackBin: ExecutorBinaryInfo = { available: false, path: null, version: null, source: "none" };
  const projects = data.projects ?? [];
  const activeProjectId = data.activeProjectId ?? null;
  const activeProject =
    data.activeProject ?? projects.find((p) => p.id === activeProjectId) ?? null;

  snapshot = {
    workbenchUrl: data.workbenchUrl ?? snapshot?.workbenchUrl,
    projects,
    plans: data.plans ?? [],
    templates: data.templates ?? snapshot?.templates ?? [],
    activeProjectId,
    activeProject,
    activePlanId: data.activePlanId ?? null,
    activePlan: data.activePlan ?? null,
    activePlanIsGitRepo: data.activePlanIsGitRepo,
    scopedWorkdir: data.scopedWorkdir ?? null,
    sessionWorkdir:
      data.sessionWorkdir ?? (obj.sessionWorkdir as string | null | undefined) ?? snapshot?.sessionWorkdir ?? null,
    executors: data.executors ?? {
      codex: data.codexInfo ?? fallbackBin,
      claude: fallbackBin,
    },
    localConfigs: data.localConfigs ?? snapshot?.localConfigs,
    codexInfo: data.codexInfo,
    runningTaskIds: data.runningTaskIds ?? [],
    serverTime: data.serverTime,
  };

  panelProjectId = snapshot.activeProjectId;
  panelPlanId = snapshot.activePlanId;

  if (snapshot.activePlan && snapshot.activePlan.id !== prevPlanId) {
    panelModelExec = snapshot.activePlan.defaultExecutor ?? "codex";
  }

  // Detect non-intrusive task completion notifications
  if (snapshot.activePlan) {
    for (const t of snapshot.activePlan.tasks) {
      const oldStatus = prevTaskStatuses.get(t.id);
      if (oldStatus === "running" && (t.status === "awaiting_review" || t.status === "done")) {
        if (t.id === selectedTaskId && activeTab !== "deliverables") {
          unreadDeliverablesTaskId = t.id;
        }
      }
      prevTaskStatuses.set(t.id, t.status);
    }
  }

  if (snapshot.activePlan && !snapshot.activePlan.tasks.some((t) => t.id === prevTaskId)) {
    const nextTask = getSelectedTask();
    selectedTaskId = nextTask?.id ?? null;
    selectedTaskFullLogs = null;
    configDirty = false;
    configLoadedForTaskId = null;
    if (nextTask) {
      activeTab = chooseDefaultTabForTask(nextTask);
    }
  } else if (!snapshot.activePlan) {
    selectedTaskId = null;
    selectedTaskFullLogs = null;
    configDirty = false;
    configLoadedForTaskId = null;
  }

  schedulePolling();
  syncAllRegions();
}

function schedulePolling() {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  const hasRunning = (snapshot?.runningTaskIds?.length ?? 0) > 0;
  const delay = hasRunning ? 1500 : 4500;
  pollTimer = window.setTimeout(() => {
    void pollState(false, false);
  }, delay);
}

async function pollState(forceLogs = false, manual = false) {
  if (hostConnectState !== "connected") return;
  if (inFlightPoll) {
    if (!manual) schedulePolling();
    return;
  }
  inFlightPoll = true;
  try {
    const res = await callTool("app_get_state", {
      projectId: panelProjectId ?? undefined,
      planId: panelPlanId ?? undefined,
    });
    if (res.structuredContent) {
      applySnapshot(res.structuredContent);
    }
    const sel = getSelectedTask();
    if (sel && (forceLogs || sel.status === "running" || (sel.logCount ?? 0) > sel.logs.length)) {
      const logRes = await callTool("app_get_task_logs", {
        planId: snapshot?.activePlanId ?? undefined,
        taskId: sel.id,
      });
      const sc = logRes.structuredContent as { task?: TaskItem } | undefined;
      if (sc?.task && sc.task.id === selectedTaskId) {
        selectedTaskFullLogs = sc.task.logs;
        if (activeTab === "logs") {
          syncLogStream(sel);
        }
        syncDetailTabs(snapshot?.activePlan ?? null, sel);
      }
    }
  } catch {
    // Ignore transient background poll errors
  } finally {
    inFlightPoll = false;
    schedulePolling();
  }
}

/* ============================================================================
   9. Partial Region Renderers (Strict Fingerprint Gating)
   ============================================================================ */

function setSlotHtml(key: string, el: HTMLElement, fingerprint: string, buildHtml: () => string) {
  if (lastKeys[key] === fingerprint) return;
  lastKeys[key] = fingerprint;
  el.innerHTML = buildHtml();
}

function syncAllRegions() {
  if (!elTopbar) return;
  const plan = snapshot?.activePlan ?? null;
  const selected = getSelectedTask();

  syncTopbar(plan);
  syncDrawer(plan);
  syncSwitcher(plan);
  syncPlanbar(plan);

  if (!snapshot || !plan) {
    elWorkspace.hidden = true;
    elEmpty.hidden = false;
    syncEmptyState();
  } else {
    elEmpty.hidden = true;
    elWorkspace.hidden = false;
    syncSteps(plan, selected);
    syncDetailHeader(plan, selected);
    syncDetailTabs(plan, selected);
    syncDetailPanels(plan, selected);
  }
}

function syncTopbar(plan: Plan | null) {
  const proj = snapshot?.activeProject ?? null;
  const kind = getSpaceKind(proj);
  const spaceName = proj?.name || (getCurrentBoundWorkdir() ? getCurrentBoundWorkdir().split(/[\\/]/).filter(Boolean).pop() || "当前目录" : "选择空间");
  const planLabel = plan ? (plan.planKind === "quick" ? "即时任务流" : plan.title) : "无活动工作流";
  const runningTotal = snapshot?.runningTaskIds?.length ?? 0;

  const fp = [
    Boolean(snapshot),
    proj?.id ?? "",
    kind,
    spaceName,
    plan?.id ?? "",
    planLabel,
    runningTotal,
    drawerOpen,
    switcherOpen,
    refreshing,
  ].join("|");

  setSlotHtml("topbar", elTopbar, fp, () => `
    <div class="topbar-left">
      <button
        type="button"
        id="btn-switcher-trigger"
        class="switcher-trigger"
        data-action="toggle-switcher"
        aria-haspopup="dialog"
        aria-expanded="${switcherOpen ? "true" : "false"}"
        aria-controls="slot-switcher"
        title="${escapeHtml(spaceName)} / ${escapeHtml(planLabel)}"
      >
        <span class="switcher-icon">${icon(spaceIconName(kind), 14)}</span>
        <span class="switcher-crumbs">
          <span class="switcher-space">${escapeHtml(spaceName)}</span>
          <span class="switcher-slash" aria-hidden="true">/</span>
          <span class="switcher-plan">${escapeHtml(planLabel)}</span>
        </span>
        <span class="switcher-caret">${icon("chevronDown", 13)}</span>
      </button>
    </div>
    <div class="topbar-right">
      ${runningTotal > 0 ? `<span class="topbar-running-dot" title="${runningTotal} 个实例运行中" aria-label="${runningTotal} 个实例运行中"></span>` : ""}
      <button type="button" class="btn btn-ghost btn-icon" data-action="open-quick-task" title="快速发起即时任务" aria-label="快速发起即时任务">
        ${icon("zap", 14)}
      </button>
      <button type="button" class="btn btn-ghost btn-sm" data-action="open-workbench" title="在浏览器打开全屏工作台（自动同步当前空间与工作流）">
        <span>全屏</span>${icon("externalLink", 13)}
      </button>
      <button
        type="button"
        id="btn-drawer-toggle"
        class="btn btn-ghost btn-icon ${drawerOpen ? "is-active" : ""}"
        data-action="toggle-drawer"
        aria-expanded="${drawerOpen ? "true" : "false"}"
        aria-controls="slot-drawer"
        title="空间与工作流设置（串/并行、模型、Worktree、目录绑定）"
        aria-label="打开配置抽屉"
      >
        ${icon("settings", 14)}
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-icon ${refreshing ? "is-spinning" : ""}"
        data-action="refresh"
        title="刷新状态"
        aria-label="刷新状态"
        ${refreshing ? "disabled" : ""}
      >
        ${icon("refresh", 14)}
      </button>
    </div>
  `);
}

function syncDrawer(plan: Plan | null) {
  elDrawer.hidden = !drawerOpen;
  elDrawer.inert = !drawerOpen;
  if (!drawerOpen) return;

  // Never blow away an actively focused select inside the drawer during background polling
  if (document.activeElement && elDrawer.contains(document.activeElement) && document.activeElement.tagName === "SELECT") {
    return;
  }

  const proj = snapshot?.activeProject ?? null;
  const kind = getSpaceKind(proj);
  const kindMeta = SPACE_META[kind];
  const boundDir = getCurrentBoundWorkdir();
  const isGit = isCurrentSpaceGit();
  const codex = snapshot?.executors?.codex;
  const claude = snapshot?.executors?.claude;

  const exec = panelModelExec;
  const localCfg = getLocalCfg(exec);
  const currentModel =
    plan?.executorModels?.[exec] || (plan?.defaultExecutor === exec ? plan?.defaultModel : "") || "";
  const currentEffort =
    plan?.executorEfforts?.[exec] || (plan?.defaultExecutor === exec ? plan?.defaultReasoningEffort : "") || "";
  const models = localCfg?.models ?? [];
  const effortOptions = getEffortOptions(exec, currentModel || localCfg?.defaultModel || undefined);

  const fp = JSON.stringify({
    projId: proj?.id,
    kind,
    managedDir: proj?.managedDir,
    gitBranch: proj?.gitBranch,
    boundDir,
    isGit,
    codex: [codex?.available, codex?.version],
    claude: [claude?.available, claude?.version],
    plan: plan
      ? [
          plan.id,
          plan.status,
          plan.planKind,
          plan.concurrencyMode,
          plan.maxConcurrency,
          plan.useWorktree,
          plan.defaultSandbox,
          currentModel,
          currentEffort,
        ]
      : null,
    panelModelExec,
    modelIds: models.map((m) => m.id),
    effortOptions,
    busy: Array.from(busyActions),
  });

  setSlotHtml("drawer", elDrawer, fp, () => {
    const hasCurrentModel = !currentModel || models.some((m) => m.id === currentModel);
    const hasCurrentEffort = !currentEffort || effortOptions.includes(currentEffort);
    const isParallel = plan?.concurrencyMode === "parallel";
    const maxConc = plan?.maxConcurrency || 3;

    return `
      <div class="drawer-section">
        <div class="drawer-section-head">
          <span class="drawer-section-title">当前空间 · ${escapeHtml(kindMeta.label)}</span>
          <div class="drawer-row">
            ${
              isGit && proj?.gitBranch
                ? `<span class="meta-tag">${icon("gitBranch", 12)}<span>${escapeHtml(proj.gitBranch)}</span></span>`
                : proj?.managedDir
                  ? `<span class="meta-tag">托管空间</span>`
                  : ""
            }
            <button type="button" class="btn btn-xs" data-action="open-bind-workdir">${icon("folder", 12)}<span>绑定目录</span></button>
          </div>
        </div>
        ${boundDir ? `<div class="drawer-path" title="${escapeHtml(boundDir)}">${escapeHtml(boundDir)}</div>` : `<div class="field-hint">尚未绑定本地目录</div>`}
      </div>

      <div class="drawer-section">
        <div class="executor-status-row">
          <div class="executor-badges">
            <span class="exec-probe-item" title="${escapeHtml(codex?.path || codex?.error || "未检测到 Codex")}">
              <span class="status-dot ${codex?.available ? "ok" : "err"}" aria-hidden="true"></span>
              <span class="mono">Codex ${codex?.available ? escapeHtml(shortVersion(codex.version, "OK")) : "不可用"}</span>
            </span>
            <span class="exec-probe-item" title="${escapeHtml(claude?.path || claude?.error || "未检测到 Claude Code")}">
              <span class="status-dot ${claude?.available ? "ok" : "err"}" aria-hidden="true"></span>
              <span class="mono">Claude ${claude?.available ? escapeHtml(shortVersion(claude.version, "OK")) : "不可用"}</span>
            </span>
          </div>
          <button type="button" class="btn btn-xs" data-action="test-executors" ${busyActions.has("test-executors") ? "disabled" : ""}>
            ${icon("refresh", 12)}<span>重测环境</span>
          </button>
        </div>
      </div>

      ${
        plan
          ? `
        <div class="drawer-section">
          <div class="drawer-section-head">
            <span class="drawer-section-title">${plan.planKind === "quick" ? "即时任务流配置" : "工作流调度配置"}</span>
            <div class="drawer-row">
              ${
                plan.planKind !== "quick" && (plan.status === "in_progress" || plan.status === "approved")
                  ? `<button type="button" class="btn btn-xs" data-action="pause-plan" ${busyActions.has("pause-plan") ? "disabled" : ""}>暂停</button>`
                  : ""
              }
              <button type="button" class="btn btn-danger-soft btn-xs" data-action="delete-plan" ${busyActions.has("delete-plan") ? "disabled" : ""}>
                ${icon("trash", 12)}<span>删除</span>
              </button>
            </div>
          </div>

          <div class="drawer-row">
            <div class="seg-group" role="group" aria-label="执行并发模式">
              <button type="button" class="seg-btn ${!isParallel ? "active" : ""}" aria-pressed="${!isParallel}" data-set-concurrency="serial">串行</button>
              <button type="button" class="seg-btn ${isParallel ? "active" : ""}" aria-pressed="${isParallel}" data-set-concurrency="parallel">并行</button>
            </div>
            ${
              isParallel
                ? `<select class="field-select field-select-sm" id="maxConcSelect" aria-label="最大并发实例数">
                     ${[2, 3, 4, 6].map((n) => `<option value="${n}" ${maxConc === n ? "selected" : ""}>上限 ${n} 实例</option>`).join("")}
                   </select>`
                : ""
            }
            ${
              isGit
                ? `<label class="check-row" for="worktreeToggle" title="为每个步骤创建独立 Git Worktree 分支目录，避免并行修改冲突">
                     <input type="checkbox" id="worktreeToggle" ${plan.useWorktree ? "checked" : ""} />
                     <span>Git Worktree 隔离</span>
                   </label>`
                : ""
            }
          </div>

          <div class="drawer-row">
            <div class="seg-group" role="group" aria-label="配置执行器模型">
              <button type="button" class="seg-btn ${exec === "codex" ? "active" : ""}" aria-pressed="${exec === "codex"}" data-model-exec="codex">Codex</button>
              <button type="button" class="seg-btn ${exec === "claude" ? "active" : ""}" aria-pressed="${exec === "claude"}" data-model-exec="claude">Claude</button>
            </div>
            <select class="field-select field-select-sm" id="planModelSelect" aria-label="选择 ${execLabel(exec)} 模型">
              <option value="" ${!currentModel ? "selected" : ""}>本机默认${localCfg?.defaultModel ? ` (${escapeHtml(localCfg.defaultModel)})` : ""}</option>
              ${!hasCurrentModel ? `<option value="${escapeHtml(currentModel)}" selected>${escapeHtml(currentModel)}</option>` : ""}
              ${models.map((m) => `<option value="${escapeHtml(m.id)}" ${m.id === currentModel ? "selected" : ""}>${escapeHtml(m.label || m.id)}</option>`).join("")}
            </select>
            <select class="field-select field-select-sm" id="planEffortSelect" aria-label="选择 ${execLabel(exec)} 思考等级">
              <option value="" ${!currentEffort ? "selected" : ""}>思考: 默认${localCfg?.defaultReasoningEffort ? ` (${escapeHtml(localCfg.defaultReasoningEffort)})` : ""}</option>
              ${!hasCurrentEffort ? `<option value="${escapeHtml(currentEffort)}" selected>思考: ${escapeHtml(currentEffort)}</option>` : ""}
              ${effortOptions.map((ef) => `<option value="${escapeHtml(ef)}" ${ef === currentEffort ? "selected" : ""}>思考: ${escapeHtml(ef)}</option>`).join("")}
            </select>
          </div>
        </div>
      `
          : ""
      }
    `;
  });
}

function syncSwitcher(plan: Plan | null) {
  elSwitcher.hidden = !switcherOpen;
  elSwitcher.inert = !switcherOpen;
  if (!switcherOpen) return;

  const projects = snapshot?.projects ?? [];
  const activeProj = snapshot?.activeProject ?? null;
  const allPlans = snapshot?.plans ?? [];
  const scopedPlans = activeProj ? allPlans.filter((p) => p.projectId === activeProj.id) : allPlans;
  const hasTemplates = (snapshot?.templates?.length ?? 0) > 0;

  const fp = JSON.stringify({
    activeProjId: activeProj?.id ?? null,
    activePlanId: plan?.id ?? null,
    projects: projects.map((p) => [p.id, p.name, p.kind, p.runningCount, p.planCount]),
    scopedPlans: scopedPlans.map((p) => [p.id, p.title, p.planKind, p.status, p.counts.done, p.counts.total, p.counts.running]),
    hasTemplates,
  });

  setSlotHtml("switcher", elSwitcher, fp, () => {
    const quickPlans = scopedPlans.filter((p) => p.planKind === "quick");
    const workflowPlans = scopedPlans.filter((p) => p.planKind !== "quick");

    const projectItems =
      projects.length === 0
        ? `<div class="field-hint" style="padding:4px 8px;">暂无已注册空间</div>`
        : projects
            .map((p) => {
              const k = getSpaceKind(p);
              const isAct = p.id === activeProj?.id;
              return `
                <button type="button" class="switcher-item ${isAct ? "active" : ""}" data-select-project="${escapeHtml(p.id)}">
                  <span class="switcher-item-left">
                    ${icon(spaceIconName(k), 14)}
                    <span class="switcher-item-name">${escapeHtml(p.name)}</span>
                  </span>
                  <span class="switcher-item-right">
                    ${p.runningCount > 0 ? `<span class="status-dot running" aria-hidden="true"></span><span>${p.runningCount}</span>` : `<span>${escapeHtml(SPACE_META[k].short)}</span>`}
                    ${isAct ? icon("check", 13) : ""}
                  </span>
                </button>
              `;
            })
            .join("");

    const planRows = [...quickPlans, ...workflowPlans]
      .map((p) => {
        const isAct = p.id === plan?.id;
        const isQuick = p.planKind === "quick";
        return `
          <button type="button" class="switcher-item ${isAct ? "active" : ""}" data-select-plan="${escapeHtml(p.id)}">
            <span class="switcher-item-left">
              ${isQuick ? icon("zap", 13) : `<span class="status-dot ${p.counts.running > 0 ? "running" : escapeHtml(p.status)}" aria-hidden="true"></span>`}
              <span class="switcher-item-name">${escapeHtml(isQuick ? "即时任务流" : p.title)}</span>
            </span>
            <span class="switcher-item-right">
              <span>${isQuick ? `${p.counts.total} 项` : `${p.counts.done}/${p.counts.total}`}</span>
              ${isAct ? icon("check", 13) : ""}
            </span>
          </button>
        `;
      })
      .join("");

    return `
      <div class="switcher-scroll">
        <div>
          <div class="switcher-group-title">
            <span>工作空间 (${projects.length})</span>
            <button type="button" class="btn btn-ghost btn-xs" data-action="open-bind-workdir">${icon("folder", 12)}<span>绑定目录</span></button>
          </div>
          <div class="switcher-list">${projectItems}</div>
        </div>
        <div>
          <div class="switcher-group-title">
            <span>当前空间工作流 (${scopedPlans.length})</span>
          </div>
          <div class="switcher-list">
            ${planRows || `<div class="field-hint" style="padding:4px 8px;">该空间暂无工作流</div>`}
          </div>
        </div>
      </div>
      <div class="switcher-footer">
        <button type="button" class="btn btn-cta btn-xs" data-action="open-quick-task">${icon("zap", 12)}<span>即时任务</span></button>
        ${hasTemplates ? `<button type="button" class="btn btn-xs" data-action="open-template">${icon("layers", 12)}<span>套用模板</span></button>` : ""}
        <button type="button" class="btn btn-xs" data-action="open-new-plan">${icon("plus", 12)}<span>新建工作流</span></button>
      </div>
    `;
  });
}

function syncPlanbar(plan: Plan | null) {
  if (!plan) {
    elPlanbar.hidden = true;
    return;
  }
  elPlanbar.hidden = false;

  const isQuick = plan.planKind === "quick";
  const total = plan.tasks.length;
  const done = plan.tasks.filter((t) => t.status === "done" || t.status === "skipped").length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const runningCount = plan.tasks.filter((t) => t.status === "running").length;
  const readyTasks = getReadyTasks(plan);
  const nextReady = readyTasks[0] ?? null;
  const isParallel = plan.concurrencyMode === "parallel";
  const maxConc = plan.maxConcurrency || 3;

  const fp = JSON.stringify([
    plan.id,
    plan.planKind,
    plan.status,
    total,
    done,
    runningCount,
    readyTasks.length,
    nextReady?.id ?? null,
    nextReady?.order ?? 0,
    nextReady?.executor ?? "",
    isParallel,
    maxConc,
    canSendMessage,
    Array.from(busyActions),
  ]);

  setSlotHtml("planbar", elPlanbar, fp, () => {
    if (isQuick) {
      return `
        <div class="plan-bar-left">
          <span class="status-inline">${icon("zap", 13)}<span>即时任务流</span></span>
          <span class="plan-bar-count">${total} 项${runningCount > 0 ? ` · ${runningCount} 运行中` : ""}</span>
        </div>
        <div class="plan-bar-actions">
          ${
            runningCount > 0
              ? `<button type="button" class="btn btn-danger-soft btn-xs" data-action="stop-all" ${busyActions.has("stop-all") ? "disabled" : ""}>${icon("stop", 11)}<span>全部中止 (${runningCount})</span></button>`
              : ""
          }
          <button type="button" class="btn btn-cta btn-xs" data-action="open-quick-task">${icon("plus", 12)}<span>发起即时任务</span></button>
        </div>
      `;
    }

    let primaryBtn = "";
    if (plan.status === "pending_confirmation") {
      primaryBtn = `<button type="button" class="btn btn-cta btn-xs" data-action="confirm-and-start" ${busyActions.has("confirm-and-start") ? "disabled" : ""}>${icon("play", 11)}<span>确认并自动推进</span></button>`;
    } else if (plan.status === "paused" && canSendMessage) {
      primaryBtn = `<button type="button" class="btn btn-cta btn-xs" data-action="resume-plan" ${busyActions.has("resume-plan") ? "disabled" : ""}>${icon("play", 11)}<span>恢复推进</span></button>`;
    } else if (isParallel && readyTasks.length > 0 && runningCount < maxConc) {
      const batchN = Math.min(readyTasks.length, maxConc - runningCount);
      primaryBtn = `<button type="button" class="btn btn-cta btn-xs" data-action="run-all-ready" ${busyActions.has("run-all-ready") ? "disabled" : ""}>${icon("play", 11)}<span>并行启动 (${batchN})</span></button>`;
    } else if (!isParallel && runningCount === 0 && nextReady) {
      primaryBtn = `<button type="button" class="btn btn-xs" data-run-task="${escapeHtml(nextReady.id)}" ${busyActions.has(`run:${nextReady.id}`) ? "disabled" : ""}>${icon("play", 11)}<span>执行 ${formatStepNo(nextReady.order)}</span></button>`;
    }

    return `
      <div class="plan-bar-left">
        ${renderStatusHtml(runningCount > 0 ? "in_progress" : plan.status)}
        <span class="plan-bar-count">${done}/${total} (${pct}%)</span>
        ${runningCount > 0 ? `<span class="plan-bar-count">${runningCount} 运行中</span>` : ""}
      </div>
      <div class="plan-bar-actions">
        ${primaryBtn}
        ${
          runningCount > 0
            ? `<button type="button" class="btn btn-danger-soft btn-xs" data-action="stop-all" ${busyActions.has("stop-all") ? "disabled" : ""}>${icon("stop", 11)}<span>中止 (${runningCount})</span></button>`
            : ""
        }
        <button type="button" class="btn btn-xs" data-action="open-add-task" title="添加新步骤">${icon("plus", 12)}<span>步骤</span></button>
      </div>
      <div class="plan-progress-line" role="progressbar" aria-label="工作流完成进度" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
        <div class="plan-progress-fill" style="width:${pct}%"></div>
      </div>
    `;
  });
}

function syncEmptyState() {
  const proj = snapshot?.activeProject ?? null;
  const kind = getSpaceKind(proj);
  const boundDir = getCurrentBoundWorkdir();
  const isGit = isCurrentSpaceGit();
  const hasTemplates = (snapshot?.templates?.length ?? 0) > 0;

  const fp = JSON.stringify([
    Boolean(snapshot),
    hostConnectState,
    proj?.id ?? null,
    proj?.name ?? "",
    kind,
    proj?.managedDir ?? false,
    proj?.gitBranch ?? "",
    boundDir,
    isGit,
    canSendMessage,
    hasTemplates,
  ]);

  setSlotHtml("empty", elEmpty, fp, () => {
    if (!snapshot) {
      if (hostConnectState === "disconnected") {
        return `
          <div class="empty-card">
            <div class="empty-card-head">
              <span class="empty-icon-box">${icon("space-general", 16)}</span>
              <div>
                <h3 class="empty-title">等待插件宿主连接</h3>
                <p class="empty-sub">当前未检测到 Antigravity MCP 宿主环境，请在侧边栏内打开或前往全屏工作台。</p>
              </div>
            </div>
            <div class="empty-actions">
              <div class="empty-actions-row">
                <button type="button" class="btn btn-cta btn-sm" data-action="reconnect-host">${icon("refresh", 13)}<span>重试连接</span></button>
                <button type="button" class="btn btn-sm" data-action="open-workbench">${icon("externalLink", 13)}<span>全屏工作台</span></button>
              </div>
            </div>
          </div>
        `;
      }
      return `
        <div class="empty-card">
          <div class="empty-card-head">
            <span class="empty-icon-box">${icon("space-general", 16)}</span>
            <div>
              <h3 class="empty-title">正在连接编排服务…</h3>
              <p class="empty-sub">同步工作空间、任务流与本机 Codex / Claude 状态</p>
            </div>
          </div>
          <div class="skeleton-line" style="width:76%"></div>
          <div class="skeleton-line" style="width:52%"></div>
        </div>
      `;
    }

    const projName =
      proj?.name || (boundDir ? boundDir.split(/[\\/]/).filter(Boolean).pop() || boundDir : "ai-workbench");

    return `
      <div class="empty-card">
        <div class="empty-card-head">
          <span class="empty-icon-box">${icon(spaceIconName(kind), 16)}</span>
          <div style="min-width:0;flex:1;">
            <h3 class="empty-title">${escapeHtml(projName)}</h3>
            <p class="empty-sub">${escapeHtml(SPACE_META[kind].label)}${isGit && proj?.gitBranch ? ` · ${escapeHtml(proj.gitBranch)}` : proj?.managedDir ? " · 托管空间" : ""}</p>
          </div>
        </div>
        ${boundDir ? `<div class="empty-path" title="${escapeHtml(boundDir)}">${escapeHtml(boundDir)}</div>` : ""}
        <p class="empty-sub">
          ${
            boundDir
              ? "当前空间已独立隔离，尚未创建工作流。你可以直接发起即时任务、套用场景模板，或让对话中的规划者为你拆解多步骤方案。"
              : "由 Antigravity 负责拆解与验收，支持多实例并行调度本机 Codex 与 Claude Code，覆盖研发、调研写作、创意媒体与知识库场景。"
          }
        </p>
        <div class="empty-actions">
          ${
            canSendMessage
              ? `<button type="button" class="btn btn-cta" data-action="prompt-planner-start">${icon("messageSquare", 14)}<span>让对话中的 Antigravity 拆解任务</span></button>`
              : `<button type="button" class="btn btn-cta" data-action="open-quick-task">${icon("zap", 14)}<span>快速发起即时任务</span></button>`
          }
          <div class="empty-actions-row">
            ${
              canSendMessage
                ? `<button type="button" class="btn btn-sm" data-action="open-quick-task">${icon("zap", 13)}<span>即时任务</span></button>`
                : `<button type="button" class="btn btn-sm" data-action="open-new-plan">${icon("plus", 13)}<span>新建工作流</span></button>`
            }
            ${
              hasTemplates
                ? `<button type="button" class="btn btn-sm" data-action="open-template">${icon("layers", 13)}<span>套用模板</span></button>`
                : `<button type="button" class="btn btn-sm" data-action="open-bind-workdir">${icon("folder", 13)}<span>绑定目录</span></button>`
            }
            ${
              canSendMessage
                ? `<button type="button" class="btn btn-sm" data-action="open-new-plan">${icon("plus", 13)}<span>新建工作流</span></button>`
                : `<button type="button" class="btn btn-sm" data-action="open-bind-workdir">${icon("folder", 13)}<span>绑定目录</span></button>`
            }
            <button type="button" class="btn btn-sm" data-action="open-workbench">${icon("externalLink", 13)}<span>全屏工作台</span></button>
          </div>
        </div>
      </div>
    `;
  });
}

function syncSteps(plan: Plan, selected: TaskItem | null) {
  const fp = JSON.stringify({
    planId: plan.id,
    planKind: plan.planKind,
    selectedId: selected?.id ?? null,
    concurrencyMode: plan.concurrencyMode,
    maxConcurrency: plan.maxConcurrency,
    tasks: plan.tasks.map((t) => [t.id, t.order, t.title, t.status, t.executor, t.durationMs]),
  });

  if (lastKeys.steps === fp) return;
  lastKeys.steps = fp;

  // Preserve scroll offset across updates
  const prevScrollLeft = elSteps.scrollLeft;
  const prevListEl = elSteps.querySelector<HTMLElement>(".step-strip-items");
  const prevScrollTop = prevListEl?.scrollTop ?? 0;

  const isQuick = plan.planKind === "quick";
  const headLabel = isQuick ? `即时任务 (${plan.tasks.length})` : `步骤流水线 (${plan.tasks.length})`;
  const modeHint = plan.concurrencyMode === "parallel" ? `并行 ≤${plan.maxConcurrency}` : "串行";

  const itemsHtml =
    plan.tasks.length === 0
      ? `<span class="field-hint" style="padding:0 6px;">暂无步骤</span>`
      : plan.tasks
          .map((t) => {
            const isSel = selected?.id === t.id;
            const exec = t.executor ?? plan.defaultExecutor ?? "codex";
            return `
              <div class="step-item">
                <button
                  type="button"
                  class="step-pill ${isSel ? "selected" : ""}"
                  data-select-task="${escapeHtml(t.id)}"
                  aria-current="${isSel ? "step" : "false"}"
                  title="${formatStepNo(t.order)} ${escapeHtml(t.title)} (${STATUS_LABELS[t.status] ?? t.status})"
                >
                  <span class="step-pill-row">
                    <span class="step-index">${formatStepNo(t.order)}</span>
                    <span class="status-dot ${escapeHtml(t.status)}" aria-hidden="true"></span>
                    <span class="step-pill-title">${escapeHtml(t.title)}</span>
                  </span>
                  <span class="step-pill-meta">
                    <span class="exec-indicator ${exec}"><span class="exec-dot ${exec}" aria-hidden="true"></span>${execShort(exec)}</span>
                    <span>${t.durationMs ? formatDuration(t.durationMs) : STATUS_LABELS[t.status] ?? t.status}</span>
                  </span>
                </button>
              </div>
            `;
          })
          .join("");

  elSteps.innerHTML = `
    <div class="step-list-head">
      <span>${escapeHtml(headLabel)}</span>
      <span class="mono" style="font-size:11px;color:var(--text-3);">${escapeHtml(modeHint)}</span>
    </div>
    <div class="step-strip-items">${itemsHtml}</div>
    <button type="button" class="btn btn-ghost btn-icon step-add-btn" data-action="${isQuick ? "open-quick-task" : "open-add-task"}" title="${isQuick ? "发起即时任务" : "添加步骤"}" aria-label="${isQuick ? "发起即时任务" : "添加步骤"}">
      ${icon("plus", 14)}
    </button>
  `;

  elSteps.scrollLeft = prevScrollLeft;
  const nextListEl = elSteps.querySelector<HTMLElement>(".step-strip-items");
  if (nextListEl) nextListEl.scrollTop = prevScrollTop;
}

function syncDetailHeader(plan: Plan, task: TaskItem | null) {
  if (!task) {
    const fp = `empty:${plan.id}:${canSendMessage}`;
    setSlotHtml("detailHeader", elDetailHeader, fp, () => `
      <div class="empty-inline">
        <p>当前工作流还没有任务步骤。</p>
        <div class="detail-actions">
          <button type="button" class="btn btn-cta btn-sm" data-action="open-add-task">${icon("plus", 13)}<span>添加第一个步骤</span></button>
          ${canSendMessage ? `<button type="button" class="btn btn-sm" data-action="prompt-planner-start">${icon("messageSquare", 13)}<span>让规划者补充</span></button>` : ""}
        </div>
      </div>
    `);
    return;
  }

  const exec: ExecutorType = task.executor ?? plan.defaultExecutor ?? "codex";
  const isRun = task.status === "running";
  const isGit = isCurrentSpaceGit();
  const hasWorktree = isGit && Boolean(task.worktreeBranch);

  const depLabels = task.dependsOn
    .map((depId) => plan.tasks.find((t) => t.id === depId))
    .filter((d): d is TaskItem => Boolean(d))
    .map((d) => formatStepNo(d.order));

  const fp = JSON.stringify([
    task.id,
    task.order,
    task.title,
    task.role ?? "",
    task.status,
    exec,
    task.runCount,
    task.durationMs ?? 0,
    task.usage?.inputTokens ?? 0,
    task.usage?.outputTokens ?? 0,
    task.usage?.costUsd ?? null,
    task.worktreeBranch ?? "",
    task.worktreePath ?? "",
    Boolean(task.worktreeMerged),
    depLabels,
    isGit,
    canSendMessage,
    Array.from(busyActions),
  ]);

  setSlotHtml("detailHeader", elDetailHeader, fp, () => {
    const tokenText = task.usage
      ? `${Math.max(1, Math.round((task.usage.inputTokens + task.usage.outputTokens) / 1000))}k tok`
      : "";
    const costText = task.usage?.costUsd !== undefined ? `$${task.usage.costUsd.toFixed(3)}` : "";

    return `
      ${isRun ? `<div class="detail-running-bar" aria-hidden="true"></div>` : ""}
      <div class="detail-title-row">
        <div class="detail-title-main">
          <span class="step-index">${formatStepNo(task.order)}</span>
          <h4 class="detail-title">${escapeHtml(task.title)}</h4>
          ${task.role ? `<span class="detail-role">${escapeHtml(task.role)}</span>` : ""}
        </div>
        <div class="detail-status-wrap">
          ${renderStatusHtml(task.status, exec)}
        </div>
      </div>
      <div class="detail-meta-inline">
        <span class="exec-indicator ${exec}"><span class="exec-dot ${exec}" aria-hidden="true"></span>${execLabel(exec)}</span>
        <span>${escapeHtml(SANDBOX_SHORT[task.sandbox] ?? task.sandbox)}</span>
        ${depLabels.length > 0 ? `<span class="mono">← ${escapeHtml(depLabels.join(", "))}</span>` : ""}
        ${task.durationMs ? `<span class="mono">${formatDuration(task.durationMs)}</span>` : ""}
        ${tokenText ? `<span class="mono">${tokenText}</span>` : ""}
        ${costText ? `<span class="mono">${costText}</span>` : ""}
        ${
          hasWorktree
            ? `<span class="meta-tag ${task.worktreeMerged ? "wt-merged" : "wt-pending"}" title="${escapeHtml(task.worktreeBranch || "")}">${icon("gitBranch", 11)}<span>${task.worktreeMerged ? "已合并" : escapeHtml(task.worktreeBranch || "worktree")}</span></span>`
            : ""
        }
      </div>
      <div class="detail-actions">
        ${
          !isRun
            ? `<select class="field-select field-select-sm" id="quickExecSelect" aria-label="快速切换本任务执行器" ${busyActions.has("quick-exec") ? "disabled" : ""}>
                 <option value="codex" ${exec === "codex" ? "selected" : ""}>Codex</option>
                 <option value="claude" ${exec === "claude" ? "selected" : ""}>Claude Code</option>
               </select>`
            : ""
        }
        ${
          isRun
            ? `<button type="button" class="btn btn-danger-soft btn-sm" data-stop-task="${escapeHtml(task.id)}" ${busyActions.has(`stop:${task.id}`) ? "disabled" : ""}>${icon("stop", 12)}<span>中止 ${execShort(exec)}</span></button>`
            : `<button type="button" class="btn btn-cta btn-sm" data-run-task="${escapeHtml(task.id)}" ${busyActions.has(`run:${task.id}`) ? "disabled" : ""}>${icon("play", 12)}<span>${task.runCount > 0 ? `重跑` : `执行`}</span></button>`
        }
        ${
          canSendMessage && (task.status === "awaiting_review" || task.status === "failed")
            ? `<button type="button" class="btn btn-accent-soft btn-sm" data-action="ask-planner-review" ${busyActions.has("ask-planner-review") ? "disabled" : ""}>${icon("messageSquare", 12)}<span>让规划者验收</span></button>`
            : ""
        }
        ${
          !isRun && hasWorktree && !task.worktreeMerged
            ? `<button type="button" class="btn btn-sm" data-action="merge-worktree" ${busyActions.has("merge-worktree") ? "disabled" : ""}>${icon("gitMerge", 12)}<span>合并分支</span></button>`
            : ""
        }
        ${
          !isRun && isGit && task.worktreePath
            ? `<button type="button" class="btn btn-ghost btn-sm" data-action="cleanup-worktree" ${busyActions.has("cleanup-worktree") ? "disabled" : ""}>清理 Worktree</button>`
            : ""
        }
        ${
          !isRun && task.status !== "done"
            ? `<button type="button" class="btn btn-success-soft btn-sm" data-set-status="done" ${busyActions.has("set-status") ? "disabled" : ""}>${icon("check", 12)}<span>完成</span></button>`
            : ""
        }
        ${
          !isRun && task.status !== "pending"
            ? `<button type="button" class="btn btn-ghost btn-sm" data-set-status="pending" title="重置为待执行" ${busyActions.has("set-status") ? "disabled" : ""}>${icon("rotateCcw", 12)}<span>重置</span></button>`
            : ""
        }
      </div>
    `;
  });
}

function syncDetailTabs(plan: Plan | null, task: TaskItem | null) {
  if (!plan || !task) {
    elDetailTabs.hidden = true;
    return;
  }
  elDetailTabs.hidden = false;

  const isGit = isCurrentSpaceGit();
  const artifactsCount = task.artifacts?.length ?? 0;
  const logsCount = selectedTaskFullLogs?.length ?? task.logCount ?? task.logs.length;
  const changesCount = task.changedFiles.length;
  const hasUnread = unreadDeliverablesTaskId === task.id && activeTab !== "deliverables";

  const fp = JSON.stringify([task.id, activeTab, artifactsCount, logsCount, changesCount, hasUnread, isGit, configDirty]);

  setSlotHtml("detailTabs", elDetailTabs, fp, () => `
    <button type="button" id="tab-deliverables" class="tab-btn" role="tab" aria-selected="${activeTab === "deliverables"}" aria-controls="panel-deliverables" data-tab="deliverables">
      <span>成果</span>
      ${artifactsCount > 0 ? `<span class="tab-count">${artifactsCount}</span>` : ""}
      ${hasUnread ? `<span class="tab-unread-dot" aria-label="有新成果"></span>` : ""}
    </button>
    <button type="button" id="tab-logs" class="tab-btn" role="tab" aria-selected="${activeTab === "logs"}" aria-controls="panel-logs" data-tab="logs">
      <span>日志</span>
      <span class="tab-count">${logsCount}</span>
    </button>
    <button type="button" id="tab-changes" class="tab-btn" role="tab" aria-selected="${activeTab === "changes"}" aria-controls="panel-changes" data-tab="changes">
      <span>${isGit ? "变更" : "文件"}</span>
      ${changesCount > 0 ? `<span class="tab-count">${changesCount}</span>` : ""}
    </button>
    <button type="button" id="tab-config" class="tab-btn" role="tab" aria-selected="${activeTab === "config"}" aria-controls="panel-config" data-tab="config">
      <span>配置</span>
      ${configDirty ? `<span class="status-dot awaiting_review" title="有未保存更改" aria-label="有未保存更改"></span>` : ""}
    </button>
  `);
}

function syncDetailPanels(plan: Plan, task: TaskItem | null) {
  elPanelDeliverables.hidden = !task || activeTab !== "deliverables";
  elPanelLogs.hidden = !task || activeTab !== "logs";
  elPanelChanges.hidden = !task || activeTab !== "changes";
  elPanelConfig.hidden = !task || activeTab !== "config";

  if (!task) return;

  if (activeTab === "deliverables") {
    syncDeliverablesPanel(plan, task);
  } else if (activeTab === "logs") {
    syncLogsPanel(plan, task);
  } else if (activeTab === "changes") {
    syncChangesPanel(task);
  } else if (activeTab === "config") {
    syncConfigPanel(plan, task);
  }
}

function syncDeliverablesPanel(plan: Plan, task: TaskItem) {
  const artifacts = task.artifacts ?? [];
  const fp = JSON.stringify([
    task.id,
    task.status,
    task.lastMessage ?? "",
    task.reviewNotes ?? "",
    task.acceptanceCriteria ?? "",
    task.errorMessage ?? "",
    artifacts.map((a) => [a.id, a.relPath, a.sizeBytes]),
    reviewNoteExpanded,
    artifactsExpanded,
  ]);

  if (lastKeys.deliverables === fp) return;
  lastKeys.deliverables = fp;
  const prevScroll = elPanelDeliverables.scrollTop;

  const reviewHtml = task.reviewNotes
    ? `
      <div class="quiet-note">
        <div class="quiet-note-head">
          <span class="quiet-note-title">规划者验收记录</span>
          <button type="button" class="btn btn-ghost btn-xs" data-action="toggle-review-note">
            ${reviewNoteExpanded ? "收起" : "展开"}
          </button>
        </div>
        <pre class="quiet-note-body ${reviewNoteExpanded ? "" : "is-clamped"}">${escapeHtml(task.reviewNotes)}</pre>
      </div>
    `
    : "";

  const errorHtml = task.errorMessage
    ? `
      <div class="quiet-note is-error">
        <div class="quiet-note-head">
          <span class="quiet-note-title">执行错误</span>
          <button type="button" class="btn btn-ghost btn-xs" data-copy-text="${escapeHtml(task.errorMessage)}">${icon("copy", 12)}<span>复制</span></button>
        </div>
        <pre class="quiet-note-body">${escapeHtml(task.errorMessage)}</pre>
      </div>
    `
    : "";

  const visibleArtifacts = artifactsExpanded ? artifacts : artifacts.slice(0, 6);
  const artifactsHtml =
    artifacts.length > 0
      ? `
        <div class="section-card">
          <div class="section-card-head">
            <span class="section-card-title">${icon("fileText", 13)}<span>产出文件 (${artifacts.length})</span></span>
            ${
              artifacts.length > 6
                ? `<button type="button" class="btn btn-ghost btn-xs" data-action="toggle-artifacts">${artifactsExpanded ? "收起" : `展开全部 (${artifacts.length})`}</button>`
                : ""
            }
          </div>
          <div class="file-list">
            ${visibleArtifacts
              .map(
                (a) => `
                <button type="button" class="file-row" data-open-file="${escapeHtml(a.relPath)}" title="在 IDE 侧栏打开 ${escapeHtml(a.relPath)}">
                  <span class="file-row-main">
                    <span class="file-row-icon">${icon(artifactIconName(a.kind), 14)}</span>
                    <span class="file-row-path">${escapeHtml(a.relPath)}</span>
                  </span>
                  <span class="file-row-meta">
                    ${a.sizeBytes ? `<span>${formatBytes(a.sizeBytes)}</span>` : ""}
                    ${icon("externalLink", 12)}
                  </span>
                </button>
              `
              )
              .join("")}
          </div>
        </div>
      `
      : "";

  let bodyHtml = "";
  if (task.lastMessage?.trim()) {
    bodyHtml = `
      <div class="section-card">
        <div class="section-card-head">
          <span class="section-card-title">${execLabel(task.executor)} 交付报告</span>
          <button type="button" class="btn btn-ghost btn-xs" data-action="copy-deliverable">${icon("copy", 12)}<span>复制全文</span></button>
        </div>
        ${renderMarkdownSafe(task.lastMessage)}
      </div>
    `;
  } else if (task.status === "running") {
    bodyHtml = `
      <div class="empty-inline">
        <span class="status-pill running"><span class="status-dot running" aria-hidden="true"></span>${execShort(task.executor)} 正在执行中…</span>
        <p>完成后将自动汇总 Markdown 报告与产出文件，你可以先查看实时日志流。</p>
        <button type="button" class="btn btn-sm" data-tab="logs">${icon("terminal", 13)}<span>查看实时日志</span></button>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="empty-inline">
        <p>尚无成果输出。点击上方「执行」派发给 ${execLabel(task.executor)}，或在工作流顶栏确认自动推进。</p>
      </div>
    `;
  }

  const criteriaHtml = task.acceptanceCriteria?.trim()
    ? `
      <div class="quiet-note">
        <div class="quiet-note-head">
          <span class="quiet-note-title">验收标准</span>
        </div>
        <pre class="quiet-note-body">${escapeHtml(task.acceptanceCriteria)}</pre>
      </div>
    `
    : "";

  // Suppress unused variable warning for plan (kept for future space-aware formatting)
  void plan;

  elPanelDeliverables.innerHTML = `${errorHtml}${reviewHtml}${bodyHtml}${artifactsHtml}${criteriaHtml}`;
  elPanelDeliverables.scrollTop = prevScroll;
}

function matchesLogFilter(entry: LogEntry, filter: LogFilter): boolean {
  if (filter === "all") return true;
  if (filter === "error") return entry.level === "error" || entry.level === "stderr";
  return entry.level === filter;
}

function updateJumpBottomPill() {
  if (!elJumpBottom) return;
  if (logStickyBottom) {
    elJumpBottom.hidden = true;
    return;
  }
  elJumpBottom.hidden = false;
  elJumpBottom.innerHTML = `${icon("arrowDown", 12)}<span>${
    unreadLogCount > 0 ? `${unreadLogCount} 条新日志 · 回到底部` : "回到底部"
  }</span>`;
}

function syncLogsPanel(plan: Plan, task: TaskItem) {
  const exec: ExecutorType = task.executor ?? plan.defaultExecutor ?? "codex";
  const isRun = task.status === "running";
  const canResume = Boolean(task.sessionId && (!task.sessionExecutor || task.sessionExecutor === exec));

  // 1. Error banner (fingerprint-gated)
  const bannerFp = JSON.stringify([task.id, task.errorMessage ?? ""]);
  setSlotHtml("logBanners", elLogBanners, bannerFp, () =>
    task.errorMessage
      ? `
        <div class="quiet-note is-error">
          <div class="quiet-note-head">
            <span class="quiet-note-title">错误信息</span>
            <button type="button" class="btn btn-ghost btn-xs" data-copy-text="${escapeHtml(task.errorMessage)}">${icon("copy", 12)}<span>复制</span></button>
          </div>
          <pre class="quiet-note-body">${escapeHtml(task.errorMessage)}</pre>
        </div>
      `
      : ""
  );

  // 2. Log toolbar (fingerprint-gated)
  const logs = selectedTaskFullLogs ?? task.logs ?? [];
  const toolbarFp = JSON.stringify([task.id, logFilter, logs.length, task.sessionId ?? "", task.worktreeBranch ?? ""]);
  setSlotHtml("logToolbar", elLogToolbar, toolbarFp, () => `
    <div class="log-filter-group" role="group" aria-label="日志筛选">
      ${(
        [
          ["all", "全部"],
          ["assistant", "回复"],
          ["command", "命令"],
          ["file", "文件"],
          ["error", "错误"],
        ] as Array<[LogFilter, string]>
      )
        .map(
          ([k, label]) =>
            `<button type="button" class="filter-btn" data-log-filter="${k}" aria-pressed="${logFilter === k}">${label}</button>`
        )
        .join("")}
    </div>
    <div class="log-toolbar-meta">
      <span>${logs.length} 条</span>
      ${task.sessionId ? `<span title="Session: ${escapeHtml(task.sessionId)}">#${escapeHtml(task.sessionId.slice(0, 8))}</span>` : ""}
    </div>
  `);

  // 3. Incremental appendChild log stream (ZERO overwrite of existing lines!)
  syncLogStream(task);

  // 4. Persistent resume composer (never recreated so focus & draft survive polls!)
  const showResume = canResume && !isRun;
  elResumeBar.hidden = !showResume;
  if (showResume) {
    const ph = `在当前 ${execLabel(exec)} 会话中追加指令…（Enter 发送，Shift+Enter 换行）`;
    if (elResumeInput.placeholder !== ph) elResumeInput.placeholder = ph;
    const isBusy = busyActions.has(`run:${task.id}`);
    elResumeSend.disabled = isBusy;
    elFreshRerun.disabled = isBusy;
  }
}

function syncLogStream(task: TaskItem) {
  const logs = selectedTaskFullLogs ?? task.logs ?? [];
  const needsReset =
    renderedLogTaskId !== task.id ||
    renderedLogFilter !== logFilter ||
    logs.length < renderedLogSourceCount;

  if (needsReset) {
    elLogViewport.textContent = "";
    renderedLogTaskId = task.id;
    renderedLogFilter = logFilter;
    renderedLogSourceCount = 0;
    renderedVisibleCount = 0;
    logStickyBottom = true;
    unreadLogCount = 0;
    updateJumpBottomPill();
  }

  if (logs.length === 0) {
    if (!elLogViewport.querySelector(".log-empty")) {
      const emptyEl = document.createElement("div");
      emptyEl.className = "log-empty";
      emptyEl.textContent = `暂无运行日志。点击上方「执行」派发给 ${execLabel(task.executor)}，或确认工作流自动推进。`;
      elLogViewport.appendChild(emptyEl);
    }
    return;
  }

  if (logs.length > renderedLogSourceCount) {
    const emptyEl = elLogViewport.querySelector(".log-empty");
    if (emptyEl) emptyEl.remove();

    const frag = document.createDocumentFragment();
    let addedVisible = 0;
    for (let i = renderedLogSourceCount; i < logs.length; i += 1) {
      const entry = logs[i];
      if (!matchesLogFilter(entry, logFilter)) continue;

      const row = document.createElement("div");
      const safeLevel = (entry.level || "info").replace(/[^a-z0-9_-]/gi, "");
      row.className = `log-line level-${safeLevel}`;

      const ts = document.createElement("span");
      ts.className = "log-ts";
      ts.textContent = formatTime(entry.ts);

      const text = document.createElement("span");
      text.className = "log-text";
      text.textContent = entry.text;

      row.appendChild(ts);
      row.appendChild(text);
      frag.appendChild(row);
      addedVisible += 1;
    }

    renderedLogSourceCount = logs.length;
    if (addedVisible > 0) {
      elLogViewport.appendChild(frag);
      renderedVisibleCount += addedVisible;
      if (logStickyBottom) {
        elLogViewport.scrollTop = elLogViewport.scrollHeight;
      } else {
        unreadLogCount += addedVisible;
        updateJumpBottomPill();
      }
    } else if (renderedVisibleCount === 0 && !elLogViewport.querySelector(".log-empty")) {
      const noMatch = document.createElement("div");
      noMatch.className = "log-empty";
      noMatch.textContent = "当前筛选条件下暂无匹配日志。";
      elLogViewport.appendChild(noMatch);
    }
  }
}

function syncChangesPanel(task: TaskItem) {
  const isGit = isCurrentSpaceGit();
  const fp = JSON.stringify([
    task.id,
    isGit,
    task.changedFiles,
    task.commandsRun,
    task.gitStatusSummary ?? "",
    task.worktreeBranch ?? "",
    task.worktreePath ?? "",
    Boolean(task.worktreeMerged),
    task.status,
    Array.from(busyActions),
  ]);

  if (lastKeys.changes === fp) return;
  lastKeys.changes = fp;
  const prevScroll = elPanelChanges.scrollTop;

  const isRun = task.status === "running";
  const hasWorktree = isGit && Boolean(task.worktreeBranch);

  const wtCard = hasWorktree
    ? `
      <div class="section-card">
        <div class="section-card-head">
          <span class="section-card-title">${icon("gitBranch", 13)}<span>Git Worktree 隔离环境</span></span>
          <span class="meta-tag ${task.worktreeMerged ? "wt-merged" : "wt-pending"}">${task.worktreeMerged ? "已合并" : "待合并"}</span>
        </div>
        <div class="field-hint mono">${escapeHtml(task.worktreeBranch || "")}</div>
        ${task.worktreePath ? `<div class="drawer-path" title="${escapeHtml(task.worktreePath)}">${escapeHtml(task.worktreePath)}</div>` : ""}
        ${
          !isRun
            ? `<div class="detail-actions">
                 ${!task.worktreeMerged ? `<button type="button" class="btn btn-sm" data-action="merge-worktree" ${busyActions.has("merge-worktree") ? "disabled" : ""}>${icon("gitMerge", 12)}<span>合并到主分支</span></button>` : ""}
                 ${task.worktreePath ? `<button type="button" class="btn btn-danger-soft btn-sm" data-action="cleanup-worktree" ${busyActions.has("cleanup-worktree") ? "disabled" : ""}>${icon("trash", 12)}<span>清理 Worktree</span></button>` : ""}
               </div>`
            : ""
        }
      </div>
    `
    : "";

  const filesHtml =
    task.changedFiles.length === 0
      ? `<div class="field-hint">暂无记录的变更文件。</div>`
      : `<div class="file-list">${task.changedFiles
          .map(
            (f) => `
              <button type="button" class="file-row" data-open-file="${escapeHtml(f)}" title="在 IDE 侧栏打开 ${escapeHtml(f)}">
                <span class="file-row-main">
                  <span class="file-row-icon">${icon("file", 13)}</span>
                  <span class="file-row-path">${escapeHtml(f)}</span>
                </span>
                <span class="file-row-meta">${icon("externalLink", 12)}</span>
              </button>
            `
          )
          .join("")}</div>`;

  const cmdsText = task.commandsRun.map((c) => `$ ${c}`).join("\n");
  const cmdsHtml =
    task.commandsRun.length === 0
      ? `<div class="field-hint">暂无命令执行记录。</div>`
      : `<pre class="pre-block">${escapeHtml(cmdsText)}</pre>`;

  const gitDiffCard = task.gitStatusSummary
    ? `
      <div class="section-card">
        <div class="section-card-head">
          <span class="section-card-title">Git 状态与 Diff 摘要</span>
        </div>
        <pre class="pre-block">${escapeHtml(task.gitStatusSummary)}</pre>
      </div>
    `
    : "";

  elPanelChanges.innerHTML = `
    ${wtCard}
    <div class="section-card">
      <div class="section-card-head">
        <span class="section-card-title">${icon("fileText", 13)}<span>涉及变更文件 (${task.changedFiles.length})</span></span>
        <span class="field-hint">点击直开 IDE</span>
      </div>
      ${filesHtml}
    </div>
    <div class="section-card">
      <div class="section-card-head">
        <span class="section-card-title">${icon("terminal", 13)}<span>执行的命令 (${task.commandsRun.length})</span></span>
        ${task.commandsRun.length > 0 ? `<button type="button" class="btn btn-ghost btn-xs" data-copy-text="${escapeHtml(cmdsText)}">${icon("copy", 12)}<span>复制</span></button>` : ""}
      </div>
      ${cmdsHtml}
    </div>
    ${gitDiffCard}
  `;
  elPanelChanges.scrollTop = prevScroll;
}

function syncConfigPanel(plan: Plan, task: TaskItem) {
  // Dirty-state protection: NEVER clobber unsaved edits or focused form fields on background poll!
  if (configDirty && configLoadedForTaskId === task.id) return;
  if (
    configLoadedForTaskId === task.id &&
    document.activeElement &&
    elPanelConfig.contains(document.activeElement)
  ) {
    return;
  }

  const exec: ExecutorType = task.executor ?? plan.defaultExecutor ?? "codex";
  const localCfg = getLocalCfg(exec);
  const modelList = localCfg?.models ?? [];
  const inheritedModel =
    plan.executorModels?.[exec] ||
    (plan.defaultExecutor === exec ? plan.defaultModel : undefined) ||
    localCfg?.defaultModel ||
    "";
  const inheritedEffort =
    plan.executorEfforts?.[exec] ||
    (plan.defaultExecutor === exec ? plan.defaultReasoningEffort : undefined) ||
    localCfg?.defaultReasoningEffort ||
    "";
  const effortList = getEffortOptions(exec, task.model || inheritedModel);

  const fp = JSON.stringify([
    task.id,
    task.title,
    task.description,
    task.prompt,
    task.acceptanceCriteria,
    exec,
    task.sandbox,
    task.model ?? "",
    task.reasoningEffort ?? "",
    inheritedModel,
    inheritedEffort,
    modelList.map((m) => m.id),
    effortList,
    busyActions.has("edit-task"),
    busyActions.has("delete-task"),
  ]);

  if (lastKeys.config === fp && configLoadedForTaskId === task.id) return;
  lastKeys.config = fp;
  configLoadedForTaskId = task.id;
  configDirty = false;

  elPanelConfig.innerHTML = `
    <form id="editTaskForm" style="display:flex;flex-direction:column;gap:10px;">
      <div class="field-group">
        <label class="field-label" for="cfg-title">任务标题</label>
        <input id="cfg-title" class="field-input" type="text" name="title" value="${escapeHtml(task.title)}" required />
      </div>
      <div class="field-group">
        <label class="field-label" for="cfg-desc">简要说明</label>
        <input id="cfg-desc" class="field-input" type="text" name="description" value="${escapeHtml(task.description)}" />
      </div>
      <div class="field-group">
        <label class="field-label" for="cfg-prompt">派发指令 (Prompt)</label>
        <textarea id="cfg-prompt" class="field-textarea" name="prompt" rows="5" required>${escapeHtml(task.prompt)}</textarea>
      </div>
      <div class="field-group">
        <label class="field-label" for="cfg-criteria">验收标准</label>
        <textarea id="cfg-criteria" class="field-textarea" name="acceptanceCriteria" rows="2">${escapeHtml(task.acceptanceCriteria)}</textarea>
      </div>
      <div class="field-grid">
        <div class="field-group">
          <label class="field-label" for="cfg-exec">执行器</label>
          <select id="cfg-exec" class="field-select" name="executor" data-sync-exec="1">
            <option value="codex" ${exec === "codex" ? "selected" : ""}>Codex CLI</option>
            <option value="claude" ${exec === "claude" ? "selected" : ""}>Claude Code</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="cfg-sandbox">沙箱权限</label>
          <select id="cfg-sandbox" class="field-select" name="sandbox">
            ${(["workspace-write", "read-only", "danger-full-access"] as SandboxMode[])
              .map(
                (s) => `<option value="${s}" ${task.sandbox === s ? "selected" : ""}>${SANDBOX_LABELS[s]}</option>`
              )
              .join("")}
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="cfg-model">覆盖模型（可选）</label>
          <input id="cfg-model" class="field-input" type="text" name="model" list="cfgModelDatalist" placeholder="${escapeHtml(inheritedModel ? `继承: ${inheritedModel}` : "跟随默认")}" value="${escapeHtml(task.model ?? "")}" data-sync-model="1" />
          <datalist id="cfgModelDatalist">
            ${modelList.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`).join("")}
          </datalist>
        </div>
        <div class="field-group">
          <label class="field-label" for="cfg-effort">思考等级（可选）</label>
          <select id="cfg-effort" class="field-select" name="reasoningEffort">
            <option value="" ${!task.reasoningEffort ? "selected" : ""}>${escapeHtml(inheritedEffort ? `继承 (${inheritedEffort})` : "默认")}</option>
            ${effortList.map((ef) => `<option value="${escapeHtml(ef)}" ${task.reasoningEffort === ef ? "selected" : ""}>${escapeHtml(ef)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="config-form-footer">
        <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete-task" ${busyActions.has("delete-task") ? "disabled" : ""}>
          ${icon("trash", 12)}<span>删除步骤</span>
        </button>
        <div style="display:flex;align-items:center;gap:6px;">
          <span id="cfg-dirty-indicator" class="config-dirty-badge" hidden>未保存</span>
          <button type="button" id="cfg-reset-btn" class="btn btn-ghost btn-sm" data-action="reset-config" hidden>撤销</button>
          <button type="submit" class="btn btn-cta btn-sm" ${busyActions.has("edit-task") ? "disabled" : ""}>保存修改</button>
        </div>
      </div>
    </form>
  `;
}

/* ============================================================================
   10. Executor -> Model / Reasoning Effort Live Sync Helper
   ============================================================================ */

function syncFormExecutorControls(form: HTMLFormElement) {
  const execEl = form.querySelector<HTMLSelectElement>('select[name="executor"], select[name="defaultExecutor"]');
  if (!execEl) return;
  const exec: ExecutorType = execEl.value === "claude" ? "claude" : "codex";
  const plan = snapshot?.activePlan;
  const localCfg = getLocalCfg(exec);
  const modelList = localCfg?.models ?? [];

  const inheritedModel =
    plan?.executorModels?.[exec] ||
    (plan?.defaultExecutor === exec ? plan?.defaultModel : undefined) ||
    localCfg?.defaultModel ||
    "";
  const inheritedEffort =
    plan?.executorEfforts?.[exec] ||
    (plan?.defaultExecutor === exec ? plan?.defaultReasoningEffort : undefined) ||
    localCfg?.defaultReasoningEffort ||
    "";

  const modelInput = form.querySelector<HTMLInputElement>('input[name="model"]');
  if (modelInput) {
    modelInput.placeholder = inheritedModel ? `继承: ${inheritedModel}` : "跟随默认";
    const listId = modelInput.getAttribute("list");
    const dl = listId ? form.querySelector<HTMLDataListElement>(`#${listId}`) : null;
    if (dl) {
      dl.innerHTML = modelList
        .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
        .join("");
    }
  }

  const effortSelect = form.querySelector<HTMLSelectElement>('select[name="reasoningEffort"]');
  if (effortSelect) {
    const prevVal = effortSelect.value;
    const effs = getEffortOptions(exec, modelInput?.value.trim() || inheritedModel || undefined);
    const nextVal = effs.includes(prevVal) ? prevVal : "";
    effortSelect.innerHTML = `
      <option value="" ${!nextVal ? "selected" : ""}>${escapeHtml(inheritedEffort ? `继承 (${inheritedEffort})` : "默认")}</option>
      ${effs.map((ef) => `<option value="${escapeHtml(ef)}" ${nextVal === ef ? "selected" : ""}>${escapeHtml(ef)}</option>`).join("")}
    `;
  }
}

/* ============================================================================
   11. Modals & Inline Confirmation Dialogs (Focus Trap + Inert Background)
   ============================================================================ */

function setBackgroundInert(isInert: boolean) {
  elTopbar.inert = isInert;
  elPlanbar.inert = isInert;
  elWorkspace.inert = isInert;
  elEmpty.inert = isInert;
  if (isInert) {
    elDrawer.inert = true;
    elSwitcher.inert = true;
  } else {
    elDrawer.inert = !drawerOpen;
    elSwitcher.inert = !switcherOpen;
  }
}

function closeSwitcher(restoreFocus = false) {
  if (!switcherOpen) return;
  switcherOpen = false;
  syncTopbar(snapshot?.activePlan ?? null);
  syncSwitcher(snapshot?.activePlan ?? null);
  if (restoreFocus && lastFocusBeforeSwitcher?.isConnected) {
    lastFocusBeforeSwitcher.focus();
  }
  lastFocusBeforeSwitcher = null;
}

function openModal(next: ModalState) {
  closeSwitcher(false);
  if (modalState.type === "none" && !confirmState) {
    lastFocusBeforeOverlay = document.activeElement as HTMLElement | null;
  }
  modalState = next;
  renderOverlay();
}

function closeModal(force = false) {
  if (!force && (busyActions.has("modal-submit") || confirmState?.busy)) return;
  modalState = { type: "none" };
  renderOverlay();
}

function openConfirm(cfg: Omit<ConfirmState, "busy">) {
  closeSwitcher(false);
  if (modalState.type === "none" && !confirmState) {
    lastFocusBeforeOverlay = document.activeElement as HTMLElement | null;
  }
  confirmState = { ...cfg, busy: false };
  renderOverlay();
}

function closeConfirm(force = false) {
  if (confirmState?.busy && !force) return;
  confirmState = null;
  renderOverlay();
}

function renderOverlay() {
  if (!confirmState && modalState.type === "none") {
    elOverlay.hidden = true;
    elOverlay.inert = true;
    elOverlay.textContent = "";
    setBackgroundInert(false);
    if (lastFocusBeforeOverlay?.isConnected) {
      lastFocusBeforeOverlay.focus();
    }
    lastFocusBeforeOverlay = null;
    return;
  }

  elOverlay.hidden = false;
  elOverlay.inert = false;
  setBackgroundInert(true);

  if (confirmState) {
    const c = confirmState;
    elOverlay.innerHTML = `
      <div class="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmDesc">
        <div class="modal-header">
          <h3 id="confirmTitle" class="modal-title">${escapeHtml(c.title)}</h3>
          <button type="button" class="btn btn-ghost btn-icon-xs" data-action="cancel-confirm" aria-label="关闭对话框" ${c.busy ? "disabled" : ""}>${icon("x", 14)}</button>
        </div>
        <div class="modal-body">
          <p id="confirmDesc" class="confirm-desc">${escapeHtml(c.description)}</p>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-sm" data-action="cancel-confirm" data-autofocus="1" ${c.busy ? "disabled" : ""}>取消</button>
          <button type="button" class="btn ${c.tone === "danger" ? "btn-danger-solid" : "btn-cta"} btn-sm" data-action="accept-confirm" ${c.busy ? "disabled" : ""}>
            ${c.busy ? "处理中…" : escapeHtml(c.confirmLabel)}
          </button>
        </div>
      </div>
    `;
    focusFirstOverlayElement();
    return;
  }

  if (modalState.type === "quick_task") {
    const proj = snapshot?.activeProject;
    const kind = getSpaceKind(proj);
    const roles = SPACE_META[kind].roles;
    const defExec: ExecutorType = proj?.defaultExecutor ?? snapshot?.activePlan?.defaultExecutor ?? "claude";
    const defSandbox: SandboxMode = proj?.defaultSandbox ?? "workspace-write";
    const localCfg = getLocalCfg(defExec);
    const models = localCfg?.models ?? [];
    const efforts = getEffortOptions(defExec);
    const isBusy = busyActions.has("modal-submit");

    elOverlay.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div class="modal-header">
          <h3 id="modalTitle" class="modal-title">快速发起即时任务</h3>
          <button type="button" class="btn btn-ghost btn-icon-xs" data-action="close-modal" aria-label="关闭弹窗" ${isBusy ? "disabled" : ""}>${icon("x", 14)}</button>
        </div>
        <form id="quickTaskForm">
          <div class="modal-body">
            <div class="field-group">
              <label class="field-label" for="qt-prompt">
                <span>任务指令</span>
                <span class="kbd">Ctrl+Enter</span>
              </label>
              <textarea id="qt-prompt" class="field-textarea" name="prompt" rows="4" placeholder="描述你要完成的任务，例如：调研并对比 3 个方案输出 Markdown 表格" data-autofocus="1" required></textarea>
            </div>
            <div class="field-group">
              <span class="field-label">角色视角（可选 · ${escapeHtml(SPACE_META[kind].short)}场景）</span>
              <div class="role-chip-row">
                ${roles
                  .map(
                    (r) =>
                      `<button type="button" class="role-chip" data-pick-role="${escapeHtml(r)}" aria-pressed="${modalState.type === "quick_task" && modalState.selectedRole === r}">${escapeHtml(r)}</button>`
                  )
                  .join("")}
              </div>
            </div>
            <div class="field-group">
              <label class="field-label" for="qt-title">任务标题（可选，留空自动提取）</label>
              <input id="qt-title" class="field-input" type="text" name="title" placeholder="自动从首行指令生成" />
            </div>
            <div class="field-grid">
              <div class="field-group">
                <label class="field-label" for="qt-exec">执行器</label>
                <select id="qt-exec" class="field-select" name="executor" data-sync-exec="1">
                  <option value="codex" ${defExec === "codex" ? "selected" : ""}>Codex CLI</option>
                  <option value="claude" ${defExec === "claude" ? "selected" : ""}>Claude Code</option>
                </select>
              </div>
              <div class="field-group">
                <label class="field-label" for="qt-sandbox">沙箱权限</label>
                <select id="qt-sandbox" class="field-select" name="sandbox">
                  ${(["workspace-write", "read-only", "danger-full-access"] as SandboxMode[])
                    .map((s) => `<option value="${s}" ${defSandbox === s ? "selected" : ""}>${SANDBOX_LABELS[s]}</option>`)
                    .join("")}
                </select>
              </div>
              <div class="field-group">
                <label class="field-label" for="qt-model">模型（可选）</label>
                <input id="qt-model" class="field-input" type="text" name="model" list="qtModelList" placeholder="${escapeHtml(localCfg?.defaultModel ? `默认: ${localCfg.defaultModel}` : "本机默认")}" data-sync-model="1" />
                <datalist id="qtModelList">
                  ${models.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`).join("")}
                </datalist>
              </div>
              <div class="field-group">
                <label class="field-label" for="qt-effort">思考等级</label>
                <select id="qt-effort" class="field-select" name="reasoningEffort">
                  <option value="">默认</option>
                  ${efforts.map((ef) => `<option value="${escapeHtml(ef)}">${escapeHtml(ef)}</option>`).join("")}
                </select>
              </div>
            </div>
            <label class="check-row" for="qt-autorun">
              <input id="qt-autorun" type="checkbox" name="autoRun" checked />
              <span>创建后立即启动执行</span>
            </label>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-sm" data-action="close-modal" ${isBusy ? "disabled" : ""}>取消</button>
            <button type="submit" class="btn btn-cta btn-sm" ${isBusy ? "disabled" : ""}>${isBusy ? "发起中…" : "发起任务"}</button>
          </div>
        </form>
      </div>
    `;
    focusFirstOverlayElement();
    return;
  }

  if (modalState.type === "template") {
    const tplModal = modalState;
    const templates = snapshot?.templates ?? [];
    const filter = tplModal.spaceFilter;
    const filtered = filter === "all" ? templates : templates.filter((t) => t.spaceKind === filter);
    const selectedId =
      filtered.some((t) => t.id === tplModal.selectedTemplateId)
        ? tplModal.selectedTemplateId
        : filtered[0]?.id ?? "";
    tplModal.selectedTemplateId = selectedId;
    const defExec: ExecutorType = snapshot?.activeProject?.defaultExecutor ?? "claude";
    const isBusy = busyActions.has("modal-submit");

    elOverlay.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div class="modal-header">
          <h3 id="modalTitle" class="modal-title">套用场景工作流模板</h3>
          <button type="button" class="btn btn-ghost btn-icon-xs" data-action="close-modal" aria-label="关闭弹窗" ${isBusy ? "disabled" : ""}>${icon("x", 14)}</button>
        </div>
        <form id="templateForm">
          <div class="modal-body">
            <div class="role-chip-row" role="group" aria-label="按空间场景筛选模板">
              <button type="button" class="role-chip" data-tpl-filter="all" aria-pressed="${filter === "all"}">全部</button>
              ${(["research", "creative", "knowledge", "dev", "general"] as SpaceKind[])
                .map(
                  (k) =>
                    `<button type="button" class="role-chip" data-tpl-filter="${k}" aria-pressed="${filter === k}">${SPACE_META[k].short}</button>`
                )
                .join("")}
            </div>
            <div class="template-list">
              ${
                filtered.length === 0
                  ? `<div class="field-hint">该场景下暂无模板</div>`
                  : filtered
                      .map(
                        (tpl) => `
                        <button type="button" class="template-option" data-pick-template="${escapeHtml(tpl.id)}" aria-pressed="${tpl.id === selectedId}">
                          <span class="template-option-head">
                            <span>${escapeHtml(tpl.name)}</span>
                            <span class="mono" style="font-size:11px;color:var(--text-3);">${tpl.tasks.length} 步</span>
                          </span>
                          <span class="template-option-desc">${escapeHtml(tpl.description)}</span>
                        </button>
                      `
                      )
                      .join("")
              }
            </div>
            <div class="field-group">
              <label class="field-label" for="tpl-goal">本次目标主题</label>
              <textarea id="tpl-goal" class="field-textarea" name="goal" rows="3" placeholder="输入你想完成的具体主题或需求，将自动填充到各步骤模板中" data-autofocus="1" required></textarea>
            </div>
            <div class="field-grid">
              <div class="field-group">
                <label class="field-label" for="tpl-exec">默认执行器</label>
                <select id="tpl-exec" class="field-select" name="defaultExecutor">
                  <option value="codex" ${defExec === "codex" ? "selected" : ""}>Codex CLI</option>
                  <option value="claude" ${defExec === "claude" ? "selected" : ""}>Claude Code</option>
                </select>
              </div>
              <div class="field-group">
                <label class="field-label" for="tpl-title">工作流标题（可选）</label>
                <input id="tpl-title" class="field-input" type="text" name="title" placeholder="留空自动命名" />
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-sm" data-action="close-modal" ${isBusy ? "disabled" : ""}>取消</button>
            <button type="submit" class="btn btn-cta btn-sm" ${isBusy || !selectedId ? "disabled" : ""}>${isBusy ? "创建中…" : "创建工作流"}</button>
          </div>
        </form>
      </div>
    `;
    focusFirstOverlayElement();
    return;
  }

  if (modalState.type === "bind_workdir") {
    const defaultDir = getCurrentBoundWorkdir();
    const isBusy = busyActions.has("modal-submit");
    elOverlay.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div class="modal-header">
          <h3 id="modalTitle" class="modal-title">绑定本地工作目录</h3>
          <button type="button" class="btn btn-ghost btn-icon-xs" data-action="close-modal" aria-label="关闭弹窗" ${isBusy ? "disabled" : ""}>${icon("x", 14)}</button>
        </div>
        <form id="bindWorkdirForm">
          <div class="modal-body">
            <div class="field-group">
              <label class="field-label" for="bw-dir">目录绝对路径</label>
              <input id="bw-dir" class="field-input mono" type="text" name="workdir" value="${escapeHtml(defaultDir)}" placeholder="D:\\Projects\\my-app" data-autofocus="1" required />
            </div>
            <div class="field-hint">绑定后当前侧栏独立锁定在该空间视图，不与其他 Antigravity 窗口串台。</div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-sm" data-action="close-modal" ${isBusy ? "disabled" : ""}>取消</button>
            <button type="submit" class="btn btn-cta btn-sm" ${isBusy ? "disabled" : ""}>${isBusy ? "绑定中…" : "绑定并切换"}</button>
          </div>
        </form>
      </div>
    `;
    focusFirstOverlayElement();
    return;
  }

  if (modalState.type === "new_plan") {
    const defaultDir = getCurrentBoundWorkdir();
    const defExec = snapshot?.activeProject?.defaultExecutor ?? "codex";
    const defSandbox = snapshot?.activeProject?.defaultSandbox ?? "workspace-write";
    const isGit = isCurrentSpaceGit();
    const isBusy = busyActions.has("modal-submit");

    elOverlay.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div class="modal-header">
          <h3 id="modalTitle" class="modal-title">新建多步骤工作流</h3>
          <button type="button" class="btn btn-ghost btn-icon-xs" data-action="close-modal" aria-label="关闭弹窗" ${isBusy ? "disabled" : ""}>${icon("x", 14)}</button>
        </div>
        <form id="newPlanForm">
          <div class="modal-body">
            <div class="field-group">
              <label class="field-label" for="np-title">工作流标题</label>
              <input id="np-title" class="field-input" type="text" name="title" placeholder="例如：竞品调研报告 / 重构认证模块" data-autofocus="1" required />
            </div>
            <div class="field-group">
              <label class="field-label" for="np-goal">总体目标</label>
              <textarea id="np-goal" class="field-textarea" name="goal" rows="2" placeholder="描述你想完成的总体目标" required></textarea>
            </div>
            <div class="field-group">
              <label class="field-label" for="np-dir">工作空间目录（绝对路径）</label>
              <input id="np-dir" class="field-input mono" type="text" name="workdir" value="${escapeHtml(defaultDir)}" placeholder="D:\\Projects\\my-app" required />
            </div>
            <div class="field-grid">
              <div class="field-group">
                <label class="field-label" for="np-exec">默认执行器</label>
                <select id="np-exec" class="field-select" name="defaultExecutor">
                  <option value="codex" ${defExec === "codex" ? "selected" : ""}>Codex CLI</option>
                  <option value="claude" ${defExec === "claude" ? "selected" : ""}>Claude Code</option>
                </select>
              </div>
              <div class="field-group">
                <label class="field-label" for="np-sandbox">默认权限</label>
                <select id="np-sandbox" class="field-select" name="defaultSandbox">
                  ${(["workspace-write", "read-only", "danger-full-access"] as SandboxMode[])
                    .map((s) => `<option value="${s}" ${defSandbox === s ? "selected" : ""}>${SANDBOX_LABELS[s]}</option>`)
                    .join("")}
                </select>
              </div>
              <div class="field-group">
                <label class="field-label" for="np-conc">执行模式</label>
                <select id="np-conc" class="field-select" name="concurrencyMode">
                  <option value="serial" selected>串行（逐个执行）</option>
                  <option value="parallel">并行（多实例并发）</option>
                </select>
              </div>
              <div class="field-group">
                <label class="field-label" for="np-max">最大并发</label>
                <select id="np-max" class="field-select" name="maxConcurrency">
                  <option value="2">2 实例</option>
                  <option value="3" selected>3 实例</option>
                  <option value="4">4 实例</option>
                  <option value="6">6 实例</option>
                </select>
              </div>
            </div>
            ${
              isGit
                ? `<label class="check-row" for="np-wt">
                     <input id="np-wt" type="checkbox" name="useWorktree" />
                     <span>启用 Git Worktree 分支隔离（并发写代码推荐）</span>
                   </label>`
                : ""
            }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-sm" data-action="close-modal" ${isBusy ? "disabled" : ""}>取消</button>
            <button type="submit" class="btn btn-cta btn-sm" ${isBusy ? "disabled" : ""}>${isBusy ? "创建中…" : "创建工作流"}</button>
          </div>
        </form>
      </div>
    `;
    focusFirstOverlayElement();
    return;
  }

  if (modalState.type === "add_task" && snapshot?.activePlan) {
    const plan = snapshot.activePlan;
    const defExec = plan.defaultExecutor ?? "codex";
    const localCfg = getLocalCfg(defExec);
    const modelList = localCfg?.models ?? [];
    const effortList = getEffortOptions(defExec);
    const isBusy = busyActions.has("modal-submit");

    elOverlay.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div class="modal-header">
          <h3 id="modalTitle" class="modal-title">添加任务步骤</h3>
          <button type="button" class="btn btn-ghost btn-icon-xs" data-action="close-modal" aria-label="关闭弹窗" ${isBusy ? "disabled" : ""}>${icon("x", 14)}</button>
        </div>
        <form id="addTaskForm">
          <div class="modal-body">
            <div class="field-group">
              <label class="field-label" for="at-title">步骤标题</label>
              <input id="at-title" class="field-input" type="text" name="title" placeholder="例如：补充单元测试 / 撰写竞品横评" data-autofocus="1" required />
            </div>
            <div class="field-group">
              <label class="field-label" for="at-desc">简要说明（可选）</label>
              <input id="at-desc" class="field-input" type="text" name="description" />
            </div>
            <div class="field-group">
              <label class="field-label" for="at-prompt">派发指令 (Prompt)</label>
              <textarea id="at-prompt" class="field-textarea" name="prompt" rows="4" placeholder="写明产出要求、约束条件和自检标准" required></textarea>
            </div>
            <div class="field-group">
              <label class="field-label" for="at-criteria">验收标准（可选）</label>
              <input id="at-criteria" class="field-input" type="text" name="acceptanceCriteria" placeholder="例如：输出结构化表格或全部测试通过" />
            </div>
            <div class="field-grid">
              <div class="field-group">
                <label class="field-label" for="at-exec">执行器</label>
                <select id="at-exec" class="field-select" name="executor" data-sync-exec="1">
                  <option value="codex" ${defExec === "codex" ? "selected" : ""}>Codex CLI</option>
                  <option value="claude" ${defExec === "claude" ? "selected" : ""}>Claude Code</option>
                </select>
              </div>
              <div class="field-group">
                <label class="field-label" for="at-sandbox">沙箱权限</label>
                <select id="at-sandbox" class="field-select" name="sandbox">
                  ${(["workspace-write", "read-only", "danger-full-access"] as SandboxMode[])
                    .map((s) => `<option value="${s}" ${plan.defaultSandbox === s ? "selected" : ""}>${SANDBOX_LABELS[s]}</option>`)
                    .join("")}
                </select>
              </div>
              <div class="field-group">
                <label class="field-label" for="at-model">覆盖模型（可选）</label>
                <input id="at-model" class="field-input" type="text" name="model" list="addTaskModelList" placeholder="继承工作流默认" data-sync-model="1" />
                <datalist id="addTaskModelList">
                  ${modelList.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`).join("")}
                </datalist>
              </div>
              <div class="field-group">
                <label class="field-label" for="at-effort">思考等级（可选）</label>
                <select id="at-effort" class="field-select" name="reasoningEffort">
                  <option value="">继承默认</option>
                  ${effortList.map((ef) => `<option value="${escapeHtml(ef)}">${escapeHtml(ef)}</option>`).join("")}
                </select>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-sm" data-action="close-modal" ${isBusy ? "disabled" : ""}>取消</button>
            <button type="submit" class="btn btn-cta btn-sm" ${isBusy ? "disabled" : ""}>${isBusy ? "添加中…" : "添加步骤"}</button>
          </div>
        </form>
      </div>
    `;
    focusFirstOverlayElement();
  }
}

function getOverlayFocusables(): HTMLElement[] {
  const dialog = elOverlay.querySelector<HTMLElement>(".modal-dialog");
  if (!dialog) return [];
  return Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hidden && el.offsetParent !== null);
}

function focusFirstOverlayElement() {
  window.requestAnimationFrame(() => {
    const preferred = elOverlay.querySelector<HTMLElement>('[data-autofocus="1"]:not(:disabled)');
    if (preferred) {
      preferred.focus();
      return;
    }
    const list = getOverlayFocusables();
    list[0]?.focus();
  });
}

function setModalFormBusy(form: HTMLFormElement, busy: boolean, busyLabel = "处理中…") {
  const dialog = form.closest(".modal-dialog");
  if (!dialog) return;
  dialog.querySelectorAll<HTMLButtonElement>('[data-action="close-modal"], button[type="submit"]').forEach((btn) => {
    btn.disabled = busy;
    if (btn.type === "submit") {
      if (busy) {
        if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.textContent || "";
        btn.textContent = busyLabel;
      } else if (btn.dataset.origLabel !== undefined) {
        btn.textContent = btn.dataset.origLabel;
      }
    }
  });
}

/* ============================================================================
   12. Action Implementations (All Async Wrapped + Re-entrancy Locked)
   ============================================================================ */

async function handleRunTask(
  task: TaskItem,
  opts?: { executor?: ExecutorType; resumeSession?: boolean; followUpPrompt?: string; allowParallel?: boolean }
) {
  await runLockedAction(`run:${task.id}`, async () => {
    const res = await callTool("app_run_task", {
      planId: snapshot?.activePlanId ?? undefined,
      taskId: task.id,
      executor: opts?.executor,
      resumeSession: opts?.resumeSession,
      followUpPrompt: opts?.followUpPrompt,
      allowParallel: opts?.allowParallel,
    });
    if (res.isError) {
      showToast("error", extractToolError(res, "启动失败"));
      return;
    }
    selectedTaskId = task.id;
    activeTab = "logs";
    selectedTaskFullLogs = null;
    if (opts?.resumeSession) {
      elResumeInput.value = "";
      autoResizeResumeInput();
    }
    applySnapshot(res.structuredContent);
    showToast("info", `已派发「${task.title}」给本机 ${execLabel(opts?.executor ?? task.executor)} 执行`);
  });
}

async function handleStopTask(task: TaskItem) {
  await runLockedAction(`stop:${task.id}`, async () => {
    const res = await callTool("app_stop_task", {
      planId: snapshot?.activePlanId ?? undefined,
      taskId: task.id,
    });
    if (res.isError) {
      showToast("error", extractToolError(res, "中止任务失败"));
      return;
    }
    applySnapshot(res.structuredContent);
    showToast("info", `已中止任务「${task.title}」`);
  });
}

async function tryDaemonPost(path: string, body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const base = snapshot?.workbenchUrl;
  if (!base) return null;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 2500);
  try {
    const resp = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const json = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok) throw new Error(String(json.error || `HTTP ${resp.status}`));
    return json;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function submitQuickTaskForm(form: HTMLFormElement) {
  const fd = new FormData(form);
  const rawPrompt = String(fd.get("prompt") || "").trim();
  if (!rawPrompt) {
    showToast("error", "请输入任务指令");
    return;
  }
  const role = modalState.type === "quick_task" ? modalState.selectedRole : "";
  const customTitle = String(fd.get("title") || "").trim();
  const executor = (String(fd.get("executor") || "claude") === "codex" ? "codex" : "claude") as ExecutorType;
  const sandbox = String(fd.get("sandbox") || "workspace-write") as SandboxMode;
  const model = String(fd.get("model") || "").trim() || undefined;
  const reasoningEffort = String(fd.get("reasoningEffort") || "").trim() || undefined;
  const autoRun = fd.get("autoRun") === "on";

  const derivedTitle =
    customTitle ||
    rawPrompt
      .split(/\r?\n/)[0]
      .replace(/^[#*\-\s]+/, "")
      .slice(0, 30) ||
    "即时任务";
  const finalPrompt = role ? `【角色设定：${role}】\n${rawPrompt}` : rawPrompt;

  await runLockedAction("modal-submit", async () => {
    setModalFormBusy(form, true, "发起中…");
    try {
      const activeProjId = snapshot?.activeProjectId ?? undefined;
      const scopedPlans = activeProjId
        ? (snapshot?.plans ?? []).filter((p) => p.projectId === activeProjId)
        : snapshot?.plans ?? [];
      const existingQuick = scopedPlans.find((p) => p.planKind === "quick");

      // Path 1: Existing quick plan -> pure MCP tools (zero CSP dependency)
      if (existingQuick) {
        const addRes = await callTool("app_add_task", {
          planId: existingQuick.id,
          title: derivedTitle,
          description: role ? `角色：${role}` : "",
          prompt: finalPrompt,
          executor,
          sandbox,
          model,
          reasoningEffort,
        });
        if (addRes.isError) {
          showToast("error", extractToolError(addRes, "创建即时任务失败"));
          return;
        }
        const sc = addRes.structuredContent as { createdTaskId?: string; board?: BoardSnapshot } | undefined;
        const createdId = sc?.createdTaskId;
        const selRes = await callTool("app_select_plan", {
          planId: existingQuick.id,
          projectId: activeProjId,
        });
        modalState = { type: "none" };
        renderOverlay();
        if (createdId) selectedTaskId = createdId;
        activeTab = autoRun ? "logs" : "deliverables";
        applySnapshot(selRes.structuredContent ?? sc?.board ?? sc);

        if (autoRun && createdId) {
          const runRes = await callTool("app_run_task", {
            planId: existingQuick.id,
            taskId: createdId,
            executor,
            allowParallel: true,
          });
          if (runRes.isError) {
            showToast("error", extractToolError(runRes, "任务已创建但启动失败"));
          } else {
            applySnapshot(runRes.structuredContent);
            showToast("success", `已发起即时任务「${derivedTitle}」`);
          }
        } else {
          showToast("success", `已添加即时任务「${derivedTitle}」`);
        }
        return;
      }

      // Path 2: Try daemon /api/quick-tasks (creates authentic planKind:"quick" & managed space if needed)
      const daemonRes = await tryDaemonPost("/api/quick-tasks", {
        projectId: activeProjId,
        title: derivedTitle,
        role: role || undefined,
        prompt: rawPrompt,
        executor,
        sandbox,
        model,
        reasoningEffort,
        autoRun,
      });
      if (daemonRes && daemonRes.plan) {
        const createdPlan = daemonRes.plan as Plan;
        const createdTaskId = daemonRes.createdTaskId as string | undefined;
        const selRes = await callTool("app_select_plan", {
          planId: createdPlan.id,
          projectId: createdPlan.projectId ?? activeProjId,
        });
        modalState = { type: "none" };
        renderOverlay();
        if (createdTaskId) selectedTaskId = createdTaskId;
        activeTab = autoRun ? "logs" : "deliverables";
        applySnapshot(selRes.structuredContent ?? daemonRes.snapshot);
        showToast("success", `已发起即时任务「${derivedTitle}」`);
        return;
      }

      // Path 3: Pure MCP fallback via create_plan + app_run_task
      const wd = getCurrentBoundWorkdir();
      if (!wd) {
        modalState = { type: "bind_workdir" };
        renderOverlay();
        showToast("error", "请先绑定一个本地工作目录，或在全屏工作台创建托管空间。");
        return;
      }

      const createRes = await callTool("create_plan", {
        title: "即时任务流",
        goal: derivedTitle,
        workdir: wd,
        executionMode: "auto",
        concurrencyMode: "parallel",
        maxConcurrency: 4,
        useWorktree: false,
        defaultExecutor: executor,
        defaultSandbox: sandbox,
        tasks: [
          {
            title: derivedTitle,
            description: role ? `角色：${role}` : "",
            prompt: finalPrompt,
            executor,
            sandbox,
            model,
            reasoningEffort,
          },
        ],
      });
      if (createRes.isError) {
        showToast("error", extractToolError(createRes, "发起即时任务失败"));
        return;
      }
      const createdSnap = createRes.structuredContent as Partial<BoardSnapshot> | undefined;
      const newPlan = createdSnap?.activePlan;
      const firstTask = newPlan?.tasks?.[0];
      modalState = { type: "none" };
      renderOverlay();
      if (firstTask) selectedTaskId = firstTask.id;
      activeTab = autoRun ? "logs" : "deliverables";
      applySnapshot(createRes.structuredContent);

      if (autoRun && newPlan && firstTask) {
        const runRes = await callTool("app_run_task", {
          planId: newPlan.id,
          taskId: firstTask.id,
          executor,
          allowParallel: true,
        });
        if (!runRes.isError) {
          applySnapshot(runRes.structuredContent);
        }
      }
      showToast("success", `已发起即时任务「${derivedTitle}」`);
    } finally {
      if (form.isConnected) setModalFormBusy(form, false);
    }
  });
}

async function submitTemplateForm(form: HTMLFormElement) {
  if (modalState.type !== "template") return;
  const tplId = modalState.selectedTemplateId;
  const tpl = (snapshot?.templates ?? []).find((t) => t.id === tplId);
  if (!tpl) {
    showToast("error", "请先选择一个场景模板");
    return;
  }
  const fd = new FormData(form);
  const goal = String(fd.get("goal") || "").trim();
  if (!goal) {
    showToast("error", "请输入本次目标主题");
    return;
  }
  const customTitle = String(fd.get("title") || "").trim();
  const title = customTitle || `${tpl.name} · ${goal.slice(0, 18)}`;
  const defaultExecutor = (String(fd.get("defaultExecutor") || "claude") === "codex" ? "codex" : "claude") as ExecutorType;
  const defaultSandbox = snapshot?.activeProject?.defaultSandbox ?? "workspace-write";
  const isGit = isCurrentSpaceGit();

  await runLockedAction("modal-submit", async () => {
    setModalFormBusy(form, true, "创建中…");
    try {
      const wd = getCurrentBoundWorkdir();
      if (!wd) {
        // Try daemon endpoint if available (auto-ensures default space)
        const daemonRes = await tryDaemonPost("/api/plans/from-template", {
          templateId: tpl.id,
          projectId: snapshot?.activeProjectId ?? undefined,
          title,
          goal,
          defaultExecutor,
          defaultSandbox,
        });
        if (daemonRes && daemonRes.plan) {
          const p = daemonRes.plan as Plan;
          const selRes = await callTool("app_select_plan", { planId: p.id, projectId: p.projectId });
          modalState = { type: "none" };
          renderOverlay();
          selectedTaskId = p.tasks?.[0]?.id ?? null;
          applySnapshot(selRes.structuredContent ?? daemonRes.snapshot);
          showToast("success", `已从模板创建工作流「${title}」`);
          return;
        }
        modalState = { type: "bind_workdir" };
        renderOverlay();
        showToast("error", "请先绑定本地工作目录后再套用模板。");
        return;
      }

      const instantiatedTasks = tpl.tasks.map((t) => ({
        title: t.title.replaceAll("{{goal}}", goal),
        description: t.description.replaceAll("{{goal}}", goal),
        prompt: t.prompt.replaceAll("{{goal}}", goal),
        acceptanceCriteria: t.acceptanceCriteria?.replaceAll("{{goal}}", goal),
        dependsOnIndices: t.dependsOnIndices ?? [],
        executor: t.executor ?? defaultExecutor,
        sandbox: t.sandbox ?? defaultSandbox,
      }));

      const res = await callTool("create_plan", {
        title,
        goal,
        workdir: wd,
        concurrencyMode: tpl.concurrencyMode,
        maxConcurrency: tpl.maxConcurrency,
        useWorktree: isGit ? Boolean(tpl.useWorktree) : false,
        defaultExecutor,
        defaultSandbox,
        tasks: instantiatedTasks,
      });
      if (res.isError) {
        showToast("error", extractToolError(res, "从模板创建工作流失败"));
        return;
      }
      modalState = { type: "none" };
      renderOverlay();
      selectedTaskId = null;
      applySnapshot(res.structuredContent);
      showToast("success", `已从模板创建工作流「${title}」`);
    } finally {
      if (form.isConnected) setModalFormBusy(form, false);
    }
  });
}

function autoResizeResumeInput() {
  if (!elResumeInput) return;
  elResumeInput.style.height = "auto";
  elResumeInput.style.height = `${Math.min(elResumeInput.scrollHeight, 84)}px`;
}

/* ============================================================================
   13. Global Delegated Event Handlers (Bound ONCE in boot)
   ============================================================================ */

function bindPermanentListeners() {
  const root = document.getElementById("root");
  if (!root) return;

  // Smart Sticky-Bottom scroll tracking on persistent log viewport
  elLogViewport.addEventListener(
    "scroll",
    () => {
      const dist = elLogViewport.scrollHeight - elLogViewport.scrollTop - elLogViewport.clientHeight;
      if (dist <= 32) {
        if (!logStickyBottom || unreadLogCount > 0) {
          logStickyBottom = true;
          unreadLogCount = 0;
          updateJumpBottomPill();
        }
      } else if (logStickyBottom) {
        logStickyBottom = false;
        updateJumpBottomPill();
      }
    },
    { passive: true }
  );

  elJumpBottom.addEventListener("click", () => {
    logStickyBottom = true;
    unreadLogCount = 0;
    elLogViewport.scrollTop = elLogViewport.scrollHeight;
    updateJumpBottomPill();
  });

  // Persistent resume input: Enter submits, Shift+Enter inserts newline
  elResumeInput.addEventListener("input", () => {
    autoResizeResumeInput();
  });
  elResumeInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      const sel = getSelectedTask();
      const follow = elResumeInput.value.trim();
      if (!sel) return;
      if (!follow) {
        showToast("error", "请先输入要追加的续跑指令");
        return;
      }
      void handleRunTask(sel, { resumeSession: true, followUpPrompt: follow });
    }
  });

  // Horizontal mouse-wheel convenience on narrow step strip (<640px)
  elSteps.addEventListener(
    "wheel",
    (ev) => {
      if (elSteps.scrollWidth > elSteps.clientWidth && Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
        elSteps.scrollLeft += ev.deltaY;
        ev.preventDefault();
      }
    },
    { passive: false }
  );

  // Config dirty state tracking
  elPanelConfig.addEventListener("input", () => {
    if (!configDirty) {
      configDirty = true;
      const badge = document.getElementById("cfg-dirty-indicator");
      const resetBtn = document.getElementById("cfg-reset-btn");
      if (badge) badge.hidden = false;
      if (resetBtn) resetBtn.hidden = false;
      syncDetailTabs(snapshot?.activePlan ?? null, getSelectedTask());
    }
  });

  // Delegated click handler across the entire app shell
  root.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    // Close switcher when clicking outside it & its trigger
    if (
      switcherOpen &&
      !elSwitcher.contains(target) &&
      !target.closest('[data-action="toggle-switcher"]')
    ) {
      closeSwitcher(false);
    }

    // Backdrop click on overlay
    if (target === elOverlay) {
      if (confirmState) closeConfirm();
      else closeModal();
      return;
    }

    // Copy code block in Markdown
    const copyCodeBtn = target.closest<HTMLButtonElement>("[data-copy-code]");
    if (copyCodeBtn) {
      const idx = Number(copyCodeBtn.dataset.copyCode);
      const code = mdCodeBlocks[idx];
      if (code !== undefined) {
        void copyToClipboard(code).then((ok) => {
          if (ok) {
            const span = copyCodeBtn.querySelector("span");
            if (span) {
              span.textContent = "已复制";
              window.setTimeout(() => {
                if (span.isConnected) span.textContent = "复制";
              }, 1400);
            }
          }
        });
      }
      return;
    }

    // Generic copy text button
    const copyTextBtn = target.closest<HTMLButtonElement>("[data-copy-text]");
    if (copyTextBtn) {
      const txt = copyTextBtn.dataset.copyText || "";
      void copyToClipboard(txt).then((ok) => {
        showToast(ok ? "success" : "error", ok ? "已复制到剪贴板" : "复制失败");
      });
      return;
    }

    // Open external URL from Markdown
    const openUrlBtn = target.closest<HTMLElement>("[data-open-url]");
    if (openUrlBtn) {
      const url = openUrlBtn.dataset.openUrl;
      if (url) void openExternalUrl(url);
      return;
    }

    // Open file in Antigravity IDE side pane
    const openFileBtn = target.closest<HTMLElement>("[data-open-file]");
    if (openFileBtn) {
      const f = openFileBtn.dataset.openFile;
      const sel = getSelectedTask();
      const wd = sel?.effectiveCwd || sel?.worktreePath || snapshot?.activePlan?.workdir || getCurrentBoundWorkdir();
      if (f && wd) void openFileInPane(wd, f);
      return;
    }

    // Select space from switcher
    const selProjBtn = target.closest<HTMLElement>("[data-select-project]");
    if (selProjBtn) {
      const projectId = selProjBtn.dataset.selectProject;
      if (projectId) {
        closeSwitcher(false);
        void runLockedAction("select-project", async () => {
          panelProjectId = projectId;
          panelPlanId = null;
          selectedTaskId = null;
          selectedTaskFullLogs = null;
          const res = await callTool("app_select_project", { projectId });
          if (res.isError) {
            showToast("error", extractToolError(res, "切换空间失败"));
            return;
          }
          applySnapshot(res.structuredContent);
        });
      }
      return;
    }

    // Select workflow from switcher
    const selPlanBtn = target.closest<HTMLElement>("[data-select-plan]");
    if (selPlanBtn) {
      const planId = selPlanBtn.dataset.selectPlan;
      if (planId) {
        closeSwitcher(false);
        void runLockedAction("select-plan", async () => {
          panelPlanId = planId;
          selectedTaskId = null;
          selectedTaskFullLogs = null;
          const res = await callTool("app_select_plan", {
            planId,
            projectId: panelProjectId ?? undefined,
          });
          if (res.isError) {
            showToast("error", extractToolError(res, "切换工作流失败"));
            return;
          }
          applySnapshot(res.structuredContent);
        });
      }
      return;
    }

    // Select step pill
    const selTaskBtn = target.closest<HTMLElement>("[data-select-task]");
    if (selTaskBtn) {
      const id = selTaskBtn.dataset.selectTask;
      if (id) selectTask(id);
      return;
    }

    // Switch detail tab
    const tabBtn = target.closest<HTMLElement>("[data-tab]");
    if (tabBtn) {
      const nextTab = tabBtn.dataset.tab as DetailTab;
      if (nextTab === "deliverables" || nextTab === "logs" || nextTab === "changes" || nextTab === "config") {
        activeTab = nextTab;
        if (nextTab === "deliverables" && unreadDeliverablesTaskId === selectedTaskId) {
          unreadDeliverablesTaskId = null;
        }
        syncAllRegions();
      }
      return;
    }

    // Log filter button
    const logFilterBtn = target.closest<HTMLElement>("[data-log-filter]");
    if (logFilterBtn) {
      const nextFilter = logFilterBtn.dataset.logFilter as LogFilter;
      if (nextFilter && nextFilter !== logFilter) {
        logFilter = nextFilter;
        const sel = getSelectedTask();
        if (snapshot?.activePlan && sel) {
          syncLogsPanel(snapshot.activePlan, sel);
        }
      }
      return;
    }

    // Role chip inside Quick Task modal
    const roleBtn = target.closest<HTMLElement>("[data-pick-role]");
    if (roleBtn && modalState.type === "quick_task") {
      const role = roleBtn.dataset.pickRole || "";
      modalState.selectedRole = modalState.selectedRole === role ? "" : role;
      elOverlay.querySelectorAll<HTMLButtonElement>("[data-pick-role]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.pickRole === (modalState.type === "quick_task" ? modalState.selectedRole : "")));
      });
      return;
    }

    // Template filter & selection (preserve typed goal/title across category filter)
    const tplFilterBtn = target.closest<HTMLElement>("[data-tpl-filter]");
    if (tplFilterBtn && modalState.type === "template") {
      const prevGoal = (document.getElementById("tpl-goal") as HTMLTextAreaElement | null)?.value ?? "";
      const prevTitle = (document.getElementById("tpl-title") as HTMLInputElement | null)?.value ?? "";
      const prevExec = (document.getElementById("tpl-exec") as HTMLSelectElement | null)?.value ?? "";
      modalState.spaceFilter = (tplFilterBtn.dataset.tplFilter as "all" | SpaceKind) || "all";
      renderOverlay();
      const goalEl = document.getElementById("tpl-goal") as HTMLTextAreaElement | null;
      const titleEl = document.getElementById("tpl-title") as HTMLInputElement | null;
      const execEl = document.getElementById("tpl-exec") as HTMLSelectElement | null;
      if (goalEl) goalEl.value = prevGoal;
      if (titleEl) titleEl.value = prevTitle;
      if (execEl && prevExec) execEl.value = prevExec;
      return;
    }

    const tplPickBtn = target.closest<HTMLElement>("[data-pick-template]");
    if (tplPickBtn && modalState.type === "template") {
      modalState.selectedTemplateId = tplPickBtn.dataset.pickTemplate || "";
      elOverlay.querySelectorAll<HTMLButtonElement>("[data-pick-template]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.pickTemplate === (modalState.type === "template" ? modalState.selectedTemplateId : "")));
      });
      return;
    }

    // Concurrency segmented buttons in Config Drawer
    const concBtn = target.closest<HTMLButtonElement>("[data-set-concurrency]");
    if (concBtn) {
      const mode = concBtn.dataset.setConcurrency as ConcurrencyMode;
      const plan = snapshot?.activePlan;
      if (!plan || plan.concurrencyMode === mode) return;
      void runLockedAction("set-concurrency", async () => {
        const patch: Record<string, unknown> = { planId: plan.id, concurrencyMode: mode };
        if (mode === "parallel" && isCurrentSpaceGit() && !plan.useWorktree) {
          patch.useWorktree = true;
        }
        const res = await callTool("app_update_plan_config", patch);
        if (res.isError) {
          showToast("error", extractToolError(res, "更新并发模式失败"));
          return;
        }
        applySnapshot(res.structuredContent);
        showToast(
          "info",
          mode === "parallel"
            ? patch.useWorktree
              ? "已切换为并行模式（并自动开启 Git Worktree 隔离）"
              : "已切换为并行模式"
            : "已切换为串行模式"
        );
      });
      return;
    }

    // Model executor tab in Config Drawer
    const modelExecBtn = target.closest<HTMLButtonElement>("[data-model-exec]");
    if (modelExecBtn) {
      const nextExec = modelExecBtn.dataset.modelExec as ExecutorType;
      if (nextExec === "codex" || nextExec === "claude") {
        panelModelExec = nextExec;
        syncDrawer(snapshot?.activePlan ?? null);
      }
      return;
    }

    // Run task button
    const runBtn = target.closest<HTMLButtonElement>("[data-run-task]");
    if (runBtn) {
      const id = runBtn.dataset.runTask;
      const task = snapshot?.activePlan?.tasks.find((t) => t.id === id);
      if (task) void handleRunTask(task);
      return;
    }

    // Stop task button
    const stopBtn = target.closest<HTMLButtonElement>("[data-stop-task]");
    if (stopBtn) {
      const id = stopBtn.dataset.stopTask;
      const task = snapshot?.activePlan?.tasks.find((t) => t.id === id);
      if (task) void handleStopTask(task);
      return;
    }

    // Set task status button
    const statusBtn = target.closest<HTMLButtonElement>("[data-set-status]");
    if (statusBtn) {
      const sel = getSelectedTask();
      const nextStatus = statusBtn.dataset.setStatus;
      if (!sel || !nextStatus) return;
      void runLockedAction("set-status", async () => {
        const res = await callTool("app_edit_task", {
          planId: snapshot?.activePlanId ?? undefined,
          taskId: sel.id,
          status: nextStatus,
        });
        if (res.isError) {
          showToast("error", extractToolError(res, "更新任务状态失败"));
          return;
        }
        applySnapshot(res.structuredContent);
        showToast("success", `已将步骤 ${formatStepNo(sel.order)} 标记为「${STATUS_LABELS[nextStatus] ?? nextStatus}」`);
      });
      return;
    }

    // Named actions
    const actionBtn = target.closest<HTMLElement>("[data-action]");
    if (actionBtn) {
      void handleNamedAction(actionBtn.dataset.action || "");
    }
  });

  // Delegated change handler (selects & checkboxes)
  root.addEventListener("change", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    // Live executor -> model/effort sync inside any form
    if (target.matches("[data-sync-exec], [data-sync-model]")) {
      const form = target.closest("form");
      if (form) syncFormExecutorControls(form);
    }

    // Config Drawer controls
    if (target.id === "maxConcSelect" && snapshot?.activePlan) {
      const val = Number((target as HTMLSelectElement).value) || 3;
      void runLockedAction("max-conc", async () => {
        const res = await callTool("app_update_plan_config", {
          planId: snapshot!.activePlan!.id,
          maxConcurrency: val,
        });
        if (res.isError) {
          showToast("error", extractToolError(res, "更新并发上限失败"));
          return;
        }
        applySnapshot(res.structuredContent);
        showToast("info", `最大并发上限已设为 ${val} 个实例`);
      });
      return;
    }

    if (target.id === "worktreeToggle" && snapshot?.activePlan) {
      const checked = (target as HTMLInputElement).checked;
      void runLockedAction("wt-toggle", async () => {
        const res = await callTool("app_update_plan_config", {
          planId: snapshot!.activePlan!.id,
          useWorktree: checked,
        });
        if (res.isError) {
          showToast("error", extractToolError(res, "更新 Worktree 开关失败"));
          return;
        }
        applySnapshot(res.structuredContent);
        showToast("info", checked ? "已开启 Git Worktree 独立分支隔离" : "已关闭 Git Worktree 隔离");
      });
      return;
    }

    if (target.id === "planModelSelect" && snapshot?.activePlan) {
      const val = (target as HTMLSelectElement).value.trim();
      const exec = panelModelExec;
      void runLockedAction("plan-model", async () => {
        const res = await callTool("app_update_plan_config", {
          planId: snapshot!.activePlan!.id,
          executorModels: { [exec]: val || null },
        });
        if (res.isError) {
          showToast("error", extractToolError(res, "更新模型失败"));
          return;
        }
        applySnapshot(res.structuredContent);
        showToast("info", val ? `已将 ${execLabel(exec)} 模型设为 ${val}` : `已恢复 ${execLabel(exec)} 本机默认模型`);
      });
      return;
    }

    if (target.id === "planEffortSelect" && snapshot?.activePlan) {
      const val = (target as HTMLSelectElement).value.trim();
      const exec = panelModelExec;
      void runLockedAction("plan-effort", async () => {
        const res = await callTool("app_update_plan_config", {
          planId: snapshot!.activePlan!.id,
          executorEfforts: { [exec]: val || null },
        });
        if (res.isError) {
          showToast("error", extractToolError(res, "更新思考等级失败"));
          return;
        }
        applySnapshot(res.structuredContent);
        showToast("info", val ? `已将 ${execLabel(exec)} 思考等级设为 ${val}` : `已恢复 ${execLabel(exec)} 默认思考等级`);
      });
      return;
    }

    if (target.id === "quickExecSelect") {
      const sel = getSelectedTask();
      if (!sel) return;
      const nextExec = (target as HTMLSelectElement).value as ExecutorType;
      void runLockedAction("quick-exec", async () => {
        const res = await callTool("app_edit_task", {
          planId: snapshot?.activePlanId ?? undefined,
          taskId: sel.id,
          executor: nextExec,
        });
        if (res.isError) {
          showToast("error", extractToolError(res, "切换执行器失败"));
          return;
        }
        applySnapshot(res.structuredContent);
        showToast("info", `已将步骤 ${formatStepNo(sel.order)} 切换为 ${execLabel(nextExec)}`);
      });
    }
  });

  // Delegated submit handler for all forms
  root.addEventListener("submit", (ev) => {
    const form = ev.target as HTMLFormElement | null;
    if (!form) return;
    ev.preventDefault();

    if (form.id === "quickTaskForm") {
      void submitQuickTaskForm(form);
    } else if (form.id === "templateForm") {
      void submitTemplateForm(form);
    } else if (form.id === "bindWorkdirForm") {
      const fd = new FormData(form);
      const wd = String(fd.get("workdir") || "").trim();
      if (!wd) return;
      void runLockedAction("modal-submit", async () => {
        setModalFormBusy(form, true, "绑定中…");
        try {
          const res = await callTool("app_bind_workdir", { workdir: wd });
          if (res.isError) {
            showToast("error", extractToolError(res, "绑定目录失败"));
            return;
          }
          modalState = { type: "none" };
          renderOverlay();
          selectedTaskId = null;
          selectedTaskFullLogs = null;
          applySnapshot(res.structuredContent);
          showToast("success", `已绑定工作目录：${wd}`);
        } finally {
          if (form.isConnected) setModalFormBusy(form, false);
        }
      });
    } else if (form.id === "newPlanForm") {
      const fd = new FormData(form);
      void runLockedAction("modal-submit", async () => {
        setModalFormBusy(form, true, "创建中…");
        try {
          const res = await callTool("app_create_plan", {
            projectId: snapshot?.activeProjectId ?? undefined,
            title: String(fd.get("title") || "").trim(),
            goal: String(fd.get("goal") || "").trim(),
            workdir: String(fd.get("workdir") || "").trim(),
            defaultExecutor: String(fd.get("defaultExecutor") || "codex"),
            defaultSandbox: String(fd.get("defaultSandbox") || "workspace-write"),
            concurrencyMode: String(fd.get("concurrencyMode") || "serial"),
            maxConcurrency: Number(fd.get("maxConcurrency") || 3),
            useWorktree: isCurrentSpaceGit() ? fd.get("useWorktree") === "on" : false,
          });
          if (res.isError) {
            showToast("error", extractToolError(res, "创建工作流失败"));
            return;
          }
          modalState = { type: "none" };
          renderOverlay();
          selectedTaskId = null;
          applySnapshot(res.structuredContent);
          showToast("success", "已创建新工作流");
        } finally {
          if (form.isConnected) setModalFormBusy(form, false);
        }
      });
    } else if (form.id === "addTaskForm" && snapshot?.activePlan) {
      const fd = new FormData(form);
      const planId = snapshot.activePlan.id;
      void runLockedAction("modal-submit", async () => {
        setModalFormBusy(form, true, "添加中…");
        try {
          const res = await callTool("app_add_task", {
            planId,
            title: String(fd.get("title") || "").trim(),
            description: String(fd.get("description") || "").trim(),
            prompt: String(fd.get("prompt") || "").trim(),
            acceptanceCriteria: String(fd.get("acceptanceCriteria") || "").trim(),
            executor: String(fd.get("executor") || snapshot?.activePlan?.defaultExecutor || "codex"),
            sandbox: String(fd.get("sandbox") || "workspace-write"),
            model: String(fd.get("model") || "").trim() || undefined,
            reasoningEffort: String(fd.get("reasoningEffort") || "").trim() || undefined,
          });
          if (res.isError) {
            showToast("error", extractToolError(res, "添加步骤失败"));
            return;
          }
          const sc = res.structuredContent as { createdTaskId?: string; board?: BoardSnapshot } | undefined;
          modalState = { type: "none" };
          renderOverlay();
          if (sc?.createdTaskId) selectedTaskId = sc.createdTaskId;
          applySnapshot(sc?.board ?? sc);
          showToast("success", "已添加任务步骤");
        } finally {
          if (form.isConnected) setModalFormBusy(form, false);
        }
      });
    } else if (form.id === "editTaskForm") {
      const sel = getSelectedTask();
      if (!sel) return;
      const fd = new FormData(form);
      void runLockedAction("edit-task", async () => {
        const res = await callTool("app_edit_task", {
          planId: snapshot?.activePlanId ?? undefined,
          taskId: sel.id,
          title: String(fd.get("title") || "").trim(),
          description: String(fd.get("description") || "").trim(),
          prompt: String(fd.get("prompt") || "").trim(),
          acceptanceCriteria: String(fd.get("acceptanceCriteria") || "").trim(),
          executor: String(fd.get("executor") || "codex"),
          sandbox: String(fd.get("sandbox") || "workspace-write"),
          model: String(fd.get("model") || "").trim(),
          reasoningEffort: String(fd.get("reasoningEffort") || "").trim(),
        });
        if (res.isError) {
          showToast("error", extractToolError(res, "保存任务配置失败"));
          return;
        }
        configDirty = false;
        lastKeys.config = "";
        applySnapshot(res.structuredContent);
        showToast("success", "已保存任务配置");
      });
    }
  });

  // Global keyboard shortcuts: Esc top-layer close, Tab focus trap, Ctrl/Cmd+Enter submit
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      if (confirmState) {
        ev.preventDefault();
        closeConfirm();
      } else if (modalState.type !== "none") {
        ev.preventDefault();
        closeModal();
      } else if (switcherOpen) {
        ev.preventDefault();
        closeSwitcher(true);
      } else if (drawerOpen) {
        ev.preventDefault();
        drawerOpen = false;
        syncTopbar(snapshot?.activePlan ?? null);
        syncDrawer(snapshot?.activePlan ?? null);
        document.getElementById("btn-drawer-toggle")?.focus();
      }
      return;
    }

    // Focus trap inside active modal / confirm dialog
    if (ev.key === "Tab" && !elOverlay.hidden) {
      const focusables = getOverlayFocusables();
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
      return;
    }

    // Ctrl/Cmd + Enter submits active form
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
      const active = document.activeElement as HTMLElement | null;
      const form = active?.closest("form");
      if (form && (elOverlay.contains(form) || elPanelConfig.contains(form))) {
        ev.preventDefault();
        form.requestSubmit();
      }
    }
  });
}

async function handleNamedAction(action: string) {
  const plan = snapshot?.activePlan ?? null;
  const sel = getSelectedTask();

  if (action === "dismiss-toast") {
    dismissToast();
  } else if (action === "toggle-switcher") {
    if (switcherOpen) {
      closeSwitcher(true);
    } else {
      lastFocusBeforeSwitcher = document.getElementById("btn-switcher-trigger");
      switcherOpen = true;
      syncTopbar(plan);
      syncSwitcher(plan);
    }
  } else if (action === "toggle-drawer") {
    closeSwitcher(false);
    drawerOpen = !drawerOpen;
    syncTopbar(plan);
    syncDrawer(plan);
  } else if (action === "open-workbench") {
    await openExternalUrl(buildWorkbenchUrl());
  } else if (action === "reconnect-host") {
    await connectToHost();
  } else if (action === "refresh") {
    if (hostConnectState !== "connected") {
      await connectToHost();
      return;
    }
    if (refreshing) return;
    refreshing = true;
    syncTopbar(plan);
    try {
      await pollState(true, true);
      showToast("info", "已同步最新状态");
    } finally {
      refreshing = false;
      syncTopbar(snapshot?.activePlan ?? null);
    }
  } else if (action === "test-executors") {
    await runLockedAction("test-executors", async () => {
      const res = await callTool("app_test_codex", {
        workdir: getCurrentBoundWorkdir() || undefined,
      });
      const sc = res.structuredContent as { executors?: ExecutorsInfo; localConfigs?: LocalConfigsSnapshot } | undefined;
      if (sc?.executors && snapshot) {
        snapshot.executors = sc.executors;
        if (sc.localConfigs) snapshot.localConfigs = sc.localConfigs;
        syncDrawer(snapshot.activePlan);
        const c1 = sc.executors.codex.available ? `Codex ${shortVersion(sc.executors.codex.version, "OK")}` : "Codex 不可用";
        const c2 = sc.executors.claude.available ? `Claude ${shortVersion(sc.executors.claude.version, "OK")}` : "Claude 不可用";
        showToast(
          sc.executors.codex.available || sc.executors.claude.available ? "success" : "error",
          `${c1} · ${c2}（已同步本机配置）`
        );
      }
    });
  } else if (action === "open-quick-task") {
    openModal({ type: "quick_task", selectedRole: "" });
  } else if (action === "open-template") {
    const kind = getSpaceKind(snapshot?.activeProject);
    const tpls = snapshot?.templates ?? [];
    const hasMatch = tpls.some((t) => t.spaceKind === kind);
    openModal({
      type: "template",
      spaceFilter: hasMatch ? kind : "all",
      selectedTemplateId: (hasMatch ? tpls.find((t) => t.spaceKind === kind) : tpls[0])?.id ?? "",
    });
  } else if (action === "open-bind-workdir") {
    openModal({ type: "bind_workdir" });
  } else if (action === "open-new-plan") {
    openModal({ type: "new_plan" });
  } else if (action === "open-add-task") {
    openModal({ type: "add_task" });
  } else if (action === "close-modal") {
    closeModal();
  } else if (action === "cancel-confirm") {
    closeConfirm();
  } else if (action === "accept-confirm" && confirmState && !confirmState.busy) {
    confirmState.busy = true;
    renderOverlay();
    try {
      await confirmState.onConfirm();
      confirmState = null;
      renderOverlay();
    } catch (err) {
      if (confirmState) confirmState.busy = false;
      renderOverlay();
      showToast("error", err instanceof Error ? err.message : String(err));
    }
  } else if (action === "toggle-review-note") {
    reviewNoteExpanded = !reviewNoteExpanded;
    if (plan && sel) syncDeliverablesPanel(plan, sel);
  } else if (action === "toggle-artifacts") {
    artifactsExpanded = !artifactsExpanded;
    if (plan && sel) syncDeliverablesPanel(plan, sel);
  } else if (action === "reset-config" && plan && sel) {
    configDirty = false;
    configLoadedForTaskId = null;
    lastKeys.config = "";
    syncConfigPanel(plan, sel);
    syncDetailTabs(plan, sel);
    showToast("info", "已撤销未保存的修改");
  } else if (action === "copy-deliverable" && sel?.lastMessage) {
    const ok = await copyToClipboard(sel.lastMessage);
    showToast(ok ? "success" : "error", ok ? "已复制交付报告全文" : "复制失败");
  } else if (action === "confirm-and-start" && plan) {
    await runLockedAction("confirm-and-start", async () => {
      const res = await callTool("app_approve_plan", { planId: plan.id, status: "approved" });
      if (res.isError) {
        showToast("error", extractToolError(res, "确认计划失败"));
        return;
      }
      applySnapshot(res.structuredContent);
      if (canSendMessage) {
        const modeHint =
          plan.concurrencyMode === "parallel"
            ? `（当前为并行模式，上限 ${plan.maxConcurrency} 实例${plan.useWorktree && isCurrentSpaceGit() ? "，已开启 Git Worktree 隔离" : ""}，可使用 dispatch_batch 并发调度无依赖任务）`
            : "（当前为串行模式）";
        await sendToPlanner(
          `我已在编排面板中确认了工作流「${plan.title}」(planId: ${plan.id}, workdir: ${plan.workdir})${modeHint}。请开始将子任务派发给各自指定的本地执行器（Codex / Claude Code）执行，并在完成后验收、必要时合并 Worktree，然后推进剩余任务。`
        );
      } else {
        showToast("success", "工作流已确认。请点击运行按钮或回到对话继续。");
      }
    });
  } else if (action === "pause-plan" && plan) {
    await runLockedAction("pause-plan", async () => {
      const res = await callTool("app_approve_plan", { planId: plan.id, status: "paused" });
      if (res.isError) {
        showToast("error", extractToolError(res, "暂停工作流失败"));
        return;
      }
      applySnapshot(res.structuredContent);
      showToast("info", "工作流已暂停");
    });
  } else if (action === "resume-plan" && plan) {
    await runLockedAction("resume-plan", async () => {
      const res = await callTool("app_approve_plan", { planId: plan.id, status: "in_progress" });
      if (res.isError) {
        showToast("error", extractToolError(res, "恢复工作流失败"));
        return;
      }
      applySnapshot(res.structuredContent);
      if (canSendMessage) {
        await sendToPlanner(`请恢复执行工作流「${plan.title}」(planId: ${plan.id}) 的剩余待办步骤。`);
      }
    });
  } else if (action === "run-all-ready" && plan) {
    await runLockedAction("run-all-ready", async () => {
      const res = await callTool("app_run_all_ready", { planId: plan.id });
      const text = extractToolError(res, "已批量启动就绪任务");
      if (res.structuredContent) applySnapshot(res.structuredContent);
      showToast(res.isError ? "error" : "info", text);
    });
  } else if (action === "stop-all" && plan) {
    const runningN = plan.tasks.filter((t) => t.status === "running").length;
    openConfirm({
      title: "中止全部运行实例",
      description: `确认强制中止当前工作流下正在运行的 ${runningN} 个本机执行器进程吗？未保存的中间执行状态可能会中断。`,
      confirmLabel: `全部中止 (${runningN})`,
      tone: "danger",
      onConfirm: async () => {
        const res = await callTool("app_stop_all", { planId: plan.id });
        if (res.isError) throw new Error(extractToolError(res, "中止全部实例失败"));
        applySnapshot(res.structuredContent);
        showToast("info", "已中止当前工作流下所有运行中的实例");
      },
    });
  } else if (action === "delete-plan" && plan) {
    openConfirm({
      title: "删除当前工作流",
      description: `确认永久删除工作流「${plan.title}」（含 ${plan.tasks.length} 个步骤记录）吗？正在运行的实例将被中止，此操作不可撤销。`,
      confirmLabel: "永久删除",
      tone: "danger",
      onConfirm: async () => {
        const res = await callTool("app_delete_plan", { planId: plan.id });
        if (res.isError) throw new Error(extractToolError(res, "删除工作流失败"));
        panelPlanId = null;
        selectedTaskId = null;
        selectedTaskFullLogs = null;
        drawerOpen = false;
        applySnapshot(res.structuredContent);
        showToast("info", `已删除工作流「${plan.title}」`);
      },
    });
  } else if (action === "delete-task" && plan && sel) {
    openConfirm({
      title: "删除任务步骤",
      description: `确认删除步骤 ${formatStepNo(sel.order)}「${sel.title}」及其日志记录吗？此操作不可撤销。`,
      confirmLabel: "删除步骤",
      tone: "danger",
      onConfirm: async () => {
        const res = await callTool("app_delete_task", { planId: plan.id, taskId: sel.id });
        if (res.isError) throw new Error(extractToolError(res, "删除步骤失败"));
        selectedTaskId = null;
        selectedTaskFullLogs = null;
        configDirty = false;
        applySnapshot(res.structuredContent);
        showToast("info", `已删除步骤「${sel.title}」`);
      },
    });
  } else if (action === "merge-worktree" && plan && sel) {
    openConfirm({
      title: "合并 Git Worktree 分支",
      description: `确认将分支「${sel.worktreeBranch || "worktree"}」的改动自动提交并合并回主分支，随后清理隔离目录吗？`,
      confirmLabel: "确认合并并清理",
      tone: "primary",
      onConfirm: async () => {
        const res = await callTool("app_merge_worktree", {
          planId: plan.id,
          taskId: sel.id,
          cleanupAfterMerge: true,
        });
        const text = extractToolError(res, "合并完成");
        if (res.structuredContent) applySnapshot(res.structuredContent);
        if (res.isError) throw new Error(text);
        showToast("success", text);
      },
    });
  } else if (action === "cleanup-worktree" && plan && sel) {
    const warnUnmerged = !sel.worktreeMerged
      ? "\n\n注意：该分支尚未合并，清理将移除对应 Worktree 目录。"
      : "";
    openConfirm({
      title: "清理 Git Worktree 目录",
      description: `确认移除步骤 ${formatStepNo(sel.order)} 关联的 Worktree（${sel.worktreeBranch || sel.worktreePath || ""}）吗？${warnUnmerged}`,
      confirmLabel: "确认清理",
      tone: "danger",
      onConfirm: async () => {
        const res = await callTool("app_cleanup_worktree", {
          planId: plan.id,
          taskId: sel.id,
          deleteBranch: Boolean(sel.worktreeMerged),
        });
        const text = extractToolError(res, "已清理 Worktree");
        if (res.structuredContent) applySnapshot(res.structuredContent);
        if (res.isError) throw new Error(text);
        showToast("info", text);
      },
    });
  } else if (action === "ask-planner-review" && plan && sel) {
    await runLockedAction("ask-planner-review", async () => {
      await sendToPlanner(
        `子任务「${sel.title}」(planId: ${plan.id}, taskId: ${sel.id}, 执行器: ${execLabel(sel.executor)}, 当前状态: ${sel.status}${sel.worktreeBranch ? `, Worktree分支: ${sel.worktreeBranch}` : ""}) 已运行完毕，请调用 get_task_result 检查结果与产出改动、完成验收${sel.worktreeBranch && !sel.worktreeMerged ? "并决定是否合并 Worktree 分支" : ""}，然后推进下一步。`
      );
    });
  } else if (action === "prompt-planner-start") {
    const boundDir = getCurrentBoundWorkdir();
    const dirHint = boundDir ? `当前目标空间目录是 ${boundDir}，` : "";
    await sendToPlanner(
      `请启用 ai-workbench 编排工作流：${dirHint}先快速了解背景并向我确认目标、偏好的执行器（Codex / Claude Code）和是否并行，然后调用 create_plan 与 open_board（显式传入 workdir）帮我拆解任务并写入可视化面板。`
    );
  } else if (action === "resume-task" && sel) {
    const follow = elResumeInput.value.trim();
    if (!follow) {
      showToast("error", "请先输入要追加的续跑指令");
      elResumeInput.focus();
      return;
    }
    await handleRunTask(sel, { resumeSession: true, followUpPrompt: follow });
  } else if (action === "fresh-rerun" && sel) {
    await handleRunTask(sel, { resumeSession: false });
  }
}

/* ============================================================================
   14. Boot Sequence
   ============================================================================ */

function cacheMountSlots() {
  elTopbar = document.getElementById("slot-topbar")!;
  elToast = document.getElementById("slot-toast")!;
  elDrawer = document.getElementById("slot-drawer")!;
  elPlanbar = document.getElementById("slot-planbar")!;
  elWorkspace = document.getElementById("slot-workspace")!;
  elSteps = document.getElementById("slot-steps")!;
  elDetailHeader = document.getElementById("slot-detail-header")!;
  elDetailTabs = document.getElementById("slot-detail-tabs")!;
  elPanelDeliverables = document.getElementById("panel-deliverables")!;
  elPanelLogs = document.getElementById("panel-logs")!;
  elLogBanners = document.getElementById("slot-log-banners")!;
  elLogToolbar = document.getElementById("slot-log-toolbar")!;
  elLogViewport = document.getElementById("slot-log-viewport")!;
  elJumpBottom = document.getElementById("btn-jump-bottom") as HTMLButtonElement;
  elResumeBar = document.getElementById("slot-resume-bar")!;
  elResumeInput = document.getElementById("resumeInput") as HTMLTextAreaElement;
  elResumeSend = document.getElementById("btn-resume-send") as HTMLButtonElement;
  elFreshRerun = document.getElementById("btn-fresh-rerun") as HTMLButtonElement;
  elPanelChanges = document.getElementById("panel-changes")!;
  elPanelConfig = document.getElementById("panel-config")!;
  elEmpty = document.getElementById("slot-empty")!;
  elSwitcher = document.getElementById("slot-switcher")!;
  elOverlay = document.getElementById("slot-overlay")!;
}

async function connectToHost() {
  hostConnectState = "connecting";
  syncAllRegions();
  try {
    await app.connect();
    hostConnectState = "connected";
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    const caps = app.getHostCapabilities();
    canSendMessage = Boolean(caps?.message);

    if (!snapshot) {
      await pollState(true, true);
    } else {
      syncAllRegions();
    }
  } catch {
    hostConnectState = "disconnected";
    canSendMessage = false;
    syncAllRegions();
  }
}

async function boot() {
  cacheMountSlots();
  bindPermanentListeners();

  // Register MCP host handlers BEFORE connect() so no notification is missed
  app.ontoolinput = () => {
    syncAllRegions();
  };

  app.ontoolresult = (result) => {
    if (result?.structuredContent) {
      applySnapshot(result.structuredContent);
    }
  };

  app.onhostcontextchanged = (ctx) => {
    if (ctx.theme) applyDocumentTheme(ctx.theme);
    if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  };

  await connectToHost();
}

void boot().catch(() => {
  hostConnectState = "disconnected";
  syncAllRegions();
});
