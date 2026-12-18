import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileDiff,
  GitBranch,
  GitMerge,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  Play,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  formatClock,
  formatDuration,
  formatTokens,
  type ExecutorType,
  type LocalConfigsSnapshot,
  type LogEntry,
  type SandboxMode,
  type TaskDiffResult,
  type TaskItem,
} from "../api";
import { DeliverablesView } from "./DeliverablesView";
import { DiffViewer } from "./DiffViewer";
import { ModelEffortPicker } from "./ModelEffortPicker";

const STATUS_TEXT: Record<string, string> = {
  pending: "待执行",
  running: "执行中",
  awaiting_review: "待验收",
  done: "已完成",
  failed: "失败",
  skipped: "已跳过",
};

type LogFilterKey = "all" | "assistant" | "command" | "file" | "error";

const LOG_FILTERS: Array<{ key: LogFilterKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "assistant", label: "回复" },
  { key: "command", label: "命令" },
  { key: "file", label: "文件" },
  { key: "error", label: "错误" },
];

const LONG_LINE_THRESHOLD = 12;
const LONG_CHAR_THRESHOLD = 720;

interface Props {
  task: TaskItem;
  breadcrumb?: string;
  isGitRepo?: boolean;
  pinned: boolean;
  focused: boolean;
  liveLogs: LogEntry[];
  localConfigs?: LocalConfigsSnapshot;
  planExecutorModels?: Partial<Record<ExecutorType, string>>;
  planExecutorEfforts?: Partial<Record<ExecutorType, string>>;
  onTogglePin: () => void;
  onToggleFocus: () => void;
  onRequestDeleteTask: (task: TaskItem) => void;
  onRefreshState: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

export const InstanceTile: React.FC<Props> = ({
  task,
  breadcrumb,
  isGitRepo = false,
  pinned,
  focused,
  liveLogs,
  localConfigs,
  planExecutorModels,
  planExecutorEfforts,
  onTogglePin,
  onToggleFocus,
  onRequestDeleteTask,
  onRefreshState,
  onToast,
}) => {
  const showGitDiff = Boolean(isGitRepo || task.worktreeBranch);
  const hasDeliverables = Boolean(
    task.lastMessage?.trim() || (task.artifacts && task.artifacts.length > 0)
  );
  const [tab, setTab] = useState<"deliverables" | "logs" | "diff" | "config">(() =>
    task.status === "running" ? "logs" : hasDeliverables ? "deliverables" : "deliverables"
  );
  const prevStatusRef = useRef(task.status);
  const [autoScroll, setAutoScroll] = useState(true);
  const [logFilter, setLogFilter] = useState<LogFilterKey>("all");
  const [logQuery, setLogQuery] = useState("");
  const [expandedLogs, setExpandedLogs] = useState<Record<number, boolean>>({});
  const [copiedLogs, setCopiedLogs] = useState(false);

  const [diff, setDiff] = useState<TaskDiffResult | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [resumeText, setResumeText] = useState("");
  const [busy, setBusy] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());

  // Editable config state
  const [editTitle, setEditTitle] = useState(task.title);
  const [editRole, setEditRole] = useState(task.role || "");
  const [editDesc, setEditDesc] = useState(task.description);
  const [editPrompt, setEditPrompt] = useState(task.prompt);
  const [editCriteria, setEditCriteria] = useState(task.acceptanceCriteria);
  const [editInjectUpstream, setEditInjectUpstream] = useState(
    task.injectUpstreamContext !== false
  );
  const [editExec, setEditExec] = useState<ExecutorType>(task.executor);
  const [editSandbox, setEditSandbox] = useState<SandboxMode>(task.sandbox);
  const [editModel, setEditModel] = useState(task.model || "");
  const [editEffort, setEditEffort] = useState(task.reasoningEffort || "");

  const logsEndRef = useRef<HTMLDivElement | null>(null);

  const isRunning = task.status === "running";
  const execName = task.executor === "claude" ? "Claude" : "Codex";
  const activeLocalCfg = localConfigs ? localConfigs[task.executor] : undefined;
  const editLocalCfg = localConfigs ? localConfigs[editExec] : undefined;

