import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BookOpen,
  Code2,
  Compass,
  Cpu,
  FileDiff,
  FileText,
  FolderArchive,
  LayoutGrid,
  LayoutTemplate,
  Library,
  ListPlus,
  Moon,
  Palette,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  Sun,
  Terminal,
  Zap,
} from "lucide-react";
import type {
  Plan,
  PlanSummary,
  ProjectSummary,
  SpaceKind,
} from "../api";
import { ModalShell } from "./ui/ModalShell";

export type StageTab = "deliverables" | "monitor" | "diff" | "assets";

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  spaces: ProjectSummary[];
  plans: PlanSummary[];
  activeProject: ProjectSummary | null;
  activePlan: Plan | null;
  activePlanIsGitRepo: boolean;
  theme: "dark" | "light";
  sidebarCollapsed: boolean;
  onSelectSpace: (spaceId: string) => void;
  onSelectPlan: (planId: string) => void;
  onSelectTask: (taskId: string) => void;
  onSwitchGlobal: () => void;
  onSwitchStage: (tab: StageTab) => void;
  onOpenQuickTask: () => void;
  onOpenNewPlan: () => void;
  onOpenCreateSpace: () => void;
  onOpenEditSpace: (space: ProjectSummary) => void;
  onOpenAddTask: () => void;
  onOpenLocalConfig: () => void;
  onToggleTheme: () => void;
  onToggleSidebar: () => void;
}

interface PaletteCommand {
  id: string;
  group: string;
  label: string;
  sub?: string;
  keywords: string;
  shortcut?: string;
  icon: React.ReactNode;
  run: () => void;
}

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const MOD_KEY = isMac ? "⌘" : "Ctrl";

