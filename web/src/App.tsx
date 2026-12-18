import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Bell,
  BellOff,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Code2,
  Compass,
  Download,
  Edit3,
  FileCode2,
  FileDiff,
  FileText,
  Film,
  FolderArchive,
  GitBranch,
  GitMerge,
  Image as ImageIcon,
  LayoutGrid,
  LayoutTemplate,
  Library,
  ListPlus,
  Minimize2,
  Moon,
  Music,
  Palette,
  PanelLeft,
  Paperclip,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Square,
  Sun,
  Terminal,
  Trash2,
  WifiOff,
  Zap,
} from "lucide-react";
import {
  api,
  formatDuration,
  formatTokens,
  shortVersion,
  type ExecutorType,
  type LogEntry,
  type ProjectSummary,
  type SpaceKind,
  type TaskArtifact,
  type TaskDiffResult,
  type TaskItem,
  type WorkbenchSnapshot,
} from "./api";
import { CommandPalette, type StageTab } from "./components/CommandPalette";
import { ConfirmDialog, type ConfirmDialogState } from "./components/ConfirmDialog";
import { DeliverablesView } from "./components/DeliverablesView";
import { DiffViewer } from "./components/DiffViewer";
import { InstanceTile, type SequencedLogEntry } from "./components/InstanceTile";
import { LocalConfigModal } from "./components/LocalConfigModal";
import { PlanDraftModal } from "./components/PlanDraftModal";
import { PlanSettingsPopover } from "./components/PlanSettingsPopover";
import { QuickCommandComposer } from "./components/QuickCommandComposer";
import { QuickTaskModal } from "./components/QuickTaskModal";
import { SpaceModal } from "./components/SpaceModal";
import { TaskEditorDrawer } from "./components/TaskEditorDrawer";
import { ToastStack, type ToastItemData, type ToastKind } from "./components/ToastStack";
import { ElapsedTimer } from "./components/ui/ElapsedTimer";
import { hasOpenOverlay } from "./components/ui/ModalShell";
import { Popover } from "./components/ui/Popover";

const SPACE_KIND_SHORT: Record<SpaceKind, string> = {
  general: "通用",
  research: "调研写作",
  creative: "创意媒体",
  knowledge: "知识库",
  dev: "研发",
};

const PLAN_STATUS_LABELS: Record<string, string> = {
  pending_confirmation: "待确认",
  approved: "已确认",
  in_progress: "进行中",
  completed: "已完成",
  paused: "已暂停",
};

const TASK_STATUS_SHORT: Record<string, string> = {
  running: "运行中",
  awaiting_review: "待验收",
  done: "已完成",
  failed: "失败",
  skipped: "已跳过",
  pending: "待办",
};

type WallLayout = "auto" | "1" | "2" | "4";
type StatusFilter = "all" | "running" | "awaiting_review" | "pending" | "done" | "failed";
type AssetFilter = "all" | "image" | "doc" | "media" | "other";

interface TabScope {
  projectId?: string | null;
  planId?: string | null;
  workdir?: string | null;
}

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const MOD_KEY = isMac ? "⌘" : "Ctrl";

function renderSpaceIcon(kind?: SpaceKind, size = 14) {
  switch (kind) {
    case "research":
      return <BookOpen size={size} strokeWidth={1.6} aria-hidden="true" />;
    case "creative":
      return <Palette size={size} strokeWidth={1.6} aria-hidden="true" />;
    case "knowledge":
      return <Library size={size} strokeWidth={1.6} aria-hidden="true" />;
    case "dev":
      return <Code2 size={size} strokeWidth={1.6} aria-hidden="true" />;
    default:
      return <Compass size={size} strokeWidth={1.6} aria-hidden="true" />;
  }
}

