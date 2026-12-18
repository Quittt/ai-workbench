import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCheck2,
  FileDiff,
  GitBranch,
  GitMerge,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  Play,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  formatClock,
  formatTokens,
  type ExecutorType,
  type LocalConfigsSnapshot,
  type LogEntry,
  type SandboxMode,
  type SpaceKind,
  type TaskDiffResult,
  type TaskItem,
} from "../api";
import type { ConfirmDialogState } from "./ConfirmDialog";
import { DeliverablesView } from "./DeliverablesView";
import { DiffViewer } from "./DiffViewer";
import { ModelEffortPicker } from "./ModelEffortPicker";
import { ElapsedTimer } from "./ui/ElapsedTimer";
import { Popover } from "./ui/Popover";

export type SequencedLogEntry = LogEntry & { _seq?: number };

export interface InstanceTileProps {
  task: TaskItem;
  allTasks: TaskItem[];
  index: number;
  spaceKind?: SpaceKind;
  isGitRepo?: boolean;
  planDefaultModel?: string;
  planDefaultEffort?: string;
  planExecutorModels?: Partial<Record<ExecutorType, string>>;
  planExecutorEfforts?: Partial<Record<ExecutorType, string>>;
  localConfig: LocalConfigsSnapshot | null;
  liveLogs: SequencedLogEntry[];
  isPinned: boolean;
  isFocused: boolean;
  showProjectBadge?: boolean;
  projectLabel?: string;
  onTogglePin: () => void;
  onToggleFocus: () => void;
  onOpenEditor?: (task: TaskItem) => void;
  onRequestConfirm?: (dialog: ConfirmDialogState) => void;
  onRefresh: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

type TileTabKey = "deliverables" | "logs" | "diff" | "config";
type LogFilterKey = "all" | "assistant" | "command" | "file" | "error";

const STATUS_TEXT: Record<string, string> = {
  pending: "待执行",
  running: "执行中",
  awaiting_review: "待验收",
  done: "已完成",
  failed: "失败",
  skipped: "已跳过",
};

const LOG_FILTERS: Array<{ key: LogFilterKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "assistant", label: "回复" },
  { key: "command", label: "命令" },
  { key: "file", label: "文件" },
  { key: "error", label: "错误" },
];

const LONG_LINE_THRESHOLD = 12;
const LONG_CHAR_THRESHOLD = 720;
const STICKY_BOTTOM_THRESHOLD_PX = 36;