function renderKindIcon(kind?: SpaceKind) {
  switch (kind) {
    case "research":
      return <BookOpen size={14} strokeWidth={1.6} aria-hidden="true" />;
    case "creative":
      return <Palette size={14} strokeWidth={1.6} aria-hidden="true" />;
    case "knowledge":
      return <Library size={14} strokeWidth={1.6} aria-hidden="true" />;
    case "dev":
      return <Code2 size={14} strokeWidth={1.6} aria-hidden="true" />;
    default:
      return <Compass size={14} strokeWidth={1.6} aria-hidden="true" />;
  }
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  spaces,
  plans,
  activeProject,
  activePlan,
  activePlanIsGitRepo,
  theme,
  sidebarCollapsed,
  onSelectSpace,
  onSelectPlan,
  onSelectTask,
  onSwitchGlobal,
  onSwitchStage,
  onOpenQuickTask,
  onOpenNewPlan,
  onOpenCreateSpace,
  onOpenEditSpace,
  onOpenAddTask,
  onOpenLocalConfig,
  onToggleTheme,
  onToggleSidebar,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
    }
  }, [open]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const items: PaletteCommand[] = [
      {
        id: "action-quick-task",
        group: "快捷操作",
        label: "发起即时任务",
        sub: "在当前空间快速派发单步任务",
        keywords: "quick instant task 即时 快速 派发",
        shortcut: `${MOD_KEY}+J`,
        icon: <Zap size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: onOpenQuickTask,
      },
      {
        id: "action-new-workflow",
        group: "快捷操作",
        label: "新建多步骤工作流 / 场景模板",
        sub: "从 5 类场景模板或 AI 智能拆解创建",
        keywords: "new workflow plan template ai 模板 工作流 新建 拆解",
        icon: <LayoutTemplate size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: onOpenNewPlan,
      },
      {
        id: "action-new-space",
        group: "快捷操作",
        label: "新建工作空间",
        sub: "通用 / 调研写作 / 创意媒体 / 知识库 / 研发",
        keywords: "new space project 空间 项目 新建",
        icon: <Plus size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: onOpenCreateSpace,
      },
    ];

    if (activeProject) {
      items.push({
        id: "action-edit-space",
        group: "快捷操作",
        label: `编辑当前空间「${activeProject.name}」`,
        sub: "修改名称、场景类型或默认执行引擎",
        keywords: `edit space settings 编辑 空间 ${activeProject.name}`,
        icon: <Settings2 size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: () => onOpenEditSpace(activeProject),
      });
    }

    if (activePlan) {
      items.push({
        id: "action-add-task",
        group: "快捷操作",
        label: "向当前工作流添加步骤",
        sub: activePlan.title,
        keywords: "add task step 添加 步骤 任务",
        icon: <ListPlus size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: onOpenAddTask,
      });
    }

    items.push(
      {
        id: "view-deliverables",
        group: "视图与界面",
        label: "切换至「交付成果」主舞台",
        sub: "宽屏阅读 Markdown 报告与媒体画廊",
        keywords: "deliverables stage studio 交付 成果 报告 阅读",
        icon: <FileText size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: () => onSwitchStage("deliverables"),
      },
      {
        id: "view-monitor",
        group: "视图与界面",
        label: "切换至「执行监控」分屏墙",
        sub: "多实例实时日志与并排监控",
        keywords: "monitor wall logs 监控 日志 分屏",
        icon: <Terminal size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: () => onSwitchStage("monitor"),
      }
    );

    if (activePlanIsGitRepo) {
      items.push({
        id: "view-diff",
        group: "视图与界面",
        label: "切换至「代码变更 Diff」视图",
        sub: "查看 Git Diff 与 Worktree 合并/清理",
        keywords: "git diff merge worktree 代码 变更 合并",
        icon: <FileDiff size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: () => onSwitchStage("diff"),
      });
    }

    items.push(
      {
        id: "view-assets",
        group: "视图与界面",
        label: "打开「空间资产库」",
        sub: "汇总当前空间产出文档与媒体文件",
        keywords: "assets files gallery 资产 文件 媒体",
        icon: <FolderArchive size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: () => onSwitchStage("assets"),
      },
      {
        id: "view-global",
        group: "视图与界面",
        label: "查看全局活跃监控总览",
        sub: "跨空间查看全部正在运行与待验收任务",
        keywords: "global active overview 全局 活跃 总览",
        icon: <Activity size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: onSwitchGlobal,
      },
      {
        id: "view-local-config",
        group: "视图与界面",
        label: "打开本机引擎配置（Claude / Codex）",
        sub: "检查 CLI 版本、模型、MCP 与 Skills",
        keywords: "local config mcp skills claude codex 引擎 配置",
        icon: <Cpu size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: onOpenLocalConfig,
      },
      {
        id: "view-toggle-sidebar",
        group: "视图与界面",
        label: sidebarCollapsed ? "展开左侧导航栏" : "折叠左侧导航栏",
        keywords: "sidebar collapse toggle 侧栏 折叠",
        shortcut: "[",
        icon: <PanelLeft size={14} strokeWidth={1.6} aria-hidden="true" />,
        run: onToggleSidebar,
      },
      {
        id: "view-toggle-theme",
        group: "视图与界面",
        label: theme === "dark" ? "切换为亮色主题" : "切换为暗色主题",
        keywords: "theme dark light 主题 暗色 亮色",
        icon:
          theme === "dark" ? (
            <Sun size={14} strokeWidth={1.6} aria-hidden="true" />
          ) : (
            <Moon size={14} strokeWidth={1.6} aria-hidden="true" />
          ),
        run: onToggleTheme,
      }
    );

    if (activePlan && activePlan.tasks.length > 0) {
      for (const t of activePlan.tasks) {
        items.push({
          id: `task-${t.id}`,
          group: `当前步骤（${activePlan.title}）`,
          label: `${String(t.order).padStart(2, "0")} ${t.title}`,
          sub: t.role ? `${t.role} · ${t.executor}` : t.executor,
          keywords: `step task ${t.order} ${t.title} ${t.role || ""}`,
          icon: <LayoutGrid size={14} strokeWidth={1.6} aria-hidden="true" />,
          run: () => onSelectTask(t.id),
        });
      }
    }

    for (const sp of spaces) {
      items.push({
        id: `space-${sp.id}`,
        group: "切换工作空间",
        label: sp.name,
        sub: `${sp.planCount} 个工作流${sp.runningCount > 0 ? ` · ${sp.runningCount} 运行中` : ""}`,
        keywords: `space project ${sp.name} ${sp.path} ${sp.kind || ""}`,
        icon: renderKindIcon(sp.kind ?? (sp.isGitRepo ? "dev" : "general")),
        run: () => onSelectSpace(sp.id),
      });
    }

    const spaceNameMap = new Map(spaces.map((s) => [s.id, s.name]));
    for (const pl of plans) {
      const spName = spaceNameMap.get(pl.projectId);
      items.push({
        id: `plan-${pl.id}`,
        group: "切换工作流",
        label: pl.title,
        sub: `${spName ? `${spName} · ` : ""}${pl.counts.done}/${pl.counts.total} 完成`,
        keywords: `plan workflow ${pl.title} ${pl.goal} ${spName || ""}`,
        icon:
          pl.planKind === "quick" ? (
            <Zap size={14} strokeWidth={1.6} aria-hidden="true" />
          ) : (
            <LayoutTemplate size={14} strokeWidth={1.6} aria-hidden="true" />
          ),
        run: () => onSelectPlan(pl.id),
      });
    }

    return items;
  }, [
    spaces,
    plans,
    activeProject,
    activePlan,
    activePlanIsGitRepo,
    theme,
    sidebarCollapsed,
    onSelectSpace,
    onSelectPlan,
    onSelectTask,
    onSwitchGlobal,
    onSwitchStage,
    onOpenQuickTask,
    onOpenNewPlan,
    onOpenCreateSpace,
    onOpenEditSpace,
    onOpenAddTask,
    onOpenLocalConfig,
    onToggleTheme,
    onToggleSidebar,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    const terms = q.split(/\s+/).filter(Boolean);
    return commands.filter((c) => {
      const hay = `${c.label} ${c.sub || ""} ${c.keywords} ${c.group}`.toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  }, [commands, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(
      `[data-cmd-idx="${selectedIdx}"]`
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx]);

  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, Array<{ cmd: PaletteCommand; flatIdx: number }>>();
    filtered.forEach((cmd, flatIdx) => {
      if (!map.has(cmd.group)) {
        order.push(cmd.group);
        map.set(cmd.group, []);
      }
      map.get(cmd.group)!.push({ cmd, flatIdx });
    });
    return order.map((group) => ({ group, items: map.get(group)! }));
  }, [filtered]);

  const runCommand = (cmd: PaletteCommand) => {
    onClose();
    cmd.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) =>
        filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const hit = filtered[selectedIdx];
      if (hit) runCommand(hit);
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      variant="raw"
      layer="command"
      ariaLabel="全局命令面板"
      dialogClassName="cmd-dialog"
      initialFocusRef={inputRef}
    >
      <div className="cmd-search-row" onKeyDown={handleKeyDown}>
        <Search size={16} strokeWidth={1.6} aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          className="cmd-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索命令、工作空间、工作流或步骤…"
          aria-label="搜索命令、工作空间、工作流或步骤"
        />
        <kbd className="kbd">Esc</kbd>
      </div>

      <div ref={listRef} className="cmd-list" role="listbox" aria-label="命令列表">
        {grouped.length === 0 ? (
          <div className="cmd-empty">没有匹配「{query}」的命令或条目</div>
        ) : (
          grouped.map((section) => (
            <React.Fragment key={section.group}>
              <div className="cmd-group-label">{section.group}</div>
              {section.items.map(({ cmd, flatIdx }) => {
                const isSelected = flatIdx === selectedIdx;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-cmd-idx={flatIdx}
                    className={`cmd-item ${isSelected ? "is-selected" : ""}`}
                    onMouseEnter={() => setSelectedIdx(flatIdx)}
                    onClick={() => runCommand(cmd)}
                  >
                    <span className="cmd-item-main">
                      {cmd.icon}
                      <span>{cmd.label}</span>
                      {cmd.sub && <span className="cmd-item-sub">{cmd.sub}</span>}
                    </span>
                    {cmd.shortcut && <kbd className="kbd">{cmd.shortcut}</kbd>}
                  </button>
                );
              })}
            </React.Fragment>
          ))
        )}
      </div>

      <div className="cmd-footer">
        <span>
          <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> 选择 ·{" "}
          <kbd className="kbd">Enter</kbd> 执行
        </span>
        <span>共 {filtered.length} 项</span>
      </div>
    </ModalShell>
  );
};
