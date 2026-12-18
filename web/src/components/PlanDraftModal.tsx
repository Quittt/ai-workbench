import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  GitBranch,
  LayoutTemplate,
  Link2,
  Plus,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  api,
  type ConcurrencyMode,
  type DraftedPlan,
  type ExecutorType,
  type LocalConfigsSnapshot,
  type ProjectSummary,
  type SandboxMode,
  type SpaceKind,
  type WorkbenchSnapshot,
  type WorkflowTemplate,
} from "../api";
import type { ConfirmDialogState } from "./ConfirmDialog";
import { ModelEffortPicker } from "./ModelEffortPicker";
import { ElapsedTimer } from "./ui/ElapsedTimer";
import { ModalShell } from "./ui/ModalShell";

export interface PlanDraftModalProps {
  spaces: ProjectSummary[];
  defaultWorkdir: string;
  defaultProjectId?: string | null;
  defaultSpaceKind?: SpaceKind;
  isGitRepo?: boolean;
  defaultExecutor: ExecutorType;
  defaultSandbox: SandboxMode;
  templates: WorkflowTemplate[];
  localConfigs?: LocalConfigsSnapshot;
  initialMode?: "template" | "ai" | "manual";
  initialTemplateId?: string | null;
  onClose: () => void;
  onCreated: (createdPlan?: {
    id: string;
    projectId: string;
    snapshot?: WorkbenchSnapshot;
  }) => void;
  onTemplatesChanged?: () => void;
  onRequestConfirm?: (dialog: ConfirmDialogState) => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

const KIND_LABELS: Record<SpaceKind, string> = {
  general: "通用",
  research: "调研写作",
  creative: "创意媒体",
  knowledge: "知识库",
  dev: "研发",
};

const TEMPLATE_FILTER_TABS: Array<{ key: "all" | SpaceKind; label: string }> = [
  { key: "all", label: "全部" },
  { key: "research", label: "调研写作" },
  { key: "creative", label: "创意媒体" },
  { key: "knowledge", label: "知识库" },
  { key: "dev", label: "研发" },
  { key: "general", label: "通用" },
];

function formatIndex(idx: number): string {
  return String(idx + 1).padStart(2, "0");
}

/**
 * Safely deletes a drafted step and remaps all downstream dependsOnIndices
 * so dependency indices never shift or point to wrong steps.
 */
function removeDraftStepSafely(
  tasks: DraftedPlan["tasks"],
  removeIdx: number
): DraftedPlan["tasks"] {
  return tasks
    .filter((_, i) => i !== removeIdx)
    .map((task) => {
      const remapped = (task.dependsOnIndices ?? [])
        .filter((dep) => dep !== removeIdx)
        .map((dep) => (dep > removeIdx ? dep - 1 : dep));
      return {
        ...task,
        dependsOnIndices: Array.from(new Set(remapped)).sort((a, b) => a - b),
      };
    });
}

export const PlanDraftModal: React.FC<PlanDraftModalProps> = ({
  spaces,
  defaultWorkdir,
  defaultProjectId,
  defaultSpaceKind = "general",
  isGitRepo: defaultIsGitRepo = false,
  defaultExecutor,
  defaultSandbox,
  templates,
  localConfigs,
  initialMode = "template",
  initialTemplateId = null,
  onClose,
  onCreated,
  onTemplatesChanged,
  onRequestConfirm,
  onToast,
}) => {
  const [mode, setMode] = useState<"template" | "ai" | "manual">(initialMode);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(defaultProjectId || "");
  const [workdir, setWorkdir] = useState(defaultWorkdir);
  const [goal, setGoal] = useState("");
  const [templateTitle, setTemplateTitle] = useState("");
  const [aiTitle, setAiTitle] = useState("");
  const [manualTitle, setManualTitle] = useState("");
  const [tplFilter, setTplFilter] = useState<"all" | SpaceKind>("all");

  const [draftCli, setDraftCli] = useState<ExecutorType>("claude");
  const [exec, setExec] = useState<ExecutorType>(defaultExecutor);
  const [sandbox, setSandbox] = useState<SandboxMode>(defaultSandbox);
  const [executorModels, setExecutorModels] = useState<Partial<Record<ExecutorType, string>>>({});
  const [executorEfforts, setExecutorEfforts] = useState<Partial<Record<ExecutorType, string>>>({});
  const [concurrencyMode, setConcurrencyMode] = useState<ConcurrencyMode>("parallel");
  const [maxConcurrency, setMaxConcurrency] = useState(3);
  const [useWorktree, setUseWorktree] = useState(Boolean(defaultIsGitRepo));
  const [autoStart, setAutoStart] = useState(true);

  const [drafting, setDrafting] = useState(false);
  const [draftStartedAt, setDraftStartedAt] = useState<number | null>(null);
  const draftGenRef = useRef(0);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<DraftedPlan | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const formId = useId();
  const spaceSelectId = useId();
  const workdirId = useId();
  const manualTitleId = useId();
  const templateTitleId = useId();
  const aiTitleId = useId();
  const goalId = useId();
  const execId = useId();
  const sandboxId = useId();
  const concModeId = useId();
  const maxConcId = useId();
  const draftCliId = useId();

  const activeSpace = useMemo(
    () => spaces.find((s) => s.id === selectedProjectId) ?? null,
    [spaces, selectedProjectId]
  );

  const activeSpaceKind: SpaceKind =
    activeSpace?.kind ?? (activeSpace?.isGitRepo ? "dev" : defaultSpaceKind);
  const activeIsGitRepo = activeSpace ? activeSpace.isGitRepo : Boolean(defaultIsGitRepo);

  const sortedTemplates = useMemo(() => {
    const list =
      tplFilter === "all"
        ? [...templates]
        : templates.filter((t) => t.spaceKind === tplFilter);
    return list.sort((a, b) => {
      const aMatch = a.spaceKind === activeSpaceKind ? 0 : 1;
      const bMatch = b.spaceKind === activeSpaceKind ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return (a.builtin ? 1 : 0) - (b.builtin ? 1 : 0);
    });
  }, [templates, tplFilter, activeSpaceKind]);

  const [selectedTplId, setSelectedTplId] = useState<string>(
    initialTemplateId || sortedTemplates[0]?.id || ""
  );

  const selectedTpl = useMemo(
    () => sortedTemplates.find((t) => t.id === selectedTplId) ?? sortedTemplates[0] ?? null,
    [sortedTemplates, selectedTplId]
  );

  useEffect(() => {
    if (selectedTpl && mode === "template") {
      setConcurrencyMode(selectedTpl.concurrencyMode);
      setMaxConcurrency(selectedTpl.maxConcurrency);
      setUseWorktree(Boolean(activeIsGitRepo && selectedTpl.useWorktree));
    }
  }, [selectedTpl, mode, activeIsGitRepo]);

  const handleSpaceChange = (nextProjectId: string) => {
    setSelectedProjectId(nextProjectId);
    const next = spaces.find((s) => s.id === nextProjectId);
    if (next) {
      setWorkdir(next.path);
      setExec(next.defaultExecutor);
      setSandbox(next.defaultSandbox);
      setUseWorktree(Boolean(next.isGitRepo && next.kind === "dev"));
    }
  };

  const handleCancelDraft = () => {
    draftGenRef.current += 1;
    setDrafting(false);
    setDraftStartedAt(null);
    onToast("info", "已取消本次 AI 起草等待");
  };

  const handleDraft = async () => {
    setFormError(null);
    if (!goal.trim()) {
      setFormError("请先描述你的目标或需求");
      return;
    }
    if (!workdir.trim() && !selectedProjectId) {
      setFormError("请先选择一个工作空间或填写目录路径");
      return;
    }
    const gen = ++draftGenRef.current;
    setDrafting(true);
    setDraftStartedAt(Date.now());
    try {
      const res = await api.draftPlan({
        projectId: selectedProjectId || undefined,
        workdir: workdir.trim() || undefined,
        spaceKind: activeSpaceKind,
        goal: goal.trim(),
        executor: draftCli,
        defaultExecutor: exec,
        defaultSandbox: sandbox,
        model: executorModels[draftCli] || undefined,
        reasoningEffort: executorEfforts[draftCli] || undefined,
      });
      if (draftGenRef.current !== gen) return;
      setDraft(res.draft);
      setAiTitle(res.draft.title);
      onToast(
        "success",
        `已由 ${draftCli === "claude" ? "Claude Code" : "Codex CLI"} 按「${KIND_LABELS[activeSpaceKind]}」视角拆解 ${res.draft.tasks.length} 个步骤`
      );
    } catch (err) {
      if (draftGenRef.current !== gen) return;
      const msg = err instanceof Error ? err.message : String(err);
      setFormError(msg);
      onToast("error", msg);
    } finally {
      if (draftGenRef.current === gen) {
        setDrafting(false);
        setDraftStartedAt(null);
      }
    }
  };

  const handleSaveDraftAsTemplate = async () => {
    if (!draft || draft.tasks.length === 0) return;
    const tplName = (aiTitle || draft.title || "自定义工作流模板").trim();
    try {
      await api.saveTemplate({
        name: tplName,
        description: draft.goal || goal || "自定义多步骤工作流模板",
        spaceKind: activeSpaceKind,
        concurrencyMode,
        maxConcurrency,
        useWorktree: activeIsGitRepo ? useWorktree : false,
        tasks: draft.tasks.map((t) => ({
          title: t.title,
          role: t.role,
          description: t.description,
          prompt: t.prompt,
          acceptanceCriteria: t.acceptanceCriteria,
          executor: t.executor,
          sandbox: t.sandbox,
          dependsOnIndices: t.dependsOnIndices,
          injectUpstreamContext: t.injectUpstreamContext,
        })),
      });
      onTemplatesChanged?.();
      onToast("success", `已保存为自定义模板「${tplName}」`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const executeDeleteTemplate = async (tpl: WorkflowTemplate) => {
    try {
      await api.deleteTemplate(tpl.id);
      onTemplatesChanged?.();
      onToast("info", `已删除自定义模板「${tpl.name}」`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleRequestDeleteTemplate = (tpl: WorkflowTemplate) => {
    if (onRequestConfirm) {
      onRequestConfirm({
        title: `删除自定义模板「${tpl.name}」`,
        description: "确定删除该自定义工作流模板吗？此操作不可撤销（不影响已创建的工作流）。",
        confirmText: "确认删除",
        danger: true,
        onConfirm: () => executeDeleteTemplate(tpl),
      });
    } else {
      void executeDeleteTemplate(tpl);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || drafting) return;
    setFormError(null);

    if (mode === "manual" && !manualTitle.trim()) {
      setFormError("请填写工作流标题");
      return;
    }
    if (!goal.trim() && mode !== "manual") {
      setFormError("请先填写本次主题或目标");
      return;
    }
    if (mode === "ai" && (!draft || draft.tasks.length === 0)) {
      setFormError("请先点击「起草步骤拆解」生成至少 1 个步骤");
      return;
    }

    setSaving(true);
    try {
      const cleanModels: Partial<Record<ExecutorType, string>> = {};
      const cleanEfforts: Partial<Record<ExecutorType, string>> = {};
      if (executorModels.codex?.trim()) cleanModels.codex = executorModels.codex.trim();
      if (executorModels.claude?.trim()) cleanModels.claude = executorModels.claude.trim();
      if (executorEfforts.codex?.trim()) cleanEfforts.codex = executorEfforts.codex.trim();
      if (executorEfforts.claude?.trim()) cleanEfforts.claude = executorEfforts.claude.trim();

      let createdPlanId = "";
      let createdProjectId = "";
      let latestSnapshot: WorkbenchSnapshot | undefined;

      if (mode === "template" && selectedTpl) {
        const created = await api.createPlanFromTemplate({
          templateId: selectedTpl.id,
          projectId: selectedProjectId || undefined,
          workdir: !selectedProjectId && workdir.trim() ? workdir.trim() : undefined,
          title:
            templateTitle.trim() ||
            `${selectedTpl.name} · ${(goal.trim() || "新任务").slice(0, 18)}`,
          goal: goal.trim() || selectedTpl.name,
          defaultExecutor: exec,
          defaultSandbox: sandbox,
          defaultModel: cleanModels[exec],
          defaultReasoningEffort: cleanEfforts[exec],
          executorModels: Object.keys(cleanModels).length > 0 ? cleanModels : undefined,
          executorEfforts: Object.keys(cleanEfforts).length > 0 ? cleanEfforts : undefined,
          concurrencyMode,
          maxConcurrency,
          useWorktree: activeIsGitRepo ? useWorktree : false,
        });
        createdPlanId = created.plan.id;
        createdProjectId = created.plan.projectId;
        latestSnapshot = created.snapshot;
      } else {
        const finalTitle =
          mode === "manual"
            ? manualTitle.trim()
            : (aiTitle || draft?.title || goal.slice(0, 28)).trim();
        const created = await api.createPlan({
          projectId: selectedProjectId || undefined,
          title: finalTitle,
          goal: (draft?.goal || goal || finalTitle).trim(),
          workdir: !selectedProjectId && workdir.trim() ? workdir.trim() : undefined,
          defaultExecutor: exec,
          defaultSandbox: sandbox,
          defaultModel: cleanModels[exec],
          defaultReasoningEffort: cleanEfforts[exec],
          executorModels: Object.keys(cleanModels).length > 0 ? cleanModels : undefined,
          executorEfforts: Object.keys(cleanEfforts).length > 0 ? cleanEfforts : undefined,
          concurrencyMode,
          maxConcurrency,
          useWorktree: activeIsGitRepo ? useWorktree : false,
          tasks: mode === "ai" && draft ? draft.tasks : [],
        });
        createdPlanId = created.plan.id;
        createdProjectId = created.plan.projectId;
        latestSnapshot = created.snapshot;
      }

      if (autoStart && mode !== "manual" && createdPlanId) {
        try {
          const started = await api.runReadyInPlan(createdPlanId);
          latestSnapshot = started.snapshot;
          onToast(
            "success",
            `已创建工作流并启动 ${started.startedIds.length} 个就绪步骤`
          );
        } catch (startErr) {
          onToast(
            "info",
            `工作流已创建（自动启动未就绪：${startErr instanceof Error ? startErr.message : String(startErr)}）`
          );
        }
      } else {
        onToast("success", "已创建多步骤工作流");
      }

      onCreated({ id: createdPlanId, projectId: createdProjectId, snapshot: latestSnapshot });
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFormError(msg);
      onToast("error", msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      open
      onClose={() => {
        if (drafting) handleCancelDraft();
        onClose();
      }}
      size="lg"
      busy={saving}
      title="新建多步骤工作流"
      titleIcon={<LayoutTemplate size={16} strokeWidth={1.6} aria-hidden="true" />}
      footer={
        <>
          {mode !== "manual" && (
            <label className="toggle-check" style={{ marginRight: "auto" }}>
              <input
                type="checkbox"
                checked={autoStart}
                onChange={(e) => setAutoStart(e.target.checked)}
                disabled={saving}
              />
              <span>创建后立即启动就绪步骤</span>
            </label>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              if (drafting) handleCancelDraft();
              onClose();
            }}
            disabled={saving}
          >
            取消
          </button>
          <button
            type="submit"
            form={formId}
            className="btn btn-primary btn-sm"
            disabled={
              saving ||
              drafting ||
              (mode === "ai" && (!draft || draft.tasks.length === 0)) ||
              (mode === "template" && !selectedTpl)
            }
          >
            {saving ? "创建中…" : autoStart && mode !== "manual" ? "创建并启动" : "创建工作流"}
          </button>
        </>
      }
    >
      {/* Mode Switcher */}
      <div className="popover-row" style={{ flexWrap: "wrap" }}>
        <div className="seg-group" role="tablist" aria-label="创建工作流方式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "template"}
            className={`seg-btn ${mode === "template" ? "active" : ""}`}
            onClick={() => setMode("template")}
            disabled={saving}
          >
            <LayoutTemplate size={14} strokeWidth={1.6} aria-hidden="true" />
            <span>场景模板库</span>
            <span className="seg-btn-count">{templates.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "ai"}
            className={`seg-btn ${mode === "ai" ? "active" : ""}`}
            onClick={() => setMode("ai")}
            disabled={saving}
          >
            <Wand2 size={14} strokeWidth={1.6} aria-hidden="true" />
            <span>AI 智能拆解</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "manual"}
            className={`seg-btn ${mode === "manual" ? "active" : ""}`}
            onClick={() => setMode("manual")}
            disabled={saving}
          >
            <Plus size={14} strokeWidth={1.6} aria-hidden="true" />
            <span>空白工作流</span>
          </button>
        </div>

        {spaces.length > 0 && (
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <label htmlFor={spaceSelectId} className="field-label">
              归属空间
            </label>
            <select
              id={spaceSelectId}
              className="wb-select inline-select"
              value={selectedProjectId}
              onChange={(e) => handleSpaceChange(e.target.value)}
              disabled={saving || drafting}
            >
              <option value="">自动托管新空间</option>
              {spaces.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.name}（{KIND_LABELS[sp.kind ?? (sp.isGitRepo ? "dev" : "general")]}）
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <form
        id={formId}
        onSubmit={(e) => void handleCreate(e)}
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
        noValidate
      >
        {formError && (
          <div className="field-error" role="alert">
            {formError}
          </div>
        )}

        {mode === "template" && (
          <div className="form-field">
            <div className="popover-row" style={{ flexWrap: "wrap" }}>
              <span className="field-label">
                选择场景模板（上游产出自动接力注入下游步骤）
              </span>
              <div className="template-tabs" role="group" aria-label="按空间场景筛选模板">
                {TEMPLATE_FILTER_TABS.map((tab) => {
                  const count =
                    tab.key === "all"
                      ? templates.length
                      : templates.filter((t) => t.spaceKind === tab.key).length;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      className={`filter-pill ${tplFilter === tab.key ? "active" : ""}`}
                      aria-pressed={tplFilter === tab.key}
                      onClick={() => setTplFilter(tab.key)}
                    >
                      <span>{tab.label}</span>
                      <span className="filter-pill-count">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="template-grid" role="listbox" aria-label="工作流模板列表">
              {sortedTemplates.map((tpl) => {
                const isSelected = selectedTpl?.id === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    className={`template-card ${isSelected ? "active" : ""}`}
                    style={{ position: "relative" }}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => setSelectedTplId(tpl.id)}
                      style={{
                        all: "unset",
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                        width: "100%",
                        cursor: "pointer",
                      }}
                    >
                      <div className="template-card-head">
                        <span className="template-card-title">{tpl.name}</span>
                        <span className="mono-chip" style={{ marginRight: tpl.builtin ? 0 : 28 }}>
                          {KIND_LABELS[tpl.spaceKind]}
                        </span>
                      </div>
                      <p className="template-card-desc">{tpl.description}</p>
                      <div className="template-card-steps">
                        {tpl.tasks.map((st, idx) => (
                          <span key={idx} className="template-step-pill">
                            {formatIndex(idx)} {st.role || st.title}
                            {(st.dependsOnIndices?.length ?? 0) > 0 && (
                              <Link2 size={10} strokeWidth={1.6} aria-hidden="true" />
                            )}
                          </span>
                        ))}
                      </div>
                    </button>

                    {!tpl.builtin && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon-sm"
                        style={{ position: "absolute", top: 8, right: 8 }}
                        onClick={() => handleRequestDeleteTemplate(tpl)}
                        title={`删除自定义模板「${tpl.name}」`}
                        aria-label={`删除自定义模板 ${tpl.name}`}
                      >
                        <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {!selectedProjectId && (
          <div className="form-field">
            <label htmlFor={workdirId} className="field-label">
              空间目录（可选，留空自动托管）
            </label>
            <input
              id={workdirId}
              type="text"
              className="wb-input wb-input-mono"
              value={workdir}
              onChange={(e) => setWorkdir(e.target.value)}
              placeholder="留空自动托管，或填写本地绝对路径"
              disabled={saving || drafting}
            />
          </div>
        )}

        {mode === "manual" && (
          <div className="form-field">
            <label htmlFor={manualTitleId} className="field-label">
              工作流标题
            </label>
            <input
              id={manualTitleId}
              type="text"
              className="wb-input"
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder="例如：Q4 行业竞品调研报告"
              required
              disabled={saving}
              data-autofocus
            />
          </div>
        )}

        {mode === "template" && (
          <div className="form-field">
            <label htmlFor={templateTitleId} className="field-label">
              自定义工作流标题（可选，默认按模板与主题生成）
            </label>
            <input
              id={templateTitleId}
              type="text"
              className="wb-input"
              value={templateTitle}
              onChange={(e) => setTemplateTitle(e.target.value)}
              placeholder={selectedTpl ? `${selectedTpl.name} · …` : "自动生成"}
              disabled={saving}
            />
          </div>
        )}

        <div className="form-field">
          <label htmlFor={goalId} className="field-label">
            {mode === "template"
              ? "本次主题或核心需求（自动填入模板各步骤）"
              : mode === "ai"
                ? `你想完成什么目标？（将按「${KIND_LABELS[activeSpaceKind]}」专家视角拆解步骤）`
                : "总体目标（可选）"}
          </label>
          <textarea
            id={goalId}
            rows={3}
            className="wb-textarea"
            value={goal}
            onChange={(e) => {
              setGoal(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder={
              activeSpaceKind === "dev"
                ? "例如：为后端 API 补充输入校验中间件，并同步更新前端错误提示与单元测试"
                : activeSpaceKind === "creative"
                  ? "例如：策划一支 45 秒赛博朋克短片，包含分镜脚本、生图提示词和配乐方案"
                  : activeSpaceKind === "knowledge"
                    ? "例如：整理当前目录的产品调研笔记，构建结构化知识库与下周行动清单"
                    : "例如：深度调研 2026 年个人 AI 工作流工具格局，做多维度对比并输出选型报告"
            }
            required={mode !== "manual"}
            disabled={saving || drafting}
            data-autofocus={mode !== "manual" ? true : undefined}
          />
        </div>

        <div className="form-grid-2">
          <div className="form-field">
            <label htmlFor={execId} className="field-label">
              默认执行引擎
            </label>
            <select
              id={execId}
              className="wb-select"
              value={exec}
              onChange={(e) => setExec(e.target.value as ExecutorType)}
              disabled={saving}
            >
              <option value="claude">Claude Code</option>
              <option value="codex">Codex CLI</option>
            </select>
          </div>
          <div className="form-field">
            <label htmlFor={sandboxId} className="field-label">
              文件写入权限
            </label>
            <select
              id={sandboxId}
              className="wb-select"
              value={sandbox}
              onChange={(e) => setSandbox(e.target.value as SandboxMode)}
              disabled={saving}
            >
              <option value="workspace-write">允许读写当前空间（推荐）</option>
              <option value="read-only">仅只读分析</option>
              <option value="danger-full-access">完全访问权限</option>
            </select>
          </div>
        </div>

        <ModelEffortPicker
          executor={exec}
          localConfig={localConfigs ? localConfigs[exec] : undefined}
          model={executorModels[exec] || ""}
          effort={executorEfforts[exec] || ""}
          onModelChange={(val) => setExecutorModels((prev) => ({ ...prev, [exec]: val }))}
          onEffortChange={(val) => setExecutorEfforts((prev) => ({ ...prev, [exec]: val }))}
          disabled={saving}
          modelLabel={`默认模型（${exec === "claude" ? "Claude Code" : "Codex CLI"}）`}
          effortLabel="默认思考等级"
        />

        <div className="form-grid-2">
          <div className="form-field">
            <label htmlFor={concModeId} className="field-label">
              执行方式
            </label>
            <select
              id={concModeId}
              className="wb-select"
              value={concurrencyMode}
              onChange={(e) => setConcurrencyMode(e.target.value as ConcurrencyMode)}
              disabled={saving}
            >
              <option value="parallel">并行多实例（无依赖步骤同时跑）</option>
              <option value="serial">串行按序执行</option>
            </select>
          </div>
          <div className="form-field">
            <label htmlFor={maxConcId} className="field-label">
              最大并发实例
            </label>
            <select
              id={maxConcId}
              className="wb-select"
              value={maxConcurrency}
              onChange={(e) => setMaxConcurrency(Number(e.target.value))}
              disabled={saving || concurrencyMode !== "parallel"}
            >
              <option value={2}>2 实例</option>
              <option value={3}>3 实例</option>
              <option value={4}>4 实例</option>
              <option value={6}>6 实例</option>
            </select>
          </div>
        </div>

        {activeIsGitRepo && (
          <label className="toggle-check">
            <input
              type="checkbox"
              checked={useWorktree}
              onChange={(e) => setUseWorktree(e.target.checked)}
              disabled={saving}
            />
            <GitBranch size={14} strokeWidth={1.6} aria-hidden="true" />
            <span>启用 Git Worktree 独立分支隔离（并发改代码推荐）</span>
          </label>
        )}

        {mode === "ai" && (
          <div className="draft-box">
            <div className="popover-row" style={{ flexWrap: "wrap" }}>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <label htmlFor={draftCliId} className="field-label">
                  起草引擎（只读）
                </label>
                <select
                  id={draftCliId}
                  className="wb-select inline-select"
                  value={draftCli}
                  onChange={(e) => setDraftCli(e.target.value as ExecutorType)}
                  disabled={drafting || saving}
                >
                  <option value="claude">Claude Code</option>
                  <option value="codex">Codex CLI</option>
                </select>
                {drafting && draftStartedAt && (
                  <ElapsedTimer
                    running
                    startedAt={draftStartedAt}
                    prefix="起草中 "
                    className="mono-chip"
                  />
                )}
              </div>

              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                {draft && !drafting && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleSaveDraftAsTemplate()}
                    disabled={saving}
                    title="将当前拆解结果保存为可复用模板"
                  >
                    <BookmarkPlus size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>存为模板</span>
                  </button>
                )}
                {drafting ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={handleCancelDraft}
                  >
                    <X size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>取消起草</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void handleDraft()}
                    disabled={saving}
                  >
                    <Wand2 size={14} strokeWidth={1.6} aria-hidden="true" />
                    <span>{draft ? "重新起草" : "起草步骤拆解"}</span>
                  </button>
                )}
              </div>
            </div>

            {draft && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="form-field">
                  <label htmlFor={aiTitleId} className="field-label">
                    草案标题
                  </label>
                  <input
                    id={aiTitleId}
                    type="text"
                    className="wb-input"
                    value={aiTitle}
                    onChange={(e) => setAiTitle(e.target.value)}
                    required
                    disabled={saving}
                  />
                </div>
                {draft.tasks.map((t, idx) => (
                  <div key={idx} className="draft-task-card">
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="step-index">{formatIndex(idx)}</span>
                      <input
                        type="text"
                        className="wb-input wb-input-sm"
                        aria-label={`步骤 ${idx + 1} 标题`}
                        value={t.title}
                        onChange={(e) => {
                          const next = [...draft.tasks];
                          next[idx] = { ...t, title: e.target.value };
                          setDraft({ ...draft, tasks: next });
                        }}
                        disabled={saving}
                      />
                      {t.role && <span className="role-chip">{t.role}</span>}
                      {(t.dependsOnIndices?.length ?? 0) > 0 && (
                        <span
                          className="dep-link"
                          title={`依赖步骤：${t.dependsOnIndices.map((d) => `#${formatIndex(d)}`).join(", ")}`}
                        >
                          ← {t.dependsOnIndices.map((d) => formatIndex(d)).join(",")}
                        </span>
                      )}
                      <select
                        className="wb-select inline-select"
                        aria-label={`步骤 ${idx + 1} 执行引擎`}
                        value={t.executor}
                        onChange={(e) => {
                          const next = [...draft.tasks];
                          next[idx] = { ...t, executor: e.target.value as ExecutorType };
                          setDraft({ ...draft, tasks: next });
                        }}
                        disabled={saving}
                      >
                        <option value="claude">Claude</option>
                        <option value="codex">Codex</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon-sm"
                        onClick={() => {
                          setDraft({
                            ...draft,
                            tasks: removeDraftStepSafely(draft.tasks, idx),
                          });
                        }}
                        disabled={saving}
                        title="移除该步骤（自动重映射后续依赖）"
                        aria-label={`删除步骤 ${idx + 1}`}
                      >
                        <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      className="wb-textarea"
                      aria-label={`步骤 ${idx + 1} 执行指令`}
                      value={t.prompt}
                      onChange={(e) => {
                        const next = [...draft.tasks];
                        next[idx] = { ...t, prompt: e.target.value };
                        setDraft({ ...draft, tasks: next });
                      }}
                      disabled={saving}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </form>
    </ModalShell>
  );
};