function formatIndex(order: number): string {
  return String(order).padStart(2, "0");
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getDefaultStageForSpace(
  kind: SpaceKind,
  isGitRepo: boolean,
  tasks: TaskItem[]
): StageTab {
  const hasRunning = tasks.some((t) => t.status === "running");
  const hasAwaiting = tasks.some((t) => t.status === "awaiting_review");
  if (kind === "dev") {
    if (hasRunning) return "monitor";
    if (hasAwaiting && isGitRepo) return "diff";
    return tasks.some((t) => t.lastMessage?.trim() || (t.artifacts?.length ?? 0) > 0)
      ? "deliverables"
      : "monitor";
  }
  if (kind === "research" || kind === "creative" || kind === "knowledge") {
    return "deliverables";
  }
  return hasRunning ? "monitor" : "deliverables";
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("ai-wb-theme");
    return saved === "light" ? "light" : "dark";
  });
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 960px)").matches : false
  );
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem("ai-wb-sidebar-collapsed") === "1"
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);

  const sidebarCollapsed = isNarrowViewport ? !mobileSidebarOpen : desktopSidebarCollapsed;
  const toggleSidebar = useCallback(() => {
    if (isNarrowViewport) {
      setMobileSidebarOpen((v) => !v);
    } else {
      setDesktopSidebarCollapsed((v) => !v);
    }
  }, [isNarrowViewport]);
  const closeMobileSidebar = useCallback(() => {
    if (isNarrowViewport) setMobileSidebarOpen(false);
  }, [isNarrowViewport]);

  // Core server snapshot & tab-isolated scope
  const [snapshot, setSnapshot] = useState<WorkbenchSnapshot | null>(null);
  const scopeRef = useRef<TabScope>({});
  const [viewMode, setViewMode] = useState<"global" | "space">("space");
  const [spaceMode, setSpaceMode] = useState<"quick" | "workflow">("workflow");
  const [stageTab, setStageTab] = useState<StageTab>("deliverables");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [showQuickComposerOverride, setShowQuickComposerOverride] = useState(false);

  // Monitoring wall state
  const [wallLayout, setWallLayout] = useState<WallLayout>("auto");
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  // Sequenced real-time logs
  const logSeqRef = useRef(1);
  const [liveLogsMap, setLiveLogsMap] = useState<Record<string, SequencedLogEntry[]>>({});

  // Connection & notifications
  const [sseConnected, setSseConnected] = useState(false);
  const [sseHasEverConnected, setSseHasEverConnected] = useState(false);
  const wasConnectedRef = useRef(false);
  const [notifyEnabled, setNotifyEnabled] = useState<boolean>(
    () =>
      typeof Notification !== "undefined" &&
      Notification.permission === "granted" &&
      localStorage.getItem("ai-wb-notify") !== "off"
  );
  const [toasts, setToasts] = useState<ToastItemData[]>([]);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Modals / Drawers / Popovers
  const [spaceMenuOpen, setSpaceMenuOpen] = useState(false);
  const [spaceModalState, setSpaceModalState] = useState<{
    open: boolean;
    editing: ProjectSummary | null;
  }>({ open: false, editing: null });
  const [showQuickTaskModal, setShowQuickTaskModal] = useState(false);
  const [planModalState, setPlanModalState] = useState<{
    open: boolean;
    initialMode: "template" | "ai" | "manual";
    initialTemplateId: string | null;
  }>({ open: false, initialMode: "template", initialTemplateId: null });
  const [taskDrawerState, setTaskDrawerState] = useState<{
    open: boolean;
    task: TaskItem | null;
  }>({ open: false, task: null });
  const [localConfigTab, setLocalConfigTab] = useState<ExecutorType | null>(null);
  const [showCommandPalette, setShowCommandPalette] = useState(false);

  // Stage-level deliverables / diff / assets local UI state
  const [stageResumeText, setStageResumeText] = useState("");
  const [stageActionBusy, setStageActionBusy] = useState(false);
  const [reviewNoteExpanded, setReviewNoteExpanded] = useState(false);
  const [editingReviewNote, setEditingReviewNote] = useState(false);
  const [reviewNoteDraft, setReviewNoteDraft] = useState("");
  const [stageDiff, setStageDiff] = useState<TaskDiffResult | null>(null);
  const [stageDiffLoading, setStageDiffLoading] = useState(false);
  const [assetFilter, setAssetFilter] = useState<AssetFilter>("all");
  const [assetQuery, setAssetQuery] = useState("");
  const [scanningAssets, setScanningAssets] = useState(false);
  const [planStatusBusy, setPlanStatusBusy] = useState(false);

  const notifyRef = useRef(notifyEnabled);
  notifyRef.current = notifyEnabled;
  const toastSeqRef = useRef(1);
  const lastPlanIdRef = useRef<string | null>(null);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback((kind: ToastKind, text: string) => {
    const id = toastSeqRef.current++;
    setToasts((prev) => [...prev.slice(-4), { id, kind, text }]);
  }, []);

  // Theme & sidebar persistence
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ai-wb-theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("ai-wb-sidebar-collapsed", desktopSidebarCollapsed ? "1" : "0");
  }, [desktopSidebarCollapsed]);

  // Auto-collapse sidebar on <=960px viewports without overwriting desktop preference
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 960px)");
    const syncNarrow = (matches: boolean) => {
      setIsNarrowViewport(matches);
      if (matches) setMobileSidebarOpen(false);
    };
    syncNarrow(mq.matches);
    const onChange = (e: MediaQueryListEvent) => syncNarrow(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const syncUrlWithScope = useCallback((nextScope: TabScope, nextView?: "global" | "space") => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.delete("workdir");
    if (nextScope.projectId) url.searchParams.set("project", nextScope.projectId);
    else url.searchParams.delete("project");
    if (nextScope.planId) url.searchParams.set("plan", nextScope.planId);
    else url.searchParams.delete("plan");
    if (nextView === "global") url.searchParams.set("view", "global");
    else url.searchParams.delete("view");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  // Merge logs while preserving monotonic _seq for existing entries
  const mergeSequencedLogs = useCallback((data: WorkbenchSnapshot) => {
    const allTasks: TaskItem[] = [
      ...(data.activePlan?.tasks ?? []),
      ...(data.globalActiveTasks ?? []).map((r) => r.task),
    ];
    if (allTasks.length === 0) return;

    setLiveLogsMap((prev) => {
      const next = { ...prev };
      for (const task of allTasks) {
        const cur = next[task.id];
        if (!cur || task.logs.length > cur.length || task.status !== "running") {
          const merged: SequencedLogEntry[] = task.logs.map((entry, idx) => {
            const old = cur?.[idx];
            if (
              old &&
              old.ts === entry.ts &&
              old.level === entry.level &&
              old.text === entry.text &&
              old._seq !== undefined
            ) {
              return old;
            }
            return { ...entry, _seq: logSeqRef.current++ };
          });
          next[task.id] = merged;
        }
      }
      return next;
    });
  }, []);

  const applySnapshot = useCallback(
    (data: WorkbenchSnapshot, explicitScope?: TabScope) => {
      const resolvedScope: TabScope = explicitScope ?? {
        projectId: data.activeProjectId,
        planId: data.activePlanId,
        workdir: data.activeProjectId ? null : data.scopedWorkdir ?? scopeRef.current.workdir,
      };
      scopeRef.current = resolvedScope;
      setSnapshot(data);
      mergeSequencedLogs(data);

      // Sync quick vs workflow mode when active plan switches
      if (data.activePlan) {
        setSpaceMode(data.activePlan.planKind === "quick" ? "quick" : "workflow");
      }
    },
    [mergeSequencedLogs]
  );

  // Scoped non-mutating state fetch (preserves per-tab isolation!)
  const fetchState = useCallback(
    async (overrideScope?: TabScope, opts?: { ensureProject?: boolean; updateUrl?: boolean }) => {
      const sc = overrideScope ?? scopeRef.current;
      try {
        const data = await api.getState(sc.planId, sc.projectId, {
          workdir: sc.workdir,
          ensureProject: opts?.ensureProject,
        });
        const nextScope: TabScope = {
          projectId: data.activeProjectId,
          planId: data.activePlanId,
          workdir: data.activeProjectId ? null : sc.workdir ?? null,
        };
        applySnapshot(data, nextScope);
        if (opts?.updateUrl) {
          syncUrlWithScope(nextScope, viewMode);
        }
        return data;
      } catch (err) {
        showToast(
          "error",
          `连接本地守护服务失败：${err instanceof Error ? err.message : String(err)}`
        );
        return null;
      }
    },
    [applySnapshot, showToast, syncUrlWithScope, viewMode]
  );

  // Initial boot: honor ?project=, ?plan=, ?workdir=, ?view=
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const planParam = params.get("plan");
    const projectParam = params.get("project");
    const workdirParam = params.get("workdir");
    const viewParam = params.get("view");

    if (viewParam === "global") {
      setViewMode("global");
    }

    const bootScope: TabScope = {
      planId: planParam || null,
      projectId: projectParam || null,
      workdir: !planParam && !projectParam && workdirParam ? workdirParam : null,
    };
    scopeRef.current = bootScope;

    void fetchState(bootScope, {
      ensureProject: Boolean(bootScope.workdir),
      updateUrl: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real-time SSE connection with reconnect catch-up
  useEffect(() => {
    const es = new EventSource("/api/events");

    es.addEventListener("connected", () => {
      setSseConnected(true);
      setSseHasEverConnected(true);
      if (wasConnectedRef.current) {
        // Reconnected after drop -> pull fresh state in this tab's scope
        void fetchState();
      }
      wasConnectedRef.current = true;
    });

    es.addEventListener("state_changed", () => {
      void fetchState();
    });

    es.addEventListener("task_log", (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          taskId: string;
          entry: LogEntry;
        };
        const sequenced: SequencedLogEntry = {
          ...payload.entry,
          _seq: logSeqRef.current++,
        };
        setLiveLogsMap((prev) => {
          const list = prev[payload.taskId] ?? [];
          const nextList = [...list, sequenced];
          if (nextList.length > 600) nextList.splice(0, nextList.length - 600);
          return { ...prev, [payload.taskId]: nextList };
        });
      } catch {
        // ignore malformed payload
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
        const execLabel = p.executor === "claude" ? "Claude Code" : "Codex CLI";
        const ok = p.status === "awaiting_review" || p.status === "done";
        showToast(
          ok ? "success" : "error",
          `${execLabel} ${ok ? "已完成" : "执行失败"}：${p.title}（${formatDuration(p.durationMs)}）`
        );
        if (
          notifyRef.current &&
          typeof Notification !== "undefined" &&
          Notification.permission === "granted"
        ) {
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

  // Derived scope entities
  const activeProject = useMemo(
    () =>
      snapshot?.activeProject ??
      snapshot?.projects.find((p) => p.id === snapshot.activeProjectId) ??
      null,
    [snapshot]
  );

  const activeSpaceKind: SpaceKind =
    activeProject?.kind ?? (activeProject?.isGitRepo ? "dev" : "general");

  const activePlan = snapshot?.activePlan ?? null;
  const activePlanIsGitRepo = Boolean(
    snapshot?.activePlanIsGitRepo ?? activeProject?.isGitRepo
  );
  const isQuickPlan = activePlan?.planKind === "quick";

  const spacePlans = useMemo(() => {
    if (!snapshot || !activeProject) return [];
    return snapshot.plans.filter((p) => p.projectId === activeProject.id);
  }, [snapshot, activeProject]);

  const quickPlanSummary = useMemo(
    () => spacePlans.find((p) => p.planKind === "quick") ?? null,
    [spacePlans]
  );

  const workflowPlans = useMemo(
    () => spacePlans.filter((p) => p.planKind !== "quick"),
    [spacePlans]
  );

  // Selected task in active plan (always valid if plan has tasks)
  const selectedTask = useMemo<TaskItem | null>(() => {
    if (!activePlan || activePlan.tasks.length === 0) return null;
    if (selectedTaskId) {
      const hit = activePlan.tasks.find((t) => t.id === selectedTaskId);
      if (hit) return hit;
    }
    const running = activePlan.tasks.find((t) => t.status === "running");
    const awaiting = activePlan.tasks.find((t) => t.status === "awaiting_review");
    return running ?? awaiting ?? activePlan.tasks[activePlan.tasks.length - 1] ?? activePlan.tasks[0];
  }, [activePlan, selectedTaskId]);

  // Auto-select smart default stage tab whenever activePlan.id changes
  useEffect(() => {
    const nextPlanId = activePlan?.id ?? null;
    if (nextPlanId !== lastPlanIdRef.current) {
      lastPlanIdRef.current = nextPlanId;
      if (activePlan) {
        const smart = getDefaultStageForSpace(
          activeSpaceKind,
          activePlanIsGitRepo,
          activePlan.tasks
        );
        setStageTab(smart);
        setShowQuickComposerOverride(false);
        setSelectedTaskId(null);
      }
    }
  }, [activePlan, activeSpaceKind, activePlanIsGitRepo]);

  // Guard diff tab if space is not a git repo
  useEffect(() => {
    if (stageTab === "diff" && !activePlanIsGitRepo && !selectedTask?.worktreeBranch) {
      setStageTab("deliverables");
    }
  }, [stageTab, activePlanIsGitRepo, selectedTask?.worktreeBranch]);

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

  // Reset stage review note editor when selectedTask changes
  useEffect(() => {
    setEditingReviewNote(false);
    setReviewNoteDraft(selectedTask?.reviewNotes ?? "");
    setStageResumeText("");
  }, [selectedTask?.id, selectedTask?.reviewNotes]);

  // Load diff for stage Diff view
  const loadStageDiff = useCallback(
    async (taskId: string) => {
      setStageDiffLoading(true);
      try {
        const res = await api.getTaskDiff(taskId);
        setStageDiff(res);
      } catch (err) {
        showToast("error", err instanceof Error ? err.message : String(err));
      } finally {
        setStageDiffLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (viewMode === "space" && stageTab === "diff" && selectedTask) {
      void loadStageDiff(selectedTask.id);
    }
  }, [viewMode, stageTab, selectedTask?.id, selectedTask?.status, loadStageDiff]);

  // Global keyboard shortcuts (Cmd/Ctrl+K, Cmd/Ctrl+J, [, 1/2/4/0, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setShowQuickTaskModal(true);
        return;
      }
      if (hasOpenOverlay()) return;
      if (e.key === "Escape") {
        if (focusedTaskId) {
          setFocusedTaskId(null);
        }
        return;
      }
      if (isEditableElement(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "[") {
        e.preventDefault();
        toggleSidebar();
      } else if (viewMode === "global" || stageTab === "monitor") {
        if (e.key === "1") {
          setFocusedTaskId(null);
          setWallLayout("1");
        } else if (e.key === "2") {
          setFocusedTaskId(null);
          setWallLayout("2");
        } else if (e.key === "4") {
          setFocusedTaskId(null);
          setWallLayout("4");
        } else if (e.key === "0") {
          setFocusedTaskId(null);
          setWallLayout("auto");
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusedTaskId, viewMode, stageTab, toggleSidebar]);

  // Task progress & counters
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

  const readyTasksCount = useMemo(() => {
    if (!activePlan) return 0;
    const doneSet = new Set(
      activePlan.tasks
        .filter((t) => t.status === "done" || t.status === "skipped")
        .map((t) => t.id)
    );
    return activePlan.tasks.filter(
      (t) => t.status === "pending" && t.dependsOn.every((d) => doneSet.has(d))
    ).length;
  }, [activePlan]);

  const activePlanRunningCount =
    activePlan?.tasks.filter((t) => t.status === "running").length ?? 0;

  // Monitoring wall tiles
  const wallTiles: Array<{
    task: TaskItem;
    allTasks: TaskItem[];
    index: number;
    projectLabel?: string;
    isGitRepo: boolean;
    spaceKind: SpaceKind;
  }> = useMemo(() => {
    if (!snapshot) return [];
    const projMap = new Map(snapshot.projects.map((p) => [p.id, p]));

    if (viewMode === "global") {
      const items = snapshot.globalActiveTasks.map((ref, idx) => {
        const proj = projMap.get(ref.projectId);
        return {
          task: ref.task,
          allTasks: [ref.task],
          index: idx,
          projectLabel: `${ref.projectName} / ${ref.planTitle}`,
          isGitRepo: Boolean(proj?.isGitRepo),
          spaceKind: proj?.kind ?? (proj?.isGitRepo ? "dev" : "general"),
        };
      });
      if (focusedTaskId) {
        const hit = items.find((i) => i.task.id === focusedTaskId);
        if (hit) return [hit];
      }
      const maxSlots = wallLayout === "1" ? 1 : wallLayout === "2" ? 2 : 4;
      return items.slice(0, maxSlots);
    }

    if (!activePlan || activePlan.tasks.length === 0) return [];
    const filtered =
      statusFilter === "all"
        ? activePlan.tasks
        : statusFilter === "done"
          ? activePlan.tasks.filter((t) => t.status === "done" || t.status === "skipped")
          : activePlan.tasks.filter((t) => t.status === statusFilter);

    const taskMap = new Map(activePlan.tasks.map((t) => [t.id, t]));
    const indexMap = new Map(activePlan.tasks.map((t, idx) => [t.id, idx]));

    if (focusedTaskId) {
      const hit = taskMap.get(focusedTaskId);
      if (hit) {
        return [
          {
            task: hit,
            allTasks: activePlan.tasks,
            index: indexMap.get(hit.id) ?? 0,
            isGitRepo: activePlanIsGitRepo,
            spaceKind: activeSpaceKind,
          },
        ];
      }
    }

    const maxSlots = wallLayout === "1" ? 1 : wallLayout === "2" ? 2 : 4;
    const picked: TaskItem[] = [];
    const seen = new Set<string>();

    // 1. If single-slot wall, prioritize explicitly selectedTask
    if (maxSlots === 1 && selectedTask && filtered.some((t) => t.id === selectedTask.id)) {
      picked.push(selectedTask);
      seen.add(selectedTask.id);
    }

    // 2. Pinned tasks first
    for (const id of pinnedIds) {
      if (picked.length >= maxSlots) break;
      const t = filtered.find((item) => item.id === id);
      if (t && !seen.has(t.id)) {
        picked.push(t);
        seen.add(t.id);
      }
    }

    // 3. Currently running tasks
    for (const t of filtered) {
      if (picked.length >= maxSlots) break;
      if (t.status === "running" && !seen.has(t.id)) {
        picked.push(t);
        seen.add(t.id);
      }
    }

    // 4. Selected task if not yet included
    if (selectedTask && picked.length < maxSlots && !seen.has(selectedTask.id)) {
      if (filtered.some((t) => t.id === selectedTask.id)) {
        picked.push(selectedTask);
        seen.add(selectedTask.id);
      }
    }

    // 5. Fill remaining by attention priority
    const priorityOrder = ["awaiting_review", "failed", "pending", "done", "skipped"];
    for (const st of priorityOrder) {
      for (const t of filtered) {
        if (picked.length >= maxSlots) break;
        if (t.status === st && !seen.has(t.id)) {
          picked.push(t);
          seen.add(t.id);
        }
      }
    }

    return picked.slice(0, maxSlots).map((task) => ({
      task,
      allTasks: activePlan.tasks,
      index: indexMap.get(task.id) ?? 0,
      isGitRepo: activePlanIsGitRepo,
      spaceKind: activeSpaceKind,
    }));
  }, [
    snapshot,
    viewMode,
    activePlan,
    statusFilter,
    focusedTaskId,
    wallLayout,
    selectedTask,
    pinnedIds,
    activePlanIsGitRepo,
    activeSpaceKind,
  ]);

  const isFocusActive = Boolean(
    focusedTaskId && wallTiles.length === 1 && wallTiles[0].task.id === focusedTaskId
  );

  const effectiveColsClass = useMemo(() => {
    if (isFocusActive) return "is-focused";
    if (wallLayout === "1") return "cols-1";
    if (wallLayout === "2") return "cols-2";
    if (wallLayout === "4") return "cols-4";
    if (wallTiles.length <= 1) return "cols-1";
    if (wallTiles.length === 2) return "cols-2";
    return "cols-4";
  }, [isFocusActive, wallLayout, wallTiles.length]);

  // Aggregated assets for current workflow
  const aggregatedAssets = useMemo(() => {
    const list: Array<{ task: TaskItem; artifact: TaskArtifact }> = [];
    for (const task of activePlan?.tasks ?? []) {
      for (const art of task.artifacts ?? []) {
        list.push({ task, artifact: art });
      }
    }
    return list;
  }, [activePlan]);

  const filteredAssets = useMemo(() => {
    const q = assetQuery.trim().toLowerCase();
    return aggregatedAssets.filter(({ task, artifact }) => {
      if (assetFilter === "image" && artifact.kind !== "image") return false;
      if (
        assetFilter === "doc" &&
        artifact.kind !== "markdown" &&
        artifact.kind !== "code"
      )
        return false;
      if (
        assetFilter === "media" &&
        artifact.kind !== "video" &&
        artifact.kind !== "audio"
      )
        return false;
      if (assetFilter === "other" && artifact.kind !== "file") return false;
      if (q) {
        const hay = `${artifact.name} ${artifact.relPath} ${task.title}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [aggregatedAssets, assetFilter, assetQuery]);

  // Helpers for ConfirmDialog
  const openConfirm = useCallback(
    (cfg: ConfirmDialogState) => {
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
    },
    [showToast]
  );

  // Scoped navigation handlers
  const handleSelectSpace = useCallback(
    async (projectId: string) => {
      setViewMode("space");
      setStageTab((cur) => (cur === "assets" ? "deliverables" : cur));
      setFocusedTaskId(null);
      setPinnedIds([]);
      setStatusFilter("all");
      setShowQuickComposerOverride(false);
      closeMobileSidebar();
      const nextScope: TabScope = { projectId, planId: null, workdir: null };
      const data = await fetchState(nextScope, { updateUrl: true });
      if (data && !data.activePlan) {
        setSpaceMode("quick");
      }
    },
    [fetchState, closeMobileSidebar]
  );

  const handleSelectPlan = useCallback(
    async (planId: string, projectId?: string | null) => {
      setViewMode("space");
      setStageTab((cur) => (cur === "assets" ? "deliverables" : cur));
      setFocusedTaskId(null);
      setPinnedIds([]);
      setStatusFilter("all");
      setShowQuickComposerOverride(false);
      closeMobileSidebar();
      const nextScope: TabScope = {
        projectId: projectId ?? scopeRef.current.projectId ?? null,
        planId,
        workdir: null,
      };
      await fetchState(nextScope, { updateUrl: true });
    },
    [fetchState, closeMobileSidebar]
  );

  const handleEnterQuickTasks = useCallback(async () => {
    setViewMode("space");
    setSpaceMode("quick");
    setStageTab((cur) => (cur === "assets" ? "deliverables" : cur));
    setFocusedTaskId(null);
    closeMobileSidebar();
    if (quickPlanSummary) {
      setShowQuickComposerOverride(false);
      await handleSelectPlan(quickPlanSummary.id, activeProject?.id);
    } else {
      setShowQuickComposerOverride(true);
    }
  }, [quickPlanSummary, activeProject?.id, handleSelectPlan, closeMobileSidebar]);

  const togglePin = useCallback((taskId: string) => {
    setPinnedIds((prev) =>
      prev.includes(taskId)
        ? prev.filter((id) => id !== taskId)
        : [taskId, ...prev].slice(0, 4)
    );
  }, []);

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

  // Destructive actions (all guarded by ConfirmDialog)
  const handleRequestDeleteProject = (proj: ProjectSummary) => {
    openConfirm({
      title: `移除工作空间「${proj.name}」`,
      description:
        proj.planCount > 0
          ? `确定移除该工作空间及其关联的 ${proj.planCount} 个工作流记录吗？（不会删除本地文件）`
          : "确定从工作台移除该工作空间吗？（不会删除本地文件）",
      confirmText: "确认移除",
      danger: true,
      onConfirm: async () => {
        const data = await api.deleteProject(proj.id);
        const nextScope: TabScope = {
          projectId: data.activeProjectId,
          planId: data.activePlanId,
        };
        applySnapshot(data, nextScope);
        syncUrlWithScope(nextScope, "space");
        setPinnedIds([]);
        setFocusedTaskId(null);
        showToast("info", `已移除空间「${proj.name}」`);
      },
    });
  };

  const handleRequestDeletePlan = () => {
    if (!activePlan) return;
    const planId = activePlan.id;
    const planTitle = activePlan.title;
    const projId = activePlan.projectId;
    openConfirm({
      title: `删除工作流「${planTitle}」`,
      description: "确定删除当前工作流及其所有步骤和日志记录吗？此操作不可撤销。",
      confirmText: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.deletePlan(planId);
        const nextScope: TabScope = { projectId: projId, planId: null };
        await fetchState(nextScope, { updateUrl: true });
        setPinnedIds([]);
        setFocusedTaskId(null);
        setSelectedTaskId(null);
        showToast("info", `已删除工作流「${planTitle}」`);
      },
    });
  };

  const handleRequestDeleteTask = (task: TaskItem) => {
    openConfirm({
      title: `删除步骤「${task.title}」`,
      description: "确定从当前工作流中移除该步骤吗？其历史日志记录将一并删除。",
      confirmText: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.deleteTask(task.id);
        setPinnedIds((prev) => prev.filter((id) => id !== task.id));
        if (focusedTaskId === task.id) setFocusedTaskId(null);
        if (selectedTaskId === task.id) setSelectedTaskId(null);
        await fetchState();
        showToast("info", `已删除步骤「${task.title}」`);
      },
    });
  };

  const handleRequestStopAll = () => {
    if (!activePlan || activePlanRunningCount === 0) return;
    openConfirm({
      title: `中止全部运行中实例（${activePlanRunningCount}）`,
      description: `确定中止「${activePlan.title}」下正在运行的 ${activePlanRunningCount} 个执行实例吗？`,
      confirmText: "全部中止",
      danger: true,
      onConfirm: async () => {
        const res = await api.stopAllInPlan(activePlan.id);
        await fetchState();
        showToast("info", `已中止 ${res.stoppedIds.length} 个运行中的实例`);
      },
    });
  };

  // Plan lifecycle status machine actions
  const handleConfirmAndStartPlan = async () => {
    if (!activePlan || planStatusBusy) return;
    setPlanStatusBusy(true);
    try {
      await api.setPlanStatus(activePlan.id, "approved");
      if (readyTasksCount > 0) {
        const res = await api.runReadyInPlan(activePlan.id);
        showToast(
          "success",
          `已确认工作流并启动 ${res.startedIds.length} 个步骤：${res.startedTitles.join("、")}`
        );
      } else {
        showToast("success", "工作流已确认");
      }
      await fetchState();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setPlanStatusBusy(false);
    }
  };

  const handleTogglePausePlan = async () => {
    if (!activePlan || planStatusBusy) return;
    setPlanStatusBusy(true);
    try {
      const nextStatus = activePlan.status === "paused" ? "in_progress" : "paused";
      await api.setPlanStatus(activePlan.id, nextStatus);
      await fetchState();
      showToast("info", nextStatus === "paused" ? "工作流已暂停" : "工作流已恢复");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setPlanStatusBusy(false);
    }
  };

  const handleRunReady = async () => {
    if (!activePlan || planStatusBusy) return;
    setPlanStatusBusy(true);
    try {
      const res = await api.runReadyInPlan(activePlan.id);
      await fetchState();
      showToast(
        "info",
        `已启动 ${res.startedIds.length} 个实例：${res.startedTitles.join("、")}`
      );
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setPlanStatusBusy(false);
    }
  };

  // Stage-level task actions (Deliverables / Diff stage footer)
  const handleStageRunTask = async (
    task: TaskItem,
    opts?: { resumeSession?: boolean; followUpPrompt?: string }
  ) => {
    if (stageActionBusy) return;
    setStageActionBusy(true);
    try {
      await api.runTask(task.id, opts);
      if (opts?.resumeSession) setStageResumeText("");
      await fetchState();
      const execName = task.executor === "claude" ? "Claude Code" : "Codex CLI";
      showToast("info", `已派发「${task.title}」给 ${execName}`);
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setStageActionBusy(false);
    }
  };

  const handleStageStopTask = (task: TaskItem) => {
    openConfirm({
      title: `中止步骤「${task.title}」`,
      description: "确定中止当前正在运行的执行实例吗？",
      confirmText: "确认中止",
      danger: true,
      onConfirm: async () => {
        await api.stopTask(task.id);
        await fetchState();
        showToast("info", `已中止「${task.title}」`);
      },
    });
  };

  const handleStageMergeWorktree = (task: TaskItem) => {
    openConfirm({
      title: "合并 Worktree 到主分支",
      description: "将提交该步骤在独立 Worktree 分支上的改动并合并回主分支，随后清理工作树目录。",
      detail: (
        <>
          <div>分支：{task.worktreeBranch}</div>
          {task.changedFiles.length > 0 && (
            <div>涉及变更文件：{task.changedFiles.length} 个</div>
          )}
        </>
      ),
      confirmText: "确认合并",
      onConfirm: async () => {
        const res = await api.mergeWorktree(task.id, true);
        await fetchState();
        if (stageTab === "diff") void loadStageDiff(task.id);
        showToast("success", res.message);
      },
    });
  };

  const handleStageCleanupWorktree = (task: TaskItem) => {
    openConfirm({
      title: "清理 Worktree 工作树",
      description: task.worktreeMerged
        ? "该分支已合并，确定清理对应的本地 Worktree 目录与分支吗？"
        : "该分支尚未合并！清理将移除本地 Worktree 目录（未合并改动可能丢失），确定继续？",
      detail: <div>分支：{task.worktreeBranch}</div>,
      confirmText: "确认清理",
      danger: !task.worktreeMerged,
      onConfirm: async () => {
        const res = await api.cleanupWorktree(task.id, Boolean(task.worktreeMerged));
        await fetchState();
        if (stageTab === "diff") void loadStageDiff(task.id);
        showToast("info", res.message);
      },
    });
  };

  const handleStageToggleDone = async (task: TaskItem) => {
    if (stageActionBusy) return;
    setStageActionBusy(true);
    try {
      const nextStatus = task.status === "done" ? "pending" : "done";
      await api.updateTask(task.id, { status: nextStatus });
      await fetchState();
      showToast("success", nextStatus === "done" ? `已验收通过「${task.title}」` : `已重开「${task.title}」`);
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setStageActionBusy(false);
    }
  };

  const handleSaveReviewNote = async (task: TaskItem) => {
    if (stageActionBusy) return;
    setStageActionBusy(true);
    try {
      await api.updateTask(task.id, { reviewNotes: reviewNoteDraft.trim() });
      setEditingReviewNote(false);
      await fetchState();
      showToast("success", "已保存验收备注");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setStageActionBusy(false);
    }
  };

  const handleScanAllAssets = async () => {
    if (!activePlan || scanningAssets) return;
    setScanningAssets(true);
    try {
      let totalFound = 0;
      for (const t of activePlan.tasks) {
        const res = await api.scanTaskArtifacts(t.id);
        totalFound += res.artifacts.length;
      }
      await fetchState();
      showToast("info", `扫描完成，共索引 ${totalFound} 个产出文件`);
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setScanningAssets(false);
    }
  };

  const statsScope = viewMode === "global" ? snapshot?.stats.global : snapshot?.stats.plan;
  const codexBin = snapshot?.executors.codex;
  const claudeBin = snapshot?.executors.claude;
  const codexMcpCount =
    snapshot?.localConfigs?.codex.mcpServers.filter((m) => m.enabled).length ?? 0;
  const claudeMcpCount =
    snapshot?.localConfigs?.claude.mcpServers.filter((m) => m.enabled).length ?? 0;

  // Determine whether to render the inline Zero-Modal QuickCommandComposer
  const shouldRenderQuickComposer =
    viewMode === "space" &&
    stageTab !== "assets" &&
    (showQuickComposerOverride ||
      !activePlan ||
      (isQuickPlan && activePlan.tasks.length === 0));

  const showStepStrip =
    viewMode === "space" &&
    Boolean(activePlan) &&
    !isQuickPlan &&
    !shouldRenderQuickComposer &&
    stageTab !== "assets" &&
    (activePlan?.tasks.length ?? 0) > 0;

  const showStageTabs =
    viewMode === "space" &&
    Boolean(activePlan) &&
    !shouldRenderQuickComposer &&
    ((activePlan?.tasks.length ?? 0) > 0 || stageTab === "assets");

  const headerTitle =
    viewMode === "global"
      ? "全局活跃总览"
      : stageTab === "assets"
        ? "空间产出资产"
        : shouldRenderQuickComposer
          ? "即时任务"
          : activePlan
            ? activePlan.title
            : activeProject
              ? activeProject.name
              : "AI Workbench";

  const canResumeSelected = Boolean(
    selectedTask?.sessionId &&
      (!selectedTask.sessionExecutor || selectedTask.sessionExecutor === selectedTask.executor)
  );

  return (
    <div className="wb-shell">
      <a href="#wb-main-stage" className="wb-skip-link">
        跳转到主内容
      </a>

      {/* Narrow-viewport Sidebar Backdrop */}
      {isNarrowViewport && mobileSidebarOpen && (
        <div
          className="wb-sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* Left 240px Minimalist Sidebar */}
      <aside
        className={`wb-sidebar ${sidebarCollapsed ? "collapsed" : ""}`}
        aria-label="主导航"
        // @ts-expect-error inert is standard HTML attribute supported in React 19
        inert={sidebarCollapsed ? "" : undefined}
      >
        <div className="wb-brand">
          <div className="wb-brand-title">
            <span className="wb-logo-box">AW</span>
            <span>AI Workbench</span>
          </div>
          <div className="wb-brand-status">
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => setShowCommandPalette(true)}
              title={`打开全局命令面板 (${MOD_KEY}+K)`}
              aria-label="打开全局命令面板"
            >
              <kbd className="kbd">{MOD_KEY}K</kbd>
            </button>
          </div>
        </div>

        {/* Space Switcher Popover */}
        <div className="wb-space-switcher-wrap">
          <Popover
            open={spaceMenuOpen}
            onOpenChange={setSpaceMenuOpen}
            side="bottom"
            align="start"
            panelClassName="popover-compact"
            ariaLabel="切换工作空间"
            renderTrigger={({ triggerProps }) => (
              <button
                {...triggerProps}
                type="button"
                className="wb-space-switcher"
                title={
                  activeProject
                    ? `${activeProject.name} (${SPACE_KIND_SHORT[activeSpaceKind]})\n${activeProject.path}`
                    : "选择或新建工作空间"
                }
              >
                <span className="wb-space-switcher-main">
                  <span className="wb-space-switcher-icon">
                    {renderSpaceIcon(activeSpaceKind, 14)}
                  </span>
                  <span className="wb-space-switcher-text">
                    <span className="wb-space-switcher-name">
                      {activeProject ? activeProject.name : "选择工作空间"}
                    </span>
                    <span className="wb-space-switcher-meta">
                      {activeProject
                        ? `${SPACE_KIND_SHORT[activeSpaceKind]}${
                            activeProject.isGitRepo && activeProject.gitBranch
                              ? ` · ${activeProject.gitBranch}`
                              : ""
                          }`
                        : "点击新建或选择空间"}
                    </span>
                  </span>
                </span>
                <ChevronDown size={14} strokeWidth={1.6} aria-hidden="true" />
              </button>
            )}
          >
            {({ close }) => (
              <>
                <div className="popover-label" style={{ padding: "2px 6px" }}>
                  工作空间（{snapshot?.projects.length ?? 0}）
                </div>
                <div className="space-menu-list" role="listbox" aria-label="工作空间列表">
                  {(snapshot?.projects ?? []).length === 0 ? (
                    <div className="wb-sidebar-empty">暂无空间，点击下方创建。</div>
                  ) : (
                    (snapshot?.projects ?? []).map((proj) => {
                      const kind = proj.kind ?? (proj.isGitRepo ? "dev" : "general");
                      const isCurrent = proj.id === activeProject?.id;
                      return (
                        <div key={proj.id} className="nav-row has-action">
                          <button
                            type="button"
                            role="option"
                            aria-selected={isCurrent}
                            className={`space-menu-item ${isCurrent ? "active" : ""}`}
                            onClick={() => {
                              close();
                              void handleSelectSpace(proj.id);
                            }}
                          >
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 8,
                                minWidth: 0,
                                flex: 1,
                              }}
                            >
                              {renderSpaceIcon(kind, 14)}
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {proj.name}
                              </span>
                            </span>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                              {proj.runningCount > 0 && (
                                <span className="status-badge status-running">
                                  {proj.runningCount}
                                </span>
                              )}
                              <span className="mono-chip">{SPACE_KIND_SHORT[kind]}</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            className="nav-row-action"
                            title={`移除空间「${proj.name}」`}
                            aria-label={`移除空间 ${proj.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              close();
                              handleRequestDeleteProject(proj);
                            }}
                          >
                            <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="space-menu-footer">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      close();
                      setSpaceModalState({ open: true, editing: null });
                    }}
                  >
                    <Plus size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>新建空间</span>
                  </button>
                  {activeProject && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => {
                        close();
                        setSpaceModalState({ open: true, editing: activeProject });
                      }}
                    >
                      <Edit3 size={14} strokeWidth={1.6} aria-hidden="true" />
                      <span>编辑当前</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </Popover>
        </div>

        {/* Primary Space-Scoped Navigation */}
        <div className="wb-nav-section">
          <button
            type="button"
            className={`nav-item ${viewMode === "global" ? "active" : ""}`}
            onClick={() => {
              setViewMode("global");
              setFocusedTaskId(null);
              closeMobileSidebar();
              syncUrlWithScope(scopeRef.current, "global");
            }}
          >
            <span className="nav-item-title">
              <Activity size={14} strokeWidth={1.6} aria-hidden="true" />
              <span className="nav-item-title-text">全局活跃总览</span>
            </span>
            <span className="nav-badges">
              {(snapshot?.runningTaskIds.length ?? 0) > 0 && (
                <span className="status-badge status-running">
                  <span className="dot dot-pulse" aria-hidden="true" />
                  {snapshot?.runningTaskIds.length}
                </span>
              )}
            </span>
          </button>

          <button
            type="button"
            className={`nav-item ${
              viewMode === "space" &&
              stageTab !== "assets" &&
              (spaceMode === "quick" || shouldRenderQuickComposer)
                ? "active"
                : ""
            }`}
            onClick={() => void handleEnterQuickTasks()}
          >
            <span className="nav-item-title">
              <Zap size={14} strokeWidth={1.6} aria-hidden="true" />
              <span className="nav-item-title-text">即时任务</span>
            </span>
            <span className="nav-badges">
              {quickPlanSummary && quickPlanSummary.counts.running > 0 ? (
                <span className="status-badge status-running">
                  {quickPlanSummary.counts.running}
                </span>
              ) : quickPlanSummary && quickPlanSummary.counts.total > 0 ? (
                <span className="seg-btn-count">{quickPlanSummary.counts.total}</span>
              ) : null}
            </span>
          </button>

          <button
            type="button"
            className={`nav-item ${viewMode === "space" && stageTab === "assets" ? "active" : ""}`}
            onClick={() => {
              setViewMode("space");
              setStageTab("assets");
              closeMobileSidebar();
            }}
          >
            <span className="nav-item-title">
              <FolderArchive size={14} strokeWidth={1.6} aria-hidden="true" />
              <span className="nav-item-title-text">空间资产库</span>
            </span>
            {aggregatedAssets.length > 0 && (
              <span className="nav-badges">
                <span className="seg-btn-count">{aggregatedAssets.length}</span>
              </span>
            )}
          </button>
        </div>

        {/* Multi-step Workflows List */}
        <div className="wb-sidebar-scroll">
          <div className="wb-sidebar-group">
            <div className="wb-section-head">
              <span className="wb-section-head-title">
                多步骤工作流（{workflowPlans.length}）
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-icon-sm"
                onClick={() => {
                  closeMobileSidebar();
                  setPlanModalState({
                    open: true,
                    initialMode: "template",
                    initialTemplateId: null,
                  });
                }}
                title="新建模板或 AI 拆解工作流"
                aria-label="新建多步骤工作流"
              >
                <Plus size={14} strokeWidth={1.6} aria-hidden="true" />
              </button>
            </div>

            {workflowPlans.length === 0 ? (
              <div className="wb-sidebar-empty">
                暂无多步骤工作流。点击 + 套用场景模板，或直接进入「即时任务」。
              </div>
            ) : (
              workflowPlans.map((pl) => {
                const isActive =
                  viewMode === "space" &&
                  stageTab !== "assets" &&
                  !shouldRenderQuickComposer &&
                  pl.id === activePlan?.id;
                return (
                  <button
                    key={pl.id}
                    type="button"
                    className={`nav-item ${isActive ? "active" : ""}`}
                    title={pl.title}
                    onClick={() => void handleSelectPlan(pl.id, pl.projectId)}
                  >
                    <div className="nav-item-main">
                      <span className="nav-item-title">
                        <LayoutTemplate size={14} strokeWidth={1.6} aria-hidden="true" />
                        <span className="nav-item-title-text">{pl.title}</span>
                      </span>
                      <span className="nav-item-sub">
                        {pl.counts.done}/{pl.counts.total} 完成 ·{" "}
                        {pl.concurrencyMode === "parallel" ? "并行" : "串行"}
                      </span>
                    </div>
                    <div className="nav-badges">
                      {pl.counts.running > 0 && (
                        <span className="status-badge status-running">
                          {pl.counts.running}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Bottom Engine Status Bar & Utility Footer (Moved out of top header!) */}
        <div className="wb-sidebar-footer">
          <div className="engine-bar">
            <div className="engine-probes">
              <button
                type="button"
                className="engine-probe-btn"
                onClick={() => {
                  closeMobileSidebar();
                  setLocalConfigTab("claude");
                }}
                title={
                  claudeBin?.available
                    ? `Claude Code ${claudeBin.version} · ${claudeMcpCount} 个 MCP · ${snapshot?.localConfigs?.claude.skills.length ?? 0} 个技能`
                    : claudeBin?.error || "点击查看 Claude Code 本机配置"
                }
              >
                <span className="engine-probe-left">
                  <span
                    className={`dot ${claudeBin?.available ? "dot-claude" : "dot-err"}`}
                    aria-hidden="true"
                  />
                  <span className="engine-probe-name">Claude</span>
                </span>
                <span className="engine-probe-meta">
                  {claudeBin?.available
                    ? `${shortVersion(claudeBin.version)} · ${claudeMcpCount} MCP`
                    : "未就绪"}
                </span>
              </button>

              <button
                type="button"
                className="engine-probe-btn"
                onClick={() => {
                  closeMobileSidebar();
                  setLocalConfigTab("codex");
                }}
                title={
                  codexBin?.available
                    ? `Codex CLI ${codexBin.version} · ${codexMcpCount} 个 MCP · ${snapshot?.localConfigs?.codex.skills.length ?? 0} 个技能`
                    : codexBin?.error || "点击查看 Codex CLI 本机配置"
                }
              >
                <span className="engine-probe-left">
                  <span
                    className={`dot ${codexBin?.available ? "dot-codex" : "dot-err"}`}
                    aria-hidden="true"
                  />
                  <span className="engine-probe-name">Codex</span>
                </span>
                <span className="engine-probe-meta">
                  {codexBin?.available
                    ? `${shortVersion(codexBin.version)} · ${codexMcpCount} MCP`
                    : "未就绪"}
                </span>
              </button>
            </div>

            <div className="engine-bar-tools">
              <div className="engine-bar-tools-group">
                <button
                  type="button"
                  className="btn btn-ghost btn-icon-sm"
                  onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
                  title={theme === "dark" ? "切换亮色主题" : "切换暗色主题"}
                  aria-label="切换暗色或亮色主题"
                >
                  {theme === "dark" ? (
                    <Sun size={14} strokeWidth={1.6} aria-hidden="true" />
                  ) : (
                    <Moon size={14} strokeWidth={1.6} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon-sm"
                  onClick={() => void toggleNotifications()}
                  title={notifyEnabled ? "已开启桌面提醒（点击关闭）" : "开启完成/失败桌面提醒"}
                  aria-label="切换桌面通知"
                  aria-pressed={notifyEnabled}
                >
                  {notifyEnabled ? (
                    <Bell size={14} strokeWidth={1.6} aria-hidden="true" />
                  ) : (
                    <BellOff size={14} strokeWidth={1.6} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon-sm"
                  onClick={() => void fetchState()}
                  title="刷新工作台状态"
                  aria-label="刷新工作台状态"
                >
                  <RefreshCw size={14} strokeWidth={1.6} aria-hidden="true" />
                </button>
              </div>

              {statsScope && (
                <span
                  className="engine-probe-meta"
                  title={`Tokens: ${formatTokens(statsScope.total.inputTokens + statsScope.total.outputTokens)} · 耗时 ${formatDuration(statsScope.total.durationMs)}${
                    statsScope.total.costUsd > 0 ? ` · $${statsScope.total.costUsd.toFixed(3)}` : ""
                  }`}
                >
                  {formatTokens(statsScope.total.inputTokens + statsScope.total.outputTokens)} tok
                </span>
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="wb-main">
        {/* Single-Layer 52px Contextual Header */}
        <header className="wb-header">
          <div className="wb-header-left">
            <button
              type="button"
              className={`btn btn-ghost btn-icon-sm ${!sidebarCollapsed ? "is-active" : ""}`}
              onClick={() => toggleSidebar()}
              title={`${sidebarCollapsed ? "展开左侧栏" : "折叠左侧栏"} ([)`}
              aria-label={sidebarCollapsed ? "展开左侧导航栏" : "折叠左侧导航栏"}
              aria-expanded={!sidebarCollapsed}
            >
              <PanelLeft size={16} strokeWidth={1.6} aria-hidden="true" />
            </button>

            <div className="wb-breadcrumb">
              {viewMode === "space" && activeProject && headerTitle !== activeProject.name && (
                <>
                  <span className="wb-breadcrumb-space" title={activeProject.name}>
                    {activeProject.name}
                  </span>
                  <span className="wb-breadcrumb-sep" aria-hidden="true">
                    /
                  </span>
                </>
              )}
              <h1 className="wb-header-title" title={headerTitle}>
                {headerTitle}
              </h1>
            </div>

            {/* Workflow Status & Progress (Hidden for Quick Tasks!) */}
            {viewMode === "space" &&
              activePlan &&
              !isQuickPlan &&
              !shouldRenderQuickComposer &&
              stageTab !== "assets" && (
                <>
                  <span className={`status-badge status-${activePlan.status}`}>
                    {PLAN_STATUS_LABELS[activePlan.status] ?? activePlan.status}
                  </span>
                  {planProgress.total > 0 && (
                    <span
                      className="progress-label"
                      role="progressbar"
                      aria-valuenow={planProgress.pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`工作流完成进度 ${planProgress.done}/${planProgress.total}`}
                      title={`已完成 ${planProgress.done} / ${planProgress.total} 个步骤 (${planProgress.pct}%)`}
                    >
                      {planProgress.done}/{planProgress.total}
                    </span>
                  )}
                </>
              )}

            {sseHasEverConnected && !sseConnected && (
              <button
                type="button"
                className="wb-sse-alert"
                onClick={() => void fetchState()}
                title="实时通道断开，点击手动重连并刷新"
              >
                <WifiOff size={12} strokeWidth={1.6} aria-hidden="true" />
                <span>通道断开 · 重连</span>
              </button>
            )}
          </div>

          {/* Center Primary Stage Switcher */}
          {showStageTabs && (
            <div className="wb-header-center">
              <div className="seg-group" role="tablist" aria-label="主工作区视图">
                <button
                  type="button"
                  role="tab"
                  aria-selected={stageTab === "deliverables"}
                  className={`seg-btn ${stageTab === "deliverables" ? "active" : ""}`}
                  onClick={() => setStageTab("deliverables")}
                >
                  <FileText size={14} strokeWidth={1.6} aria-hidden="true" />
                  <span>交付成果</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={stageTab === "monitor"}
                  className={`seg-btn ${stageTab === "monitor" ? "active" : ""}`}
                  onClick={() => setStageTab("monitor")}
                >
                  <Terminal size={14} strokeWidth={1.6} aria-hidden="true" />
                  <span>执行监控</span>
                  {activePlanRunningCount > 0 && (
                    <span className="seg-btn-count">{activePlanRunningCount}</span>
                  )}
                </button>
                {(activePlanIsGitRepo || selectedTask?.worktreeBranch) && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={stageTab === "diff"}
                    className={`seg-btn ${stageTab === "diff" ? "active" : ""}`}
                    onClick={() => setStageTab("diff")}
                  >
                    <FileDiff size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>代码 Diff</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Right Contextual Primary Actions */}
          <div className="wb-header-right">
            {viewMode === "space" && activePlan && !shouldRenderQuickComposer && stageTab !== "assets" && (
              <>
                {!isQuickPlan && activePlan.status === "pending_confirmation" ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={planStatusBusy}
                    onClick={() => void handleConfirmAndStartPlan()}
                  >
                    <Play size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>确认并启动</span>
                  </button>
                ) : !isQuickPlan && activePlan.status === "paused" ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={planStatusBusy}
                    onClick={() => void handleTogglePausePlan()}
                  >
                    <Play size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>继续工作流</span>
                  </button>
                ) : !isQuickPlan && readyTasksCount > 0 ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={planStatusBusy}
                    onClick={() => void handleRunReady()}
                  >
                    <Play size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>
                      {activePlan.concurrencyMode === "parallel"
                        ? `并行启动 (${readyTasksCount})`
                        : "启动下一步"}
                    </span>
                  </button>
                ) : null}

                {activePlanRunningCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={handleRequestStopAll}
                  >
                    <Square size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>全部中止 ({activePlanRunningCount})</span>
                  </button>
                )}

                {!isQuickPlan &&
                  (activePlan.status === "in_progress" || activePlan.status === "approved") && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon-sm"
                      disabled={planStatusBusy}
                      onClick={() => void handleTogglePausePlan()}
                      title="暂停工作流"
                      aria-label="暂停工作流"
                    >
                      <Pause size={14} strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  )}

                {isQuickPlan ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setShowQuickComposerOverride(true)}
                  >
                    <Zap size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>新即时任务</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setTaskDrawerState({ open: true, task: null })}
                  >
                    <Plus size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>添加步骤</span>
                  </button>
                )}

                <PlanSettingsPopover
                  plan={activePlan}
                  space={activeProject}
                  isGitRepo={activePlanIsGitRepo}
                  localConfigs={snapshot?.localConfigs}
                  onUpdateConfig={async (patch) => {
                    await api.updatePlanConfig(activePlan.id, patch);
                    await fetchState();
                  }}
                  onRequestDeletePlan={handleRequestDeletePlan}
                  onToast={showToast}
                />
              </>
            )}

            {(viewMode === "global" || shouldRenderQuickComposer || stageTab === "assets") && (
              <>
                {isQuickPlan && showQuickComposerOverride && (activePlan?.tasks.length ?? 0) > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setShowQuickComposerOverride(false)}
                  >
                    <FileText size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>查看已有即时任务 ({activePlan?.tasks.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowQuickTaskModal(true)}
                  title={`快速发起即时任务 (${MOD_KEY}+J)`}
                >
                  <Zap size={14} strokeWidth={1.6} aria-hidden="true" />
                  <span>即时任务</span>
                </button>
              </>
            )}
          </div>
        </header>

        {/* 40px Horizontal Step Strip (Multi-Step Workflows Only) */}
        {showStepStrip && activePlan && (
          <nav className="wb-step-strip" aria-label="工作流步骤导航">
            <div className="wb-step-strip-track">
              {activePlan.tasks.map((t) => {
                const isSelected = selectedTask?.id === t.id;
                const isPinned = pinnedIds.includes(t.id);
                const isRun = t.status === "running";
                const deps = t.dependsOn
                  .map((id) => taskOrderMap.get(id))
                  .filter((x): x is TaskItem => Boolean(x));

                return (
                  <div
                    key={t.id}
                    className={`step-chip ${isSelected ? "active" : ""} ${
                      isPinned ? "pinned" : ""
                    } ${isRun ? "is-running" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTaskId(t.id);
                        if (stageTab === "monitor" && isFocusActive) {
                          setFocusedTaskId(t.id);
                        }
                      }}
                      style={{
                        all: "unset",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        cursor: "pointer",
                        height: "100%",
                      }}
                      aria-current={isSelected ? "step" : undefined}
                      title={`#${formatIndex(t.order)} ${t.title}${
                        deps.length > 0
                          ? `\n前置依赖：${deps.map((d) => `#${formatIndex(d.order)}`).join(", ")}`
                          : ""
                      }`}
                    >
                      <span className="step-index">{formatIndex(t.order)}</span>
                      <span
                        className={`dot ${
                          isRun
                            ? "dot-pulse"
                            : t.status === "done"
                              ? "dot-ok"
                              : t.status === "failed"
                                ? "dot-err"
                                : t.status === "awaiting_review"
                                  ? "dot-warn"
                                  : "dot-muted"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="step-chip-title">{t.title}</span>
                      {deps.length > 0 && (
                        <span className="dep-link">
                          ← {deps.map((d) => formatIndex(d.order)).join(",")}
                        </span>
                      )}
                    </button>

                    {stageTab === "monitor" && (
                      <button
                        type="button"
                        className={`step-chip-pin ${isPinned ? "is-pinned" : ""}`}
                        onClick={() => togglePin(t.id)}
                        aria-pressed={isPinned}
                        title={isPinned ? "从监控墙取消钉选" : "钉选到监控墙同屏对比"}
                        aria-label={
                          isPinned ? `取消钉选 ${t.title}` : `钉选 ${t.title} 到监控墙`
                        }
                      >
                        {isPinned ? (
                          <PinOff size={12} strokeWidth={1.6} aria-hidden="true" />
                        ) : (
                          <Pin size={12} strokeWidth={1.6} aria-hidden="true" />
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {stageTab === "monitor" && (
              <div className="wb-step-strip-right">
                {isFocusActive && (
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => setFocusedTaskId(null)}
                    title="退出单格聚焦 (Esc)"
                  >
                    <Minimize2 size={12} strokeWidth={1.6} aria-hidden="true" />
                    <span>退出聚焦</span>
                  </button>
                )}

                {pinnedIds.length > 0 && !isFocusActive && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => setPinnedIds([])}
                    title="清除钉选，恢复自动跟随活跃步骤"
                  >
                    恢复自动 ({pinnedIds.length})
                  </button>
                )}

                <select
                  className="wb-select inline-select"
                  aria-label="按任务状态筛选监控墙"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                >
                  <option value="all">全部状态</option>
                  <option value="running">运行中</option>
                  <option value="awaiting_review">待验收</option>
                  <option value="pending">待办</option>
                  <option value="done">已完成</option>
                  <option value="failed">失败</option>
                </select>

                <div className="seg-group" role="group" aria-label="监控墙分屏格数">
                  {(["auto", "1", "2", "4"] as WallLayout[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`seg-btn ${!isFocusActive && wallLayout === mode ? "active" : ""}`}
                      aria-pressed={!isFocusActive && wallLayout === mode}
                      onClick={() => {
                        setFocusedTaskId(null);
                        setWallLayout(mode);
                      }}
                    >
                      {mode === "auto" ? "自动" : `${mode}格`}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </nav>
        )}

        {/* Main Adaptive Stage */}
        <div className="wb-content">
          <main id="wb-main-stage" className="wb-stage">
            {!snapshot ? (
              /* Boot Skeleton (Never flashes fake "0 spaces" empty state) */
              <div className="wb-boot-skeleton" aria-busy="true" aria-label="正在加载工作台">
                <div className="skeleton skeleton-line-sm" style={{ width: "28%", height: 18 }} />
                <div className="skeleton skeleton-card" style={{ height: 140 }} />
                <div className="form-grid-2">
                  <div className="skeleton skeleton-card" style={{ height: 96 }} />
                  <div className="skeleton skeleton-card" style={{ height: 96 }} />
                </div>
              </div>
            ) : viewMode === "global" ? (
              /* Global Active Overview */
              wallTiles.length === 0 ? (
                <div className="empty-box">
                  <div className="empty-icon-wrap">
                    <Activity size={20} strokeWidth={1.6} aria-hidden="true" />
                  </div>
                  <h3>当前没有跨空间运行中的任务</h3>
                  <p>
                    当任意空间中有正在运行或待验收的任务时，将自动聚合到此监控墙以便统一调度。
                  </p>
                  <div className="empty-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setShowQuickTaskModal(true)}
                    >
                      <Zap size={14} strokeWidth={1.6} aria-hidden="true" />
                      <span>快速发起即时任务</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setViewMode("space")}
                    >
                      返回当前工作空间
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="wb-step-strip">
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <LayoutGrid size={14} strokeWidth={1.6} aria-hidden="true" />
                      <span style={{ fontSize: "var(--fs-sm)", color: "var(--text-2)" }}>
                        跨空间活跃实例
                      </span>
                      <span className="mono-chip">{wallTiles.length} 格</span>
                    </div>
                    <div className="wb-step-strip-right">
                      {isFocusActive && (
                        <button
                          type="button"
                          className="btn btn-xs"
                          onClick={() => setFocusedTaskId(null)}
                        >
                          <Minimize2 size={12} strokeWidth={1.6} aria-hidden="true" />
                          <span>退出聚焦</span>
                        </button>
                      )}
                      <div className="seg-group" role="group" aria-label="全局监控墙分屏">
                        {(["auto", "1", "2", "4"] as WallLayout[]).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            className={`seg-btn ${
                              !isFocusActive && wallLayout === mode ? "active" : ""
                            }`}
                            aria-pressed={!isFocusActive && wallLayout === mode}
                            onClick={() => {
                              setFocusedTaskId(null);
                              setWallLayout(mode);
                            }}
                          >
                            {mode === "auto" ? "自动" : `${mode}格`}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className={`wall-grid ${effectiveColsClass}`}>
                    {wallTiles.map((item) => (
                      <InstanceTile
                        key={item.task.id}
                        task={item.task}
                        allTasks={item.allTasks}
                        index={item.index}
                        spaceKind={item.spaceKind}
                        isGitRepo={item.isGitRepo}
                        localConfig={snapshot.localConfigs ?? null}
                        liveLogs={liveLogsMap[item.task.id] ?? item.task.logs}
                        isPinned={pinnedIds.includes(item.task.id)}
                        isFocused={focusedTaskId === item.task.id}
                        showProjectBadge
                        projectLabel={item.projectLabel}
                        onTogglePin={() => togglePin(item.task.id)}
                        onToggleFocus={() =>
                          setFocusedTaskId((cur) =>
                            cur === item.task.id ? null : item.task.id
                          )
                        }
                        onRequestConfirm={openConfirm}
                        onRefresh={() => void fetchState()}
                        onToast={showToast}
                      />
                    ))}
                  </div>
                </>
              )
            ) : stageTab === "assets" ? (
              /* Space Deliverables & Media Assets Gallery */
              <div className="assets-stage">
                <div className="assets-toolbar">
                  <div className="log-filters" role="group" aria-label="按资产类型筛选">
                    {(
                      [
                        { key: "all", label: "全部" },
                        { key: "image", label: "图片" },
                        { key: "doc", label: "文档与代码" },
                        { key: "media", label: "音视频" },
                        { key: "other", label: "其他文件" },
                      ] as Array<{ key: AssetFilter; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className={`filter-pill ${assetFilter === opt.key ? "active" : ""}`}
                        aria-pressed={assetFilter === opt.key}
                        onClick={() => setAssetFilter(opt.key)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="log-tools-right">
                    <div className="log-search-wrap">
                      <Search
                        size={12}
                        strokeWidth={1.6}
                        className="log-search-icon"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        className="wb-input log-search-input"
                        value={assetQuery}
                        onChange={(e) => setAssetQuery(e.target.value)}
                        placeholder="搜索文件名…"
                        aria-label="搜索产出文件名"
                      />
                    </div>
                    {activePlan && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={scanningAssets}
                        onClick={() => void handleScanAllAssets()}
                      >
                        <RefreshCw
                          size={14}
                          strokeWidth={1.6}
                          className={scanningAssets ? "spin" : undefined}
                          aria-hidden="true"
                        />
                        <span>{scanningAssets ? "扫描中…" : "重新扫描产出"}</span>
                      </button>
                    )}
                  </div>
                </div>

                {filteredAssets.length === 0 ? (
                  <div className="empty-box">
                    <div className="empty-icon-wrap">
                      <FolderArchive size={20} strokeWidth={1.6} aria-hidden="true" />
                    </div>
                    <h3>暂无索引到的产出文件</h3>
                    <p>
                      任务执行后生成的 Markdown 报告、图片、音视频与代码文件会自动汇总在此，也可点击右上角重新扫描目录。
                    </p>
                  </div>
                ) : (
                  <div className="assets-grid">
                    {filteredAssets.map(({ task, artifact }) => (
                      <div key={`${task.id}-${artifact.id}`} className="asset-card">
                        <div className="asset-card-preview">
                          {artifact.kind === "image" ? (
                            <img
                              src={api.taskFileRawUrl(task.id, artifact.relPath)}
                              alt={artifact.name}
                              loading="lazy"
                            />
                          ) : artifact.kind === "video" ? (
                            <Film size={24} strokeWidth={1.6} aria-hidden="true" />
                          ) : artifact.kind === "audio" ? (
                            <Music size={24} strokeWidth={1.6} aria-hidden="true" />
                          ) : artifact.kind === "markdown" ? (
                            <FileText size={24} strokeWidth={1.6} aria-hidden="true" />
                          ) : artifact.kind === "code" ? (
                            <FileCode2 size={24} strokeWidth={1.6} aria-hidden="true" />
                          ) : (
                            <Paperclip size={24} strokeWidth={1.6} aria-hidden="true" />
                          )}
                        </div>
                        <div className="asset-card-meta">
                          <span className="asset-card-name" title={artifact.relPath}>
                            {artifact.name}
                          </span>
                          <span className="asset-card-sub">
                            #{formatIndex(task.order)} {task.title}
                            {artifact.sizeBytes ? ` · ${formatBytes(artifact.sizeBytes)}` : ""}
                          </span>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 4,
                              marginTop: 6,
                            }}
                          >
                            <button
                              type="button"
                              className="btn btn-xs"
                              onClick={() => {
                                setSelectedTaskId(task.id);
                                setStageTab("deliverables");
                              }}
                            >
                              查看成果
                            </button>
                            <a
                              href={api.taskFileRawUrl(task.id, artifact.relPath, true)}
                              className="btn btn-ghost btn-xs"
                              download
                            >
                              <Download size={12} strokeWidth={1.6} aria-hidden="true" />
                              <span>下载</span>
                            </a>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : shouldRenderQuickComposer ? (
              /* Zero-Modal Inline QuickCommandComposer + Matched Templates */
              <QuickCommandComposer
                project={activeProject}
                localConfig={snapshot.localConfigs ?? null}
                templates={snapshot.templates ?? []}
                onCreatedTask={(planId, taskId, nextSnap) => {
                  setShowQuickComposerOverride(false);
                  setSpaceMode("quick");
                  setSelectedTaskId(taskId);
                  setStageTab("monitor");
                  if (nextSnap) {
                    const nextScope: TabScope = {
                      projectId: nextSnap.activeProjectId,
                      planId,
                    };
                    applySnapshot(nextSnap, nextScope);
                    syncUrlWithScope(nextScope, "space");
                  } else {
                    void handleSelectPlan(planId, activeProject?.id);
                  }
                }}
                onSelectTemplate={(templateId) =>
                  setPlanModalState({
                    open: true,
                    initialMode: "template",
                    initialTemplateId: templateId,
                  })
                }
                onOpenAllTemplates={() =>
                  setPlanModalState({
                    open: true,
                    initialMode: "template",
                    initialTemplateId: null,
                  })
                }
                onOpenCreateSpace={() =>
                  setSpaceModalState({ open: true, editing: null })
                }
                onToast={showToast}
              />
            ) : activePlan && activePlan.tasks.length === 0 ? (
              /* Empty Multi-Step Workflow Dedicated Empty State */
              <div className="empty-box">
                <div className="empty-icon-wrap">
                  <ListPlus size={20} strokeWidth={1.6} aria-hidden="true" />
                </div>
                <h3>为「{activePlan.title}」添加第一个步骤</h3>
                <p>
                  添加执行步骤并指定引擎、角色或上游依赖，即可在此实时监控过程日志与沉浸阅读交付成果。
                </p>
                <div className="empty-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setTaskDrawerState({ open: true, task: null })}
                  >
                    <Plus size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>添加第一个步骤</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      setPlanModalState({
                        open: true,
                        initialMode: "template",
                        initialTemplateId: null,
                      })
                    }
                  >
                    <LayoutTemplate size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>改用场景模板</span>
                  </button>
                </div>
              </div>
            ) : stageTab === "deliverables" && activePlan && selectedTask ? (
              /* Wide-Screen Deliverables Studio Stage */
              <div className="workflow-deliverables">
                <aside className="wf-deliv-nav" aria-label="步骤目录">
                  <div className="wb-section-head">
                    <span className="wb-section-head-title">
                      {isQuickPlan ? "即时任务记录" : "交付步骤"}（{activePlan.tasks.length}）
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon-sm"
                      onClick={() =>
                        isQuickPlan
                          ? setShowQuickComposerOverride(true)
                          : setTaskDrawerState({ open: true, task: null })
                      }
                      title={isQuickPlan ? "发起新即时任务" : "添加新步骤"}
                      aria-label={isQuickPlan ? "发起新即时任务" : "添加新步骤"}
                    >
                      <Plus size={14} strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  </div>

                  {activePlan.tasks.map((t) => {
                    const active = t.id === selectedTask.id;
                    const isRun = t.status === "running";
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`nav-item ${active ? "active" : ""}`}
                        onClick={() => setSelectedTaskId(t.id)}
                        aria-current={active ? "true" : undefined}
                      >
                        <div className="nav-item-main">
                          <span className="nav-item-title">
                            <span className="step-index">{formatIndex(t.order)}</span>
                            <span className="nav-item-title-text">{t.title}</span>
                          </span>
                          <span className="nav-item-sub">
                            {t.role ? `${t.role} · ` : ""}
                            {TASK_STATUS_SHORT[t.status] ?? t.status}
                            {(t.artifacts?.length ?? 0) > 0
                              ? ` · ${t.artifacts?.length} 产出`
                              : ""}
                          </span>
                        </div>
                        <span
                          className={`dot ${
                            isRun
                              ? "dot-pulse"
                              : t.status === "done"
                                ? "dot-ok"
                                : t.status === "failed"
                                  ? "dot-err"
                                  : t.status === "awaiting_review"
                                    ? "dot-warn"
                                    : "dot-muted"
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })}
                </aside>

                <div className="wf-deliv-main">
                  <article className="wf-deliv-section">
                    <div className="wf-deliv-section-head">
                      <div className="tile-title-wrap">
                        <span className="step-index">{formatIndex(selectedTask.order)}</span>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="tile-title-line">
                            <span className="tile-title" title={selectedTask.title}>
                              {selectedTask.title}
                            </span>
                            {selectedTask.role && (
                              <span className="role-chip">{selectedTask.role}</span>
                            )}
                            <span className={`exec-badge exec-${selectedTask.executor}`}>
                              {selectedTask.executor === "claude" ? "Claude" : "Codex"}
                            </span>
                            <span className={`status-badge status-${selectedTask.status}`}>
                              {selectedTask.status === "running" && (
                                <span className="dot dot-pulse" aria-hidden="true" />
                              )}
                              {TASK_STATUS_SHORT[selectedTask.status] ?? selectedTask.status}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="tile-header-actions">
                        <ElapsedTimer
                          startedAt={selectedTask.startedAt}
                          running={selectedTask.status === "running"}
                          fallbackDurationMs={selectedTask.durationMs}
                          className="mono-chip"
                        />
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => {
                            setStageTab("monitor");
                            setFocusedTaskId(selectedTask.id);
                          }}
                        >
                          <Terminal size={12} strokeWidth={1.6} aria-hidden="true" />
                          <span>过程日志</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() =>
                            setTaskDrawerState({ open: true, task: selectedTask })
                          }
                        >
                          <Edit3 size={12} strokeWidth={1.6} aria-hidden="true" />
                          <span>编辑</span>
                        </button>
                      </div>
                    </div>

                    <div className="wf-deliv-section-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      {/* Acceptance Criteria Banner (Now surfaced directly in Deliverables!) */}
                      {selectedTask.acceptanceCriteria && (
                        <div className="review-note-bar">
                          <div className="review-note-text">
                            <strong>验收标准：</strong>
                            {selectedTask.acceptanceCriteria}
                          </div>
                        </div>
                      )}

                      {/* Quiet Collapsible & Editable Review Notes */}
                      {editingReviewNote ? (
                        <div className="draft-box">
                          <textarea
                            rows={2}
                            className="wb-textarea"
                            value={reviewNoteDraft}
                            onChange={(e) => setReviewNoteDraft(e.target.value)}
                            placeholder="填写本次验收结论、修改意见或补充备注…"
                            aria-label="验收备注"
                            disabled={stageActionBusy}
                          />
                          <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-xs"
                              onClick={() => setEditingReviewNote(false)}
                              disabled={stageActionBusy}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-xs"
                              onClick={() => void handleSaveReviewNote(selectedTask)}
                              disabled={stageActionBusy}
                            >
                              保存备注
                            </button>
                          </div>
                        </div>
                      ) : selectedTask.reviewNotes ? (
                        <div
                          className={`review-note-bar ${reviewNoteExpanded ? "" : "is-collapsed"}`}
                        >
                          <div className="review-note-text">
                            <strong>验收备注：</strong>
                            {selectedTask.reviewNotes}
                          </div>
                          <div style={{ display: "inline-flex", gap: 4, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs"
                              onClick={() => setReviewNoteExpanded((v) => !v)}
                            >
                              {reviewNoteExpanded ? "收起" : "展开"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs"
                              onClick={() => setEditingReviewNote(true)}
                            >
                              编辑
                            </button>
                          </div>
                        </div>
                      ) : null}

                      {/* Main Deliverables Renderer */}
                      <DeliverablesView
                        task={selectedTask}
                        spaceKind={activeSpaceKind}
                        mode="stage"
                        onToast={showToast}
                        onJumpToLogs={() => {
                          setStageTab("monitor");
                          setFocusedTaskId(selectedTask.id);
                        }}
                        onRefresh={() => void fetchState()}
                      />
                    </div>

                    {/* Stage Action Footer: Follow-up / Fresh Re-run / Worktree / Acceptance */}
                    <div className="tile-footer">
                      {selectedTask.status === "running" ? (
                        <>
                          <span style={{ fontSize: "var(--fs-sm)", color: "var(--info-fg)", flex: 1 }}>
                            {selectedTask.executor === "claude" ? "Claude Code" : "Codex CLI"} 正在执行中…
                          </span>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleStageStopTask(selectedTask)}
                          >
                            <Square size={14} strokeWidth={1.6} aria-hidden="true" />
                            <span>中止实例</span>
                          </button>
                        </>
                      ) : (
                        <>
                          {canResumeSelected ? (
                            <form
                              className="tile-resume-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!stageResumeText.trim()) return;
                                void handleStageRunTask(selectedTask, {
                                  resumeSession: true,
                                  followUpPrompt: stageResumeText.trim(),
                                });
                              }}
                            >
                              <textarea
                                rows={1}
                                className="wb-textarea tile-resume-textarea"
                                value={stageResumeText}
                                onChange={(e) => setStageResumeText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (
                                    e.key === "Enter" &&
                                    !e.shiftKey &&
                                    !e.nativeEvent.isComposing &&
                                    e.keyCode !== 229
                                  ) {
                                    e.preventDefault();
                                    if (stageResumeText.trim()) {
                                      void handleStageRunTask(selectedTask, {
                                        resumeSession: true,
                                        followUpPrompt: stageResumeText.trim(),
                                      });
                                    }
                                  }
                                }}
                                placeholder="追问或要求迭代成果（Enter 发送，Shift+Enter 换行）…"
                                aria-label="继续向执行引擎追问"
                                disabled={stageActionBusy}
                              />
                              <div className="btn-split">
                                <button
                                  type="submit"
                                  className="btn btn-primary btn-sm"
                                  disabled={stageActionBusy || !stageResumeText.trim()}
                                >
                                  <Send size={14} strokeWidth={1.6} aria-hidden="true" />
                                  <span>追问</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={stageActionBusy}
                                  onClick={() => void handleStageRunTask(selectedTask)}
                                  title="放弃旧会话，以全新上下文重新执行"
                                  aria-label="全新会话重跑"
                                >
                                  <RotateCcw size={14} strokeWidth={1.6} aria-hidden="true" />
                                </button>
                              </div>
                            </form>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={stageActionBusy}
                              onClick={() => void handleStageRunTask(selectedTask)}
                              style={{ flex: 1 }}
                            >
                              <Play size={14} strokeWidth={1.6} aria-hidden="true" />
                              <span>
                                {selectedTask.runCount > 0 ? "重新执行" : "开始执行"}
                              </span>
                            </button>
                          )}

                          {!selectedTask.reviewNotes && !editingReviewNote && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => setEditingReviewNote(true)}
                            >
                              备注
                            </button>
                          )}

                          {selectedTask.worktreeBranch && !selectedTask.worktreeMerged && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={stageActionBusy}
                              onClick={() => handleStageMergeWorktree(selectedTask)}
                              title="提交 Worktree 改动并合并到主分支"
                            >
                              <GitMerge size={14} strokeWidth={1.6} aria-hidden="true" />
                              <span>合并</span>
                            </button>
                          )}

                          {selectedTask.worktreePath && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={stageActionBusy}
                              onClick={() => handleStageCleanupWorktree(selectedTask)}
                              title="清理 Worktree 目录"
                            >
                              清理 WT
                            </button>
                          )}

                          <button
                            type="button"
                            className={`btn btn-sm ${
                              selectedTask.status === "done" ? "" : "btn-success"
                            }`}
                            disabled={stageActionBusy}
                            onClick={() => void handleStageToggleDone(selectedTask)}
                          >
                            <CheckCircle2 size={14} strokeWidth={1.6} aria-hidden="true" />
                            <span>{selectedTask.status === "done" ? "重开" : "验收通过"}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                </div>
              </div>
            ) : stageTab === "diff" && activePlan && selectedTask ? (
              /* Wide-Screen Code Diff & Worktree Review Stage */
              <div className="wf-deliv-main">
                <article className="wf-deliv-section" style={{ maxWidth: 1120 }}>
                  <div className="wf-deliv-section-head">
                    <div className="tile-title-wrap">
                      <span className="step-index">{formatIndex(selectedTask.order)}</span>
                      <span className="tile-title">{selectedTask.title}</span>
                      {selectedTask.worktreeBranch && (
                        <span className="mono-chip">
                          <GitBranch size={12} strokeWidth={1.6} aria-hidden="true" />
                          <span>{selectedTask.worktreeBranch}</span>
                        </span>
                      )}
                    </div>
                    <div className="tile-header-actions">
                      {selectedTask.worktreeBranch && !selectedTask.worktreeMerged && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleStageMergeWorktree(selectedTask)}
                        >
                          <GitMerge size={14} strokeWidth={1.6} aria-hidden="true" />
                          <span>合并到主分支</span>
                        </button>
                      )}
                      {selectedTask.worktreePath && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => handleStageCleanupWorktree(selectedTask)}
                        >
                          清理 Worktree
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn btn-sm ${
                          selectedTask.status === "done" ? "" : "btn-success"
                        }`}
                        disabled={stageActionBusy}
                        onClick={() => void handleStageToggleDone(selectedTask)}
                      >
                        <CheckCircle2 size={14} strokeWidth={1.6} aria-hidden="true" />
                        <span>{selectedTask.status === "done" ? "重开" : "验收通过"}</span>
                      </button>
                    </div>
                  </div>
                  <div className="wf-deliv-section-body">
                    <DiffViewer
                      diff={stageDiff}
                      loading={stageDiffLoading}
                      onRefresh={() => void loadStageDiff(selectedTask.id)}
                      onToast={showToast}
                    />
                  </div>
                </article>
              </div>
            ) : (
              /* Monitoring Wall Stage (1/2/4 Split InstanceTiles) */
              <div className={`wall-grid ${effectiveColsClass}`}>
                {wallTiles.length === 0 ? (
                  <div className="empty-box">
                    <div className="empty-icon-wrap">
                      <Terminal size={20} strokeWidth={1.6} aria-hidden="true" />
                    </div>
                    <h3>当前筛选条件下暂无任务</h3>
                    <div className="empty-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setStatusFilter("all")}
                      >
                        显示全部状态
                      </button>
                    </div>
                  </div>
                ) : (
                  wallTiles.map((item) => (
                    <InstanceTile
                      key={item.task.id}
                      task={item.task}
                      allTasks={item.allTasks}
                      index={item.index}
                      spaceKind={item.spaceKind}
                      isGitRepo={item.isGitRepo}
                      planDefaultModel={activePlan?.defaultModel}
                      planDefaultEffort={activePlan?.defaultReasoningEffort}
                      planExecutorModels={activePlan?.executorModels}
                      planExecutorEfforts={activePlan?.executorEfforts}
                      localConfig={snapshot.localConfigs ?? null}
                      liveLogs={liveLogsMap[item.task.id] ?? item.task.logs}
                      isPinned={pinnedIds.includes(item.task.id)}
                      isFocused={focusedTaskId === item.task.id}
                      onTogglePin={() => togglePin(item.task.id)}
                      onToggleFocus={() =>
                        setFocusedTaskId((cur) =>
                          cur === item.task.id ? null : item.task.id
                        )
                      }
                      onOpenEditor={(t) => setTaskDrawerState({ open: true, task: t })}
                      onRequestConfirm={openConfirm}
                      onRefresh={() => void fetchState()}
                      onToast={showToast}
                    />
                  ))
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Space Create / Edit Modal */}
      {spaceModalState.open && (
        <SpaceModal
          editingProject={spaceModalState.editing}
          onClose={() => setSpaceModalState({ open: false, editing: null })}
          onSaved={(nextSnap, proj) => {
            const nextScope: TabScope = {
              projectId: proj.id,
              planId: nextSnap.activePlanId,
            };
            applySnapshot(nextSnap, nextScope);
            syncUrlWithScope(nextScope, "space");
            setViewMode("space");
            setStageTab((cur) => (cur === "assets" ? "deliverables" : cur));
            setPinnedIds([]);
            setFocusedTaskId(null);
            if (!nextSnap.activePlan) {
              setSpaceMode("quick");
              setShowQuickComposerOverride(true);
            }
          }}
          onToast={showToast}
        />
      )}

      {/* Global Quick Instant Task Modal (Cmd/Ctrl+J) */}
      {showQuickTaskModal && (
        <QuickTaskModal
          spaces={snapshot?.projects ?? []}
          defaultSpaceId={activeProject?.id}
          defaultExecutor={activeProject?.defaultExecutor || "claude"}
          defaultSandbox={activeProject?.defaultSandbox || "workspace-write"}
          localConfigs={snapshot?.localConfigs}
          onClose={() => setShowQuickTaskModal(false)}
          onCreated={(createdTaskId, nextSnap) => {
            const nextScope: TabScope = {
              projectId: nextSnap.activeProjectId,
              planId: nextSnap.activePlanId,
            };
            applySnapshot(nextSnap, nextScope);
            syncUrlWithScope(nextScope, "space");
            setViewMode("space");
            setSpaceMode("quick");
            setShowQuickComposerOverride(false);
            setSelectedTaskId(createdTaskId);
            setStageTab("monitor");
            setFocusedTaskId(null);
            setPinnedIds((prev) =>
              [createdTaskId, ...prev.filter((id) => id !== createdTaskId)].slice(0, 4)
            );
          }}
          onToast={showToast}
        />
      )}

      {/* New / Template / AI Draft Workflow Modal */}
      {planModalState.open && (
        <PlanDraftModal
          spaces={snapshot?.projects ?? []}
          defaultWorkdir={activeProject?.path || activePlan?.workdir || ""}
          defaultProjectId={activeProject?.id}
          defaultSpaceKind={activeSpaceKind}
          isGitRepo={activePlanIsGitRepo}
          defaultExecutor={activeProject?.defaultExecutor || "claude"}
          defaultSandbox={activeProject?.defaultSandbox || "workspace-write"}
          templates={snapshot?.templates ?? []}
          localConfigs={snapshot?.localConfigs}
          initialMode={planModalState.initialMode}
          initialTemplateId={planModalState.initialTemplateId}
          onClose={() =>
            setPlanModalState({
              open: false,
              initialMode: "template",
              initialTemplateId: null,
            })
          }
          onCreated={(created) => {
            setViewMode("space");
            setSpaceMode("workflow");
            setStageTab((cur) => (cur === "assets" ? "deliverables" : cur));
            setShowQuickComposerOverride(false);
            setPinnedIds([]);
            setFocusedTaskId(null);
            setStatusFilter("all");
            if (created?.snapshot) {
              const nextScope: TabScope = {
                projectId: created.projectId,
                planId: created.id,
              };
              applySnapshot(created.snapshot, nextScope);
              syncUrlWithScope(nextScope, "space");
            } else if (created) {
              void handleSelectPlan(created.id, created.projectId);
            } else {
              void fetchState();
            }
          }}
          onTemplatesChanged={() => void fetchState()}
          onRequestConfirm={openConfirm}
          onToast={showToast}
        />
      )}

      {/* Unified Right Slide-In Task Editor Drawer (Create & Edit) */}
      {activePlan && (
        <TaskEditorDrawer
          open={taskDrawerState.open}
          plan={activePlan}
          task={taskDrawerState.task}
          spaceKind={activeSpaceKind}
          localConfigs={snapshot?.localConfigs}
          onClose={() => setTaskDrawerState({ open: false, task: null })}
          onSaved={(nextSnap, createdTaskId) => {
            applySnapshot(nextSnap);
            if (createdTaskId) {
              setSelectedTaskId(createdTaskId);
              setPinnedIds((prev) => [createdTaskId, ...prev].slice(0, 4));
            }
          }}
          onRequestDeleteTask={handleRequestDeleteTask}
          onToast={showToast}
        />
      )}

      {/* Local Claude Code & Codex CLI Config Inspector Modal */}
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

      {/* Global Command Palette (Cmd/Ctrl+K) */}
      <CommandPalette
        open={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        spaces={snapshot?.projects ?? []}
        plans={snapshot?.plans ?? []}
        activeProject={activeProject}
        activePlan={activePlan}
        activePlanIsGitRepo={activePlanIsGitRepo}
        theme={theme}
        sidebarCollapsed={sidebarCollapsed}
        onSelectSpace={(spaceId) => void handleSelectSpace(spaceId)}
        onSelectPlan={(planId) => void handleSelectPlan(planId)}
        onSelectTask={(taskId) => {
          setViewMode("space");
          setStageTab((cur) => (cur === "assets" ? "deliverables" : cur));
          setShowQuickComposerOverride(false);
          setSelectedTaskId(taskId);
        }}
        onSwitchGlobal={() => {
          setViewMode("global");
          syncUrlWithScope(scopeRef.current, "global");
        }}
        onSwitchStage={(tab) => {
          setViewMode("space");
          setShowQuickComposerOverride(false);
          setStageTab(tab);
        }}
        onOpenQuickTask={() => setShowQuickTaskModal(true)}
        onOpenNewPlan={() =>
          setPlanModalState({
            open: true,
            initialMode: "template",
            initialTemplateId: null,
          })
        }
        onOpenCreateSpace={() => setSpaceModalState({ open: true, editing: null })}
        onOpenEditSpace={(sp) => setSpaceModalState({ open: true, editing: sp })}
        onOpenAddTask={() => setTaskDrawerState({ open: true, task: null })}
        onOpenLocalConfig={() => setLocalConfigTab("claude")}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onToggleSidebar={toggleSidebar}
      />

      {/* Unified Portal Confirmation Dialog (z-index 400) */}
      <ConfirmDialog
        dialog={confirmDialog}
        busy={confirmBusy}
        onClose={() => setConfirmDialog(null)}
      />

      {/* Unified Portal Toast Stack (z-index 500, hover-pause + persistent error) */}
      <ToastStack items={toasts} onDismiss={dismissToast} autoDismiss />
    </div>
  );
};
