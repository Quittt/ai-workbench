import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Bell,
  BellOff,
  BookOpen,
  Code2,
  GitBranch,
  LayoutGrid,
  Library,
  Link2,
  ListTodo,
  Minimize2,
  Moon,
  Palette,
  PanelLeft,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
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
  type ExecutorType,
  type LogEntry,
  type SandboxMode,
  type SpaceKind,
  type TaskItem,
  type WorkbenchSnapshot,
} from "./api";
import { ConfirmDialog, type ConfirmDialogState } from "./components/ConfirmDialog";
import { InstanceTile } from "./components/InstanceTile";
import { LocalConfigModal } from "./components/LocalConfigModal";
import { ModelEffortPicker } from "./components/ModelEffortPicker";
import { PlanDraftModal } from "./components/PlanDraftModal";
import { PlanSettingsPopover } from "./components/PlanSettingsPopover";
import { QuickTaskModal } from "./components/QuickTaskModal";
import { SpaceModal } from "./components/SpaceModal";
import { ToastStack, type ToastItemData, type ToastKind } from "./components/ToastStack";

const SPACE_KIND_SHORT: Record<SpaceKind, string> = {
  general: "通用",
  research: "调研写作",
  creative: "创意媒体",
  knowledge: "知识库",
  dev: "研发",
};

function renderSpaceIcon(kind?: SpaceKind, size = 13) {
  switch (kind) {
    case "research":
      return <BookOpen size={size} style={{ flexShrink: 0 }} />;
    case "creative":
      return <Palette size={size} style={{ flexShrink: 0 }} />;
    case "knowledge":
      return <Library size={size} style={{ flexShrink: 0 }} />;
    case "dev":
      return <Code2 size={size} style={{ flexShrink: 0 }} />;
    default:
      return <Sparkles size={size} style={{ flexShrink: 0 }} />;
  }
}

type WallLayout = "auto" | "1" | "2" | "4";
type RailFilter = "all" | "running" | "awaiting_review" | "pending" | "done" | "failed";

const PLAN_STATUS_LABELS: Record<string, string> = {
  pending_confirmation: "待确认",
  approved: "已确认",
  in_progress: "进行中",
  completed: "已完成",
  paused: "已暂停",
};

const TASK_STATUS_SHORT: Record<string, string> = {
  running: "运行",
  awaiting_review: "待验收",
  done: "完成",
  failed: "失败",
  skipped: "跳过",
  pending: "待办",
};

