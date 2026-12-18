import React, { useEffect, useMemo, useState } from "react";
import { BookmarkPlus, LayoutTemplate, Link2, Plus, Sparkles, Trash2, X } from "lucide-react";
import {
  api,
  type ConcurrencyMode,
  type DraftedPlan,
  type ExecutorType,
  type LocalConfigsSnapshot,
  type SandboxMode,
  type SpaceKind,
  type WorkflowTemplate,
} from "../api";
import { ModelEffortPicker } from "./ModelEffortPicker";

interface Props {
  defaultWorkdir: string;
  defaultProjectId?: string | null;
  defaultSpaceKind?: SpaceKind;
  isGitRepo?: boolean;
  defaultExecutor: ExecutorType;
  defaultSandbox: SandboxMode;
  templates: WorkflowTemplate[];
  localConfigs?: LocalConfigsSnapshot;
  onClose: () => void;
  onCreated: (createdPlan?: { id: string; projectId: string }) => void;
  onTemplatesChanged?: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

const KIND_LABELS: Record<SpaceKind, string> = {
  general: "通用",
  research: "调研写作",
  creative: "创意媒体",
  knowledge: "知识库",
  dev: "研发",
};

export const PlanDraftModal: React.FC<Props> = ({
  defaultWorkdir,
  defaultProjectId,
  defaultSpaceKind = "general",
  isGitRepo = false,
  defaultExecutor,
  defaultSandbox,
  templates,
  localConfigs,
  onClose,
  onCreated,
  onTemplatesChanged,
  onToast,
}) => {
  const [mode, setMode] = useState<"template" | "ai" | "manual">("template");
  const [workdir, setWorkdir] = useState(defaultWorkdir);
  const [goal, setGoal] = useState("");
  const [title, setTitle] = useState("");
  const [draftCli, setDraftCli] = useState<ExecutorType>("claude");
  const [exec, setExec] = useState<ExecutorType>(defaultExecutor);
  const [sandbox, setSandbox] = useState<SandboxMode>(defaultSandbox);
  const [executorModels, setExecutorModels] = useState<Partial<Record<ExecutorType, string>>>({});
  const [executorEfforts, setExecutorEfforts] = useState<Partial<Record<ExecutorType, string>>>({});
  const [concurrencyMode, setConcurrencyMode] = useState<ConcurrencyMode>("parallel");
  const [maxConcurrency, setMaxConcurrency] = useState(3);
  const [useWorktree, setUseWorktree] = useState(Boolean(isGitRepo));
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<DraftedPlan | null>(null);

  const sortedTemplates = useMemo(() => {
    return [...templates].sort((a, b) => {
      const aMatch = a.spaceKind === defaultSpaceKind ? 0 : 1;
      const bMatch = b.spaceKind === defaultSpaceKind ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return (a.builtin ? 1 : 0) - (b.builtin ? 1 : 0);
    });
  }, [templates, defaultSpaceKind]);

  const [selectedTplId, setSelectedTplId] = useState<string>(sortedTemplates[0]?.id || "");
  const selectedTpl = useMemo(
    () => sortedTemplates.find((t) => t.id === selectedTplId) ?? sortedTemplates[0] ?? null,
    [sortedTemplates, selectedTplId]
  );

  useEffect(() => {
    if (selectedTpl && mode === "template") {
      setConcurrencyMode(selectedTpl.concurrencyMode);
      setMaxConcurrency(selectedTpl.maxConcurrency);
      setUseWorktree(Boolean(isGitRepo && selectedTpl.useWorktree));
    }
  }, [selectedTpl, mode, isGitRepo]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving && !drafting) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, saving, drafting]);

  const handleDraft = async () => {
    if (!goal.trim()) {
      onToast("error", "请先描述你的目标或需求");
      return;
    }
    if (!workdir.trim() && !defaultProjectId) {
      onToast("error", "请先选择一个工作空间或填写目录路径");
      return;
    }
    setDrafting(true);
    try {
      const res = await api.draftPlan({
        projectId: defaultProjectId || undefined,
        workdir: workdir.trim() || undefined,
        spaceKind: defaultSpaceKind,
        goal: goal.trim(),
        executor: draftCli,
        defaultExecutor: exec,
        defaultSandbox: sandbox,
        model: executorModels[draftCli] || undefined,
        reasoningEffort: executorEfforts[draftCli] || undefined,
      });
      setDraft(res.draft);
      setTitle(res.draft.title);
      onToast(
        "success",
        `已由 ${draftCli === "claude" ? "Claude Code" : "Codex"} 按「${KIND_LABELS[defaultSpaceKind]}」视角起草 ${res.draft.tasks.length} 个步骤`
      );
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDrafting(false);
    }
  };

  const handleSaveDraftAsTemplate = async () => {
    if (!draft || draft.tasks.length === 0) return;
    const tplName = (title || draft.title || "自定义工作流模板").trim();
    try {
      await api.saveTemplate({
        name: tplName,
        description: draft.goal || goal || "自定义多步骤工作流模板",
        spaceKind: defaultSpaceKind,
        concurrencyMode,
        maxConcurrency,
        useWorktree: isGitRepo ? useWorktree : false,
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

  const handleDeleteCustomTemplate = async (tplId: string) => {
    try {
      await api.deleteTemplate(tplId);
      onTemplatesChanged?.();
      onToast("info", "已删除自定义模板");
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cleanModels: Partial<Record<ExecutorType, string>> = {};
      const cleanEfforts: Partial<Record<ExecutorType, string>> = {};
      if (executorModels.codex?.trim()) cleanModels.codex = executorModels.codex.trim();
      if (executorModels.claude?.trim()) cleanModels.claude = executorModels.claude.trim();
      if (executorEfforts.codex?.trim()) cleanEfforts.codex = executorEfforts.codex.trim();
      if (executorEfforts.claude?.trim()) cleanEfforts.claude = executorEfforts.claude.trim();

      if (mode === "template" && selectedTpl) {
        const created = await api.createPlanFromTemplate({
          templateId: selectedTpl.id,
          projectId: defaultProjectId || undefined,
          workdir: workdir.trim() || undefined,
          title: title.trim() || `${selectedTpl.name} · ${(goal.trim() || "新任务").slice(0, 18)}`,
          goal: goal.trim() || selectedTpl.name,
          defaultExecutor: exec,
          defaultSandbox: sandbox,
          defaultModel: cleanModels[exec],
          defaultReasoningEffort: cleanEfforts[exec],
          executorModels: Object.keys(cleanModels).length > 0 ? cleanModels : undefined,
          executorEfforts: Object.keys(cleanEfforts).length > 0 ? cleanEfforts : undefined,
          concurrencyMode,
          maxConcurrency,
          useWorktree: isGitRepo ? useWorktree : false,
        });
        onCreated({ id: created.plan.id, projectId: created.plan.projectId });
        onClose();
        onToast("success", `已基于模板「${selectedTpl.name}」创建工作流`);
        return;
      }

      const created = await api.createPlan({
        projectId: defaultProjectId || undefined,
        title: (title || draft?.title || goal.slice(0, 28)).trim(),
        goal: (draft?.goal || goal || title).trim(),
        workdir: workdir.trim() || undefined,
        defaultExecutor: exec,
        defaultSandbox: sandbox,
        defaultModel: cleanModels[exec],
        defaultReasoningEffort: cleanEfforts[exec],
        executorModels: Object.keys(cleanModels).length > 0 ? cleanModels : undefined,
        executorEfforts: Object.keys(cleanEfforts).length > 0 ? cleanEfforts : undefined,
        concurrencyMode,
        maxConcurrency,
        useWorktree: isGitRepo ? useWorktree : false,
        tasks: mode === "ai" && draft ? draft.tasks : [],
      });
      onCreated({ id: created.plan.id, projectId: created.plan.projectId });
      onClose();
      onToast("success", "已创建新工作流计划");
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-dialog" style={{ maxWidth: 700 }}>
        <div className="modal-head">
          <h3>新建多步骤工作流</h3>
          <button className="btn btn-ghost btn-icon-sm" onClick={onClose} aria-label="关闭">
            <X size={15} />
          </button>
        </div>

        <div className="seg-group" style={{ alignSelf: "flex-start" }}>
          <button
            type="button"
            className={`seg-btn ${mode === "template" ? "active" : ""}`}
            onClick={() => setMode("template")}
          >
            <LayoutTemplate size={12} /> 场景模板库 ({sortedTemplates.length})
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === "ai" ? "active" : ""}`}
            onClick={() => setMode("ai")}
          >
            <Sparkles size={12} /> AI 智能拆解
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === "manual" ? "active" : ""}`}
            onClick={() => setMode("manual")}
          >
            <Plus size={12} /> 手动空白计划
          </button>
        </div>

        <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {mode === "template" && (
            <div className="form-field">
              <label>选择一个场景模板（上游产出将自动接力注入下游步骤）</label>
              <div className="template-grid">
                {sortedTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className={`template-card ${selectedTpl?.id === tpl.id ? "active" : ""}`}
                    onClick={() => setSelectedTplId(tpl.id)}
                  >
                    <div className="template-card-head">
                      <span className="template-card-title">{tpl.name}</span>
                      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <span className="mono-chip">{KIND_LABELS[tpl.spaceKind]}</span>
                        {!tpl.builtin && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon-sm"
                            style={{ width: 18, height: 18 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteCustomTemplate(tpl.id);
                            }}
                            title="删除自定义模板"
                          >
                            <Trash2 size={10} />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="template-card-desc">{tpl.description}</p>
                    <div className="template-card-steps">
                      {tpl.tasks.map((st, idx) => (
                        <span key={idx} className="template-step-pill">
                          {idx + 1}. {st.role || st.title}
                          {(st.dependsOnIndices?.length ?? 0) > 0 && <Link2 size={9} />}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!defaultProjectId && (
            <div className="form-field">
              <label>空间目录（可选，留空将自动托管）</label>
              <input
                type="text"
                value={workdir}
                onChange={(e) => setWorkdir(e.target.value)}
                placeholder="留空自动托管，或填写已有目录路径"
              />
            </div>
          )}

          {mode === "manual" && (
            <div className="form-field">
              <label>工作流标题</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：Q4 行业竞品调研报告"
                required
              />
            </div>
          )}

          <div className="form-field">
            <label>
              {mode === "template"
                ? "输入本次主题或核心需求（会自动填入模板各步骤）"
                : mode === "ai"
                  ? `你想完成什么目标？（AI 将按「${KIND_LABELS[defaultSpaceKind]}」专家视角拆解步骤）`
                  : "总体目标"}
            </label>
            <textarea
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder={
                defaultSpaceKind === "dev"
                  ? "例如：为后端 API 补充输入校验中间件，并同步更新前端错误提示和单元测试"
                  : defaultSpaceKind === "creative"
                    ? "例如：策划一支 45 秒赛博朋克风科技产品发布短片，包含分镜脚本、生图提示词和配乐方案"
                    : "例如：深度调研 2026 年个人 AI 工作流工具格局，做多维度对比并输出可执行选型报告"
              }
              required
            />
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <label>默认执行引擎</label>
              <select value={exec} onChange={(e) => setExec(e.target.value as ExecutorType)}>
                <option value="codex">Codex CLI</option>
                <option value="claude">Claude Code</option>
              </select>
            </div>
            <div className="form-field">
              <label>文件读写权限</label>
              <select value={sandbox} onChange={(e) => setSandbox(e.target.value as SandboxMode)}>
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
            modelLabel={`默认模型（${exec === "claude" ? "Claude Code" : "Codex"} 本地配置）`}
            effortLabel="默认思考等级"
          />

          <div className="form-grid-2">
            <div className="form-field">
              <label>执行方式</label>
              <select
                value={concurrencyMode}
                onChange={(e) => setConcurrencyMode(e.target.value as ConcurrencyMode)}
              >
                <option value="parallel">并行多实例（无依赖步骤同时跑）</option>
                <option value="serial">串行按序执行</option>
              </select>
            </div>
            <div className="form-field">
              <label>最大并发实例</label>
              <select
                value={maxConcurrency}
                onChange={(e) => setMaxConcurrency(Number(e.target.value))}
              >
                <option value={2}>2 实例</option>
                <option value={3}>3 实例</option>
                <option value={4}>4 实例</option>
                <option value={6}>6 实例</option>
              </select>
            </div>
          </div>

          {isGitRepo && (
            <label className="toggle-check">
              <input
                type="checkbox"
                checked={useWorktree}
                onChange={(e) => setUseWorktree(e.target.checked)}
              />
              <span>启用 Git Worktree 独立分支隔离（并发改代码推荐）</span>
            </label>
          )}

          {mode === "ai" && (
            <div className="draft-box">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 500, color: "var(--text-2)" }}>
                    起草拆解引擎（只读）：
                  </span>
                  <select
                    className="inline-select"
                    value={draftCli}
                    onChange={(e) => setDraftCli(e.target.value as ExecutorType)}
                  >
                    <option value="claude">Claude Code（快）</option>
                    <option value="codex">Codex CLI</option>
                  </select>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  {draft && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleSaveDraftAsTemplate()}
                      title="把当前拆解好的步骤保存为可复用模板"
                    >
                      <BookmarkPlus size={12} /> 存为模板
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleDraft}
                    disabled={drafting}
                  >
                    <Sparkles size={12} />{" "}
                    {drafting ? "正在分析并拆解..." : draft ? "重新起草" : "一键起草任务拆解"}
                  </button>
                </div>
              </div>

              {draft && (
                <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                  <div className="form-field">
                    <label>草案标题</label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      required
                    />
                  </div>
                  {draft.tasks.map((t, idx) => (
                    <div key={idx} className="draft-task-card">
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span className="rail-task-num">{idx + 1}</span>
                        <input
                          type="text"
                          value={t.title}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = { ...t, title: e.target.value };
                            setDraft({ ...draft, tasks: next });
                          }}
                        />
                        {t.role && <span className="role-chip">{t.role}</span>}
                        <select
                          className="inline-select"
                          value={t.executor}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = { ...t, executor: e.target.value as ExecutorType };
                            setDraft({ ...draft, tasks: next });
                          }}
                        >
                          <option value="codex">Codex</option>
                          <option value="claude">Claude</option>
                        </select>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon-sm"
                          onClick={() => {
                            const next = draft.tasks.filter((_, i) => i !== idx);
                            setDraft({ ...draft, tasks: next });
                          }}
                          aria-label="删除草稿任务"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={t.prompt}
                        onChange={(e) => {
                          const next = [...draft.tasks];
                          next[idx] = { ...t, prompt: e.target.value };
                          setDraft({ ...draft, tasks: next });
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="modal-footer">
            <button type="button" className="btn btn-sm" onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={saving || (mode === "ai" && !draft) || (mode === "template" && !selectedTpl)}
            >
              {saving ? "创建中..." : "创建并进入工作台"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