  const effectiveModelDisplay =
    task.runtimeInfo?.model ||
    task.model ||
    planExecutorModels?.[task.executor] ||
    activeLocalCfg?.defaultModel ||
    "";
  const effectiveEffortDisplay =
    task.runtimeInfo?.reasoningEffort ||
    task.reasoningEffort ||
    planExecutorEfforts?.[task.executor] ||
    activeLocalCfg?.defaultReasoningEffort ||
    "";

  const canResume = Boolean(
    task.sessionId && (!task.sessionExecutor || task.sessionExecutor === task.executor)
  );
  const logsToRender = liveLogs.length >= task.logs.length ? liveLogs : task.logs;

  const logCounts = useMemo(() => {
    const counts: Record<LogFilterKey, number> = {
      all: logsToRender.length,
      assistant: 0,
      command: 0,
      file: 0,
      error: 0,
    };
    for (const entry of logsToRender) {
      if (entry.level === "assistant") counts.assistant++;
      else if (entry.level === "command") counts.command++;
      else if (entry.level === "file") counts.file++;
      else if (entry.level === "error" || entry.level === "stderr") counts.error++;
    }
    return counts;
  }, [logsToRender]);

  const filteredLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    return logsToRender
      .map((entry, idx) => ({ entry, idx }))
      .filter(({ entry }) => {
        if (logFilter === "assistant" && entry.level !== "assistant") return false;
        if (logFilter === "command" && entry.level !== "command") return false;
        if (logFilter === "file" && entry.level !== "file") return false;
        if (logFilter === "error" && entry.level !== "error" && entry.level !== "stderr") return false;
        if (q && !entry.text.toLowerCase().includes(q)) return false;
        return true;
      });
  }, [logsToRender, logFilter, logQuery]);

  useEffect(() => {
    setEditTitle(task.title);
    setEditRole(task.role || "");
    setEditDesc(task.description);
    setEditPrompt(task.prompt);
    setEditCriteria(task.acceptanceCriteria);
    setEditInjectUpstream(task.injectUpstreamContext !== false);
    setEditExec(task.executor);
    setEditSandbox(task.sandbox);
    setEditModel(task.model || "");
    setEditEffort(task.reasoningEffort || "");
  }, [task.id, task.title, task.role, task.description, task.prompt, task.acceptanceCriteria, task.injectUpstreamContext, task.executor, task.sandbox, task.model, task.reasoningEffort]);

  // Auto-switch to deliverables when task finishes running
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = task.status;
    if (prev === "running" && (task.status === "awaiting_review" || task.status === "done")) {
      setTab("deliverables");
    } else if (prev !== "running" && task.status === "running") {
      setTab("logs");
    }
  }, [task.status]);

  // Fallback away from diff tab if space is not a git repo
  useEffect(() => {
    if (tab === "diff" && !showGitDiff) {
      setTab("deliverables");
    }
  }, [tab, showGitDiff]);

  useEffect(() => {
    if (!isRunning) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isRunning]);

  useEffect(() => {
    if (tab === "logs" && autoScroll && !logQuery.trim()) {
      logsEndRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [filteredLogs.length, tab, autoScroll, logQuery]);

  const loadDiff = async () => {
    setDiffLoading(true);
    try {
      const res = await api.getTaskDiff(task.id);
      setDiff(res);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDiffLoading(false);
    }
  };

  useEffect(() => {
    if (tab === "diff") {
      void loadDiff();
    }
  }, [tab, task.status, task.id]);

  const elapsedMs =
    isRunning && task.startedAt ? Math.max(0, nowTick - Date.parse(task.startedAt)) : task.durationMs;

  const handleRun = async (opts?: { resumeSession?: boolean; followUpPrompt?: string }) => {
    setBusy(true);
    try {
      await api.runTask(task.id, opts);
      if (opts?.resumeSession) setResumeText("");
      setTab("logs");
      onRefreshState();
      onToast("info", `已派发「${task.title}」给 ${execName}`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      await api.stopTask(task.id);
      onRefreshState();
      onToast("info", `已中止「${task.title}」`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleMerge = async () => {
    setBusy(true);
    try {
      const res = await api.mergeWorktree(task.id, true);
      onRefreshState();
      onToast("success", res.message);
      if (tab === "diff") void loadDiff();
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleMarkDone = async () => {
    try {
      await api.updateTask(task.id, { status: task.status === "done" ? "pending" : "done" });
      onRefreshState();
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleQuickExecSwitch = async (nextExec: ExecutorType) => {
    try {
      await api.updateTask(task.id, { executor: nextExec });
      onRefreshState();
      onToast("info", `已将「${task.title}」切换为 ${nextExec === "claude" ? "Claude Code" : "Codex"}`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.updateTask(task.id, {
        title: editTitle,
        role: editRole,
        description: editDesc,
        prompt: editPrompt,
        acceptanceCriteria: editCriteria,
        injectUpstreamContext: editInjectUpstream,
        executor: editExec,
        sandbox: editSandbox,
        model: editModel,
        reasoningEffort: editEffort,
      });
      onRefreshState();
      onToast("success", "已保存任务配置");
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyLogs = async () => {
    if (filteredLogs.length === 0) return;
    const text = filteredLogs
      .map(({ entry }) => `[${formatClock(entry.ts)}] [${entry.level}] ${entry.text}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLogs(true);
      onToast("success", `已复制 ${filteredLogs.length} 条日志`);
      window.setTimeout(() => setCopiedLogs(false), 1600);
    } catch {
      onToast("error", "复制日志失败");
    }
  };

  const metaItems = useMemo(() => {
    const parts: Array<{ key: string; label: React.ReactNode; title?: string }> = [];
    if (effectiveModelDisplay || effectiveEffortDisplay) {
      const mText = `${effectiveModelDisplay || "默认"}${effectiveEffortDisplay ? ` · ${effectiveEffortDisplay}` : ""}`;
      parts.push({
        key: "model",
        label: mText,
        title: `模型: ${effectiveModelDisplay || "默认"} · 思考等级: ${effectiveEffortDisplay || "默认"}${
          task.runtimeInfo?.mcpServers
            ? `\nMCP (${task.runtimeInfo.mcpServers.length}): ${task.runtimeInfo.mcpServers.map((m) => m.name).join(", ")}`
            : ""
        }${task.runtimeInfo?.skillsCount !== undefined ? `\nSkills: ${task.runtimeInfo.skillsCount}` : ""}`,
      });
    }
    if (task.worktreeBranch) {
      parts.push({
        key: "wt",
        label: (
          <>
            <GitBranch size={10} />
            {task.worktreeMerged ? "已合并" : task.worktreeBranch.split("/").pop()}
          </>
        ),
        title: task.worktreePath || task.worktreeBranch,
      });
    }
    if (elapsedMs !== undefined) {
      parts.push({ key: "dur", label: formatDuration(elapsedMs), title: "运行耗时" });
    }
    if (task.usage) {
      parts.push({
        key: "usage",
        label: `${formatTokens(task.usage.inputTokens + task.usage.outputTokens)}${
          task.usage.costUsd !== undefined ? ` · $${task.usage.costUsd.toFixed(3)}` : ""
        }`,
        title: `输入 ${formatTokens(task.usage.inputTokens)} / 输出 ${formatTokens(task.usage.outputTokens)}`,
      });
    }
    return parts;
  }, [effectiveModelDisplay, effectiveEffortDisplay, task.runtimeInfo, task.worktreeBranch, task.worktreeMerged, task.worktreePath, elapsedMs, task.usage]);

  return (
    <div className={`tile ${isRunning ? "is-running" : ""}`}>
      <div className="tile-header">
        <div className="tile-header-row">
          <div className="tile-title-wrap">
            <span className="rail-task-num">{task.order}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="tile-title-line">
                <div className="tile-title" title={task.title}>
                  {task.title}
                </div>
                {task.role && (
                  <span className="role-chip" title={`扮演角色：${task.role}`}>
                    {task.role}
                  </span>
                )}
              </div>
              {breadcrumb && (
                <div className="tile-crumb" title={breadcrumb}>
                  {breadcrumb}
                </div>
              )}
            </div>
          </div>

          <div className="tile-header-actions">
            {!isRunning ? (
              <select
                className="inline-select"
                value={task.executor}
                onChange={(e) => void handleQuickExecSwitch(e.target.value as ExecutorType)}
                title="切换执行器"
              >
                <option value="codex">Codex</option>
                <option value="claude">Claude</option>
              </select>
            ) : (
              <span className={`exec-badge exec-${task.executor}`}>{execName}</span>
            )}

            <span className={`status-badge status-${task.status}`}>
              {isRunning && <span className="dot dot-pulse" />}
              {STATUS_TEXT[task.status] ?? task.status}
            </span>

            <button
              type="button"
              className={`btn btn-ghost btn-icon-sm ${focused ? "is-active" : ""}`}
              onClick={onToggleFocus}
              title={focused ? "退出最大化聚焦 (Esc)" : "最大化聚焦此窗格"}
              aria-label={focused ? "退出最大化聚焦" : "最大化聚焦"}
            >
              {focused ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>

            <button
              type="button"
              className={`btn btn-ghost btn-icon-sm ${pinned ? "is-active" : ""}`}
              onClick={onTogglePin}
              title={pinned ? "取消钉选" : "钉选到监控墙"}
              aria-label={pinned ? "取消钉选" : "钉选到监控墙"}
            >
              {pinned ? <PinOff size={13} /> : <Pin size={13} />}
            </button>
          </div>
        </div>

        <div className="tile-tabs-row">
          <div className="tile-tabs">
            <button
              type="button"
              className={`tile-tab ${tab === "deliverables" ? "active" : ""}`}
              onClick={() => setTab("deliverables")}
            >
              <Sparkles size={12} />
              <span>成果</span>
              {(task.artifacts?.length ?? 0) > 0 && (
                <span className="tile-tab-count">{task.artifacts?.length}</span>
              )}
            </button>
            <button
              type="button"
              className={`tile-tab ${tab === "logs" ? "active" : ""}`}
              onClick={() => setTab("logs")}
            >
              <Terminal size={12} />
              <span>过程日志</span>
              {logsToRender.length > 0 && <span className="tile-tab-count">{logsToRender.length}</span>}
            </button>
            {showGitDiff && (
              <button
                type="button"
                className={`tile-tab ${tab === "diff" ? "active" : ""}`}
                onClick={() => setTab("diff")}
              >
                <FileDiff size={12} />
                <span>Git Diff</span>
                {task.changedFiles.length > 0 && <span className="tile-tab-count">{task.changedFiles.length}</span>}
              </button>
            )}
            <button
              type="button"
              className={`tile-tab ${tab === "config" ? "active" : ""}`}
              onClick={() => setTab("config")}
            >
              <SlidersHorizontal size={12} />
              <span>配置</span>
            </button>
          </div>

          {metaItems.length > 0 && (
            <div className="tile-meta-strip">
              {metaItems.map((m, i) => (
                <React.Fragment key={m.key}>
                  {i > 0 && <span className="tile-meta-sep">·</span>}
                  <span className="tile-meta-item" title={m.title}>
                    {m.label}
                  </span>
                </React.Fragment>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="tile-body">
        {tab === "deliverables" && (
          <DeliverablesView task={task} onRefreshState={onRefreshState} onToast={onToast} />
        )}

        {tab === "logs" && (
          <>
            {task.errorMessage && <div className="log-banner log-banner-error">{task.errorMessage}</div>}
            {task.reviewNotes && (
              <div className="log-banner log-banner-info">
                <strong>验收备注：</strong>
                {task.reviewNotes}
              </div>
            )}

            <div className="log-toolbar">
              <div className="log-filters">
                {LOG_FILTERS.map((f) => {
                  const count = logCounts[f.key];
                  return (
                    <button
                      key={f.key}
                      type="button"
                      className={`filter-pill ${logFilter === f.key ? "active" : ""}`}
                      onClick={() => setLogFilter(f.key)}
                    >
                      <span>{f.label}</span>
                      {count > 0 && <span className="filter-pill-count">{count}</span>}
                    </button>
                  );
                })}
              </div>

              <div className="log-tools-right">
                <div className="log-search-wrap">
                  <Search size={11} className="log-search-icon" />
                  <input
                    type="text"
                    className="log-search-input"
                    value={logQuery}
                    onChange={(e) => setLogQuery(e.target.value)}
                    placeholder="筛选日志..."
                  />
                  {logQuery && (
                    <button
                      type="button"
                      className="log-search-clear"
                      onClick={() => setLogQuery("")}
                      aria-label="清除搜索"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  className="btn btn-ghost btn-icon-sm"
                  onClick={() => void handleCopyLogs()}
                  disabled={filteredLogs.length === 0}
                  title="复制当前视图日志"
                >
                  {copiedLogs ? <Check size={12} style={{ color: "var(--success-fg)" }} /> : <Copy size={12} />}
                </button>

                <label
                  className="toggle-check"
                  style={{ fontSize: 11, color: "var(--text-3)" }}
                  title={task.sessionId ? `Session: ${task.sessionId}` : `沙箱: ${task.sandbox}`}
                >
                  <input
                    type="checkbox"
                    checked={autoScroll}
                    onChange={(e) => setAutoScroll(e.target.checked)}
                  />
                  <span>滚底</span>
                </label>
              </div>
            </div>

            <div className="tile-logs">
              {logsToRender.length === 0 ? (
                <div style={{ color: "var(--text-3)", padding: "24px 6px", fontSize: 12, textAlign: "center" }}>
                  等待执行。点击下方按钮派发给 {execName}，实时事件将在此流式显示。
                </div>
              ) : filteredLogs.length === 0 ? (
                <div style={{ color: "var(--text-3)", padding: "24px 6px", fontSize: 12, textAlign: "center" }}>
                  没有匹配当前筛选条件的日志记录。
                </div>
              ) : (
                filteredLogs.map(({ entry, idx }) => {
                  const lines = entry.text.split("\n");
                  const isLong = lines.length > LONG_LINE_THRESHOLD || entry.text.length > LONG_CHAR_THRESHOLD;
                  const isExpanded = Boolean(expandedLogs[idx]);
                  const displayText =
                    isLong && !isExpanded
                      ? `${lines.slice(0, 8).join("\n").slice(0, 480)}…`
                      : entry.text;

                  return (
                    <div key={idx} className={`log-row log-row-${entry.level}`}>
                      <span className="log-time">{formatClock(entry.ts)}</span>
                      <div className="log-row-body">
                        <div>{displayText}</div>
                        {isLong && (
                          <button
                            type="button"
                            className="log-collapse-btn"
                            onClick={() =>
                              setExpandedLogs((prev) => ({ ...prev, [idx]: !prev[idx] }))
                            }
                          >
                            {isExpanded ? (
                              <>
                                <ChevronUp size={11} /> 收起
                              </>
                            ) : (
                              <>
                                <ChevronDown size={11} /> 展开全部（{lines.length} 行）
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={logsEndRef} />
            </div>
          </>
        )}

        {tab === "diff" && (
          <DiffViewer diff={diff} loading={diffLoading} onRefresh={() => void loadDiff()} onToast={onToast} />
        )}

        {tab === "config" && (
          <form onSubmit={handleSaveConfig} style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            <div className="form-grid-2">
              <div className="form-field">
                <label>任务标题</label>
                <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
              </div>
              <div className="form-field">
                <label>专家角色标签（可选）</label>
                <input
                  type="text"
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value)}
                  placeholder="例如：行业研究员 / 魔鬼代言人 / 分镜师"
                />
              </div>
            </div>
            <div className="form-field">
              <label>说明</label>
              <input type="text" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
            </div>
            <div className="form-field">
              <label>执行指令 (Prompt)</label>
              <textarea rows={5} value={editPrompt} onChange={(e) => setEditPrompt(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>验收标准</label>
              <input type="text" value={editCriteria} onChange={(e) => setEditCriteria(e.target.value)} />
            </div>
            {task.dependsOn.length > 0 && (
              <label className="toggle-check">
                <input
                  type="checkbox"
                  checked={editInjectUpstream}
                  onChange={(e) => setEditInjectUpstream(e.target.checked)}
                />
                <span>自动注入上游依赖任务的答复与产出文件摘要（Pipeline 接力）</span>
              </label>
            )}
            <div className="form-grid-2">
              <div className="form-field">
                <label>执行器</label>
                <select
                  value={editExec}
                  onChange={(e) => {
                    const next = e.target.value as ExecutorType;
                    setEditExec(next);
                    if (next !== editExec) {
                      setEditModel("");
                      setEditEffort("");
                    }
                  }}
                >
                  <option value="codex">Codex CLI</option>
                  <option value="claude">Claude Code</option>
                </select>
              </div>
              <div className="form-field">
                <label>沙箱权限</label>
                <select value={editSandbox} onChange={(e) => setEditSandbox(e.target.value as SandboxMode)}>
                  <option value="workspace-write">workspace-write</option>
                  <option value="read-only">read-only</option>
                  <option value="danger-full-access">danger-full-access</option>
                </select>
              </div>
            </div>
            <ModelEffortPicker
              executor={editExec}
              localConfig={editLocalCfg}
              model={editModel}
              effort={editEffort}
              inheritedModel={planExecutorModels?.[editExec]}
              inheritedEffort={planExecutorEfforts?.[editExec]}
              onModelChange={setEditModel}
              onEffortChange={setEditEffort}
              modelLabel="模型覆盖（读自本地配置）"
              effortLabel="思考等级覆盖"
            />
            {editLocalCfg && (
              <div style={{ fontSize: 11, color: "var(--text-3)", lineHeight: 1.5 }}>
                将自动加载本地 {editExec === "claude" ? "Claude Code" : "Codex"} 配置：
                MCP {editLocalCfg.mcpServers.filter((m) => m.enabled).length} 个 · Skills{" "}
                {editLocalCfg.skills.length} 个
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => onRequestDeleteTask(task)}
              >
                <Trash2 size={12} /> 删除任务
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                保存配置
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="tile-footer">
        {isRunning ? (
          <>
            <span style={{ fontSize: 11.5, color: "var(--info-fg)", flex: 1 }}>
              {execName} 正在运行 ({formatDuration(elapsedMs)})…
            </span>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleStop()} disabled={busy}>
              <Square size={12} /> 中止实例
            </button>
          </>
        ) : (
          <>
            {canResume ? (
              <form
                style={{ display: "flex", gap: 5, flex: 1, minWidth: 0 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!resumeText.trim()) return;
                  void handleRun({ resumeSession: true, followUpPrompt: resumeText.trim() });
                }}
              >
                <input
                  type="text"
                  value={resumeText}
                  onChange={(e) => setResumeText(e.target.value)}
                  placeholder={`继续向 ${execName} 追问、补充要求或迭代成果...`}
                  style={{ flex: 1, minWidth: 0, height: 27 }}
                />
                <button className="btn btn-primary btn-sm" type="submit" disabled={busy || !resumeText.trim()}>
                  <Send size={12} /> 追问
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleRun()}
                disabled={busy}
                style={{ flex: 1 }}
              >
                <Play size={12} /> {task.runCount > 0 ? `重新交给 ${execName} 执行` : `交给 ${execName} 执行`}
              </button>
            )}

            {task.worktreeBranch && !task.worktreeMerged && (
              <button
                type="button"
                className="btn btn-success btn-sm"
                onClick={() => void handleMerge()}
                disabled={busy}
                title="提交 Worktree 改动并合并到主分支"
              >
                <GitMerge size={12} /> 合并
              </button>
            )}

            <button
              type="button"
              className={`btn btn-sm ${task.status === "done" ? "" : "btn-success"}`}
              onClick={() => void handleMarkDone()}
              title={task.status === "done" ? "重置为待办" : "标记已完成"}
            >
              <CheckCircle2 size={12} /> {task.status === "done" ? "重开" : "完成"}
            </button>
          </>
        )}
      </div>
    </div>
  );
};