export const App: React.FC = () => {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("ai-wb-theme");
    return saved === "light" ? "light" : "dark";
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem("ai-wb-sidebar-collapsed") === "1"
  );
  const [railCollapsed, setRailCollapsed] = useState<boolean>(
    () => localStorage.getItem("ai-wb-rail-collapsed") === "1"
  );

  const [snapshot, setSnapshot] = useState<WorkbenchSnapshot | null>(null);
  const [viewMode, setViewMode] = useState<"global" | "plan">("plan");
  const [wallLayout, setWallLayout] = useState<WallLayout>("auto");
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const [railFilter, setRailFilter] = useState<RailFilter>("all");
  const [liveLogsMap, setLiveLogsMap] = useState<Record<string, LogEntry[]>>({});
  const [sseConnected, setSseConnected] = useState(false);
  const [notifyEnabled, setNotifyEnabled] = useState<boolean>(
    () =>
      typeof Notification !== "undefined" &&
      Notification.permission === "granted" &&
      localStorage.getItem("ai-wb-notify") !== "off"
  );
  const [toasts, setToasts] = useState<ToastItemData[]>([]);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [showAddProject, setShowAddProject] = useState(false);
  const [showQuickTask, setShowQuickTask] = useState(false);
  const [showNewPlan, setShowNewPlan] = useState(false);
  const [showAddTask, setShowAddTask] = useState(false);
  const [localConfigTab, setLocalConfigTab] = useState<ExecutorType | null>(null);

  // Add task form states
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskRole, setNewTaskRole] = useState("");
  const [newTaskDesc, setNewTaskDesc] = useState("");
  const [newTaskPrompt, setNewTaskPrompt] = useState("");
  const [newTaskExec, setNewTaskExec] = useState<ExecutorType>("codex");
  const [newTaskSandbox, setNewTaskSandbox] = useState<SandboxMode>("workspace-write");
  const [newTaskModel, setNewTaskModel] = useState("");
  const [newTaskEffort, setNewTaskEffort] = useState("");

  const notifyRef = useRef(notifyEnabled);
  notifyRef.current = notifyEnabled;
  const toastSeqRef = useRef(1);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback((kind: ToastKind, text: string) => {
    const id = toastSeqRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4800);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ai-wb-theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("ai-wb-sidebar-collapsed", sidebarCollapsed ? "1" : "0");
  }, [sidebarCollapsed]);

  useEffect(() => {
    localStorage.setItem("ai-wb-rail-collapsed", railCollapsed ? "1" : "0");
  }, [railCollapsed]);

  // Global Esc handler for inline modals & focused tile
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmDialog) return;
      if (showAddTask) {
        setShowAddTask(false);
        return;
      }
      if (showQuickTask) {
        setShowQuickTask(false);
        return;
      }
      if (showAddProject) {
        setShowAddProject(false);
        return;
      }
      if (focusedTaskId) {
        setFocusedTaskId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDialog, showAddTask, showQuickTask, showAddProject, focusedTaskId]);

  const fetchState = useCallback(
    async (planId?: string | null, projectId?: string | null) => {
      try {
        const data = await api.getState(planId, projectId);
        setSnapshot(data);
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
    },
    [showToast]
  );

  // Initial boot: honor ?plan=<id> query param when jumped from Antigravity sidebar
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const planParam = params.get("plan");
    if (planParam) {
      void api
        .selectPlan(planParam)
        .then((data) => {
          setSnapshot(data);
          setViewMode("plan");
        })
        .catch(() => void fetchState());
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

  // Task index & dependency lookup for current plan
  const taskOrderMap = useMemo(() => {
    const map = new Map<string, TaskItem>();
    for (const t of activePlan?.tasks ?? []) map.set(t.id, t);
    return map;
  }, [activePlan]);

  const planProgress = useMemo(() => {
    const tasks = activePlan?.tasks ?? [];
    const total = tasks.length;
    const done = tasks.filter((t) => t.status === "done" || t.status === "skipped").length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, pct };
  }, [activePlan]);

  const railCounts = useMemo(() => {
    const tasks = activePlan?.tasks ?? [];
    return {
      all: tasks.length,
      running: tasks.filter((t) => t.status === "running").length,
      awaiting_review: tasks.filter((t) => t.status === "awaiting_review").length,
      pending: tasks.filter((t) => t.status === "pending").length,
      done: tasks.filter((t) => t.status === "done" || t.status === "skipped").length,
      failed: tasks.filter((t) => t.status === "failed").length,
    };
  }, [activePlan]);

  const filteredRailTasks = useMemo(() => {
    const tasks = activePlan?.tasks ?? [];
    if (railFilter === "all") return tasks;
    if (railFilter === "done") return tasks.filter((t) => t.status === "done" || t.status === "skipped");
    return tasks.filter((t) => t.status === railFilter);
  }, [activePlan, railFilter]);

  // Determine which tiles appear on the Multi-Instance Split-Screen Monitoring Wall
  const wallTiles: Array<{ task: TaskItem; breadcrumb?: string; isGitRepo?: boolean }> = useMemo(() => {
    if (!snapshot) return [];
    const projGitMap = new Map(snapshot.projects.map((p) => [p.id, p.isGitRepo]));
    if (viewMode === "global") {
      const items = snapshot.globalActiveTasks.map((ref) => ({
        task: ref.task,
        breadcrumb: `${ref.projectName} / ${ref.planTitle}`,
        isGitRepo: Boolean(projGitMap.get(ref.projectId)),
      }));
      if (focusedTaskId) {
        const hit = items.find((item) => item.task.id === focusedTaskId);
        if (hit) return [hit];
      }
      const maxSlots = wallLayout === "1" ? 1 : wallLayout === "2" ? 2 : 4;
      return items.slice(0, maxSlots);
    }

    if (!activePlan || activePlan.tasks.length === 0) return [];
    const taskMap = new Map(activePlan.tasks.map((t) => [t.id, t]));
    if (focusedTaskId) {
      const hit = taskMap.get(focusedTaskId);
      if (hit) return [{ task: hit, isGitRepo: snapshot.activePlanIsGitRepo }];
    }

    const maxSlots = wallLayout === "1" ? 1 : wallLayout === "2" ? 2 : 4;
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
    // 3. Fill remaining with awaiting_review / failed / pending / done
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
    return picked.slice(0, maxSlots).map((task) => ({ task, isGitRepo: snapshot.activePlanIsGitRepo }));
  }, [snapshot, viewMode, activePlan, pinnedIds, wallLayout, focusedTaskId]);

  const isFocusActive = Boolean(
    focusedTaskId && wallTiles.length === 1 && wallTiles[0].task.id === focusedTaskId
  );

  // Clear stale focus when task disappears
  useEffect(() => {
    if (!focusedTaskId) return;
    if (viewMode === "global") {
      const exists = snapshot?.globalActiveTasks.some((r) => r.task.id === focusedTaskId);
      if (!exists) setFocusedTaskId(null);
    } else if (activePlan) {
      const exists = activePlan.tasks.some((t) => t.id === focusedTaskId);
      if (!exists) setFocusedTaskId(null);
    }
  }, [focusedTaskId, viewMode, snapshot, activePlan]);

  const effectiveColsClass = useMemo(() => {
    if (isFocusActive) return "is-focused";
    if (wallLayout === "1") return "cols-1";
    if (wallLayout === "2") return "cols-2";
    if (wallLayout === "4") return "cols-4";
    if (wallTiles.length <= 1) return "cols-1";
    if (wallTiles.length === 2) return "cols-2";
    return "cols-4";
  }, [isFocusActive, wallLayout, wallTiles.length]);

  const togglePin = (taskId: string) => {
    setPinnedIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [taskId, ...prev].slice(0, 4)
    );
  };

  const openConfirm = (cfg: ConfirmDialogState) => {
    setConfirmDialog({
      ...cfg,
      onConfirm: async () => {
        setConfirmBusy(true);
        try {
          await cfg.onConfirm();
          setConfirmDialog(null);
        } catch (err) {
          showToast("error", err instanceof Error ? err.message : String(err));
        } finally {
          setConfirmBusy(false);
        }
      },
    });
  };

  const readyTasksCount = useMemo(() => {
    if (!activePlan) return 0;
    const doneSet = new Set(
      activePlan.tasks.filter((t) => t.status === "done" || t.status === "skipped").map((t) => t.id)
    );
    return activePlan.tasks.filter(
      (t) => t.status === "pending" && t.dependsOn.every((d) => doneSet.has(d))
    ).length;
  }, [activePlan]);

  const activePlanRunningCount = activePlan?.tasks.filter((t) => t.status === "running").length ?? 0;

  const handleRequestDeleteProject = (projId: string, name: string, planCount: number) => {
    openConfirm({
      title: `移除工作空间「${name}」`,
      description:
        planCount > 0
          ? `确定移除该工作空间及其关联的 ${planCount} 个工作流记录吗？（不会删除本地文件）`
          : "确定从工作台移除该工作空间吗？（不会删除本地文件）",
      confirmText: "确认移除",
      danger: true,
      onConfirm: async () => {
        const data = await api.deleteProject(projId);
        setSnapshot(data);
        setPinnedIds([]);
        setFocusedTaskId(null);
        showToast("info", `已移除空间「${name}」`);
      },
    });
  };

  const handleRequestDeletePlan = () => {
    if (!activePlan) return;
    const planId = activePlan.id;
    const planTitle = activePlan.title;
    openConfirm({
      title: `删除计划「${planTitle}」`,
      description: "确定删除当前编排计划及其所有子任务记录吗？此操作不可撤销。",
      confirmText: "确认删除",
      danger: true,
      onConfirm: async () => {
        const data = await api.deletePlan(planId);
        setSnapshot(data);
        setPinnedIds([]);
        setFocusedTaskId(null);
        showToast("info", `已删除计划「${planTitle}」`);
      },
    });
  };

  const handleRequestDeleteTask = (task: TaskItem) => {
    openConfirm({
      title: `删除子任务「${task.title}」`,
      description: "确定从当前计划中删除该子任务吗？其历史日志记录将一并移除。",
      confirmText: "确认删除",
      danger: true,
      onConfirm: async () => {
        const data = await api.deleteTask(task.id);
        setSnapshot(data);
        setPinnedIds((prev) => prev.filter((id) => id !== task.id));
        if (focusedTaskId === task.id) setFocusedTaskId(null);
        showToast("info", `已删除任务「${task.title}」`);
      },
    });
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePlan) return;
    try {
      const res = await api.addTask(activePlan.id, {
        title: newTaskTitle.trim(),
        role: newTaskRole.trim() || undefined,
        description: newTaskDesc.trim(),
        prompt: newTaskPrompt.trim(),
        executor: newTaskExec,
        sandbox: newTaskSandbox,
        model: newTaskModel.trim() || undefined,
        reasoningEffort: newTaskEffort.trim() || undefined,
      });
      setSnapshot(res.snapshot);
      setShowAddTask(false);
      setNewTaskTitle("");
      setNewTaskRole("");
      setNewTaskDesc("");
      setNewTaskPrompt("");
      setNewTaskModel("");
      setNewTaskEffort("");
      setPinnedIds((prev) => [res.createdTaskId, ...prev].slice(0, 4));
      showToast("success", "已添加任务并自动上墙");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const statsScope = viewMode === "global" ? snapshot?.stats.global : snapshot?.stats.plan;
  const codexBin = snapshot?.executors.codex;
  const claudeBin = snapshot?.executors.claude;

  const railFilterOptions: Array<{ key: RailFilter; label: string; count: number }> = [
    { key: "all", label: "全部", count: railCounts.all },
    { key: "running", label: "运行", count: railCounts.running },
    { key: "awaiting_review", label: "待验收", count: railCounts.awaiting_review },
    { key: "pending", label: "待办", count: railCounts.pending },
    { key: "done", label: "完成", count: railCounts.done },
    ...(railCounts.failed > 0 ? [{ key: "failed" as const, label: "失败", count: railCounts.failed }] : []),
  ];

  return (
    <div className="wb-shell">
      {/* Collapsible Left Sidebar: Global Overview + Projects + Plans */}
      <aside className={`wb-sidebar ${sidebarCollapsed ? "collapsed" : ""}`}>
        <div className="wb-brand">
          <div className="wb-brand-title">
            <span className="wb-logo-box">AW</span>
            <span>AI Workbench</span>
          </div>
          <div className="wb-brand-status">
            <span
              className={`dot ${sseConnected ? "dot-ok" : "dot-err"}`}
              title={sseConnected ? "SSE 实时通道已连接" : "SSE 连接断开，正在重连..."}
            />
          </div>
        </div>

        <div className="wb-nav-section">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ width: "100%", marginBottom: 4 }}
            onClick={() => setShowQuickTask(true)}
          >
            <Zap size={13} />
            <span>快速发起即时任务</span>
          </button>

          <button
            type="button"
            className={`nav-item ${viewMode === "global" ? "active" : ""}`}
            onClick={() => {
              setViewMode("global");
              setFocusedTaskId(null);
            }}
          >
            <span className="nav-item-title">
              <Activity size={14} style={{ flexShrink: 0 }} />
              <span className="nav-item-title-text">全局活跃总览</span>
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
          {/* Spaces */}
          <div className="wb-sidebar-group">
            <div className="wb-section-head">
              <span className="wb-section-head-title">工作空间 ({snapshot?.projects.length ?? 0})</span>
              <button
                type="button"
                className="btn btn-ghost btn-icon-sm"
                onClick={() => setShowAddProject(true)}
                title="新建工作空间（免填路径或绑定本地目录）"
                aria-label="新建工作空间"
              >
                <Plus size={13} />
              </button>
            </div>
            {(snapshot?.projects ?? []).length === 0 ? (
              <div className="wb-sidebar-empty">
                暂无空间。点击上方「快速发起即时任务」会自动创建通用空间，或点 + 新建专属场景空间。
              </div>
            ) : (
              (snapshot?.projects ?? []).map((proj) => {
                const isActive = viewMode === "plan" && proj.id === snapshot?.activeProjectId;
                const kindLabel = SPACE_KIND_SHORT[proj.kind ?? (proj.isGitRepo ? "dev" : "general")];
                return (
                  <div key={proj.id} className="nav-row has-action">
                    <button
                      type="button"
                      className={`nav-item ${isActive ? "active" : ""}`}
                      title={`${proj.name} (${kindLabel})\n${proj.path}`}
                      onClick={async () => {
                        setViewMode("plan");
                        setFocusedTaskId(null);
                        setRailFilter("all");
                        const data = await api.selectProject(proj.id);
                        setSnapshot(data);
                        setPinnedIds([]);
                      }}
                    >
                      <div className="nav-item-main">
                        <span className="nav-item-title">
                          {renderSpaceIcon(proj.kind ?? (proj.isGitRepo ? "dev" : "general"), 13)}
                          <span className="nav-item-title-text">{proj.name}</span>
                        </span>
                        <span className="nav-item-sub">
                          {kindLabel}
                          {proj.isGitRepo ? ` · ${proj.gitBranch || "git"}` : ""}
                          {" · "}
                          {proj.planCount} 工作流
                        </span>
                      </div>
                      <div className="nav-badges">
                        {proj.runningCount > 0 && (
                          <span className="status-badge status-running">{proj.runningCount}</span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      className="nav-row-action"
                      title={`移除空间「${proj.name}」`}
                      aria-label={`移除空间 ${proj.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRequestDeleteProject(proj.id, proj.name, proj.planCount);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Plans / Workflows under active space */}
          <div className="wb-sidebar-group">
            <div className="wb-section-head">
              <span
                className="wb-section-head-title"
                title={activeProject ? `${activeProject.name} · 工作流` : "全部工作流"}
              >
                {activeProject ? `${activeProject.name} · 工作流` : "全部工作流"} ({projectPlans.length})
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-icon-sm"
                onClick={() => setShowNewPlan(true)}
                title="新建模板或 AI 拆解工作流"
                aria-label="新建工作流"
              >
                <Plus size={13} />
              </button>
            </div>
            {projectPlans.length === 0 ? (
              <div className="wb-sidebar-empty">当前空间还没有工作流。可点击 + 选择模板或直接发起即时任务。</div>
            ) : (
              projectPlans.map((pl) => {
                const isActive = viewMode === "plan" && pl.id === activePlan?.id;
                const isQuick = pl.planKind === "quick";
                return (
                  <button
                    key={pl.id}
                    type="button"
                    className={`nav-item ${isActive ? "active" : ""}`}
                    title={pl.title}
                    onClick={async () => {
                      setViewMode("plan");
                      setFocusedTaskId(null);
                      setRailFilter("all");
                      const data = await api.selectPlan(pl.id);
                      setSnapshot(data);
                      setPinnedIds([]);
                    }}
                  >
                    <div className="nav-item-main">
                      <span className="nav-item-title">
                        {isQuick && <Zap size={12} style={{ color: "var(--accent)", flexShrink: 0 }} />}
                        <span className="nav-item-title-text">{pl.title}</span>
                      </span>
                      <span className="nav-item-sub">
                        {pl.counts.done}/{pl.counts.total} 完成 ·{" "}
                        {isQuick ? "即时流" : pl.concurrencyMode === "parallel" ? "并行" : "串行"}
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
        {/* Layer 1: Primary Global Header */}
        <header className="wb-header">
          <div className="wb-header-left">
            <button
              type="button"
              className={`btn btn-ghost btn-icon ${!sidebarCollapsed ? "is-active" : ""}`}
              onClick={() => setSidebarCollapsed((v) => !v)}
              title={sidebarCollapsed ? "展开左侧导航栏" : "折叠左侧导航栏"}
              aria-label={sidebarCollapsed ? "展开左侧导航栏" : "折叠左侧导航栏"}
            >
              <PanelLeft size={15} />
            </button>

            <h1
              className="wb-header-title"
              title={
                viewMode === "global"
                  ? "跨空间全局活跃总览"
                  : activePlan
                    ? `${activePlan.title}\n${activePlan.workdir}`
                    : "AI Workbench 全能工作台"
              }
            >
              {viewMode === "global"
                ? "跨空间全局活跃总览"
                : activePlan
                  ? activePlan.title
                  : "欢迎使用 AI Workbench 全能工作台"}
            </h1>

            {viewMode === "plan" && activePlan && (
              <>
                <span className={`status-badge status-${activePlan.status}`}>
                  {PLAN_STATUS_LABELS[activePlan.status] ?? activePlan.status}
                </span>
                {planProgress.total > 0 && (
                  <div
                    className="progress-wrap"
                    style={{ width: 120 }}
                    title={`已完成 ${planProgress.done} / ${planProgress.total} 个子任务 (${planProgress.pct}%)`}
                  >
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${planProgress.pct}%` }} />
                    </div>
                    <span className="progress-label">
                      {planProgress.done}/{planProgress.total}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="wb-header-right">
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
                  <strong>{formatDuration(statsScope.total.durationMs)}</strong>
                </span>
                {statsScope.total.costUsd > 0 && (
                  <>
                    <span>·</span>
                    <span>
                      <strong>${statsScope.total.costUsd.toFixed(3)}</strong>
                    </span>
                  </>
                )}
              </div>
            )}

            {/* Executor Probes -> click to open Local Config Inspector directly */}
            <button
              type="button"
              className="pill pill-btn"
              onClick={() => setLocalConfigTab("codex")}
              title={
                codexBin?.available
                  ? `Codex ${codexBin.version} · 模型: ${snapshot?.localConfigs?.codex.defaultModel || "默认"} · MCP: ${snapshot?.localConfigs?.codex.mcpServers.filter((m) => m.enabled).length ?? 0} · Skills: ${snapshot?.localConfigs?.codex.skills.length ?? 0}\n点击查看与刷新本地配置`
                  : codexBin?.error || "点击查看 Codex 本地配置"
              }
            >
              <span className={`dot ${codexBin?.available ? "dot-ok" : "dot-err"}`} />
              <span>Codex {codexBin?.available ? shortVersion(codexBin.version) : "✗"}</span>
              {snapshot?.localConfigs?.codex && (
                <span className="pill-meta">
                  {snapshot.localConfigs.codex.mcpServers.filter((m) => m.enabled).length}M/
                  {snapshot.localConfigs.codex.skills.length}S
                </span>
              )}
            </button>

            <button
              type="button"
              className="pill pill-btn"
              onClick={() => setLocalConfigTab("claude")}
              title={
                claudeBin?.available
                  ? `Claude ${claudeBin.version} · 模型: ${snapshot?.localConfigs?.claude.defaultModel || "默认"} · MCP: ${snapshot?.localConfigs?.claude.mcpServers.filter((m) => m.enabled).length ?? 0} · Skills: ${snapshot?.localConfigs?.claude.skills.length ?? 0}\n点击查看与刷新本地配置`
                  : claudeBin?.error || "点击查看 Claude Code 本地配置"
              }
            >
              <span className={`dot ${claudeBin?.available ? "dot-ok" : "dot-err"}`} />
              <span>Claude {claudeBin?.available ? shortVersion(claudeBin.version) : "✗"}</span>
              {snapshot?.localConfigs?.claude && (
                <span className="pill-meta">
                  {snapshot.localConfigs.claude.mcpServers.filter((m) => m.enabled).length}M/
                  {snapshot.localConfigs.claude.skills.length}S
                </span>
              )}
            </button>

            <span className="wb-header-divider" />

            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => void toggleNotifications()}
              title={notifyEnabled ? "已开启桌面完成提醒（点击关闭）" : "点击开启任务完成/失败桌面提醒"}
              aria-label="切换桌面通知"
            >
              {notifyEnabled ? <Bell size={14} /> : <BellOff size={14} />}
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              title="切换暗色/亮色主题"
              aria-label="切换主题"
            >
              {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => void fetchState()}
              title="刷新状态"
              aria-label="刷新状态"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </header>

        {/* Layer 2: Unified Plan Controls & Wall Layout Action Bar */}
        {(viewMode === "global" || activePlan) && (
          <div className="wb-subbar">
            <div className="wb-subbar-left">
              {viewMode === "plan" && activePlan ? (
                <>
                  <button
                    type="button"
                    className={`btn btn-ghost btn-sm ${!railCollapsed ? "is-active" : ""}`}
                    onClick={() => setRailCollapsed((v) => !v)}
                    title={railCollapsed ? "展开任务流水线" : "折叠任务流水线"}
                  >
                    <ListTodo size={13} />
                    <span>任务 ({activePlan.tasks.length})</span>
                  </button>

                  <span className="wb-header-divider" />

                  <div className="seg-group">
                    <button
                      type="button"
                      className={`seg-btn ${activePlan.concurrencyMode === "serial" ? "active" : ""}`}
                      onClick={async () => {
                        const data = await api.updatePlanConfig(activePlan.id, {
                          concurrencyMode: "serial",
                        });
                        setSnapshot(data);
                      }}
                    >
                      串行
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${activePlan.concurrencyMode === "parallel" ? "active" : ""}`}
                      onClick={async () => {
                        const patch: Record<string, unknown> = { concurrencyMode: "parallel" };
                        if (snapshot?.activePlanIsGitRepo && !activePlan.useWorktree) {
                          patch.useWorktree = true;
                        }
                        const data = await api.updatePlanConfig(activePlan.id, patch);
                        setSnapshot(data);
                      }}
                    >
                      <Zap size={11} /> 并行
                    </button>
                  </div>

                  <PlanSettingsPopover
                    plan={activePlan}
                    isGitRepo={Boolean(snapshot?.activePlanIsGitRepo)}
                    localConfigs={snapshot?.localConfigs}
                    onUpdateConfig={async (patch) => {
                      const data = await api.updatePlanConfig(activePlan.id, patch);
                      setSnapshot(data);
                    }}
                    onRequestDeletePlan={handleRequestDeletePlan}
                    onToast={showToast}
                  />
                </>
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <LayoutGrid size={13} style={{ color: "var(--accent)" }} />
                  <span style={{ fontSize: 12, fontWeight: 500, color: "var(--text-2)" }}>
                    跨空间活跃监控墙
                  </span>
                  <span className="mono-chip">{wallTiles.length} 个窗格</span>
                </div>
              )}
            </div>

            <div className="wb-subbar-right">
              {viewMode === "plan" && activePlan && (
                <>
                  {readyTasksCount > 0 && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={async () => {
                        try {
                          const res = await api.runReadyInPlan(activePlan.id);
                          setSnapshot(res.snapshot);
                          showToast(
                            "info",
                            `已启动 ${res.startedIds.length} 个实例：${res.startedTitles.join("、")}`
                          );
                        } catch (err) {
                          showToast("error", err instanceof Error ? err.message : String(err));
                        }
                      }}
                    >
                      <Play size={12} />
                      {activePlan.concurrencyMode === "parallel"
                        ? `并行启动 (${readyTasksCount})`
                        : "启动下一步"}
                    </button>
                  )}

                  {activePlanRunningCount > 0 && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={async () => {
                        const res = await api.stopAllInPlan(activePlan.id);
                        setSnapshot(res.snapshot);
                        showToast("info", `已中止 ${res.stoppedIds.length} 个运行中的实例`);
                      }}
                    >
                      <Square size={11} /> 全部中止 ({activePlanRunningCount})
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setNewTaskExec(activePlan.defaultExecutor);
                      setNewTaskSandbox(activePlan.defaultSandbox);
                      setNewTaskModel("");
                      setNewTaskEffort("");
                      setShowAddTask(true);
                    }}
                  >
                    <Plus size={12} /> 添加任务
                  </button>

                  <span className="wb-header-divider" />
                </>
              )}

              {isFocusActive && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setFocusedTaskId(null)}
                  title="退出单窗格最大化聚焦 (Esc)"
                >
                  <Minimize2 size={12} /> 退出聚焦
                </button>
              )}

              {pinnedIds.length > 0 && viewMode === "plan" && !isFocusActive && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setPinnedIds([])}
                  title="取消全部钉选，恢复自动填充监控墙"
                >
                  恢复自动 ({pinnedIds.length})
                </button>
              )}

              <div className="seg-group" title="监控墙分屏布局">
                {(["auto", "1", "2", "4"] as WallLayout[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`seg-btn ${!isFocusActive && wallLayout === mode ? "active" : ""}`}
                    onClick={() => {
                      setFocusedTaskId(null);
                      setWallLayout(mode);
                    }}
                  >
                    {mode === "auto" ? "自动" : `${mode} 格`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Main Workspace Body */}
        <div className="wb-content">
          {/* Collapsible Task Pipeline Rail (in Plan view) */}
          {viewMode === "plan" && activePlan && (
            <section className={`wb-task-rail ${railCollapsed ? "collapsed" : ""}`}>
              <div className="wb-rail-head">
                <div className="wb-rail-head-top">
                  <span className="wb-rail-title">
                    任务流水线
                    <span className="mono-chip">{planProgress.pct}%</span>
                  </span>
                  <span className="wb-rail-hint">点卡片钉选上墙</span>
                </div>

                {planProgress.total > 0 && (
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${planProgress.pct}%` }} />
                  </div>
                )}

                <div className="rail-filters">
                  {railFilterOptions.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      className={`filter-pill ${railFilter === opt.key ? "active" : ""}`}
                      onClick={() => setRailFilter(opt.key)}
                    >
                      <span>{opt.label}</span>
                      {opt.count > 0 && <span className="filter-pill-count">{opt.count}</span>}
                    </button>
                  ))}
                </div>
              </div>

              <div className="wb-rail-list">
                {activePlan.tasks.length === 0 ? (
                  <div className="empty-box" style={{ padding: 20 }}>
                    <p>暂无子任务</p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setShowAddTask(true)}
                    >
                      <Plus size={12} /> 添加子任务
                    </button>
                  </div>
                ) : filteredRailTasks.length === 0 ? (
                  <div className="wb-sidebar-empty" style={{ textAlign: "center", padding: "20px 8px" }}>
                    当前筛选下暂无任务。
                  </div>
                ) : (
                  filteredRailTasks.map((t) => {
                    const isPinned = pinnedIds.includes(t.id);
                    const isRun = t.status === "running";
                    const depTasks = t.dependsOn
                      .map((depId) => taskOrderMap.get(depId))
                      .filter((x): x is TaskItem => Boolean(x));
                    const depsReady =
                      depTasks.length > 0 &&
                      depTasks.every((d) => d.status === "done" || d.status === "skipped");

                    return (
                      <div
                        key={t.id}
                        className={`rail-task-card ${isPinned ? "pinned" : ""} ${isRun ? "is-running" : ""}`}
                        onClick={() => {
                          if (focusedTaskId && focusedTaskId !== t.id) {
                            setFocusedTaskId(t.id);
                          } else {
                            togglePin(t.id);
                          }
                        }}
                      >
                        <div className="rail-task-top">
                          <span className="rail-task-num">{t.order}</span>
                          <span className="rail-task-title">{t.title}</span>
                          <span className={`status-badge status-${t.status}`}>
                            {isRun && <span className="dot dot-pulse" />}
                            {TASK_STATUS_SHORT[t.status] ?? t.status}
                          </span>
                        </div>

                        <div className="rail-task-foot">
                          <div className="rail-task-meta">
                            <span className={`exec-badge exec-${t.executor}`}>
                              {t.executor === "claude" ? "Claude" : "Codex"}
                            </span>
                            {t.role && <span className="role-chip">{t.role}</span>}
                            {depTasks.length > 0 && (
                              <span
                                className={`dep-chip ${depsReady ? "is-ready" : ""}`}
                                title={`前置依赖${t.injectUpstreamContext !== false ? "（自动接力上下文）" : ""}：${depTasks.map((d) => `#${d.order} ${d.title}`).join("、")}`}
                              >
                                <Link2 size={9} />
                                {depTasks.map((d) => `#${d.order}`).join(",")}
                              </span>
                            )}
                            {(t.model || t.reasoningEffort) && (
                              <span className="mono-chip">
                                {t.model || "默认"}
                                {t.reasoningEffort ? `·${t.reasoningEffort}` : ""}
                              </span>
                            )}
                            {t.worktreeBranch && (
                              <span className="mono-chip" title={t.worktreeBranch}>
                                <GitBranch size={9} />
                                {t.worktreeMerged ? "已合并" : "WT"}
                              </span>
                            )}
                            {isPinned && <Pin size={11} style={{ color: "var(--accent)", flexShrink: 0 }} />}
                          </div>

                          <button
                            type="button"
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
            {wallTiles.length === 0 ? (
              <div className="empty-box">
                <div className="empty-icon-wrap">
                  <LayoutGrid size={20} />
                </div>
                <h3>
                  {viewMode === "global"
                    ? "当前没有活跃的跨空间任务"
                    : activePlan
                      ? "添加任务即可在这里运行并直接查看渲染成果"
                      : "开始你的全能 AI 协同工作流"}
                </h3>
                <p>
                  无论是深度调研、文档创作、多角色脑暴、数据分析、AI 音视频策划还是软件开发，都可以一键发起即时任务或套用场景模板并行推进。
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", marginTop: 4 }}>
                  <button type="button" className="btn btn-primary" onClick={() => setShowQuickTask(true)}>
                    <Zap size={14} /> 快速发起即时任务
                  </button>
                  <button type="button" className="btn" onClick={() => setShowNewPlan(true)}>
                    <Plus size={14} /> 模板 / AI 拆解工作流
                  </button>
                  <button type="button" className="btn" onClick={() => setShowAddProject(true)}>
                    <Sparkles size={14} /> 新建工作空间
                  </button>
                </div>
              </div>
            ) : (
              <div className={`wall-grid ${effectiveColsClass}`}>
                {wallTiles.map(({ task, breadcrumb, isGitRepo }) => (
                  <InstanceTile
                    key={task.id}
                    task={task}
                    breadcrumb={breadcrumb}
                    isGitRepo={isGitRepo}
                    pinned={pinnedIds.includes(task.id)}
                    focused={focusedTaskId === task.id}
                    liveLogs={liveLogsMap[task.id] ?? task.logs}
                    localConfigs={snapshot?.localConfigs}
                    planExecutorModels={viewMode === "plan" ? activePlan?.executorModels : undefined}
                    planExecutorEfforts={viewMode === "plan" ? activePlan?.executorEfforts : undefined}
                    onTogglePin={() => togglePin(task.id)}
                    onToggleFocus={() =>
                      setFocusedTaskId((cur) => (cur === task.id ? null : task.id))
                    }
                    onRequestDeleteTask={handleRequestDeleteTask}
                    onRefreshState={() => void fetchState()}
                    onToast={showToast}
                  />
                ))}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Create Space Modal */}
      {showAddProject && (
        <SpaceModal
          onClose={() => setShowAddProject(false)}
          onCreated={(nextSnap) => {
            setSnapshot(nextSnap);
            setViewMode("plan");
            setPinnedIds([]);
            setFocusedTaskId(null);
            setRailFilter("all");
          }}
          onToast={showToast}
        />
      )}

      {/* Quick Instant Task Modal */}
      {showQuickTask && (
        <QuickTaskModal
          spaces={snapshot?.projects ?? []}
          defaultSpaceId={activeProject?.id}
          defaultExecutor={activeProject?.defaultExecutor || "claude"}
          defaultSandbox={activeProject?.defaultSandbox || "workspace-write"}
          localConfigs={snapshot?.localConfigs}
          onClose={() => setShowQuickTask(false)}
          onCreated={(createdTaskId, nextSnap) => {
            setSnapshot(nextSnap);
            setViewMode("plan");
            setFocusedTaskId(null);
            setRailFilter("all");
            setPinnedIds((prev) => [createdTaskId, ...prev.filter((id) => id !== createdTaskId)].slice(0, 4));
          }}
          onToast={showToast}
        />
      )}

      {/* New / Template / AI Draft Plan Modal */}
      {showNewPlan && (
        <PlanDraftModal
          defaultWorkdir={activeProject?.path || activePlan?.workdir || ""}
          defaultProjectId={activeProject?.id}
          defaultSpaceKind={activeProject?.kind ?? (activeProject?.isGitRepo ? "dev" : "general")}
          isGitRepo={Boolean(activeProject?.isGitRepo ?? snapshot?.activePlanIsGitRepo)}
          defaultExecutor={activeProject?.defaultExecutor || "codex"}
          defaultSandbox={activeProject?.defaultSandbox || "workspace-write"}
          templates={snapshot?.templates ?? []}
          localConfigs={snapshot?.localConfigs}
          onClose={() => setShowNewPlan(false)}
          onCreated={() => {
            setViewMode("plan");
            setPinnedIds([]);
            setFocusedTaskId(null);
            setRailFilter("all");
            void fetchState();
          }}
          onTemplatesChanged={() => void fetchState()}
          onToast={showToast}
        />
      )}

      {/* Local Claude Code & Codex Config Inspector Modal */}
      {localConfigTab && snapshot?.localConfigs && (
        <LocalConfigModal
          initialTab={localConfigTab}
          executors={snapshot.executors}
          localConfigs={snapshot.localConfigs}
          workdir={activePlan?.workdir || activeProject?.path || null}
          onClose={() => setLocalConfigTab(null)}
          onRefreshed={() => void fetchState()}
          onToast={showToast}
        />
      )}

      {/* Add Task Modal */}
      {showAddTask && activePlan && (
        <div
          className="modal-backdrop"
          onClick={(e) => e.target === e.currentTarget && setShowAddTask(false)}
        >
          <div className="modal-dialog" style={{ maxWidth: 540 }}>
            <div className="modal-head">
              <h3>添加子任务</h3>
              <button
                type="button"
                className="btn btn-ghost btn-icon-sm"
                onClick={() => setShowAddTask(false)}
                aria-label="关闭"
              >
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleAddTask} style={{ display: "flex", flexDirection: "column", gap: 11 }}>
              <div className="form-grid-2">
                <div className="form-field">
                  <label>任务标题</label>
                  <input
                    type="text"
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    required
                    autoFocus
                  />
                </div>
                <div className="form-field">
                  <label>专家角色标签（可选）</label>
                  <input
                    type="text"
                    value={newTaskRole}
                    onChange={(e) => setNewTaskRole(e.target.value)}
                    placeholder="例如：调研员 / 魔鬼代言人 / 分镜师"
                  />
                </div>
              </div>
              <div className="form-field">
                <label>说明（可选）</label>
                <input
                  type="text"
                  value={newTaskDesc}
                  onChange={(e) => setNewTaskDesc(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label>派发指令 (Prompt)</label>
                <textarea
                  rows={4}
                  value={newTaskPrompt}
                  onChange={(e) => setNewTaskPrompt(e.target.value)}
                  required
                />
              </div>
              <div className="form-grid-2">
                <div className="form-field">
                  <label>执行器</label>
                  <select
                    value={newTaskExec}
                    onChange={(e) => {
                      setNewTaskExec(e.target.value as ExecutorType);
                      setNewTaskModel("");
                      setNewTaskEffort("");
                    }}
                  >
                    <option value="codex">Codex CLI</option>
                    <option value="claude">Claude Code</option>
                  </select>
                </div>
                <div className="form-field">
                  <label>沙箱权限</label>
                  <select
                    value={newTaskSandbox}
                    onChange={(e) => setNewTaskSandbox(e.target.value as SandboxMode)}
                  >
                    <option value="workspace-write">workspace-write</option>
                    <option value="read-only">read-only</option>
                    <option value="danger-full-access">danger-full-access</option>
                  </select>
                </div>
              </div>
              <ModelEffortPicker
                executor={newTaskExec}
                localConfig={snapshot?.localConfigs ? snapshot.localConfigs[newTaskExec] : undefined}
                model={newTaskModel}
                effort={newTaskEffort}
                inheritedModel={activePlan.executorModels?.[newTaskExec]}
                inheritedEffort={activePlan.executorEfforts?.[newTaskExec]}
                onModelChange={setNewTaskModel}
                onEffortChange={setNewTaskEffort}
                modelLabel="模型配置（可选）"
                effortLabel="思考等级（可选）"
              />
              <div className="modal-footer">
                <button type="button" className="btn btn-sm" onClick={() => setShowAddTask(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  添加并上墙
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Confirmation Dialog */}
      <ConfirmDialog
        dialog={confirmDialog}
        busy={confirmBusy}
        onClose={() => setConfirmDialog(null)}
      />

      {/* Stacked Toasts */}
      <ToastStack items={toasts} onDismiss={dismissToast} />
    </div>
  );
};
