import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Bell,
  BellOff,
  FolderGit2,
  GitBranch,
  LayoutGrid,
  Moon,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Square,
  Sun,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  api,
  formatDuration,
  formatTokens,
  shortVersion,
  type ConcurrencyMode,
  type ExecutorType,
  type LogEntry,
  type SandboxMode,
  type TaskItem,
  type WorkbenchSnapshot,
} from "./api";
import { InstanceTile } from "./components/InstanceTile";
import { PlanDraftModal } from "./components/PlanDraftModal";

type WallLayout = "auto" | "1" | "2" | "4";

export const App: React.FC = () => {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("ai-wb-theme");
    return saved === "light" ? "light" : "dark";
  });
  const [snapshot, setSnapshot] = useState<WorkbenchSnapshot | null>(null);
  const [viewMode, setViewMode] = useState<"global" | "plan">("plan");
  const [wallLayout, setWallLayout] = useState<WallLayout>("auto");
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [liveLogsMap, setLiveLogsMap] = useState<Record<string, LogEntry[]>>({});
  const [sseConnected, setSseConnected] = useState(false);
  const [notifyEnabled, setNotifyEnabled] = useState<boolean>(
    () => typeof Notification !== "undefined" && Notification.permission === "granted" && localStorage.getItem("ai-wb-notify") !== "off"
  );
  const [toast, setToast] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);
  const [showAddProject, setShowAddProject] = useState(false);
  const [showNewPlan, setShowNewPlan] = useState(false);
  const [showAddTask, setShowAddTask] = useState(false);

  // Add project / task form states
  const [projName, setProjName] = useState("");
  const [projPath, setProjPath] = useState("");
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDesc, setNewTaskDesc] = useState("");
  const [newTaskPrompt, setNewTaskPrompt] = useState("");
  const [newTaskExec, setNewTaskExec] = useState<ExecutorType>("codex");
  const [newTaskSandbox, setNewTaskSandbox] = useState<SandboxMode>("workspace-write");

  const notifyRef = useRef(notifyEnabled);
  notifyRef.current = notifyEnabled;

  const showToast = useCallback((kind: "info" | "success" | "error", text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((cur) => (cur?.text === text ? null : cur));
    }, 4800);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ai-wb-theme", theme);
  }, [theme]);

  const fetchState = useCallback(async (planId?: string | null, projectId?: string | null) => {
    try {
      const data = await api.getState(planId, projectId);
      setSnapshot(data);
      // Seed live logs cache for active plan tasks & global active tasks
      setLiveLogsMap((prev) => {
        const next = { ...prev };
        for (const t of data.activePlan?.tasks ?? []) {
          if (!next[t.id] || t.logs.length > next[t.id].length || t.status !== "running") {
            next[t.id] = t.logs;
          }
        }
        for (const ref of data.globalActiveTasks ?? []) {
          const t = ref.task;
          if (!next[t.id] || t.logs.length > next[t.id].length || t.status !== "running") {
            next[t.id] = t.logs;
          }
        }
        return next;
      });
    } catch (err) {
      showToast("error", `连接本地守护服务失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [showToast]);

  // Initial boot: honor ?plan=<id> query param when jumped from Antigravity sidebar
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const planParam = params.get("plan");
    if (planParam) {
      void api.selectPlan(planParam).then((data) => {
        setSnapshot(data);
        setViewMode("plan");
      }).catch(() => void fetchState());
    } else {
      void fetchState();
    }
  }, [fetchState]);

  // Real-time SSE connection
  useEffect(() => {
    const es = new EventSource("/api/events");
    es.addEventListener("connected", () => setSseConnected(true));
    es.addEventListener("state_changed", () => {
      void fetchState();
    });
    es.addEventListener("task_log", (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as { taskId: string; entry: LogEntry };
        setLiveLogsMap((prev) => {
          const list = prev[payload.taskId] ?? [];
          const nextList = [...list, payload.entry];
          if (nextList.length > 600) nextList.splice(0, nextList.length - 600);
          return { ...prev, [payload.taskId]: nextList };
        });
      } catch {
        // ignore
      }
    });
    es.addEventListener("task_finished", (ev) => {
      try {
        const p = JSON.parse((ev as MessageEvent).data) as {
          title: string;
          executor: ExecutorType;
          status: string;
          durationMs?: number;
          errorMessage?: string;
        };
        const execLabel = p.executor === "claude" ? "Claude Code" : "Codex";
        const ok = p.status === "awaiting_review" || p.status === "done";
        showToast(
          ok ? "success" : "error",
          `${execLabel} ${ok ? "已完成" : "执行失败"}：${p.title} (${formatDuration(p.durationMs)})`
        );
        if (notifyRef.current && typeof Notification !== "undefined" && Notification.permission === "granted") {
          new Notification(`${execLabel} ${ok ? "任务完成" : "任务失败"}`, {
            body: `${p.title}${p.errorMessage ? `\n${p.errorMessage}` : ` · 耗时 ${formatDuration(p.durationMs)}`}`,
          });
        }
      } catch {
        // ignore
      }
      void fetchState();
    });
    es.onerror = () => {
      setSseConnected(false);
    };
    return () => es.close();
  }, [fetchState, showToast]);

  const toggleNotifications = async () => {
    if (typeof Notification === "undefined") {
      showToast("error", "当前浏览器不支持桌面通知");
      return;
    }
    if (notifyEnabled) {
      setNotifyEnabled(false);
      localStorage.setItem("ai-wb-notify", "off");
      showToast("info", "已关闭任务完成桌面通知");
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === "granted") {
      setNotifyEnabled(true);
      localStorage.setItem("ai-wb-notify", "on");
      showToast("success", "已开启任务完成/失败桌面通知");
    } else {
      showToast("error", "浏览器未授予通知权限");
    }
  };

  const activePlan = snapshot?.activePlan ?? null;
  const activeProject = useMemo(
    () => snapshot?.projects.find((p) => p.id === snapshot.activeProjectId) ?? null,
    [snapshot]
  );
  const projectPlans = useMemo(() => {
    if (!snapshot) return [];
    if (!snapshot.activeProjectId) return snapshot.plans;
    return snapshot.plans.filter((p) => p.projectId === snapshot.activeProjectId);
  }, [snapshot]);

  // Determine which tiles appear on the Multi-Instance Split-Screen Monitoring Wall
  const wallTiles: Array<{ task: TaskItem; breadcrumb?: string }> = useMemo(() => {
    if (!snapshot) return [];
    if (viewMode === "global") {
      const maxSlots = wallLayout === "1" ? 1 : wallLayout === "2" ? 2 : 4;
      const items = snapshot.globalActiveTasks.map((ref) => ({
        task: ref.task,
        breadcrumb: `${ref.projectName} / ${ref.planTitle}`,
      }));
      return items.slice(0, maxSlots);
    }

    if (!activePlan || activePlan.tasks.length === 0) return [];
    const maxSlots = wallLayout === "1" ? 1 : wallLayout === "2" ? 2 : 4;
    const taskMap = new Map(activePlan.tasks.map((t) => [t.id, t]));
    const picked: TaskItem[] = [];
    const seen = new Set<string>();

    // 1. Pinned tasks first
    for (const id of pinnedIds) {
      const t = taskMap.get(id);
      if (t && !seen.has(t.id)) {
        picked.push(t);
        seen.add(t.id);
      }
    }
    // 2. Auto-fill currently running tasks
    for (const t of activePlan.tasks) {
      if (picked.length >= maxSlots) break;
      if (t.status === "running" && !seen.has(t.id)) {
        picked.push(t);
        seen.add(t.id);
      }
    }
    // 3. Fill remaining with awaiting_review / failed / pending
    const priorityOrder = ["awaiting_review", "failed", "pending", "done", "skipped"];
    for (const st of priorityOrder) {
      for (const t of activePlan.tasks) {
        if (picked.length >= maxSlots) break;
        if (t.status === st && !seen.has(t.id)) {
          picked.push(t);
          seen.add(t.id);
        }
      }
    }
    return picked.slice(0, maxSlots).map((task) => ({ task }));
  }, [snapshot, viewMode, activePlan, pinnedIds, wallLayout]);

  const effectiveColsClass = useMemo(() => {
    if (wallLayout === "1") return "cols-1";
    if (wallLayout === "2") return "cols-2";
    if (wallLayout === "4") return "cols-4";
    if (wallTiles.length <= 1) return "cols-1";
    if (wallTiles.length === 2) return "cols-2";
    return "cols-4";
  }, [wallLayout, wallTiles.length]);

  const togglePin = (taskId: string) => {
    setPinnedIds((prev) => (prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [taskId, ...prev].slice(0, 4)));
  };

  const readyTasksCount = useMemo(() => {
    if (!activePlan) return 0;
    const doneSet = new Set(
      activePlan.tasks.filter((t) => t.status === "done" || t.status === "skipped").map((t) => t.id)
    );
    return activePlan.tasks.filter((t) => t.status === "pending" && t.dependsOn.every((d) => doneSet.has(d))).length;
  }, [activePlan]);

  const activePlanRunningCount = activePlan?.tasks.filter((t) => t.status === "running").length ?? 0;

  const handleAddProject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.createProject({ name: projName.trim() || undefined, path: projPath.trim() });
      setSnapshot(res.snapshot);
      setShowAddProject(false);
      setProjName("");
      setProjPath("");
      setViewMode("plan");
      showToast("success", "已添加项目工作区");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePlan) return;
    try {
      const res = await api.addTask(activePlan.id, {
        title: newTaskTitle.trim(),
        description: newTaskDesc.trim(),
        prompt: newTaskPrompt.trim(),
        executor: newTaskExec,
        sandbox: newTaskSandbox,
      });
      setSnapshot(res.snapshot);
      setShowAddTask(false);
      setNewTaskTitle("");
      setNewTaskDesc("");
      setNewTaskPrompt("");
      setPinnedIds((prev) => [res.createdTaskId, ...prev].slice(0, 4));
      showToast("success", "已添加子任务并自动上墙");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const statsScope = viewMode === "global" ? snapshot?.stats.global : snapshot?.stats.plan;
  const codexBin = snapshot?.executors.codex;
  const claudeBin = snapshot?.executors.claude;

  return (
    <div className="wb-shell">
      {/* Left Sidebar: Global Overview + Projects + Plans */}
      <aside className="wb-sidebar">
        <div className="wb-brand">
          <div className="wb-brand-title">
            <span className="wb-logo-box">AW</span>
            <span>AI Workbench</span>
          </div>
          <span
            className="dot"
            style={{ background: sseConnected ? "var(--success-fg)" : "var(--danger-fg)" }}
            title={sseConnected ? "SSE 实时通道已连接" : "SSE 连接断开，正在重连..."}
          />
        </div>

        <div className="wb-nav-section">
          <button
            className={`nav-item ${viewMode === "global" ? "active" : ""}`}
            onClick={() => setViewMode("global")}
          >
            <span className="nav-item-title">
              <Activity size={14} /> 全局活跃实例总览
            </span>
            <span className="nav-badges">
              {(snapshot?.runningTaskIds.length ?? 0) > 0 && (
                <span className="status-badge status-running">
                  <span className="dot dot-pulse" />
                  {snapshot?.runningTaskIds.length}
                </span>
              )}
            </span>
          </button>
        </div>

        <div className="wb-sidebar-scroll">
          {/* Projects */}
          <div>
            <div className="wb-section-head">
              <span>项目工作区 ({snapshot?.projects.length ?? 0})</span>
              <button className="btn btn-ghost btn-xs" onClick={() => setShowAddProject(true)} title="添加项目">
                <Plus size={13} />
              </button>
            </div>
            {(snapshot?.projects ?? []).length === 0 ? (
              <div style={{ padding: "8px 6px", fontSize: 11.5, color: "var(--text-3)" }}>
                暂无项目。点击右上角 + 添加本地目录，或在 Antigravity 对话中创建计划自动同步。
              </div>
            ) : (
              (snapshot?.projects ?? []).map((proj) => {
                const isActive = viewMode === "plan" && proj.id === snapshot?.activeProjectId;
                return (
                  <button
                    key={proj.id}
                    className={`nav-item ${isActive ? "active" : ""}`}
                    onClick={async () => {
                      setViewMode("plan");
                      const data = await api.selectProject(proj.id);
                      setSnapshot(data);
                      setPinnedIds([]);
                    }}
                  >
                    <div className="nav-item-main">
                      <span className="nav-item-title">
                        <FolderGit2 size={13} /> {proj.name}
                      </span>
                      <span className="nav-item-sub">
                        {proj.isGitRepo ? `${proj.gitBranch || "git"} · ` : ""}
                        {proj.planCount} 计划
                      </span>
                    </div>
                    <div className="nav-badges">
                      {proj.runningCount > 0 && (
                        <span className="status-badge status-running">{proj.runningCount}</span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Plans under active project */}
          <div>
            <div className="wb-section-head">
              <span>{activeProject ? `${activeProject.name} · 计划` : "全部计划"} ({projectPlans.length})</span>
              <button className="btn btn-ghost btn-xs" onClick={() => setShowNewPlan(true)} title="新建或 AI 起草计划">
                <Plus size={13} />
              </button>
            </div>
            {projectPlans.length === 0 ? (
              <div style={{ padding: "8px 6px", fontSize: 11.5, color: "var(--text-3)" }}>
                该项目下还没有编排计划。
              </div>
            ) : (
              projectPlans.map((pl) => {
                const isActive = viewMode === "plan" && pl.id === activePlan?.id;
                return (
                  <button
                    key={pl.id}
                    className={`nav-item ${isActive ? "active" : ""}`}
                    onClick={async () => {
                      setViewMode("plan");
                      const data = await api.selectPlan(pl.id);
                      setSnapshot(data);
                      setPinnedIds([]);
                    }}
                  >
                    <div className="nav-item-main">
                      <span className="nav-item-title">{pl.title}</span>
                      <span className="nav-item-sub">
                        {pl.counts.done}/{pl.counts.total} 完成 · {pl.concurrencyMode === "parallel" ? "并行" : "串行"}
                      </span>
                    </div>
                    <div className="nav-badges">
                      {pl.counts.running > 0 && (
                        <span className="status-badge status-running">{pl.counts.running}</span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </aside>

      {/* Right Main Workbench Area */}
      <div className="wb-main">
        {/* Top Global Header: Scope + Dual Executors + Stats + Theme & Notify */}
        <header className="wb-header">
          <div className="wb-header-left">
            <h1 className="wb-header-title">
              {viewMode === "global"
                ? "跨项目全局活跃监控台"
                : activePlan
                  ? activePlan.title
                  : "欢迎使用 AI Workbench"}
            </h1>
            {viewMode === "plan" && activePlan && (
              <span className={`status-badge status-${activePlan.status}`}>{activePlan.status}</span>
            )}
          </div>

          <div className="wb-header-right">
            {/* Real-time Token / Duration / Cost stats */}
            {statsScope && (
              <div
                className="stat-chip"
                title={`Codex: ${formatTokens(statsScope.codex.inputTokens + statsScope.codex.outputTokens)} tok (${formatDuration(statsScope.codex.durationMs)})\nClaude: ${formatTokens(statsScope.claude.inputTokens + statsScope.claude.outputTokens)} tok ($${statsScope.claude.costUsd.toFixed(4)}, ${formatDuration(statsScope.claude.durationMs)})`}
              >
                <span>
                  Tokens <strong>{formatTokens(statsScope.total.inputTokens + statsScope.total.outputTokens)}</strong>
                </span>
                <span>·</span>
                <span>
                  耗时 <strong>{formatDuration(statsScope.total.durationMs)}</strong>
                </span>
                {statsScope.total.costUsd > 0 && (
                  <>
                    <span>·</span>
                    <span>
                      费用 <strong>${statsScope.total.costUsd.toFixed(3)}</strong>
                    </span>
                  </>
                )}
              </div>
            )}

            {/* Dual Executor Probes */}
            <button
              className="pill pill-btn"
              onClick={async () => {
                const res = await api.probeExecutors();
                await fetchState();
                showToast(
                  "info",
                  `Codex: ${res.executors.codex.available ? res.executors.codex.version : "不可用"} | Claude: ${res.executors.claude.available ? res.executors.claude.version : "不可用"}`
                );
              }}
              title={codexBin?.path || codexBin?.error || "点击重新探测本机 CLI"}
            >
              <span className={`dot ${codexBin?.available ? "dot-ok" : "dot-err"}`} />
              Codex {codexBin?.available ? shortVersion(codexBin.version) : "✗"}
            </button>

            <button
              className="pill pill-btn"
              onClick={async () => {
                await api.probeExecutors();
                await fetchState();
                showToast("info", "已刷新本机执行器状态");
              }}
              title={claudeBin?.path || claudeBin?.error || "点击重新探测本机 CLI"}
            >
              <span className={`dot ${claudeBin?.available ? "dot-ok" : "dot-err"}`} />
              Claude {claudeBin?.available ? shortVersion(claudeBin.version) : "✗"}
            </button>

            <button
              className="btn btn-sm"
              onClick={toggleNotifications}
              title={notifyEnabled ? "已开启桌面完成提醒（点击关闭）" : "点击开启任务完成/失败桌面提醒"}
            >
              {notifyEnabled ? <Bell size={13} /> : <BellOff size={13} />}
            </button>

            <button
              className="btn btn-sm"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              title="切换暗色/亮色主题"
            >
              {theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
            </button>

            <button className="btn btn-sm" onClick={() => void fetchState()} title="刷新状态">
              <RefreshCw size={13} />
            </button>
          </div>
        </header>

        {/* Plan Control Subbar */}
        {viewMode === "plan" && activePlan && (
          <div className="wb-subbar">
            <div className="wb-subbar-group">
              <div className="seg-group">
                <button
                  className={`seg-btn ${activePlan.concurrencyMode === "serial" ? "active" : ""}`}
                  onClick={async () => {
                    const data = await api.updatePlanConfig(activePlan.id, { concurrencyMode: "serial" });
                    setSnapshot(data);
                  }}
                >
                  串行
                </button>
                <button
                  className={`seg-btn ${activePlan.concurrencyMode === "parallel" ? "active" : ""}`}
                  onClick={async () => {
                    const patch: Record<string, unknown> = { concurrencyMode: "parallel" };
                    if (snapshot?.activePlanIsGitRepo && !activePlan.useWorktree) patch.useWorktree = true;
                    const data = await api.updatePlanConfig(activePlan.id, patch);
                    setSnapshot(data);
                  }}
                >
                  <Zap size={11} /> 并行多实例
                </button>
              </div>

              {activePlan.concurrencyMode === "parallel" && (
                <select
                  className="inline-select"
                  value={activePlan.maxConcurrency}
                  onChange={async (e) => {
                    const data = await api.updatePlanConfig(activePlan.id, { maxConcurrency: Number(e.target.value) });
                    setSnapshot(data);
                  }}
                >
                  <option value={2}>上限 2 实例</option>
                  <option value={3}>上限 3 实例</option>
                  <option value={4}>上限 4 实例</option>
                  <option value={6}>上限 6 实例</option>
                </select>
              )}

              <label className="toggle-check">
                <input
                  type="checkbox"
                  checked={activePlan.useWorktree}
                  onChange={async (e) => {
                    const data = await api.updatePlanConfig(activePlan.id, { useWorktree: e.target.checked });
                    setSnapshot(data);
                  }}
                />
                <GitBranch size={12} />
                <span>Git Worktree 隔离</span>
              </label>

              <span className="mono-chip" title={activePlan.workdir}>
                {activePlan.workdir}
              </span>
            </div>

            <div className="wb-subbar-group">
              {readyTasksCount > 0 && (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    try {
                      const res = await api.runReadyInPlan(activePlan.id);
                      setSnapshot(res.snapshot);
                      showToast("info", `已启动 ${res.startedIds.length} 个实例：${res.startedTitles.join("、")}`);
                    } catch (err) {
                      showToast("error", err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  <Play size={12} /> {activePlan.concurrencyMode === "parallel" ? `并行启动就绪任务 (${readyTasksCount})` : "启动下一步"}
                </button>
              )}

              {activePlanRunningCount > 0 && (
                <button
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    const res = await api.stopAllInPlan(activePlan.id);
                    setSnapshot(res.snapshot);
                    showToast("info", `已中止 ${res.stoppedIds.length} 个运行中的实例`);
                  }}
                >
                  <Square size={12} /> 全部中止 ({activePlanRunningCount})
                </button>
              )}

              <button
                className="btn btn-sm"
                onClick={() => {
                  setNewTaskExec(activePlan.defaultExecutor);
                  setNewTaskSandbox(activePlan.defaultSandbox);
                  setShowAddTask(true);
                }}
              >
                <Plus size={12} /> 添加子任务
              </button>

              <button
                className="btn btn-ghost btn-sm"
                title="删除当前计划"
                onClick={async () => {
                  if (!window.confirm(`确定删除计划「${activePlan.title}」吗？`)) return;
                  const data = await api.deletePlan(activePlan.id);
                  setSnapshot(data);
                  setPinnedIds([]);
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        )}

        {/* Main Workspace Body */}
        <div className="wb-content">
          {/* Task Pipeline Rail (in Plan view) */}
          {viewMode === "plan" && activePlan && (
            <section className="wb-task-rail">
              <div className="wb-rail-head">
                <span>任务流水线 ({activePlan.tasks.length})</span>
                <span style={{ fontSize: 11, color: "var(--text-3)" }}>点卡片钉选上墙</span>
              </div>
              <div className="wb-rail-list">
                {activePlan.tasks.length === 0 ? (
                  <div className="empty-box" style={{ padding: 20 }}>
                    <p>暂无子任务</p>
                    <button className="btn btn-primary btn-sm" onClick={() => setShowAddTask(true)}>
                      <Plus size={12} /> 添加子任务
                    </button>
                  </div>
                ) : (
                  activePlan.tasks.map((t) => {
                    const isPinned = pinnedIds.includes(t.id);
                    const isRun = t.status === "running";
                    return (
                      <div
                        key={t.id}
                        className={`rail-task-card ${isPinned ? "pinned" : ""}`}
                        onClick={() => togglePin(t.id)}
                      >
                        <div className="rail-task-top">
                          <span className="rail-task-num">{t.order}</span>
                          <span className="rail-task-title">{t.title}</span>
                          <span className={`status-badge status-${t.status}`}>
                            {isRun && <span className="dot dot-pulse" />}
                            {isRun ? "运行" : t.status === "awaiting_review" ? "待验收" : t.status === "done" ? "完成" : t.status === "failed" ? "失败" : "待办"}
                          </span>
                        </div>
                        <div className="rail-task-foot">
                          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                            <span className={`exec-badge exec-${t.executor}`}>
                              {t.executor === "claude" ? "Claude" : "Codex"}
                            </span>
                            {t.worktreeBranch && (
                              <span className="mono-chip">{t.worktreeMerged ? "✓合并" : "WT"}</span>
                            )}
                            {isPinned && <Pin size={11} style={{ color: "var(--accent)" }} />}
                          </div>
                          <button
                            className={`btn btn-xs ${isRun ? "btn-danger" : ""}`}
                            onClick={async (e) => {
                              e.stopPropagation();
                              try {
                                if (isRun) {
                                  await api.stopTask(t.id);
                                } else {
                                  await api.runTask(t.id);
                                  if (!pinnedIds.includes(t.id)) {
                                    setPinnedIds((p) => [t.id, ...p].slice(0, 4));
                                  }
                                }
                                await fetchState();
                              } catch (err) {
                                showToast("error", err instanceof Error ? err.message : String(err));
                              }
                            }}
                          >
                            {isRun ? "中止" : t.runCount > 0 ? "重试" : "运行"}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {/* Core Multi-Instance Split-Screen Monitoring Wall */}
          <main className="wb-wall-area">
            <div className="wall-toolbar">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <LayoutGrid size={14} style={{ color: "var(--accent)" }} />
                <strong style={{ fontSize: 12.5 }}>多实例分屏实时监控墙</strong>
                <span className="mono-chip">{wallTiles.length} 个窗格显示中</span>
                {pinnedIds.length > 0 && viewMode === "plan" && (
                  <button className="btn btn-ghost btn-xs" onClick={() => setPinnedIds([])}>
                    恢复自动填充
                  </button>
                )}
              </div>

              <div className="seg-group">
                {(["auto", "1", "2", "4"] as WallLayout[]).map((mode) => (
                  <button
                    key={mode}
                    className={`seg-btn ${wallLayout === mode ? "active" : ""}`}
                    onClick={() => setWallLayout(mode)}
                  >
                    {mode === "auto" ? "自动" : `${mode} 格`}
                  </button>
                ))}
              </div>
            </div>

            {wallTiles.length === 0 ? (
              <div className="empty-box">
                <h3>
                  {viewMode === "global"
                    ? "当前没有活跃的跨项目实例"
                    : activePlan
                      ? "添加子任务即可在监控墙中实时运行与观测"
                      : "开始你的多实例 AI 协同工作流"}
                </h3>
                <p>
                  你可以在 Antigravity 对话中让我拆解需求自动同步到这里，也可以直接点击下方按钮添加项目或使用本地 Claude / Codex 起草任务拆解。
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                  <button className="btn btn-primary" onClick={() => setShowNewPlan(true)}>
                    <Plus size={14} /> 新建 / AI 起草计划
                  </button>
                  <button className="btn" onClick={() => setShowAddProject(true)}>
                    <FolderGit2 size={14} /> 添加项目工作区
                  </button>
                </div>
              </div>
            ) : (
              <div className={`wall-grid ${effectiveColsClass}`}>
                {wallTiles.map(({ task, breadcrumb }) => (
                  <InstanceTile
                    key={task.id}
                    task={task}
                    breadcrumb={breadcrumb}
                    pinned={pinnedIds.includes(task.id)}
                    liveLogs={liveLogsMap[task.id] ?? task.logs}
                    onTogglePin={() => togglePin(task.id)}
                    onRefreshState={() => void fetchState()}
                    onToast={showToast}
                  />
                ))}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Add Project Modal */}
      {showAddProject && (
        <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setShowAddProject(false)}>
          <div className="modal-dialog" style={{ maxWidth: 460 }}>
            <div className="modal-head">
              <h3>添加项目工作区</h3>
              <button className="btn btn-ghost btn-xs" onClick={() => setShowAddProject(false)}>
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleAddProject} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="form-field">
                <label>项目目录绝对路径</label>
                <input
                  type="text"
                  value={projPath}
                  onChange={(e) => setProjPath(e.target.value)}
                  placeholder="C:\Users\quitt\projects\my-app"
                  required
                />
              </div>
              <div className="form-field">
                <label>显示名称（可选，默认取目录名）</label>
                <input type="text" value={projName} onChange={(e) => setProjName(e.target.value)} placeholder="my-app" />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowAddProject(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  添加项目
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New / AI Draft Plan Modal */}
      {showNewPlan && (
        <PlanDraftModal
          defaultWorkdir={activeProject?.path || activePlan?.workdir || ""}
          defaultProjectId={activeProject?.id}
          defaultExecutor={activeProject?.defaultExecutor || "codex"}
          defaultSandbox={activeProject?.defaultSandbox || "workspace-write"}
          onClose={() => setShowNewPlan(false)}
          onCreated={() => {
            setViewMode("plan");
            setPinnedIds([]);
            void fetchState();
          }}
          onToast={showToast}
        />
      )}

      {/* Add Task Modal */}
      {showAddTask && activePlan && (
        <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setShowAddTask(false)}>
          <div className="modal-dialog" style={{ maxWidth: 520 }}>
            <div className="modal-head">
              <h3>添加子任务</h3>
              <button className="btn btn-ghost btn-xs" onClick={() => setShowAddTask(false)}>
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleAddTask} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="form-field">
                <label>任务标题</label>
                <input type="text" value={newTaskTitle} onChange={(e) => setNewTaskTitle(e.target.value)} required />
              </div>
              <div className="form-field">
                <label>说明（可选）</label>
                <input type="text" value={newTaskDesc} onChange={(e) => setNewTaskDesc(e.target.value)} />
              </div>
              <div className="form-field">
                <label>派发指令 (Prompt)</label>
                <textarea rows={4} value={newTaskPrompt} onChange={(e) => setNewTaskPrompt(e.target.value)} required />
              </div>
              <div className="form-grid-2">
                <div className="form-field">
                  <label>执行器</label>
                  <select value={newTaskExec} onChange={(e) => setNewTaskExec(e.target.value as ExecutorType)}>
                    <option value="codex">Codex CLI</option>
                    <option value="claude">Claude Code</option>
                  </select>
                </div>
                <div className="form-field">
                  <label>沙箱权限</label>
                  <select value={newTaskSandbox} onChange={(e) => setNewTaskSandbox(e.target.value as SandboxMode)}>
                    <option value="workspace-write">workspace-write</option>
                    <option value="read-only">read-only</option>
                    <option value="danger-full-access">danger-full-access</option>
                  </select>
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowAddTask(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  添加并上墙
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className={`toast-bar ${toast.kind}`}>
          <span>{toast.text}</span>
          <button className="btn btn-ghost btn-xs" onClick={() => setToast(null)}>
            <X size={13} />
          </button>
        </div>
      )}
    </div>
  );
};
