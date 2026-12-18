import React, { useEffect, useId, useMemo, useState } from "react";
import {
  ArrowRight,
  FolderPlus,
  LayoutTemplate,
  Link2,
  Play,
  SlidersHorizontal,
} from "lucide-react";
import {
  api,
  type ExecutorType,
  type LocalConfigsSnapshot,
  type ProjectSummary,
  type SandboxMode,
  type SpaceKind,
  type WorkbenchSnapshot,
  type WorkflowTemplate,
} from "../api";
import { ModelEffortPicker } from "./ModelEffortPicker";

export interface QuickCommandComposerProps {
  project: ProjectSummary | null;
  localConfig: LocalConfigsSnapshot | null;
  templates: WorkflowTemplate[];
  onCreatedTask: (planId: string, taskId: string, snapshot?: WorkbenchSnapshot) => void;
  onSelectTemplate: (templateId: string) => void;
  onOpenAllTemplates: () => void;
  onOpenCreateSpace: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

interface SpaceSceneCopy {
  heading: string;
  subtitle: string;
  placeholder: string;
  roles: string[];
  defaultExec: ExecutorType;
}

const SCENE_COPY: Record<SpaceKind, SpaceSceneCopy> = {
  general: {
    heading: "今天想推进什么任务？",
    subtitle: "输入一句话立即派发给本机 Codex 或 Claude Code，产出自动排版并归档到当前空间。",
    placeholder: "例如：整理 2026 年主流本地 AI 工具优缺点，输出结构化对比表格并保存为 report.md…",
    roles: ["", "深度调研员", "魔鬼代言人", "写作主编", "数据分析师", "效率顾问"],
    defaultExec: "claude",
  },
  research: {
    heading: "开启深度调研与内容写作",
    subtitle: "支持多维度竞品分析、行业报告、PRD 撰写与交叉审校，成果以出版级 Markdown 呈现。",
    placeholder: "例如：深度对比三家 AI 语音合成平台的延迟、音质与 API 成本，输出选型建议报告…",
    roles: ["", "行业研究员", "对比分析师", "资深主编", "事实核查员", "魔鬼代言人"],
    defaultExec: "claude",
  },
  creative: {
    heading: "构思视觉、脚本与音视频创意",
    subtitle: "生成分镜脚本、生图提示词、AI 音乐方案或直接产出图片/音频/视频素材画廊。",
    placeholder: "例如：策划一支 45 秒赛博朋克风格产品发布短片，包含分镜表、画面提示词与配乐建议…",
    roles: ["", "创意编剧", "分镜导演", "提示词专家", "配乐总监", "视觉美术指导"],
    defaultExec: "claude",
  },
  knowledge: {
    heading: "提炼笔记、复盘与个人知识库",
    subtitle: "将零散资料转化为结构化知识卡片、Obsidian 双链笔记或可执行的行动清单。",
    placeholder: "例如：提炼本周工作记录中的关键决策与卡点，整理成结构化复盘笔记和下周行动项…",
    roles: ["", "知识整理师", "复盘教练", "行动拆解助理", "结构编辑"],
    defaultExec: "claude",
  },
  dev: {
    heading: "派发研发、重构或测试任务",
    subtitle: "直接读写本地仓库、运行终端校验并生成双栏 Git Diff，支持并行多实例与 Worktree 隔离。",
    placeholder: "例如：审查当前 API 路由的错误边界处理，补充输入校验与对应单元测试…",
    roles: ["", "软件架构师", "研发工程师", "Code Reviewer", "测试工程师", "性能优化专家"],
    defaultExec: "codex",
  },
};

const KIND_LABELS: Record<SpaceKind, string> = {
  general: "通用",
  research: "调研写作",
  creative: "创意媒体",
  knowledge: "知识库",
  dev: "研发",
};

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

export const QuickCommandComposer: React.FC<QuickCommandComposerProps> = ({
  project,
  localConfig,
  templates,
  onCreatedTask,
  onSelectTemplate,
  onOpenAllTemplates,
  onOpenCreateSpace,
  onToast,
}) => {
  const idPrefix = useId();
  const isMac = useMemo(() => isMacPlatform(), []);

  const spaceKind: SpaceKind = project?.kind ?? (project?.isGitRepo ? "dev" : "general");
  const scene = SCENE_COPY[spaceKind];

  const [prompt, setPrompt] = useState("");
  const [role, setRole] = useState("");
  const [title, setTitle] = useState("");
  const [executor, setExecutor] = useState<ExecutorType>(
    project?.defaultExecutor ?? scene.defaultExec
  );
  const [sandbox, setSandbox] = useState<SandboxMode>(
    project?.defaultSandbox ?? "workspace-write"
  );
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [autoRun, setAutoRun] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);

