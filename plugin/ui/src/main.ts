import "./styles.css";
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod";

type ExecutorType = "codex" | "claude";
type ConcurrencyMode = "serial" | "parallel";
type SandboxMode = "read-only" | "workspace-write" | "danger-full-access";
type PlanStatus = "pending_confirmation" | "approved" | "in_progress" | "completed" | "paused";
type TaskStatus = "pending" | "running" | "awaiting_review" | "done" | "failed" | "skipped";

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
  logCount?: number;
}

interface PlanSummary {
  id: string;
  projectId?: string;
  title: string;
  goal: string;
  workdir: string;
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
  activeProjectId: string | null;
  activeProject?: ProjectSummary | null;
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

function execLabel(exec: ExecutorType | undefined): string {
  return exec === "claude" ? "Claude Code" : "Codex";
}

function execShort(exec: ExecutorType | undefined): string {
  return exec === "claude" ? "Claude" : "Codex";
}

const app = new App({ name: "ai-workbench", version: "2.1.0" }, {});

let snapshot: BoardSnapshot | null = null;
let panelProjectId: string | null = null;
let panelPlanId: string | null = null;
let panelModelExec: ExecutorType = "codex";
let selectedTaskId: string | null = null;
let selectedTaskFullLogs: LogEntry[] | null = null;
let activeTab: "logs" | "output" | "config" = "logs";
let canSendMessage = false;
let toast: { kind: "info" | "success" | "error"; text: string } | null = null;
let modalMode: "none" | "new_plan" | "add_task" | "bind_workdir" = "none";
let pollTimer: number | null = null;
let inFlightPoll = false;
let resumeDraft = "";

function setToast(kind: "info" | "success" | "error", text: string) {
  toast = { kind, text };
  render();
  window.setTimeout(() => {
    if (toast?.text === text) {
      toast = null;
      render();
    }
  }, 5000);
}

function escapeHtml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatDuration(ms?: number): string {
  if (!ms || ms < 0) return "-";
  if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

function formatTime(iso?: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("zh-CN", { hour12: false });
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

function getReadyTasks(plan: Plan): TaskItem[] {
  const doneSet = new Set(
    plan.tasks.filter((t) => t.status === "done" || t.status === "skipped").map((t) => t.id)
  );
  return plan.tasks.filter(
    (t) => t.status === "pending" && t.dependsOn.every((dep) => doneSet.has(dep))
  );
}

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

function getLocalCfg(exec: ExecutorType): LocalExecutorConfig | undefined {
  return snapshot?.localConfigs?.[exec];
}

function getEffortOptions(exec: ExecutorType, modelId?: string): string[] {
  const cfg = getLocalCfg(exec);
  const foundModel = modelId ? cfg?.models?.find((m) => m.id === modelId) : undefined;
  const list =
    (foundModel?.supportedEfforts && foundModel.supportedEfforts.length > 0
      ? foundModel.supportedEfforts
      : cfg?.supportedReasoningEfforts && cfg.supportedReasoningEfforts.length > 0
        ? cfg.supportedReasoningEfforts
        : FALLBACK_EFFORTS[exec]);
  return list;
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
  else if (!snapshot?.activeProjectId && getCurrentBoundWorkdir()) {
    q.set("workdir", getCurrentBoundWorkdir());
  }
  const qs = q.toString();
  return qs ? `${base}/?${qs}` : base;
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
    workbenchUrl: data.workbenchUrl,
    projects,
    plans: data.plans ?? [],
    activeProjectId,
    activeProject,
    activePlanId: data.activePlanId ?? null,
    activePlan: data.activePlan ?? null,
    activePlanIsGitRepo: data.activePlanIsGitRepo,
    scopedWorkdir: data.scopedWorkdir ?? null,
    sessionWorkdir: data.sessionWorkdir ?? (obj.sessionWorkdir as string | null | undefined) ?? snapshot?.sessionWorkdir ?? null,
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

  if (snapshot.activePlan && !snapshot.activePlan.tasks.some((t) => t.id === prevTaskId)) {
    selectedTaskId = snapshot.activePlan.tasks[0]?.id ?? null;
    selectedTaskFullLogs = null;
  } else if (!snapshot.activePlan) {
    selectedTaskId = null;
    selectedTaskFullLogs = null;
  }

  schedulePolling();
  render();
}

function schedulePolling() {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  const hasRunning = (snapshot?.runningTaskIds?.length ?? 0) > 0;
  const delay = hasRunning ? 1500 : 4500;
  pollTimer = window.setTimeout(() => {
    void pollState();
  }, delay);
}

async function callTool(name: string, args: Record<string, unknown> = {}) {
  return await app.callServerTool({ name, arguments: args });
}

function isUserEditing(): boolean {
  if (modalMode !== "none") return true;
  if (activeTab === "config") return true;
  const active = document.activeElement;
  if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT")) {
    return true;
  }
  return false;
}

async function pollState(forceLogs = false, manual = false) {
  if (inFlightPoll) {
    schedulePolling();
    return;
  }
  if (!manual && isUserEditing()) {
    schedulePolling();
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
      if (sc?.task) {
        selectedTaskFullLogs = sc.task.logs;
        render();
      }
    }
  } catch {
    // ignore transient poll errors
  } finally {
    inFlightPoll = false;
    schedulePolling();
  }
}

async function sendToPlanner(text: string) {
  if (!canSendMessage) return;
  try {
    await app.sendMessage({
      role: "user",
      content: [{ type: "text", text }],
    });
    setToast("info", "已将指令发送给规划者对话。");
  } catch (err) {
    setToast("error", `发送消息失败: ${err instanceof Error ? err.message : String(err)}`);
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
    // Host may not support aux pane in global view
  }
}

async function handleRunTask(
  task: TaskItem,
  opts?: { executor?: ExecutorType; resumeSession?: boolean; followUpPrompt?: string; allowParallel?: boolean }
) {
  try {
    const res = await callTool("app_run_task", {
      planId: snapshot?.activePlanId ?? undefined,
      taskId: task.id,
      executor: opts?.executor,
      resumeSession: opts?.resumeSession,
      followUpPrompt: opts?.followUpPrompt,
      allowParallel: opts?.allowParallel,
    });
    if (res.isError) {
      const msg = (res.content?.[0] as { text?: string } | undefined)?.text || "启动失败";
      setToast("error", msg);
    } else {
      selectedTaskId = task.id;
      activeTab = "logs";
      selectedTaskFullLogs = null;
      resumeDraft = "";
      applySnapshot(res.structuredContent);
      setToast("info", `已派发「${task.title}」给本机 ${execLabel(opts?.executor ?? task.executor)} 执行`);
    }
  } catch (err) {
    setToast("error", err instanceof Error ? err.message : String(err));
  }
}

async function handleStopTask(task: TaskItem) {
  try {
    const res = await callTool("app_stop_task", {
      planId: snapshot?.activePlanId ?? undefined,
      taskId: task.id,
    });
    applySnapshot(res.structuredContent);
    setToast("info", `已中止任务「${task.title}」`);
  } catch (err) {
    setToast("error", err instanceof Error ? err.message : String(err));
  }
}

function renderTaskList(plan: Plan, selected: TaskItem | null): string {
  if (plan.tasks.length === 0) {
    return `<div class="empty-state"><p>该计划还没有子任务。</p><button class="btn btn-primary" data-action="open-add-task">+ 添加第一个子任务</button></div>`;
  }
  return plan.tasks
    .map((t) => {
      const isSel = selected?.id === t.id;
      const isRun = t.status === "running";
      const exec = t.executor ?? plan.defaultExecutor ?? "codex";
      const effModel = t.model || plan.executorModels?.[exec] || (plan.defaultExecutor === exec ? plan.defaultModel : undefined);
      const effEffort = t.reasoningEffort || plan.executorEfforts?.[exec] || (plan.defaultExecutor === exec ? plan.defaultReasoningEffort : undefined);
      const tokenText = t.usage
        ? `${Math.round((t.usage.inputTokens + t.usage.outputTokens) / 1000)}k tok`
        : "";
      const costText = t.usage?.costUsd !== undefined ? `$${t.usage.costUsd.toFixed(3)}` : "";
      const statusText = isRun ? `${execShort(exec)} 执行中` : STATUS_LABELS[t.status] ?? t.status;
      const wtChip = t.worktreeBranch
        ? `<span class="wt-tag ${t.worktreeMerged ? "" : "pending-merge"}" title="${escapeHtml(t.worktreeBranch)}">${t.worktreeMerged ? "✓ 已合并" : "worktree"}</span>`
        : "";
      return `
        <div class="task-card ${isSel ? "selected" : ""}" data-select-task="${escapeHtml(t.id)}">
          <div class="task-card-top">
            <span class="task-order">${t.order}</span>
            <span class="task-card-title">${escapeHtml(t.title)}</span>
            <span class="badge badge-${t.status}">
              ${isRun ? '<span class="dot pulse"></span>' : ""}
              ${statusText}
            </span>
          </div>
          ${t.description ? `<div class="task-card-desc">${escapeHtml(t.description)}</div>` : ""}
          <div class="task-card-foot">
            <div class="task-tags">
              <span class="exec-tag exec-${exec}">${execShort(exec)}</span>
              ${effModel ? `<span class="tag" title="模型">${escapeHtml(effModel)}</span>` : ""}
              ${effEffort ? `<span class="tag" title="思考强度">${escapeHtml(effEffort)}</span>` : ""}
              ${wtChip}
              <span class="tag">${escapeHtml(t.sandbox)}</span>
              ${t.durationMs ? `<span class="tag">${formatDuration(t.durationMs)}</span>` : ""}
              ${tokenText ? `<span class="tag">${tokenText}</span>` : ""}
              ${costText ? `<span class="tag">${costText}</span>` : ""}
            </div>
            <div>
              ${
                isRun
                  ? `<button class="btn btn-danger btn-sm" data-stop-task="${escapeHtml(t.id)}">中止</button>`
                  : `<button class="btn btn-sm" data-run-task="${escapeHtml(t.id)}">${t.runCount > 0 ? "重试" : "执行"}</button>`
              }
            </div>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderDetailPane(plan: Plan, task: TaskItem | null): string {
  if (!task) {
    return `<div class="detail-pane"><div class="empty-state"><p>点击左侧子任务查看执行详情、实时日志与指令参数。</p></div></div>`;
  }

  const logs = selectedTaskFullLogs ?? task.logs ?? [];
  const isRun = task.status === "running";
  const exec: ExecutorType = task.executor ?? plan.defaultExecutor ?? "codex";
  const execName = execLabel(exec);
  const canResume = Boolean(task.sessionId && (!task.sessionExecutor || task.sessionExecutor === exec));
  const hasWorktree = Boolean(task.worktreeBranch);

  let tabBody = "";
  if (activeTab === "logs") {
    const logLines =
      logs.length === 0
        ? `<div style="color:var(--text-3)">暂无运行日志。点击上方「交给 ${execName} 执行」或让规划者开始调度。</div>`
        : logs
            .map(
              (l) => `
              <div class="log-line">
                <span class="log-ts">${escapeHtml(formatTime(l.ts))}</span>
                <span class="log-level-${escapeHtml(l.level)}">${escapeHtml(l.text)}</span>
              </div>
            `
            )
            .join("");

    tabBody = `
      ${
        task.errorMessage
          ? `<div class="info-card" style="border-color:var(--danger-fg);background:var(--danger-bg);">
               <div class="info-card-title" style="color:var(--danger-fg);">错误信息</div>
               <pre class="pre-block" style="color:var(--danger-fg);">${escapeHtml(task.errorMessage)}</pre>
             </div>`
          : ""
      }
      ${
        task.reviewNotes
          ? `<div class="info-card">
               <div class="info-card-title">规划者验收记录</div>
               <pre class="pre-block">${escapeHtml(task.reviewNotes)}</pre>
             </div>`
          : ""
      }
      ${
        task.lastMessage
          ? `<div class="info-card">
               <div class="info-card-title">${execName} 最新回复</div>
               <pre class="pre-block">${escapeHtml(task.lastMessage)}</pre>
             </div>`
          : ""
      }
      <div class="info-card" style="padding:0;overflow:hidden;">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-bottom:1px solid var(--border-2);gap:6px;flex-wrap:wrap;">
          <span class="info-card-title" style="margin:0;">实时事件日志 (${logs.length})</span>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${task.worktreeBranch ? `<span class="meta-chip">分支: ${escapeHtml(task.worktreeBranch)}</span>` : ""}
            ${task.sessionId ? `<span class="meta-chip" title="${escapeHtml(task.sessionId)}">session: ${escapeHtml(task.sessionId.slice(0, 10))}</span>` : ""}
          </div>
        </div>
        <div class="log-box" id="logBox" style="border:none;border-radius:0;">${logLines}</div>
      </div>
      ${
        canResume && !isRun
          ? `<div class="resume-bar">
               <input type="text" id="resumeInput" placeholder="在当前 ${execName} 会话中追加修复/补充指令..." value="${escapeHtml(resumeDraft)}" />
               <button class="btn btn-primary btn-sm" data-action="resume-task">续跑会话</button>
             </div>`
          : ""
      }
    `;
  } else if (activeTab === "output") {
    const filesHtml =
      task.changedFiles.length === 0
        ? `<div style="color:var(--text-3);font-size:12px;">暂无记录的变更文件。</div>`
        : `<div class="file-list">${task.changedFiles
            .map(
              (f) =>
                `<button class="file-link" data-open-file="${escapeHtml(f)}" title="在侧边栏打开文件">${escapeHtml(f)}</button>`
            )
            .join("")}</div>`;

    const cmdsHtml =
      task.commandsRun.length === 0
        ? `<div style="color:var(--text-3);font-size:12px;">暂无命令执行记录。</div>`
        : `<pre class="pre-block">${escapeHtml(task.commandsRun.map((c) => `$ ${c}`).join("\n"))}</pre>`;

    tabBody = `
      ${
        hasWorktree
          ? `<div class="info-card">
               <div class="info-card-title">Git Worktree 隔离环境</div>
               <div style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
                 <div>分支：<code>${escapeHtml(task.worktreeBranch || "")}</code> ${task.worktreeMerged ? '<span class="wt-tag">✓ 已合并</span>' : '<span class="wt-tag pending-merge">待合并</span>'}</div>
                 ${task.worktreePath ? `<div style="color:var(--text-2);word-break:break-all;">路径：<code>${escapeHtml(task.worktreePath)}</code></div>` : ""}
               </div>
             </div>`
          : ""
      }
      <div class="info-card">
        <div class="info-card-title">验收标准</div>
        <pre class="pre-block">${escapeHtml(task.acceptanceCriteria || "未填写验收标准")}</pre>
      </div>
      <div class="info-card">
        <div class="info-card-title">涉及变更文件 (${task.changedFiles.length})</div>
        ${filesHtml}
      </div>
      <div class="info-card">
        <div class="info-card-title">${execName} 执行的命令 (${task.commandsRun.length})</div>
        ${cmdsHtml}
      </div>
      ${
        task.gitStatusSummary
          ? `<div class="info-card">
               <div class="info-card-title">Git 状态与 Diff 摘要</div>
               <pre class="pre-block">${escapeHtml(task.gitStatusSummary)}</pre>
             </div>`
          : ""
      }
    `;
  } else {
    const localCfg = getLocalCfg(exec);
    const modelList = localCfg?.models ?? [];
    const inheritedModel = plan.executorModels?.[exec] || (plan.defaultExecutor === exec ? plan.defaultModel : undefined) || localCfg?.defaultModel || "";
    const inheritedEffort = plan.executorEfforts?.[exec] || (plan.defaultExecutor === exec ? plan.defaultReasoningEffort : undefined) || localCfg?.defaultReasoningEffort || "";
    const effortList = getEffortOptions(exec, task.model || inheritedModel);

    tabBody = `
      <form id="editTaskForm" style="display:flex;flex-direction:column;gap:10px;">
        <div class="form-group">
          <label>任务标题</label>
          <input type="text" name="title" value="${escapeHtml(task.title)}" required />
        </div>
        <div class="form-group">
          <label>简要说明</label>
          <input type="text" name="description" value="${escapeHtml(task.description)}" />
        </div>
        <div class="form-group">
          <label>派发给执行器的指令 (Prompt)</label>
          <textarea name="prompt" rows="5" required>${escapeHtml(task.prompt)}</textarea>
        </div>
        <div class="form-group">
          <label>验收标准</label>
          <textarea name="acceptanceCriteria" rows="2">${escapeHtml(task.acceptanceCriteria)}</textarea>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>执行器</label>
            <select name="executor">
              <option value="codex" ${exec === "codex" ? "selected" : ""}>Codex CLI</option>
              <option value="claude" ${exec === "claude" ? "selected" : ""}>Claude Code</option>
            </select>
          </div>
          <div class="form-group">
            <label>沙箱权限</label>
            <select name="sandbox">
              <option value="workspace-write" ${task.sandbox === "workspace-write" ? "selected" : ""}>workspace-write</option>
              <option value="read-only" ${task.sandbox === "read-only" ? "selected" : ""}>read-only</option>
              <option value="danger-full-access" ${task.sandbox === "danger-full-access" ? "selected" : ""}>danger-full-access</option>
            </select>
          </div>
          <div class="form-group">
            <label>覆盖模型（可选）</label>
            <input type="text" name="model" list="taskModelDatalist" placeholder="${escapeHtml(inheritedModel ? `继承: ${inheritedModel}` : "跟随默认")}" value="${escapeHtml(task.model ?? "")}" />
            <datalist id="taskModelDatalist">
              ${modelList.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`).join("")}
            </datalist>
          </div>
          <div class="form-group">
            <label>思考等级（可选）</label>
            <select name="reasoningEffort">
              <option value="" ${!task.reasoningEffort ? "selected" : ""}>${escapeHtml(inheritedEffort ? `继承 (${inheritedEffort})` : "默认")}</option>
              ${effortList
                .map(
                  (ef) => `<option value="${escapeHtml(ef)}" ${task.reasoningEffort === ef ? "selected" : ""}>${escapeHtml(ef)}</option>`
                )
                .join("")}
            </select>
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px;">
          <button type="button" class="btn btn-danger btn-sm" data-action="delete-task">删除该子任务</button>
          <button type="submit" class="btn btn-primary">保存修改</button>
        </div>
      </form>
    `;
  }

  return `
    <div class="detail-pane">
      <div class="detail-header">
        <div class="detail-title-row">
          <h4 class="detail-title">#${task.order} ${escapeHtml(task.title)}</h4>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="exec-tag exec-${exec}">${execName}</span>
            <span class="badge badge-${task.status}">
              ${isRun ? '<span class="dot pulse"></span>' : ""}
              ${isRun ? `${execShort(exec)} 执行中` : STATUS_LABELS[task.status] ?? task.status}
            </span>
          </div>
        </div>
        <div class="detail-actions">
          ${
            !isRun
              ? `<select class="inline-exec-select" id="quickExecSelect" title="快速切换本任务执行器">
                   <option value="codex" ${exec === "codex" ? "selected" : ""}>执行器: Codex</option>
                   <option value="claude" ${exec === "claude" ? "selected" : ""}>执行器: Claude Code</option>
                 </select>`
              : ""
          }
          ${
            isRun
              ? `<button class="btn btn-danger btn-sm" data-stop-task="${escapeHtml(task.id)}">中止 ${execShort(exec)}</button>`
              : `<button class="btn btn-primary btn-sm" data-run-task="${escapeHtml(task.id)}">${task.runCount > 0 ? `重新交给 ${execShort(exec)} 执行` : `交给 ${execShort(exec)} 执行`}</button>`
          }
          ${
            !isRun && hasWorktree && !task.worktreeMerged
              ? `<button class="btn btn-success btn-sm" data-action="merge-worktree">合并 Worktree 到主分支</button>`
              : ""
          }
          ${
            !isRun && task.worktreePath
              ? `<button class="btn btn-sm" data-action="cleanup-worktree">清理 Worktree</button>`
              : ""
          }
          ${
            canSendMessage && (task.status === "awaiting_review" || task.status === "failed")
              ? `<button class="btn btn-success btn-sm" data-action="ask-planner-review">让规划者验收</button>`
              : ""
          }
          ${
            !isRun && task.status !== "done"
              ? `<button class="btn btn-sm" data-set-status="done">标记完成</button>`
              : ""
          }
          ${
            !isRun && task.status !== "pending"
              ? `<button class="btn btn-sm" data-set-status="pending">重置待办</button>`
              : ""
          }
        </div>
      </div>

      <div class="tabs">
        <button class="tab-btn ${activeTab === "logs" ? "active" : ""}" data-tab="logs">实时日志</button>
        <button class="tab-btn ${activeTab === "output" ? "active" : ""}" data-tab="output">输出与变更 (${task.changedFiles.length})</button>
        <button class="tab-btn ${activeTab === "config" ? "active" : ""}" data-tab="config">指令与参数</button>
      </div>

      <div class="detail-body">
        ${tabBody}
      </div>
    </div>
  `;
}

function renderModal(): string {
  if (modalMode === "bind_workdir") {
    const defaultDir = getCurrentBoundWorkdir();
    return `
      <div class="modal-backdrop" data-close-modal="1">
        <div class="modal-card">
          <h3 class="modal-title">绑定本地项目目录</h3>
          <form id="bindWorkdirForm" style="display:flex;flex-direction:column;gap:8px;">
            <div class="form-group">
              <label>项目根目录（绝对路径）</label>
              <input type="text" name="workdir" value="${escapeHtml(defaultDir)}" placeholder="D:\\Projects\\my-app" required />
            </div>
            <div style="font-size:11px;color:var(--text-3);">
              绑定后本侧边栏将独立锁定在该项目视图，不影响其他 Antigravity 窗口。
            </div>
            <div class="modal-actions">
              <button type="button" class="btn" data-action="close-modal">取消</button>
              <button type="submit" class="btn btn-primary">绑定并切换</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  if (modalMode === "new_plan") {
    const defaultDir = getCurrentBoundWorkdir();
    const defExec = snapshot?.activeProject?.defaultExecutor ?? "codex";
    const defSandbox = snapshot?.activeProject?.defaultSandbox ?? "workspace-write";
    return `
      <div class="modal-backdrop" data-close-modal="1">
        <div class="modal-card">
          <h3 class="modal-title">新建编排计划</h3>
          <form id="newPlanForm" style="display:flex;flex-direction:column;gap:8px;">
            <div class="form-group">
              <label>计划标题</label>
              <input type="text" name="title" placeholder="例如：重构用户认证模块" required />
            </div>
            <div class="form-group">
              <label>总体目标</label>
              <textarea name="goal" rows="2" placeholder="描述你想完成的总体目标" required></textarea>
            </div>
            <div class="form-group">
              <label>目标项目目录（绝对路径）</label>
              <input type="text" name="workdir" value="${escapeHtml(defaultDir)}" placeholder="D:\\Projects\\my-app" required />
            </div>
            <div class="form-row">
              <div class="form-group">
                <label>默认执行器</label>
                <select name="defaultExecutor">
                  <option value="codex" ${defExec === "codex" ? "selected" : ""}>Codex CLI</option>
                  <option value="claude" ${defExec === "claude" ? "selected" : ""}>Claude Code</option>
                </select>
              </div>
              <div class="form-group">
                <label>默认沙箱权限</label>
                <select name="defaultSandbox">
                  <option value="workspace-write" ${defSandbox === "workspace-write" ? "selected" : ""}>workspace-write（推荐）</option>
                  <option value="read-only" ${defSandbox === "read-only" ? "selected" : ""}>read-only</option>
                  <option value="danger-full-access" ${defSandbox === "danger-full-access" ? "selected" : ""}>danger-full-access</option>
                </select>
              </div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label>执行模式</label>
                <select name="concurrencyMode">
                  <option value="serial" selected>串行（逐个执行）</option>
                  <option value="parallel">并行（多实例并发）</option>
                </select>
              </div>
              <div class="form-group">
                <label>最大并发实例</label>
                <select name="maxConcurrency">
                  <option value="2">2 实例</option>
                  <option value="3" selected>3 实例</option>
                  <option value="4">4 实例</option>
                  <option value="6">6 实例</option>
                </select>
              </div>
            </div>
            <label class="toggle-label">
              <input type="checkbox" name="useWorktree" />
              <span>启用 Git Worktree 隔离（并发写代码推荐开启）</span>
            </label>
            <div class="modal-actions">
              <button type="button" class="btn" data-action="close-modal">取消</button>
              <button type="submit" class="btn btn-primary">创建计划</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  if (modalMode === "add_task" && snapshot?.activePlan) {
    const defExec = snapshot.activePlan.defaultExecutor ?? "codex";
    const localCfg = getLocalCfg(defExec);
    const modelList = localCfg?.models ?? [];
    const effortList = getEffortOptions(defExec);
    return `
      <div class="modal-backdrop" data-close-modal="1">
        <div class="modal-card">
          <h3 class="modal-title">添加子任务</h3>
          <form id="addTaskForm" style="display:flex;flex-direction:column;gap:8px;">
            <div class="form-group">
              <label>任务标题</label>
              <input type="text" name="title" placeholder="例如：补充单元测试" required />
            </div>
            <div class="form-group">
              <label>简要说明（可选）</label>
              <input type="text" name="description" />
            </div>
            <div class="form-group">
              <label>派发给执行器的指令 (Prompt)</label>
              <textarea name="prompt" rows="4" placeholder="写明需要修改的文件、约束和自测方式" required></textarea>
            </div>
            <div class="form-group">
              <label>验收标准（可选）</label>
              <input type="text" name="acceptanceCriteria" placeholder="例如：npm test 全部通过" />
            </div>
            <div class="form-row">
              <div class="form-group">
                <label>执行器</label>
                <select name="executor">
                  <option value="codex" ${defExec === "codex" ? "selected" : ""}>Codex CLI</option>
                  <option value="claude" ${defExec === "claude" ? "selected" : ""}>Claude Code</option>
                </select>
              </div>
              <div class="form-group">
                <label>沙箱权限</label>
                <select name="sandbox">
                  <option value="workspace-write" ${snapshot.activePlan.defaultSandbox === "workspace-write" ? "selected" : ""}>workspace-write</option>
                  <option value="read-only" ${snapshot.activePlan.defaultSandbox === "read-only" ? "selected" : ""}>read-only</option>
                  <option value="danger-full-access" ${snapshot.activePlan.defaultSandbox === "danger-full-access" ? "selected" : ""}>danger-full-access</option>
                </select>
              </div>
              <div class="form-group">
                <label>覆盖模型（可选）</label>
                <input type="text" name="model" list="addTaskModelList" placeholder="继承计划默认" />
                <datalist id="addTaskModelList">
                  ${modelList.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`).join("")}
                </datalist>
              </div>
              <div class="form-group">
                <label>思考等级（可选）</label>
                <select name="reasoningEffort">
                  <option value="">继承计划默认</option>
                  ${effortList.map((ef) => `<option value="${escapeHtml(ef)}">${escapeHtml(ef)}</option>`).join("")}
                </select>
              </div>
            </div>
            <div class="modal-actions">
              <button type="button" class="btn" data-action="close-modal">取消</button>
              <button type="submit" class="btn btn-primary">添加</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  return "";
}

function renderPlanModelBar(plan: Plan): string {
  const exec = panelModelExec;
  const localCfg = getLocalCfg(exec);
  const currentModel =
    plan.executorModels?.[exec] || (plan.defaultExecutor === exec ? plan.defaultModel : "") || "";
  const currentEffort =
    plan.executorEfforts?.[exec] || (plan.defaultExecutor === exec ? plan.defaultReasoningEffort : "") || "";
  const models = localCfg?.models ?? [];
  const hasCurrentInList = !currentModel || models.some((m) => m.id === currentModel);
  const effortOptions = getEffortOptions(exec, currentModel || localCfg?.defaultModel || undefined);
  const hasEffortInList = !currentEffort || effortOptions.includes(currentEffort);

  return `
    <div class="model-bar">
      <span class="model-bar-label">模型配置</span>
      <div class="seg-group" role="group" aria-label="配置执行器模型">
        <button class="seg-btn ${exec === "codex" ? "active" : ""}" data-model-exec="codex">Codex</button>
        <button class="seg-btn ${exec === "claude" ? "active" : ""}" data-model-exec="claude">Claude</button>
      </div>
      <select class="inline-exec-select" id="planModelSelect" title="选择 ${execLabel(exec)} 模型">
        <option value="" ${!currentModel ? "selected" : ""}>本机默认${localCfg?.defaultModel ? ` (${escapeHtml(localCfg.defaultModel)})` : ""}</option>
        ${!hasCurrentInList ? `<option value="${escapeHtml(currentModel)}" selected>${escapeHtml(currentModel)} (自定义)</option>` : ""}
        ${models
          .map(
            (m) =>
              `<option value="${escapeHtml(m.id)}" ${m.id === currentModel ? "selected" : ""}>${escapeHtml(m.label || m.id)}</option>`
          )
          .join("")}
      </select>
      <select class="inline-exec-select" id="planEffortSelect" title="选择 ${execLabel(exec)} 思考等级">
        <option value="" ${!currentEffort ? "selected" : ""}>思考: 默认${localCfg?.defaultReasoningEffort ? ` (${escapeHtml(localCfg.defaultReasoningEffort)})` : ""}</option>
        ${!hasEffortInList ? `<option value="${escapeHtml(currentEffort)}" selected>思考: ${escapeHtml(currentEffort)}</option>` : ""}
        ${effortOptions
          .map(
            (ef) => `<option value="${escapeHtml(ef)}" ${ef === currentEffort ? "selected" : ""}>思考: ${escapeHtml(ef)}</option>`
          )
          .join("")}
      </select>
    </div>
  `;
}

function render() {
  const root = document.getElementById("root");
  if (!root) return;

  const codex = snapshot?.executors?.codex;
  const claude = snapshot?.executors?.claude;
  const codexOk = Boolean(codex?.available);
  const claudeOk = Boolean(claude?.available);
  const projects = snapshot?.projects ?? [];
  const activeProject = snapshot?.activeProject ?? null;
  const plan = snapshot?.activePlan ?? null;
  const allPlans = snapshot?.plans ?? [];
  const scopedPlans = activeProject
    ? allPlans.filter((p) => p.projectId === activeProject.id)
    : allPlans;
  const selectedTask = getSelectedTask();

  const projectOptions =
    projects.length === 0
      ? `<option value="">未绑定项目</option><option value="__bind_dir__">+ 绑定本地目录...</option>`
      : [
          ...projects.map(
            (proj) =>
              `<option value="${escapeHtml(proj.id)}" ${proj.id === activeProject?.id ? "selected" : ""}>📁 ${escapeHtml(proj.name)}${proj.runningCount > 0 ? ` (${proj.runningCount}运行中)` : ""}</option>`
          ),
          `<option value="__bind_dir__">+ 绑定其他项目目录...</option>`,
        ].join("");

  const planOptions =
    scopedPlans.length === 0
      ? `<option value="">当前项目暂无计划</option>`
      : scopedPlans
          .map(
            (p) =>
              `<option value="${escapeHtml(p.id)}" ${p.id === plan?.id ? "selected" : ""}>${escapeHtml(p.title)} (${p.counts.done}/${p.counts.total})</option>`
          )
          .join("");

  let mainContent = "";
  if (!snapshot) {
    mainContent = `<div class="empty-state"><h3>正在连接编排服务...</h3><p>加载本地任务看板与 Codex / Claude Code 状态</p></div>`;
  } else if (!plan) {
    const boundDir = getCurrentBoundWorkdir();
    const projName =
      activeProject?.name ||
      (boundDir ? boundDir.split(/[\\/]/).filter(Boolean).pop() || boundDir : "");
    if (boundDir) {
      mainContent = `
        <div class="empty-state">
          <div class="empty-project-card">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:center;">
              <h3 style="margin:0;">${escapeHtml(projName)}</h3>
              ${
                activeProject?.isGitRepo
                  ? `<span class="meta-chip">git: ${escapeHtml(activeProject.gitBranch || "repo")}</span>`
                  : `<span class="meta-chip">非 Git 目录</span>`
              }
            </div>
            <div class="empty-project-path" title="${escapeHtml(boundDir)}">${escapeHtml(boundDir)}</div>
            <p style="margin:0;font-size:12px;color:var(--text-2);">
              当前项目还没有编排计划（已独立绑定，不会混用其他项目的历史计划）。
            </p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px;">
              ${
                canSendMessage
                  ? `<button class="btn btn-primary" data-action="prompt-planner-start">让对话中的 Antigravity 调研并拆解</button>`
                  : ""
              }
              <button class="btn ${canSendMessage ? "" : "btn-primary"}" data-action="open-new-plan">+ 手动新建计划</button>
              <button class="btn" data-action="open-workbench">全屏工作台 ↗</button>
            </div>
          </div>
        </div>
      `;
    } else {
      mainContent = `
        <div class="empty-state">
          <div class="empty-project-card">
            <h3 style="margin:0;">ai-workbench</h3>
            <p style="margin:0;font-size:12px;color:var(--text-2);">
              由 Antigravity 负责拆解与验收，支持串行或并行同时启动多个 Codex / Claude Code 实例，并可选 Git Worktree 独立分支隔离。
            </p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px;">
              ${
                canSendMessage
                  ? `<button class="btn btn-primary" data-action="prompt-planner-start">让规划者调研当前项目并拆解</button>`
                  : ""
              }
              <button class="btn" data-action="open-bind-workdir">绑定本地目录</button>
              <button class="btn" data-action="open-new-plan">+ 新建编排计划</button>
            </div>
          </div>
        </div>
      `;
    }
  } else {
    const total = plan.tasks.length;
    const done = plan.tasks.filter((t) => t.status === "done" || t.status === "skipped").length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    const runningTasks = plan.tasks.filter((t) => t.status === "running");
    const runningCount = runningTasks.length;
    const readyTasks = getReadyTasks(plan);
    const nextReady = readyTasks[0] ?? null;
    const isParallel = plan.concurrencyMode === "parallel";
    const maxConc = plan.maxConcurrency || 3;
    const isGitRepo = snapshot.activePlanIsGitRepo !== false;

    mainContent = `
      <div class="plan-banner">
        <div class="plan-header-row">
          <div class="plan-title-wrap">
            <div class="plan-title-line">
              <h3 class="plan-title">${escapeHtml(plan.title)}</h3>
              <span class="badge badge-${plan.status}">${STATUS_LABELS[plan.status] ?? plan.status}</span>
              ${
                runningCount > 0
                  ? `<span class="badge badge-running"><span class="dot pulse"></span>${runningCount} 个实例运行中</span>`
                  : ""
              }
            </div>
            <p class="plan-goal">${escapeHtml(plan.goal)}</p>
          </div>
          <button class="btn btn-sm" data-action="delete-plan" title="删除当前计划">删除计划</button>
        </div>

        <div class="plan-meta-row">
          <span class="meta-chip" title="${escapeHtml(plan.workdir)}">目录: ${escapeHtml(plan.workdir)}</span>
          <span class="meta-chip">默认执行器: ${execLabel(plan.defaultExecutor)}</span>
          <span class="meta-chip">沙箱: ${escapeHtml(plan.defaultSandbox)}</span>
        </div>

        <div class="concurrency-bar">
          <div class="seg-group" role="group" aria-label="并发模式">
            <button class="seg-btn ${!isParallel ? "active" : ""}" data-set-concurrency="serial">串行</button>
            <button class="seg-btn ${isParallel ? "active" : ""}" data-set-concurrency="parallel">并行多实例</button>
          </div>
          ${
            isParallel
              ? `<select class="inline-exec-select" id="maxConcSelect" title="最大并发实例数">
                   <option value="2" ${maxConc === 2 ? "selected" : ""}>上限 2 实例</option>
                   <option value="3" ${maxConc === 3 ? "selected" : ""}>上限 3 实例</option>
                   <option value="4" ${maxConc === 4 ? "selected" : ""}>上限 4 实例</option>
                   <option value="6" ${maxConc === 6 ? "selected" : ""}>上限 6 实例</option>
                 </select>`
              : ""
          }
          <label class="toggle-label" title="${isGitRepo ? "为每个子任务自动创建独立 Git Worktree 分支目录，避免多实例同时写代码冲突" : "当前目录不是 Git 仓库，开启后将自动回退原目录"}">
            <input type="checkbox" id="worktreeToggle" ${plan.useWorktree ? "checked" : ""} />
            <span>Git Worktree 隔离${!isGitRepo ? " (非Git目录)" : ""}</span>
          </label>
        </div>

        ${renderPlanModelBar(plan)}

        <div class="progress-row">
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <span class="progress-label">${done} / ${total} 完成 (${pct}%)</span>
        </div>

        <div class="plan-actions">
          ${
            plan.status === "pending_confirmation"
              ? `<button class="btn btn-primary" data-action="confirm-and-start">确认计划，开始自动推进</button>`
              : ""
          }
          ${
            plan.status === "paused" && canSendMessage
              ? `<button class="btn btn-primary" data-action="resume-plan">恢复自动推进</button>`
              : ""
          }
          ${
            plan.status === "in_progress" || plan.status === "approved"
              ? `<button class="btn" data-action="pause-plan">暂停计划</button>`
              : ""
          }
          ${
            isParallel && readyTasks.length > 0 && runningCount < maxConc
              ? `<button class="btn btn-primary" data-action="run-all-ready">并行启动就绪任务 (${Math.min(readyTasks.length, maxConc - runningCount)})</button>`
              : !isParallel && runningCount === 0 && nextReady
                ? `<button class="btn" data-run-task="${escapeHtml(nextReady.id)}">手动执行下一步 (#${nextReady.order} · ${execShort(nextReady.executor)})</button>`
                : ""
          }
          ${
            runningCount > 0
              ? `<button class="btn btn-danger" data-action="stop-all">全部中止 (${runningCount})</button>`
              : ""
          }
          <button class="btn" data-action="open-add-task">+ 添加子任务</button>
        </div>
      </div>

      <div class="workspace">
        <div class="task-list-pane">
          <div class="pane-subheader">
            <span>子任务流水线 (${total})</span>
            <span>${isParallel ? `并行上限 ${maxConc}` : "串行模式"}${plan.useWorktree ? " · Worktree" : ""}</span>
          </div>
          <div class="task-list">
            ${renderTaskList(plan, selectedTask)}
          </div>
        </div>
        ${renderDetailPane(plan, selectedTask)}
      </div>
    `;
  }

  root.innerHTML = `
    <div class="topbar">
      <div class="topbar-left">
        <span class="brand-badge">AW</span>
        <select class="project-select" id="projectSelect" aria-label="选择项目" title="切换当前面板绑定的项目（不影响其他窗口）">${projectOptions}</select>
        <span class="topbar-sep">/</span>
        <select class="plan-select" id="planSelect" aria-label="选择计划">${planOptions}</select>
        <button class="btn btn-icon" data-action="open-new-plan" title="新建计划">+</button>
      </div>
      <div class="topbar-right">
        <button class="btn btn-primary btn-sm" data-action="open-workbench" title="在浏览器中打开全屏 AI Workbench 多实例分屏监控台">
          全屏工作台 ↗
        </button>
        <button class="codex-pill" data-action="test-executors" title="Codex: ${escapeHtml(codex?.path || codex?.error || "未检测到")}">
          <span class="dot ${codexOk ? "ok" : "err"}"></span>
          <span>Codex ${codexOk ? escapeHtml(shortVersion(codex?.version, "")) : "✗"}</span>
        </button>
        <button class="codex-pill" data-action="test-executors" title="Claude Code: ${escapeHtml(claude?.path || claude?.error || "未检测到")}">
          <span class="dot ${claudeOk ? "ok" : "err"}"></span>
          <span>Claude ${claudeOk ? escapeHtml(shortVersion(claude?.version, "")) : "✗"}</span>
        </button>
        <button class="btn btn-icon" data-action="refresh" title="刷新状态">↻</button>
      </div>
    </div>
    ${
      toast
        ? `<div class="toast ${toast.kind}"><span>${escapeHtml(toast.text)}</span><button class="btn btn-sm" data-action="dismiss-toast">关闭</button></div>`
        : ""
    }
    ${mainContent}
    ${renderModal()}
  `;

  bindEvents();

  const logBox = document.getElementById("logBox");
  if (logBox) {
    logBox.scrollTop = logBox.scrollHeight;
  }
}

function bindEvents() {
  const root = document.getElementById("root");
  if (!root) return;

  const projectSelect = document.getElementById("projectSelect") as HTMLSelectElement | null;
  if (projectSelect) {
    projectSelect.onchange = async () => {
      const val = projectSelect.value;
      if (val === "__bind_dir__") {
        modalMode = "bind_workdir";
        render();
        return;
      }
      if (!val) return;
      panelProjectId = val;
      panelPlanId = null;
      selectedTaskId = null;
      selectedTaskFullLogs = null;
      const res = await callTool("app_select_project", { projectId: val });
      applySnapshot(res.structuredContent);
    };
  }

  const planSelect = document.getElementById("planSelect") as HTMLSelectElement | null;
  if (planSelect) {
    planSelect.onchange = async () => {
      if (!planSelect.value) return;
      panelPlanId = planSelect.value;
      selectedTaskId = null;
      selectedTaskFullLogs = null;
      const res = await callTool("app_select_plan", {
        planId: planSelect.value,
        projectId: panelProjectId ?? undefined,
      });
      applySnapshot(res.structuredContent);
    };
  }

  const maxConcSelect = document.getElementById("maxConcSelect") as HTMLSelectElement | null;
  if (maxConcSelect && snapshot?.activePlan) {
    maxConcSelect.onchange = async () => {
      const val = Number(maxConcSelect.value) || 3;
      const res = await callTool("app_update_plan_config", {
        planId: snapshot!.activePlan!.id,
        maxConcurrency: val,
      });
      applySnapshot(res.structuredContent);
      setToast("info", `已设置最大并发数为 ${val} 个实例`);
    };
  }

  const worktreeToggle = document.getElementById("worktreeToggle") as HTMLInputElement | null;
  if (worktreeToggle && snapshot?.activePlan) {
    worktreeToggle.onchange = async () => {
      const checked = worktreeToggle.checked;
      const res = await callTool("app_update_plan_config", {
        planId: snapshot!.activePlan!.id,
        useWorktree: checked,
      });
      applySnapshot(res.structuredContent);
      setToast("info", checked ? "已开启 Git Worktree 独立分支隔离" : "已关闭 Git Worktree 隔离");
    };
  }

  root.querySelectorAll<HTMLButtonElement>("[data-model-exec]").forEach((btn) => {
    btn.onclick = () => {
      const nextExec = btn.dataset.modelExec as ExecutorType;
      if (nextExec === "codex" || nextExec === "claude") {
        panelModelExec = nextExec;
        render();
      }
    };
  });

  const planModelSelect = document.getElementById("planModelSelect") as HTMLSelectElement | null;
  if (planModelSelect && snapshot?.activePlan) {
    planModelSelect.onchange = async () => {
      const val = planModelSelect.value.trim();
      const exec = panelModelExec;
      const res = await callTool("app_update_plan_config", {
        planId: snapshot!.activePlan!.id,
        executorModels: { [exec]: val || null },
      });
      applySnapshot(res.structuredContent);
      setToast("info", val ? `已将 ${execLabel(exec)} 模型设为 ${val}` : `已恢复 ${execLabel(exec)} 本机默认模型`);
    };
  }

  const planEffortSelect = document.getElementById("planEffortSelect") as HTMLSelectElement | null;
  if (planEffortSelect && snapshot?.activePlan) {
    planEffortSelect.onchange = async () => {
      const val = planEffortSelect.value.trim();
      const exec = panelModelExec;
      const res = await callTool("app_update_plan_config", {
        planId: snapshot!.activePlan!.id,
        executorEfforts: { [exec]: val || null },
      });
      applySnapshot(res.structuredContent);
      setToast("info", val ? `已将 ${execLabel(exec)} 思考等级设为 ${val}` : `已恢复 ${execLabel(exec)} 默认思考等级`);
    };
  }

  root.querySelectorAll<HTMLButtonElement>("[data-set-concurrency]").forEach((btn) => {
    btn.onclick = async () => {
      const mode = btn.dataset.setConcurrency as ConcurrencyMode;
      const plan = snapshot?.activePlan;
      if (!plan || plan.concurrencyMode === mode) return;
      const patch: Record<string, unknown> = {
        planId: plan.id,
        concurrencyMode: mode,
      };
      if (mode === "parallel" && snapshot?.activePlanIsGitRepo && !plan.useWorktree) {
        patch.useWorktree = true;
      }
      const res = await callTool("app_update_plan_config", patch);
      applySnapshot(res.structuredContent);
      setToast(
        "info",
        mode === "parallel"
          ? patch.useWorktree
            ? "已切换为并行多实例模式（并自动开启 Git Worktree 隔离）"
            : "已切换为并行多实例模式"
          : "已切换为串行模式"
      );
    };
  });

  const quickExecSelect = document.getElementById("quickExecSelect") as HTMLSelectElement | null;
  if (quickExecSelect) {
    quickExecSelect.onchange = async () => {
      const sel = getSelectedTask();
      if (!sel) return;
      const nextExec = quickExecSelect.value as ExecutorType;
      const res = await callTool("app_edit_task", {
        planId: snapshot?.activePlanId ?? undefined,
        taskId: sel.id,
        executor: nextExec,
      });
      applySnapshot(res.structuredContent);
      setToast("info", `已将任务「${sel.title}」的执行器切换为 ${execLabel(nextExec)}`);
    };
  }

  const resumeInput = document.getElementById("resumeInput") as HTMLInputElement | null;
  if (resumeInput) {
    resumeInput.oninput = () => {
      resumeDraft = resumeInput.value;
    };
  }

  root.querySelectorAll<HTMLElement>("[data-select-task]").forEach((el) => {
    el.onclick = async (ev) => {
      if ((ev.target as HTMLElement).closest("button")) return;
      const id = el.dataset.selectTask || null;
      if (id && id !== selectedTaskId) {
        selectedTaskId = id;
        selectedTaskFullLogs = null;
        render();
        await pollState(true, true);
      }
    };
  });

  root.querySelectorAll<HTMLButtonElement>("[data-run-task]").forEach((btn) => {
    btn.onclick = async (ev) => {
      ev.stopPropagation();
      const id = btn.dataset.runTask;
      const task = snapshot?.activePlan?.tasks.find((t) => t.id === id);
      if (task) await handleRunTask(task);
    };
  });

  root.querySelectorAll<HTMLButtonElement>("[data-stop-task]").forEach((btn) => {
    btn.onclick = async (ev) => {
      ev.stopPropagation();
      const id = btn.dataset.stopTask;
      const task = snapshot?.activePlan?.tasks.find((t) => t.id === id);
      if (task) await handleStopTask(task);
    };
  });

  root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
    btn.onclick = () => {
      activeTab = (btn.dataset.tab as "logs" | "output" | "config") || "logs";
      render();
    };
  });

  root.querySelectorAll<HTMLButtonElement>("[data-set-status]").forEach((btn) => {
    btn.onclick = async () => {
      const sel = getSelectedTask();
      const nextStatus = btn.dataset.setStatus;
      if (!sel || !nextStatus) return;
      const res = await callTool("app_edit_task", {
        planId: snapshot?.activePlanId ?? undefined,
        taskId: sel.id,
        status: nextStatus,
      });
      applySnapshot(res.structuredContent);
    };
  });

  root.querySelectorAll<HTMLButtonElement>("[data-open-file]").forEach((btn) => {
    btn.onclick = async () => {
      const f = btn.dataset.openFile;
      const sel = getSelectedTask();
      const wd = sel?.effectiveCwd || sel?.worktreePath || snapshot?.activePlan?.workdir;
      if (f && wd) await openFileInPane(wd, f);
    };
  });

  root.querySelectorAll<HTMLElement>("[data-close-modal]").forEach((el) => {
    el.onclick = (ev) => {
      if (ev.target === el) {
        modalMode = "none";
        render();
      }
    };
  });

  root.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((btn) => {
    btn.onclick = async () => {
      const action = btn.dataset.action;
      const plan = snapshot?.activePlan;
      const sel = getSelectedTask();

      if (action === "dismiss-toast") {
        toast = null;
        render();
      } else if (action === "open-workbench") {
        const url = buildWorkbenchUrl();
        try {
          await app.openLink({ url });
        } catch {
          setToast("info", `请在浏览器打开：${url}`);
        }
      } else if (action === "refresh") {
        await pollState(true, true);
        setToast("info", "已刷新最新状态");
      } else if (action === "test-executors") {
        const res = await callTool("app_test_codex", {
          workdir: getCurrentBoundWorkdir() || undefined,
        });
        const sc = res.structuredContent as { executors?: ExecutorsInfo; localConfigs?: LocalConfigsSnapshot } | undefined;
        if (sc?.executors && snapshot) {
          snapshot.executors = sc.executors;
          if (sc.localConfigs) snapshot.localConfigs = sc.localConfigs;
          render();
          const c1 = sc.executors.codex.available ? `Codex ${shortVersion(sc.executors.codex.version, "OK")}` : "Codex 不可用";
          const c2 = sc.executors.claude.available ? `Claude ${shortVersion(sc.executors.claude.version, "OK")}` : "Claude 不可用";
          setToast(
            sc.executors.codex.available || sc.executors.claude.available ? "success" : "error",
            `${c1} | ${c2}（已同步本机模型配置）`
          );
        }
      } else if (action === "open-bind-workdir") {
        modalMode = "bind_workdir";
        render();
      } else if (action === "open-new-plan") {
        modalMode = "new_plan";
        render();
      } else if (action === "open-add-task") {
        modalMode = "add_task";
        render();
      } else if (action === "close-modal") {
        modalMode = "none";
        render();
      } else if (action === "delete-plan" && plan) {
        const res = await callTool("app_delete_plan", { planId: plan.id });
        panelPlanId = null;
        selectedTaskId = null;
        selectedTaskFullLogs = null;
        applySnapshot(res.structuredContent);
        setToast("info", `已删除计划「${plan.title}」`);
      } else if (action === "confirm-and-start" && plan) {
        const res = await callTool("app_approve_plan", { planId: plan.id, status: "approved" });
        applySnapshot(res.structuredContent);
        if (canSendMessage) {
          const modeHint =
            plan.concurrencyMode === "parallel"
              ? `（当前为并行模式，上限 ${plan.maxConcurrency} 实例${plan.useWorktree ? "，已开启 Git Worktree 隔离" : ""}，可使用 dispatch_batch 并发调度无依赖任务）`
              : "（当前为串行模式）";
          await sendToPlanner(
            `我已在编排面板中确认了计划「${plan.title}」(planId: ${plan.id}, workdir: ${plan.workdir})${modeHint}。请开始将子任务派发给各自指定的本地执行器（Codex / Claude Code）执行，并在完成后验收、必要时合并 Worktree，然后推进剩余任务。`
          );
        } else {
          setToast("success", "计划已确认。请点击运行按钮或回到对话继续。");
        }
      } else if (action === "pause-plan" && plan) {
        const res = await callTool("app_approve_plan", { planId: plan.id, status: "paused" });
        applySnapshot(res.structuredContent);
        setToast("info", "计划已暂停");
      } else if (action === "resume-plan" && plan) {
        const res = await callTool("app_approve_plan", { planId: plan.id, status: "in_progress" });
        applySnapshot(res.structuredContent);
        if (canSendMessage) {
          await sendToPlanner(`请恢复执行计划「${plan.title}」(planId: ${plan.id}) 的剩余待办子任务。`);
        }
      } else if (action === "run-all-ready" && plan) {
        const res = await callTool("app_run_all_ready", { planId: plan.id });
        const text = (res.content?.[0] as { text?: string } | undefined)?.text || "";
        applySnapshot(res.structuredContent);
        setToast(res.isError ? "error" : "info", text || "已批量启动就绪任务");
      } else if (action === "stop-all" && plan) {
        const res = await callTool("app_stop_all", { planId: plan.id });
        applySnapshot(res.structuredContent);
        setToast("info", "已中止当前计划下所有运行中的实例");
      } else if (action === "merge-worktree" && plan && sel) {
        const res = await callTool("app_merge_worktree", {
          planId: plan.id,
          taskId: sel.id,
          cleanupAfterMerge: true,
        });
        const text = (res.content?.[0] as { text?: string } | undefined)?.text || "";
        applySnapshot(res.structuredContent);
        setToast(res.isError ? "error" : "success", text || "合并完成");
      } else if (action === "cleanup-worktree" && plan && sel) {
        const res = await callTool("app_cleanup_worktree", {
          planId: plan.id,
          taskId: sel.id,
          deleteBranch: Boolean(sel.worktreeMerged),
        });
        const text = (res.content?.[0] as { text?: string } | undefined)?.text || "";
        applySnapshot(res.structuredContent);
        setToast(res.isError ? "error" : "info", text || "已清理 Worktree");
      } else if (action === "ask-planner-review" && plan && sel) {
        await sendToPlanner(
          `子任务「${sel.title}」(planId: ${plan.id}, taskId: ${sel.id}, 执行器: ${execLabel(sel.executor)}, 当前状态: ${sel.status}${sel.worktreeBranch ? `, Worktree分支: ${sel.worktreeBranch}` : ""}) 已运行完毕，请调用 get_task_result 检查结果与代码改动、完成验收${sel.worktreeBranch && !sel.worktreeMerged ? "并决定是否合并 Worktree 分支" : ""}，然后推进下一步。`
        );
      } else if (action === "prompt-planner-start") {
        const boundDir = getCurrentBoundWorkdir();
        const dirHint = boundDir ? `当前目标项目目录是 ${boundDir}，` : "";
        await sendToPlanner(
          `请启用 ai-workbench 编排工作流：${dirHint}先快速调研项目结构并向我确认需求、偏好的执行器（Codex / Claude Code）和是否并行，然后调用 create_plan 与 open_board（显式传入 workdir）帮我拆解任务并写入可视化面板。`
        );
      } else if (action === "resume-task" && sel) {
        const follow = resumeDraft.trim();
        if (!follow) {
          setToast("error", "请先输入要追加的续跑指令");
          return;
        }
        await handleRunTask(sel, { resumeSession: true, followUpPrompt: follow });
      } else if (action === "delete-task" && plan && sel) {
        const res = await callTool("app_delete_task", { planId: plan.id, taskId: sel.id });
        selectedTaskId = null;
        selectedTaskFullLogs = null;
        applySnapshot(res.structuredContent);
        setToast("info", `已删除子任务「${sel.title}」`);
      }
    };
  });

  const bindWorkdirForm = document.getElementById("bindWorkdirForm") as HTMLFormElement | null;
  if (bindWorkdirForm) {
    bindWorkdirForm.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(bindWorkdirForm);
      const wd = String(fd.get("workdir") || "").trim();
      if (!wd) return;
      const res = await callTool("app_bind_workdir", { workdir: wd });
      if (res.isError) {
        const msg = (res.content?.[0] as { text?: string } | undefined)?.text || "绑定失败";
        setToast("error", msg);
        return;
      }
      modalMode = "none";
      selectedTaskId = null;
      selectedTaskFullLogs = null;
      applySnapshot(res.structuredContent);
      setToast("success", `已绑定到项目目录：${wd}`);
    };
  }

  const editForm = document.getElementById("editTaskForm") as HTMLFormElement | null;
  if (editForm) {
    editForm.onsubmit = async (ev) => {
      ev.preventDefault();
      const sel = getSelectedTask();
      if (!sel) return;
      const fd = new FormData(editForm);
      const res = await callTool("app_edit_task", {
        planId: snapshot?.activePlanId ?? undefined,
        taskId: sel.id,
        title: String(fd.get("title") || ""),
        description: String(fd.get("description") || ""),
        prompt: String(fd.get("prompt") || ""),
        acceptanceCriteria: String(fd.get("acceptanceCriteria") || ""),
        executor: String(fd.get("executor") || "codex"),
        sandbox: String(fd.get("sandbox") || "workspace-write"),
        model: String(fd.get("model") || ""),
        reasoningEffort: String(fd.get("reasoningEffort") || ""),
      });
      applySnapshot(res.structuredContent);
      setToast("success", "已保存任务配置");
    };
  }

  const newPlanForm = document.getElementById("newPlanForm") as HTMLFormElement | null;
  if (newPlanForm) {
    newPlanForm.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(newPlanForm);
      const res = await callTool("app_create_plan", {
        title: String(fd.get("title") || ""),
        goal: String(fd.get("goal") || ""),
        workdir: String(fd.get("workdir") || ""),
        defaultExecutor: String(fd.get("defaultExecutor") || "codex"),
        defaultSandbox: String(fd.get("defaultSandbox") || "workspace-write"),
        concurrencyMode: String(fd.get("concurrencyMode") || "serial"),
        maxConcurrency: Number(fd.get("maxConcurrency") || 3),
        useWorktree: fd.get("useWorktree") === "on",
      });
      modalMode = "none";
      selectedTaskId = null;
      applySnapshot(res.structuredContent);
      setToast("success", "已创建新计划");
    };
  }

  const addTaskForm = document.getElementById("addTaskForm") as HTMLFormElement | null;
  if (addTaskForm && snapshot?.activePlan) {
    addTaskForm.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(addTaskForm);
      const res = await callTool("app_add_task", {
        planId: snapshot!.activePlan!.id,
        title: String(fd.get("title") || ""),
        description: String(fd.get("description") || ""),
        prompt: String(fd.get("prompt") || ""),
        acceptanceCriteria: String(fd.get("acceptanceCriteria") || ""),
        executor: String(fd.get("executor") || snapshot!.activePlan!.defaultExecutor || "codex"),
        sandbox: String(fd.get("sandbox") || "workspace-write"),
        model: String(fd.get("model") || "") || undefined,
        reasoningEffort: String(fd.get("reasoningEffort") || "") || undefined,
      });
      const sc = res.structuredContent as { createdTaskId?: string; board?: BoardSnapshot } | undefined;
      modalMode = "none";
      if (sc?.createdTaskId) selectedTaskId = sc.createdTaskId;
      applySnapshot(sc?.board ?? sc);
      setToast("success", "已添加子任务");
    };
  }
}

async function boot() {
  // Register handlers BEFORE connect() so no host notification is missed.
  app.ontoolinput = () => {
    render();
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

  render();
  await app.connect();

  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  const caps = app.getHostCapabilities();
  canSendMessage = Boolean(caps?.message);

  if (!snapshot) {
    await pollState(true, true);
  } else {
    render();
  }
}

void boot();
