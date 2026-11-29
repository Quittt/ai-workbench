import React, { useEffect, useRef, useState } from "react";
import {
  Play,
  Square,
  GitBranch,
  GitMerge,
  CheckCircle2,
  Pin,
  PinOff,
  Terminal,
  FileDiff,
  SlidersHorizontal,
  Send,
  Trash2,
} from "lucide-react";
import {
  api,
  formatClock,
  formatDuration,
  formatTokens,
  type ExecutorType,
  type LogEntry,
  type SandboxMode,
  type TaskDiffResult,
  type TaskItem,
} from "../api";
import { DiffViewer } from "./DiffViewer";

const STATUS_TEXT: Record<string, string> = {
  pending: "待执行",
  running: "执行中",
  awaiting_review: "待验收",
  done: "已完成",
  failed: "失败",
  skipped: "已跳过",
};

interface Props {
  task: TaskItem;
  breadcrumb?: string;
  pinned: boolean;
  liveLogs: LogEntry[];
  onTogglePin: () => void;
  onRefreshState: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

export const InstanceTile: React.FC<Props> = ({
  task,
  breadcrumb,
  pinned,
  liveLogs,
  onTogglePin,
  onRefreshState,
  onToast,
}) => {
  const [tab, setTab] = useState<"logs" | "diff" | "config">("logs");
  const [autoScroll, setAutoScroll] = useState(true);
  const [diff, setDiff] = useState<TaskDiffResult | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [resumeText, setResumeText] = useState("");
  const [busy, setBusy] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());

  // Editable config state
  const [editTitle, setEditTitle] = useState(task.title);
  const [editDesc, setEditDesc] = useState(task.description);
  const [editPrompt, setEditPrompt] = useState(task.prompt);
  const [editCriteria, setEditCriteria] = useState(task.acceptanceCriteria);
  const [editExec, setEditExec] = useState<ExecutorType>(task.executor);
  const [editSandbox, setEditSandbox] = useState<SandboxMode>(task.sandbox);
  const [editModel, setEditModel] = useState(task.model || "");
  const [editEffort, setEditEffort] = useState(task.reasoningEffort || "");

  const logsEndRef = useRef<HTMLDivElement | null>(null);

  const isRunning = task.status === "running";
  const execName = task.executor === "claude" ? "Claude" : "Codex";
  const canResume = Boolean(
    task.sessionId && (!task.sessionExecutor || task.sessionExecutor === task.executor)
  );
  const logsToRender = liveLogs.length >= task.logs.length ? liveLogs : task.logs;

  useEffect(() => {
    setEditTitle(task.title);
    setEditDesc(task.description);
    setEditPrompt(task.prompt);
    setEditCriteria(task.acceptanceCriteria);
    setEditExec(task.executor);
    setEditSandbox(task.sandbox);
    setEditModel(task.model || "");
    setEditEffort(task.reasoningEffort || "");
  }, [task.id, task.title, task.prompt, task.executor, task.sandbox, task.model, task.reasoningEffort]);

  useEffect(() => {
    if (!isRunning) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isRunning]);