  // Sync smart defaults when switching space
  useEffect(() => {
    const nextKind: SpaceKind = project?.kind ?? (project?.isGitRepo ? "dev" : "general");
    setExecutor(project?.defaultExecutor ?? SCENE_COPY[nextKind].defaultExec);
    setSandbox(project?.defaultSandbox ?? "workspace-write");
    setRole("");
    setModel("");
    setEffort("");
  }, [project?.id, project?.kind, project?.isGitRepo, project?.defaultExecutor, project?.defaultSandbox]);

  const featuredTemplates = useMemo(() => {
    const sorted = [...templates].sort((a, b) => {
      const aMatch = a.spaceKind === spaceKind ? 0 : 1;
      const bMatch = b.spaceKind === spaceKind ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return (a.builtin ? 1 : 0) - (b.builtin ? 1 : 0);
    });
    return sorted.slice(0, 3);
  }, [templates, spaceKind]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!prompt.trim() || busy) return;
    setBusy(true);
    try {
      const res = await api.createQuickTask({
        projectId: project?.id,
        title: title.trim() || undefined,
        role: role.trim() || undefined,
        prompt: prompt.trim(),
        executor,
        sandbox,
        model: model.trim() || undefined,
        reasoningEffort: effort.trim() || undefined,
        autoRun,
      });
      setPrompt("");
      setTitle("");
      const targetPlanId = res.snapshot.activePlanId || res.snapshot.activePlan?.id || "";
      onCreatedTask(targetPlanId, res.createdTaskId, res.snapshot);
      if (autoRun && !res.started && res.startError) {
        onToast("error", `已创建任务，但未能立即启动：${res.startError}`);
      } else {
        onToast("success", autoRun ? "即时任务已启动" : "已加入即时任务流");
      }
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="quick-composer">
      <div className="quick-composer-inner">
        <div className="quick-composer-head">
          <h2 className="quick-composer-title">
            {project ? `${project.name} · ${scene.heading}` : scene.heading}
          </h2>
          <p className="quick-composer-sub">{scene.subtitle}</p>
        </div>

        <form className="quick-composer-card" onSubmit={(e) => void handleSubmit(e)}>
          <label htmlFor={`${idPrefix}-prompt`} className="sr-only">
            输入即时任务指令
          </label>
          <textarea
            id={`${idPrefix}-prompt`}
            className="quick-composer-textarea"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={scene.placeholder}
            disabled={busy}
            required
          />

          <div className="quick-composer-roles" role="group" aria-label="快捷专家角色视角">
            {scene.roles.map((r) => (
              <button
                key={r || "default"}
                type="button"
                className={`filter-pill ${role === r ? "active" : ""}`}
                aria-pressed={role === r}
                disabled={busy}
                onClick={() => setRole(r)}
              >
                {r || "通用助手"}
              </button>
            ))}
          </div>

          {showAdvanced && (
            <div className="draft-box">
              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor={`${idPrefix}-title`}>自定义标题（可选，默认取首句）</label>
                  <input
                    id={`${idPrefix}-title`}
                    type="text"
                    className="wb-input"
                    value={title}
                    disabled={busy}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="自动生成"
                  />
                </div>
                <div className="form-field">
                  <label htmlFor={`${idPrefix}-sandbox`}>文件读写权限</label>
                  <select
                    id={`${idPrefix}-sandbox`}
                    className="wb-select"
                    value={sandbox}
                    disabled={busy}
                    onChange={(e) => setSandbox(e.target.value as SandboxMode)}
                  >
                    <option value="workspace-write">允许读写当前空间（推荐）</option>
                    <option value="read-only">仅只读分析</option>
                    <option value="danger-full-access">完全系统权限</option>
                  </select>
                </div>
              </div>

              <ModelEffortPicker
                executor={executor}
                localConfig={localConfig ? localConfig[executor] : undefined}
                model={model}
                effort={effort}
                onModelChange={setModel}
                onEffortChange={setEffort}
                disabled={busy}
                modelLabel="模型覆盖（可选）"
                effortLabel="思考等级（可选）"
              />

              <label className="toggle-check">
                <input
                  type="checkbox"
                  checked={autoRun}
                  disabled={busy}
                  onChange={(e) => setAutoRun(e.target.checked)}
                />
                <span>创建后立即启动执行</span>
              </label>
            </div>
          )}

          <div className="quick-composer-toolbar">
            <div className="quick-composer-toolbar-left">
              <div className="seg-group" role="group" aria-label="选择执行引擎">
                <button
                  type="button"
                  className={`seg-btn ${executor === "claude" ? "active" : ""}`}
                  aria-pressed={executor === "claude"}
                  disabled={busy}
                  onClick={() => {
                    setExecutor("claude");
                    setModel("");
                    setEffort("");
                  }}
                >
                  <span className="dot dot-claude" aria-hidden="true" />
                  <span>Claude</span>
                </button>
                <button
                  type="button"
                  className={`seg-btn ${executor === "codex" ? "active" : ""}`}
                  aria-pressed={executor === "codex"}
                  disabled={busy}
                  onClick={() => {
                    setExecutor("codex");
                    setModel("");
                    setEffort("");
                  }}
                >
                  <span className="dot dot-codex" aria-hidden="true" />
                  <span>Codex</span>
                </button>
              </div>

              <button
                type="button"
                className={`btn btn-ghost btn-sm ${showAdvanced ? "is-active" : ""}`}
                aria-expanded={showAdvanced}
                disabled={busy}
                onClick={() => setShowAdvanced((v) => !v)}
              >
                <SlidersHorizontal size={13} strokeWidth={1.6} aria-hidden="true" />
                <span>{showAdvanced ? "收起设置" : "模型 / 权限"}</span>
              </button>
            </div>

            <div className="quick-composer-toolbar-right">
              <span className="field-hint" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <kbd className="kbd">{isMac ? "⌘" : "Ctrl"}</kbd>
                <kbd className="kbd">↵</kbd>
              </span>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={busy || !prompt.trim()}
              >
                <Play size={13} strokeWidth={1.6} aria-hidden="true" />
                <span>{busy ? "启动中…" : autoRun ? "立即执行" : "加入即时流"}</span>
              </button>
            </div>
          </div>
        </form>

        {/* Space-matched Featured Templates */}
        {featuredTemplates.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="quick-composer-templates-head">
              <span>
                <LayoutTemplate size={12} strokeWidth={1.6} aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: 5 }} />
                推荐多步骤工作流模板（{KIND_LABELS[spaceKind]}优先）
              </span>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                {!project && (
                  <button type="button" className="btn btn-ghost btn-xs" onClick={onOpenCreateSpace}>
                    <FolderPlus size={12} strokeWidth={1.6} aria-hidden="true" />
                    <span>新建专属空间</span>
                  </button>
                )}
                <button type="button" className="btn btn-ghost btn-xs" onClick={onOpenAllTemplates}>
                  <span>全部模板 ({templates.length})</span>
                  <ArrowRight size={12} strokeWidth={1.6} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="quick-composer-templates">
              {featuredTemplates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className="quick-template-card"
                  onClick={() => onSelectTemplate(tpl.id)}
                >
                  <div className="template-card-head">
                    <span className="quick-template-title">{tpl.name}</span>
                    <span className="mono-chip">{KIND_LABELS[tpl.spaceKind]}</span>
                  </div>
                  <p className="quick-template-desc">{tpl.description}</p>
                  <div className="template-card-steps">
                    {tpl.tasks.slice(0, 3).map((st, idx) => (
                      <span key={idx} className="template-step-pill">
                        {String(idx + 1).padStart(2, "0")} {st.role || st.title}
                        {(st.dependsOnIndices?.length ?? 0) > 0 && (
                          <Link2 size={10} strokeWidth={1.6} aria-hidden="true" />
                        )}
                      </span>
                    ))}
                    {tpl.tasks.length > 3 && (
                      <span className="template-step-pill">+{tpl.tasks.length - 3}</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