export const InstanceTile: React.FC<InstanceTileProps> = ({
  task,
  allTasks,
  index,
  spaceKind,
  isGitRepo = false,
  planDefaultModel,
  planDefaultEffort,
  planExecutorModels,
  planExecutorEfforts,
  localConfig,
  liveLogs,
  isPinned,
  isFocused,
  showProjectBadge = false,
  projectLabel,
  onTogglePin,
  onToggleFocus,
  onOpenEditor,
  onRequestConfirm,
  onRefresh,
  onToast,
}) => {
  const formIdPrefix = useId();
  const tabsIdPrefix = useId();

  const showGitDiff = Boolean(isGitRepo || task.worktreeBranch);
  const hasDeliverables = Boolean(
    task.lastMessage?.trim() || (task.artifacts && task.artifacts.length > 0)
  );

  const [tab, setTab] = useState<TileTabKey>(() => {
    if (task.status === "running") return "logs";
    if (spaceKind === "dev" && showGitDiff && task.changedFiles.length > 0 && !hasDeliverables) {
      return "diff";
    }
    return "deliverables";
  });
  const tabRef = useRef<TileTabKey>(tab);
  tabRef.current = tab;

  const prevStatusRef = useRef(task.status);
  const prevTaskIdRef = useRef(task.id);

  // Smart sticky-bottom log scrolling state (scrollTop only, zero scrollIntoView)
  const logScrollRef = useRef<HTMLDivElement | null>(null);
  const [stickyBottom, setStickyBottom] = useState(true);
  const stickyBottomRef = useRef(true);
  stickyBottomRef.current = stickyBottom;
  const [unreadLogsCount, setUnreadLogsCount] = useState(0);
  const lastSeenLogKeyRef = useRef<string | number | null>(null);

  const [logFilter, setLogFilter] = useState<LogFilterKey>("all");
  const [logQuery, setLogQuery] = useState("");
  const [expandedLogs, setExpandedLogs] = useState<Record<string, boolean>>({});
  const [copiedLogs, setCopiedLogs] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  // Non-interruptive completion indicator
  const [readyNotice, setReadyNotice] = useState<"deliverables" | "diff" | null>(null);

  const [diff, setDiff] = useState<TaskDiffResult | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [resumeText, setResumeText] = useState("");
  const [busy, setBusy] = useState(false);
  const resumeInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Editable config state + dirty guard
  const [editTitle, setEditTitle] = useState(task.title);
  const [editRole, setEditRole] = useState(task.role || "");
  const [editDesc, setEditDesc] = useState(task.description);
  const [editPrompt, setEditPrompt] = useState(task.prompt);
  const [editCriteria, setEditCriteria] = useState(task.acceptanceCriteria);
  const [editInjectUpstream, setEditInjectUpstream] = useState(task.injectUpstreamContext !== false);
  const [editExec, setEditExec] = useState<ExecutorType>(task.executor);
  const [editSandbox, setEditSandbox] = useState<SandboxMode>(task.sandbox);
  const [editModel, setEditModel] = useState(task.model || "");
  const [editEffort, setEditEffort] = useState(task.reasoningEffort || "");

  const isConfigDirty = useMemo(() => {
    return (
      editTitle !== task.title ||
      editRole !== (task.role || "") ||
      editDesc !== task.description ||
      editPrompt !== task.prompt ||
      editCriteria !== task.acceptanceCriteria ||
      editInjectUpstream !== (task.injectUpstreamContext !== false) ||
      editExec !== task.executor ||
      editSandbox !== task.sandbox ||
      editModel !== (task.model || "") ||
      editEffort !== (task.reasoningEffort || "")
    );
  }, [
    editTitle,
    editRole,
    editDesc,
    editPrompt,
    editCriteria,
    editInjectUpstream,
    editExec,
    editSandbox,
    editModel,
    editEffort,
    task,
  ]);
  const isConfigDirtyRef = useRef(isConfigDirty);
  isConfigDirtyRef.current = isConfigDirty;

  const isRunning = task.status === "running";
  const execName = task.executor === "claude" ? "Claude" : "Codex";
  const activeLocalCfg = localConfig ? localConfig[task.executor] : undefined;
  const editLocalCfg = localConfig ? localConfig[editExec] : undefined;

  const inheritedModel =
    planExecutorModels?.[task.executor] || planDefaultModel || undefined;
  const inheritedEffort =
    planExecutorEfforts?.[task.executor] || planDefaultEffort || undefined;

  const effectiveModelDisplay =
    task.runtimeInfo?.model ||
    task.model ||
    inheritedModel ||
    activeLocalCfg?.defaultModel ||
    "";
  const effectiveEffortDisplay =
    task.runtimeInfo?.reasoningEffort ||
    task.reasoningEffort ||
    inheritedEffort ||
    activeLocalCfg?.defaultReasoningEffort ||
    "";

  const canResume = Boolean(
    task.sessionId && (!task.sessionExecutor || task.sessionExecutor === task.executor)
  );

  // Upstream dependency resolution for step link badge (← 01, 02)
  const upstreamSteps = useMemo(() => {
    if (!task.dependsOn || task.dependsOn.length === 0) return [];
    const byId = new Map(allTasks.map((t) => [t.id, t]));
    return task.dependsOn
      .map((id) => byId.get(id))
      .filter((t): t is TaskItem => Boolean(t));
  }, [task.dependsOn, allTasks]);

  const logsToRender: SequencedLogEntry[] = useMemo(() => {
    const raw: SequencedLogEntry[] = liveLogs.length >= task.logs.length ? liveLogs : task.logs;
    return raw;
  }, [liveLogs, task.logs]);

  const sequencedLogs = useMemo(() => {
    return logsToRender.map((entry, idx) => ({
      entry,
      stableKey: entry._seq !== undefined ? `seq-${entry._seq}` : `ts-${entry.ts}-${idx}`,
    }));
  }, [logsToRender]);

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
    return sequencedLogs.filter(({ entry }) => {
      if (logFilter === "assistant" && entry.level !== "assistant") return false;
      if (logFilter === "command" && entry.level !== "command") return false;
      if (logFilter === "file" && entry.level !== "file") return false;
      if (logFilter === "error" && entry.level !== "error" && entry.level !== "stderr") return false;
      if (q && !entry.text.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [sequencedLogs, logFilter, logQuery]);

  const lastFilteredKey =
    filteredLogs.length > 0 ? filteredLogs[filteredLogs.length - 1].stableKey : null;

  // Sync editable config fields ONLY on task switch or when form is clean
  const resetConfigForm = useCallback(() => {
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
  }, [task]);

  useEffect(() => {
    const taskChanged = prevTaskIdRef.current !== task.id;
    prevTaskIdRef.current = task.id;
    if (taskChanged || !isConfigDirtyRef.current) {
      resetConfigForm();
    }
    if (taskChanged) {
      setReadyNotice(null);
      setStickyBottom(true);
      setUnreadLogsCount(0);
      lastSeenLogKeyRef.current = null;
    }
  }, [task.id, resetConfigForm]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Non-interruptive tab transition on task status change
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = task.status;

    if (prev === "running" && (task.status === "awaiting_review" || task.status === "done")) {
      const preferredTarget: "deliverables" | "diff" =
        spaceKind === "dev" && showGitDiff && task.changedFiles.length > 0 && !hasDeliverables
          ? "diff"
          : "deliverables";

      // Only auto-switch when user is passively tailing logs; otherwise surface non-interruptive indicator
      if (tabRef.current === "logs" && stickyBottomRef.current) {
        setTab(preferredTarget);
        setReadyNotice(null);
      } else if (tabRef.current !== preferredTarget) {
        setReadyNotice(preferredTarget);
      }
    } else if (prev !== "running" && task.status === "running") {
      setReadyNotice(null);
      if (tabRef.current !== "config" || !isConfigDirtyRef.current) {
        setTab("logs");
      }
    }
  }, [task.status, task.changedFiles.length, spaceKind, showGitDiff, hasDeliverables]);

  useEffect(() => {
    if (tab === "diff" && !showGitDiff) {
      setTab("deliverables");
    }
  }, [tab, showGitDiff]);

  // Clear readyNotice once user visits target tab
  useEffect(() => {
    if (readyNotice && tab === readyNotice) {
      setReadyNotice(null);
    }
  }, [tab, readyNotice]);

  // Smart container-only auto-scroll (never calls scrollIntoView!)
  useEffect(() => {
    if (tab !== "logs") return;
    if (lastFilteredKey === null) return;
    if (lastSeenLogKeyRef.current === lastFilteredKey) return;

    const prevKey = lastSeenLogKeyRef.current;
    lastSeenLogKeyRef.current = lastFilteredKey;

    if (stickyBottomRef.current && !logQuery.trim()) {
      const el = logScrollRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
      setUnreadLogsCount(0);
    } else if (prevKey !== null) {
      setUnreadLogsCount((c) => c + 1);
    }
  }, [lastFilteredKey, tab, logQuery]);

  // Snap to bottom when re-entering logs tab while stickyBottom is true
  useEffect(() => {
    if (tab === "logs" && stickyBottom && !logQuery.trim()) {
      const el = logScrollRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
      setUnreadLogsCount(0);
    }
  }, [tab, stickyBottom, logQuery]);

  const handleLogScroll = () => {
    const el = logScrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distance <= STICKY_BOTTOM_THRESHOLD_PX;
    if (atBottom !== stickyBottomRef.current) {
      setStickyBottom(atBottom);
      if (atBottom) setUnreadLogsCount(0);
    }
  };

  const jumpToBottom = () => {
    const el = logScrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
    setStickyBottom(true);
    setUnreadLogsCount(0);
  };

  const loadDiff = useCallback(async () => {
    setDiffLoading(true);
    try {
      const res = await api.getTaskDiff(task.id);
      setDiff(res);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDiffLoading(false);
    }
  }, [task.id, onToast]);

  useEffect(() => {
    if (tab === "diff") {
      void loadDiff();
    }
  }, [tab, task.status, task.id, loadDiff]);

  // Auto-grow resume textarea (1 to 3 lines)
  const adjustResumeHeight = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${Math.min(76, Math.max(28, el.scrollHeight))}px`;
  };

  const handleRun = async (opts?: { resumeSession?: boolean; followUpPrompt?: string }) => {
    setBusy(true);
    try {
      await api.runTask(task.id, opts);
      if (opts?.resumeSession) {
        setResumeText("");
        if (resumeInputRef.current) resumeInputRef.current.style.height = "28px";
      }
      setStickyBottom(true);
      setTab("logs");
      onRefresh();
      onToast("info", `已派发「${task.title}」给 ${execName}`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const executeStop = async () => {
    setBusy(true);
    try {
      await api.stopTask(task.id);
      onRefresh();
      onToast("info", `已中止「${task.title}」`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStopClick = () => {
    if (onRequestConfirm) {
      onRequestConfirm({
        title: `中止实例「${task.title}」`,
        description: `确定立即终止正在运行的 ${execName} 实例吗？已产生的部分输出会保留。`,
        confirmText: "确认中止",
        danger: true,
        onConfirm: executeStop,
      });
    } else {
      void executeStop();
    }
  };

  const executeMerge = async () => {
    setBusy(true);
    try {
      const res = await api.mergeWorktree(task.id, true);
      onRefresh();
      onToast("success", res.message);
      if (tab === "diff") void loadDiff();
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleMergeClick = () => {
    if (onRequestConfirm) {
      onRequestConfirm({
        title: "合并 Worktree 到主分支",
        description: "将提交当前 Worktree 改动并合并回主分支，合并完成后自动清理该临时工作树。",
        detail: (
          <>
            <div>任务：{task.title}</div>
            {task.worktreeBranch && <div>分支：{task.worktreeBranch}</div>}
            <div>变更文件：{task.changedFiles.length} 个</div>
          </>
        ),
        confirmText: "确认合并",
        onConfirm: executeMerge,
      });
    } else {
      void executeMerge();
    }
  };

  const executeCleanupWorktree = async () => {
    setBusy(true);
    try {
      const res = await api.cleanupWorktree(task.id, Boolean(task.worktreeMerged));
      onRefresh();
      onToast("info", res.message);
      if (tab === "diff") void loadDiff();
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCleanupWorktreeClick = () => {
    if (onRequestConfirm) {
      onRequestConfirm({
        title: "清理隔离 Worktree",
        description: task.worktreeMerged
          ? "该分支已合并，确认移除临时 Worktree 目录并删除分支吗？"
          : "该分支尚未合并！清理将移除临时 Worktree 目录，未提交改动可能丢失。",
        detail: task.worktreePath ? <div>路径：{task.worktreePath}</div> : undefined,
        confirmText: "确认清理",
        danger: !task.worktreeMerged,
        onConfirm: executeCleanupWorktree,
      });
    } else {
      void executeCleanupWorktree();
    }
  };

  const handleMarkDone = async () => {
    if (busy) return;
    setBusy(true);
    const nextStatus = task.status === "done" ? "pending" : "done";
    try {
      await api.updateTask(task.id, { status: nextStatus });
      onRefresh();
      onToast("success", nextStatus === "done" ? `已标记「${task.title}」完成` : `已重开「${task.title}」`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQuickExecSwitch = async (nextExec: ExecutorType) => {
    if (busy || nextExec === task.executor) return;
    setBusy(true);
    try {
      await api.updateTask(task.id, { executor: nextExec });
      onRefresh();
      const sessionHint =
        task.sessionId && task.sessionExecutor !== nextExec
          ? "（原会话暂不续跑，切回后可恢复）"
          : "";
      onToast(
        "info",
        `已将「${task.title}」切换为 ${nextExec === "claude" ? "Claude Code" : "Codex"}${sessionHint}`
      );
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.updateTask(task.id, {
        title: editTitle.trim(),
        role: editRole.trim(),
        description: editDesc.trim(),
        prompt: editPrompt,
        acceptanceCriteria: editCriteria.trim(),
        injectUpstreamContext: editInjectUpstream,
        executor: editExec,
        sandbox: editSandbox,
        model: editModel.trim(),
        reasoningEffort: editEffort.trim(),
      });
      onRefresh();
      onToast("success", "已保存任务配置");
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTaskClick = () => {
    const doDelete = async () => {
      await api.deleteTask(task.id);
      onRefresh();
      onToast("info", `已删除任务「${task.title}」`);
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title: `删除任务「${task.title}」`,
        description: "确定从当前工作流中删除该任务吗？历史日志将一并移除。",
        confirmText: "确认删除",
        danger: true,
        onConfirm: doDelete,
      });
    } else {
      void doDelete();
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
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedLogs(false), 1600);
    } catch {
      onToast("error", "复制日志失败");
    }
  };

  const submitResume = () => {
    const trimmed = resumeText.trim();
    if (!trimmed || busy) return;
    void handleRun({ resumeSession: true, followUpPrompt: trimmed });
  };

  const visibleTabs = useMemo<
    Array<{ key: TileTabKey; label: string; count?: number; hasDot?: boolean; icon: React.ReactNode }>
  >(() => {
    const list: Array<{
      key: TileTabKey;
      label: string;
      count?: number;
      hasDot?: boolean;
      icon: React.ReactNode;
    }> = [
      {
        key: "deliverables",
        label: "成果",
        count: task.artifacts?.length || undefined,
        hasDot: readyNotice === "deliverables",
        icon: <FileCheck2 size={13} strokeWidth={1.6} aria-hidden="true" />,
      },
      {
        key: "logs",
        label: "日志",
        count: logsToRender.length || undefined,
        icon: <Terminal size={13} strokeWidth={1.6} aria-hidden="true" />,
      },
    ];
    if (showGitDiff) {
      list.push({
        key: "diff",
        label: "Diff",
        count: task.changedFiles.length || undefined,
        hasDot: readyNotice === "diff",
        icon: <FileDiff size={13} strokeWidth={1.6} aria-hidden="true" />,
      });
    }
    list.push({
      key: "config",
      label: isConfigDirty ? "配置*" : "配置",
      icon: <SlidersHorizontal size={13} strokeWidth={1.6} aria-hidden="true" />,
    });
    return list;
  }, [task.artifacts?.length, task.changedFiles.length, logsToRender.length, showGitDiff, readyNotice, isConfigDirty]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const curIdx = visibleTabs.findIndex((t) => t.key === tab);
    if (curIdx === -1) return;
    const nextIdx =
      e.key === "ArrowRight"
        ? (curIdx + 1) % visibleTabs.length
        : (curIdx - 1 + visibleTabs.length) % visibleTabs.length;
    setTab(visibleTabs[nextIdx].key);
  };

  const stepBadge = String(task.order || index + 1).padStart(2, "0");

  return (
    <article className={`tile ${isRunning ? "is-running" : ""}`} aria-label={`任务 ${stepBadge} ${task.title}`}>
      <header className="tile-header">
        <div className="tile-header-row">
          <div className="tile-title-wrap">
            <span className="step-index">{stepBadge}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="tile-title-line">
                <span className="tile-title" title={task.title}>
                  {task.title}
                </span>
                {task.role && (
                  <span className="role-chip" title={`扮演角色：${task.role}`}>
                    {task.role}
                  </span>
                )}
                {upstreamSteps.length > 0 && (
                  <span
                    className={`dep-link ${
                      upstreamSteps.every((u) => u.status === "done" || u.status === "skipped")
                        ? "is-ready"
                        : ""
                    }`}
                    title={`前置依赖：${upstreamSteps.map((u) => `#${u.order} ${u.title}`).join("、")}`}
                  >
                    ← {upstreamSteps.map((u) => String(u.order).padStart(2, "0")).join(",")}
                  </span>
                )}
              </div>
              {showProjectBadge && projectLabel && (
                <div className="tile-crumb" title={projectLabel}>
                  {projectLabel}
                </div>
              )}
            </div>
          </div>

          <div className="tile-header-actions">
            {!isRunning ? (
              <select
                className="wb-select inline-select"
                value={task.executor}
                disabled={busy}
                onChange={(e) => void handleQuickExecSwitch(e.target.value as ExecutorType)}
                aria-label={`切换任务 ${task.title} 的执行器`}
                title="切换执行器"
              >
                <option value="codex">Codex</option>
                <option value="claude">Claude</option>
              </select>
            ) : (
              <span className={`exec-indicator exec-${task.executor}`}>
                <span className={`dot dot-${task.executor}`} aria-hidden="true" />
                {execName}
              </span>
            )}

            <span className={`status-badge status-${task.status}`}>
              <span
                className={`dot ${
                  isRunning
                    ? "dot-pulse"
                    : task.status === "done"
                      ? "dot-ok"
                      : task.status === "failed"
                        ? "dot-err"
                        : task.status === "awaiting_review"
                          ? "dot-warn"
                          : "dot-muted"
                }`}
                aria-hidden="true"
              />
              {STATUS_TEXT[task.status] ?? task.status}
            </span>

            <button
              type="button"
              className={`btn btn-ghost btn-icon-sm ${isFocused ? "is-active" : ""}`}
              onClick={onToggleFocus}
              aria-pressed={isFocused}
              title={isFocused ? "退出最大化聚焦 (Esc)" : "最大化聚焦此窗格"}
              aria-label={isFocused ? "退出最大化聚焦" : "最大化聚焦"}
            >
              {isFocused ? (
                <Minimize2 size={14} strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <Maximize2 size={14} strokeWidth={1.6} aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              className={`btn btn-ghost btn-icon-sm ${isPinned ? "is-active" : ""}`}
              onClick={onTogglePin}
              aria-pressed={isPinned}
              title={isPinned ? "取消钉选" : "钉选到监控墙"}
              aria-label={isPinned ? "取消钉选" : "钉选到监控墙"}
            >
              {isPinned ? (
                <PinOff size={14} strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <Pin size={14} strokeWidth={1.6} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <div className="tile-tabs-row">
          <div
            className="tile-tabs"
            role="tablist"
            aria-label="任务视图切换"
            onKeyDown={handleTabKeyDown}
          >
            {visibleTabs.map((t) => (
              <button
                key={t.key}
                id={`${tabsIdPrefix}-tab-${t.key}`}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                aria-controls={`${tabsIdPrefix}-panel-${t.key}`}
                className={`tile-tab ${tab === t.key ? "active" : ""}`}
                onClick={() => setTab(t.key)}
              >
                {t.icon}
                <span>{t.label}</span>
                {t.count !== undefined && <span className="tile-tab-count">{t.count}</span>}
                {t.hasDot && <span className="tile-tab-dot" aria-label="有新成果就绪" />}
              </button>
            ))}
          </div>

          <div className="tile-meta-strip">
            {(effectiveModelDisplay || effectiveEffortDisplay) && (
              <span
                className="tile-meta-item"
                title={`模型: ${effectiveModelDisplay || "默认"} · 思考等级: ${effectiveEffortDisplay || "默认"}${
                  task.runtimeInfo?.mcpServers
                    ? `\nMCP (${task.runtimeInfo.mcpServers.length}): ${task.runtimeInfo.mcpServers.map((m) => m.name).join(", ")}`
                    : ""
                }${task.runtimeInfo?.skillsCount !== undefined ? `\nSkills: ${task.runtimeInfo.skillsCount}` : ""}`}
              >
                {effectiveModelDisplay || "默认"}
                {effectiveEffortDisplay ? ` · ${effectiveEffortDisplay}` : ""}
              </span>
            )}
            {task.worktreeBranch && (
              <>
                <span className="tile-meta-sep" aria-hidden="true">·</span>
                <span className="tile-meta-item" title={task.worktreePath || task.worktreeBranch}>
                  <GitBranch size={11} strokeWidth={1.6} aria-hidden="true" />
                  {task.worktreeMerged ? "已合并" : task.worktreeBranch.split("/").pop()}
                </span>
              </>
            )}
            {(isRunning || task.durationMs !== undefined) && (
              <>
                <span className="tile-meta-sep" aria-hidden="true">·</span>
                <ElapsedTimer
                  className="tile-meta-item"
                  startedAt={task.startedAt}
                  running={isRunning}
                  fallbackDurationMs={task.durationMs}
                  title="运行耗时"
                />
              </>
            )}
            {task.usage && (
              <>
                <span className="tile-meta-sep" aria-hidden="true">·</span>
                <span
                  className="tile-meta-item"
                  title={`输入 ${formatTokens(task.usage.inputTokens)} / 输出 ${formatTokens(task.usage.outputTokens)}`}
                >
                  {formatTokens(task.usage.inputTokens + task.usage.outputTokens)}
                  {task.usage.costUsd !== undefined ? ` · $${task.usage.costUsd.toFixed(3)}` : ""}
                </span>
              </>
            )}
          </div>
        </div>
      </header>

      <div className="tile-body is-pane-managed">
        {readyNotice && tab !== readyNotice && (
          <div className="deliverable-ready-bar" role="status" style={{ margin: "8px 12px 0" }}>
            <span>{readyNotice === "diff" ? "代码变更已生成，可切换查看 Diff" : "任务已完成，成果报告已就绪"}</span>
            <div style={{ display: "inline-flex", gap: 4 }}>
              <button
                type="button"
                className="btn btn-xs btn-success"
                onClick={() => {
                  setTab(readyNotice);
                  setReadyNotice(null);
                }}
              >
                立即查看
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon-sm"
                onClick={() => setReadyNotice(null)}
                aria-label="关闭提示"
              >
                <X size={12} strokeWidth={1.6} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {tab === "deliverables" && (
          <div
            id={`${tabsIdPrefix}-panel-deliverables`}
            role="tabpanel"
            aria-labelledby={`${tabsIdPrefix}-tab-deliverables`}
            style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
          >
            <DeliverablesView
              task={task}
              spaceKind={spaceKind}
              mode="tile"
              onRefresh={onRefresh}
              onToast={onToast}
              onJumpToLogs={() => setTab("logs")}
            />
          </div>
        )}

        {tab === "logs" && (
          <div
            id={`${tabsIdPrefix}-panel-logs`}
            role="tabpanel"
            aria-labelledby={`${tabsIdPrefix}-tab-logs`}
            className="log-pane"
          >
            <div className="log-toolbar">
              <div className="log-filters" role="group" aria-label="日志级别筛选">
                {LOG_FILTERS.map((f) => {
                  const count = logCounts[f.key];
                  return (
                    <button
                      key={f.key}
                      type="button"
                      className={`filter-pill ${logFilter === f.key ? "active" : ""}`}
                      aria-pressed={logFilter === f.key}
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
                  <Search size={12} strokeWidth={1.6} className="log-search-icon" aria-hidden="true" />
                  <input
                    type="text"
                    className="wb-input log-search-input"
                    value={logQuery}
                    onChange={(e) => setLogQuery(e.target.value)}
                    placeholder="筛选日志…"
                    aria-label="搜索当前任务日志"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {logQuery && (
                    <button
                      type="button"
                      className="log-search-clear"
                      onClick={() => setLogQuery("")}
                      aria-label="清除日志搜索"
                    >
                      <X size={12} strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  className="btn btn-ghost btn-icon-sm"
                  onClick={() => void handleCopyLogs()}
                  disabled={filteredLogs.length === 0}
                  title="复制当前视图日志"
                  aria-label="复制当前视图日志"
                >
                  {copiedLogs ? (
                    <Check size={13} strokeWidth={1.6} aria-hidden="true" style={{ color: "var(--success-fg)" }} />
                  ) : (
                    <Copy size={13} strokeWidth={1.6} aria-hidden="true" />
                  )}
                </button>

                <label
                  className="toggle-check"
                  style={{ fontSize: 11, color: "var(--text-3)" }}
                  title={task.sessionId ? `Session: ${task.sessionId}` : `沙箱: ${task.sandbox}`}
                >
                  <input
                    type="checkbox"
                    checked={stickyBottom}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setStickyBottom(next);
                      if (next) jumpToBottom();
                    }}
                  />
                  <span>滚底</span>
                </label>
              </div>
            </div>

            <div className="log-scroll-wrap">
              <div ref={logScrollRef} className="log-scroll" onScroll={handleLogScroll}>
                {task.errorMessage && (
                  <div className="log-banner log-banner-error" role="alert">
                    {task.errorMessage}
                  </div>
                )}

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
                    filteredLogs.map(({ entry, stableKey }) => {
                      const lines = entry.text.split("\n");
                      const isLong = lines.length > LONG_LINE_THRESHOLD || entry.text.length > LONG_CHAR_THRESHOLD;
                      const isExpanded = Boolean(expandedLogs[stableKey]);
                      const displayText =
                        isLong && !isExpanded
                          ? `${lines.slice(0, 8).join("\n").slice(0, 480)}…`
                          : entry.text;

                      return (
                        <div key={stableKey} className={`log-row log-row-${entry.level}`}>
                          <span className="log-time">{formatClock(entry.ts)}</span>
                          <div className="log-row-body">
                            <div>{displayText}</div>
                            {isLong && (
                              <button
                                type="button"
                                className="log-collapse-btn"
                                aria-expanded={isExpanded}
                                onClick={() =>
                                  setExpandedLogs((prev) => ({ ...prev, [stableKey]: !prev[stableKey] }))
                                }
                              >
                                {isExpanded ? (
                                  <>
                                    <ChevronUp size={12} strokeWidth={1.6} aria-hidden="true" /> 收起
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown size={12} strokeWidth={1.6} aria-hidden="true" /> 展开全部（{lines.length} 行）
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {!stickyBottom && filteredLogs.length > 0 && (
                <button
                  type="button"
                  className="log-jump-bottom"
                  onClick={jumpToBottom}
                >
                  <ArrowDown size={13} strokeWidth={1.6} aria-hidden="true" />
                  <span>
                    {unreadLogsCount > 0 ? `${unreadLogsCount} 条新日志 · 回到底部` : "回到底部"}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {tab === "diff" && (
          <div
            id={`${tabsIdPrefix}-panel-diff`}
            role="tabpanel"
            aria-labelledby={`${tabsIdPrefix}-tab-diff`}
            className="tile-scroll-pane"
          >
            <DiffViewer diff={diff} loading={diffLoading} onRefresh={() => void loadDiff()} onToast={onToast} />
          </div>
        )}

        {tab === "config" && (
          <div
            id={`${tabsIdPrefix}-panel-config`}
            role="tabpanel"
            aria-labelledby={`${tabsIdPrefix}-tab-config`}
            className="tile-config-pane"
          >
            <form onSubmit={handleSaveConfig} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor={`${formIdPrefix}-title`}>任务标题</label>
                  <input
                    id={`${formIdPrefix}-title`}
                    type="text"
                    className="wb-input"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    required
                  />
                </div>
                <div className="form-field">
                  <label htmlFor={`${formIdPrefix}-role`}>专家角色标签（可选）</label>
                  <input
                    id={`${formIdPrefix}-role`}
                    type="text"
                    className="wb-input"
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value)}
                    placeholder="例如：行业研究员 / 魔鬼代言人 / 分镜师"
                  />
                </div>
              </div>

              <div className="form-field">
                <label htmlFor={`${formIdPrefix}-desc`}>说明</label>
                <input
                  id={`${formIdPrefix}-desc`}
                  type="text"
                  className="wb-input"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                />
              </div>

              <div className="form-field">
                <label htmlFor={`${formIdPrefix}-prompt`}>执行指令 (Prompt)</label>
                <textarea
                  id={`${formIdPrefix}-prompt`}
                  className="wb-textarea"
                  rows={5}
                  value={editPrompt}
                  onChange={(e) => setEditPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !busy) {
                      e.preventDefault();
                      void handleSaveConfig(e as unknown as React.FormEvent);
                    }
                  }}
                  required
                />
              </div>

              <div className="form-field">
                <label htmlFor={`${formIdPrefix}-criteria`}>验收标准</label>
                <input
                  id={`${formIdPrefix}-criteria`}
                  type="text"
                  className="wb-input"
                  value={editCriteria}
                  onChange={(e) => setEditCriteria(e.target.value)}
                />
              </div>

              {task.dependsOn.length > 0 && (
                <label className="toggle-check">
                  <input
                    type="checkbox"
                    checked={editInjectUpstream}
                    onChange={(e) => setEditInjectUpstream(e.target.checked)}
                  />
                  <span>自动注入上游依赖任务的答复与产出文件摘要</span>
                </label>
              )}

              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor={`${formIdPrefix}-exec`}>执行引擎</label>
                  <select
                    id={`${formIdPrefix}-exec`}
                    className="wb-select"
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
                  <label htmlFor={`${formIdPrefix}-sandbox`}>文件读写权限</label>
                  <select
                    id={`${formIdPrefix}-sandbox`}
                    className="wb-select"
                    value={editSandbox}
                    onChange={(e) => setEditSandbox(e.target.value as SandboxMode)}
                  >
                    <option value="workspace-write">允许读写当前空间（推荐）</option>
                    <option value="read-only">仅只读分析</option>
                    <option value="danger-full-access">完全系统权限</option>
                  </select>
                </div>
              </div>

              <ModelEffortPicker
                executor={editExec}
                localConfig={editLocalCfg}
                model={editModel}
                effort={editEffort}
                inheritedModel={planExecutorModels?.[editExec] || planDefaultModel}
                inheritedEffort={planExecutorEfforts?.[editExec] || planDefaultEffort}
                onModelChange={setEditModel}
                onEffortChange={setEditEffort}
                modelLabel="模型覆盖（读自本地配置）"
                effortLabel="思考等级覆盖"
              />

              {editLocalCfg && (
                <div className="field-hint">
                  将自动加载本地 {editExec === "claude" ? "Claude Code" : "Codex"} 配置：
                  {editLocalCfg.mcpServers.filter((m) => m.enabled).length} 个 MCP · {editLocalCfg.skills.length} 个技能
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                <div style={{ display: "inline-flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busy}
                    onClick={handleDeleteTaskClick}
                  >
                    <Trash2 size={13} strokeWidth={1.6} aria-hidden="true" />
                    <span>删除任务</span>
                  </button>
                  {onOpenEditor && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => onOpenEditor(task)}
                    >
                      完整编辑…
                    </button>
                  )}
                </div>

                <div style={{ display: "inline-flex", gap: 6 }}>
                  {isConfigDirty && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={busy}
                      onClick={resetConfigForm}
                    >
                      撤销修改
                    </button>
                  )}
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !isConfigDirty}>
                    {busy ? "保存中…" : "保存配置"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </div>

      <footer className="tile-footer">
        {isRunning ? (
          <>
            <span style={{ fontSize: 12, color: "var(--info-fg)", flex: 1, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span className="dot dot-pulse" aria-hidden="true" />
              <span>{execName} 正在运行</span>
              <ElapsedTimer
                startedAt={task.startedAt}
                running={true}
                fallbackDurationMs={task.durationMs}
                prefix="("
                suffix=")"
              />
            </span>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={handleStopClick}
              disabled={busy}
            >
              <Square size={12} strokeWidth={1.6} aria-hidden="true" />
              <span>中止实例</span>
            </button>
          </>
        ) : (
          <>
            {canResume ? (
              <form
                className="tile-resume-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitResume();
                }}
              >
                <textarea
                  ref={resumeInputRef}
                  rows={1}
                  className="wb-textarea tile-resume-textarea"
                  value={resumeText}
                  onChange={(e) => {
                    setResumeText(e.target.value);
                    adjustResumeHeight(e.target);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      submitResume();
                    }
                  }}
                  placeholder={`继续向 ${execName} 追问（Enter 发送，Shift+Enter 换行）…`}
                  aria-label={`向 ${execName} 追加指令`}
                />
                <div className="btn-split">
                  <button
                    className="btn btn-primary btn-sm"
                    type="submit"
                    disabled={busy || !resumeText.trim()}
                  >
                    <Send size={12} strokeWidth={1.6} aria-hidden="true" />
                    <span>追问</span>
                  </button>
                  <Popover
                    side="top"
                    align="end"
                    ariaLabel="更多运行选项"
                    panelClassName="popover-compact"
                    renderTrigger={({ triggerProps }) => {
                      const hasDraft = Boolean(resumeText.trim());
                      return (
                        <button
                          {...triggerProps}
                          type="button"
                          className={`btn btn-sm btn-icon-sm ${hasDraft ? "btn-primary" : ""}`}
                          style={hasDraft ? { borderLeftColor: "rgba(128, 128, 128, 0.35)" } : undefined}
                          disabled={busy}
                          aria-label="更多执行操作"
                          title="全新会话重跑或其他操作"
                        >
                          <ChevronDown size={13} strokeWidth={1.6} aria-hidden="true" />
                        </button>
                      );
                    }}
                  >
                    {({ close }) => (
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <button
                          type="button"
                          className="nav-item"
                          onClick={() => {
                            close();
                            void handleRun({ resumeSession: false });
                          }}
                        >
                          <span className="nav-item-title">
                            <RotateCcw size={13} strokeWidth={1.6} aria-hidden="true" />
                            <span>全新会话重跑 ({execName})</span>
                          </span>
                        </button>
                        {task.worktreePath && (
                          <button
                            type="button"
                            className="nav-item"
                            onClick={() => {
                              close();
                              handleCleanupWorktreeClick();
                            }}
                          >
                            <span className="nav-item-title">
                              <Trash2 size={13} strokeWidth={1.6} aria-hidden="true" />
                              <span>清理 Worktree</span>
                            </span>
                          </button>
                        )}
                        {onOpenEditor && (
                          <button
                            type="button"
                            className="nav-item"
                            onClick={() => {
                              close();
                              onOpenEditor(task);
                            }}
                          >
                            <span className="nav-item-title">
                              <SlidersHorizontal size={13} strokeWidth={1.6} aria-hidden="true" />
                              <span>完整编辑任务配置</span>
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                  </Popover>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleRun()}
                disabled={busy}
                style={{ flex: 1 }}
              >
                <Play size={13} strokeWidth={1.6} aria-hidden="true" />
                <span>{task.runCount > 0 ? `重新交给 ${execName} 执行` : `交给 ${execName} 执行`}</span>
              </button>
            )}

            {task.worktreeBranch && !task.worktreeMerged && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleMergeClick}
                disabled={busy}
                title="提交 Worktree 改动并合并到主分支"
              >
                <GitMerge size={13} strokeWidth={1.6} aria-hidden="true" />
                <span>合并</span>
              </button>
            )}

            <button
              type="button"
              className={`btn btn-sm ${task.status === "done" ? "btn-ghost" : "btn-success"}`}
              onClick={() => void handleMarkDone()}
              disabled={busy}
              title={task.status === "done" ? "重置为待办" : "标记已完成"}
            >
              <CheckCircle2 size={13} strokeWidth={1.6} aria-hidden="true" />
              <span>{task.status === "done" ? "重开" : "完成"}</span>
            </button>
          </>
        )}
      </footer>
    </article>
  );
};