  useEffect(() => {
    if (tab === "logs" && autoScroll) {
      logsEndRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [logsToRender.length, tab, autoScroll]);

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

  const elapsedMs = isRunning && task.startedAt ? Math.max(0, nowTick - Date.parse(task.startedAt)) : task.durationMs;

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
        description: editDesc,
        prompt: editPrompt,
        acceptanceCriteria: editCriteria,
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

  const handleDeleteTask = async () => {
    if (!window.confirm(`确定删除任务「${task.title}」吗？`)) return;
    try {
      await api.deleteTask(task.id);
      onRefreshState();
      onToast("info", "已删除任务");
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={`tile ${isRunning ? "is-running" : ""}`}>
      <div className="tile-header">
        <div className="tile-header-row">
          <div className="tile-title-wrap">
            <span className="rail-task-num">{task.order}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="tile-title" title={task.title}>
                {task.title}
              </div>
              {breadcrumb && <div className="tile-crumb">{breadcrumb}</div>}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
            {!isRunning ? (
              <select
                className="inline-select"
                value={task.executor}
                onChange={(e) => void handleQuickExecSwitch(e.target.value as ExecutorType)}
                title="一键切换执行器"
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
              className="btn btn-ghost btn-xs"
              onClick={onTogglePin}
              title={pinned ? "取消钉选" : "钉选到监控墙"}
            >
              {pinned ? <PinOff size={13} /> : <Pin size={13} />}
            </button>
          </div>
        </div>

        <div className="tile-tabs-row">
          <div className="tile-tabs">
            <button className={`tile-tab ${tab === "logs" ? "active" : ""}`} onClick={() => setTab("logs")}>
              <Terminal size={12} /> 实时流 ({logsToRender.length})
            </button>
            <button className={`tile-tab ${tab === "diff" ? "active" : ""}`} onClick={() => setTab("diff")}>
              <FileDiff size={12} /> Git Diff {task.changedFiles.length > 0 ? `(${task.changedFiles.length})` : ""}
            </button>
            <button className={`tile-tab ${tab === "config" ? "active" : ""}`} onClick={() => setTab("config")}>
              <SlidersHorizontal size={12} /> 配置
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: "var(--text-3)" }}>
            {task.worktreeBranch && (
              <span className="mono-chip" title={task.worktreePath || task.worktreeBranch}>
                <GitBranch size={10} style={{ verticalAlign: "-1px", marginRight: 3 }} />
                {task.worktreeMerged ? "✓已合并" : task.worktreeBranch.split("/").pop()}
              </span>
            )}
            {elapsedMs !== undefined && <span className="mono-chip">{formatDuration(elapsedMs)}</span>}
            {task.usage && (
              <span className="mono-chip">
                {formatTokens(task.usage.inputTokens + task.usage.outputTokens)}
                {task.usage.costUsd !== undefined ? ` · $${task.usage.costUsd.toFixed(3)}` : ""}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="tile-body">
        {tab === "logs" && (
          <>
            {task.errorMessage && <div className="log-row log-row-error">{task.errorMessage}</div>}
            {task.reviewNotes && (
              <div className="log-row log-row-info" style={{ border: "1px solid var(--border-1)" }}>
                <strong>验收备注：</strong>
                {task.reviewNotes}
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "var(--text-3)" }}>
              <span>{task.sessionId ? `Session: ${task.sessionId.slice(0, 12)}` : `沙箱: ${task.sandbox}`}</span>
              <label className="toggle-check" style={{ fontSize: 11 }}>
                <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
                <span>自动滚底</span>
              </label>
            </div>

            <div className="tile-logs">
              {logsToRender.length === 0 ? (
                <div style={{ color: "var(--text-3)", padding: "18px 4px" }}>
                  等待执行。点击下方按钮派发给 {execName}，实时事件将在此以毫秒级流式滚动显示。
                </div>
              ) : (
                logsToRender.map((entry, idx) => (
                  <div key={idx} className={`log-row log-row-${entry.level}`}>
                    <span className="log-time">{formatClock(entry.ts)}</span>
                    <span>{entry.text}</span>
                  </div>
                ))
              )}
              <div ref={logsEndRef} />
            </div>
          </>
        )}

        {tab === "diff" && <DiffViewer diff={diff} loading={diffLoading} onRefresh={loadDiff} />}

        {tab === "config" && (
          <form onSubmit={handleSaveConfig} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="form-field">
              <label>任务标题</label>
              <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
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
            <div className="form-grid-2">
              <div className="form-field">
                <label>执行器</label>
                <select value={editExec} onChange={(e) => setEditExec(e.target.value as ExecutorType)}>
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
            <div className="form-grid-2">
              <div className="form-field">
                <label>模型覆盖（可选）</label>
                <input type="text" value={editModel} placeholder="使用默认配置" onChange={(e) => setEditModel(e.target.value)} />
              </div>
              <div className="form-field">
                <label>推理强度（可选）</label>
                <select value={editEffort} onChange={(e) => setEditEffort(e.target.value)}>
                  <option value="">默认</option>
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                </select>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
              <button type="button" className="btn btn-danger btn-sm" onClick={handleDeleteTask}>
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
              {execName} 正在运行 ({formatDuration(elapsedMs)})...
            </span>
            <button className="btn btn-danger btn-sm" onClick={handleStop} disabled={busy}>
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
                  placeholder={`向当前 ${execName} 会话追加续跑指令...`}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <button className="btn btn-primary btn-sm" type="submit" disabled={busy || !resumeText.trim()}>
                  <Send size={12} /> 续跑
                </button>
              </form>
            ) : (
              <button
                className="btn btn-primary btn-sm"
                onClick={() => void handleRun()}
                disabled={busy}
                style={{ flex: 1 }}
              >
                <Play size={12} /> {task.runCount > 0 ? `重新交给 ${execName} 执行` : `交给 ${execName} 执行`}
              </button>
            )}

            {task.worktreeBranch && !task.worktreeMerged && (
              <button className="btn btn-success btn-sm" onClick={handleMerge} disabled={busy} title="提交 Worktree 改动并合并到主分支">
                <GitMerge size={12} /> 合并
              </button>
            )}

            <button
              className={`btn btn-sm ${task.status === "done" ? "" : "btn-success"}`}
              onClick={handleMarkDone}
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
