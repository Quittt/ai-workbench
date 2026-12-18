import React, { useEffect, useId, useMemo, useState } from "react";
import { Link2, ListPlus, SlidersHorizontal, Trash2 } from "lucide-react";
import {
  api,
  type ExecutorType,
  type LocalConfigsSnapshot,
  type Plan,
  type SandboxMode,
  type SpaceKind,
  type TaskItem,
  type WorkbenchSnapshot,
} from "../api";
import { ModelEffortPicker } from "./ModelEffortPicker";
import { ModalShell } from "./ui/ModalShell";

export interface TaskEditorDrawerProps {
  open: boolean;
  plan: Plan;
  /** When null/undefined, drawer creates a new task in plan; otherwise edits this task */
  task?: TaskItem | null;
  spaceKind?: SpaceKind;
  localConfigs?: LocalConfigsSnapshot;
  onClose: () => void;
  onSaved: (snapshot: WorkbenchSnapshot, createdTaskId?: string) => void;
  onRequestDeleteTask?: (task: TaskItem) => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

const ROLE_SUGGESTIONS: Record<SpaceKind, string[]> = {
  general: ["通用助手", "魔鬼代言人", "务实顾问", "数据分析师"],
  research: ["信息采集员", "对比分析师", "资深主编", "审校专家"],
  creative: ["创意编剧", "视觉分镜导演", "提示词专家", "配乐总监"],
  knowledge: ["信息提炼师", "知识架构师", "复盘教练", "效率助理"],
  dev: ["软件架构师", "研发工程师", "测试验收", "Code Reviewer"],
};

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const MOD_KEY = isMac ? "⌘" : "Ctrl";

function formatIndex(order: number): string {
  return String(order).padStart(2, "0");
}

export const TaskEditorDrawer: React.FC<TaskEditorDrawerProps> = ({
  open,
  plan,
  task = null,
  spaceKind = "general",
  localConfigs,
  onClose,
  onSaved,
  onRequestDeleteTask,
  onToast,
}) => {
  const isEdit = Boolean(task);

  const [title, setTitle] = useState("");
  const [role, setRole] = useState("");
  const [description, setDescription] = useState("");
  const [prompt, setPrompt] = useState("");
  const [acceptanceCriteria, setAcceptanceCriteria] = useState("");
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [injectUpstreamContext, setInjectUpstreamContext] = useState(true);
  const [executor, setExecutor] = useState<ExecutorType>(plan.defaultExecutor);
  const [sandbox, setSandbox] = useState<SandboxMode>(plan.defaultSandbox);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const formId = useId();
  const titleId = useId();
  const roleId = useId();
  const descId = useId();
  const promptId = useId();
  const criteriaId = useId();
  const execId = useId();
  const sandboxId = useId();

  // Reset form state whenever opened or target task changes
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (task) {
      setTitle(task.title);
      setRole(task.role || "");
      setDescription(task.description);
      setPrompt(task.prompt);
      setAcceptanceCriteria(task.acceptanceCriteria);
      setDependsOn(task.dependsOn ?? []);
      setInjectUpstreamContext(task.injectUpstreamContext !== false);
      setExecutor(task.executor);
      setSandbox(task.sandbox);
      setModel(task.model || "");
      setEffort(task.reasoningEffort || "");
    } else {
      setTitle("");
      setRole("");
      setDescription("");
      setPrompt("");
      setAcceptanceCriteria("");
      setDependsOn([]);
      setInjectUpstreamContext(true);
      setExecutor(plan.defaultExecutor);
      setSandbox(plan.defaultSandbox);
      setModel("");
      setEffort("");
    }
  }, [open, task, plan.id, plan.defaultExecutor, plan.defaultSandbox]);

  // Exclude self and downstream dependents to prevent dependency cycles
  const availableDependencies = useMemo(() => {
    if (!task) return plan.tasks;
    const downstream = new Set<string>([task.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const candidate of plan.tasks) {
        if (downstream.has(candidate.id)) continue;
        if (candidate.dependsOn.some((dep) => downstream.has(dep))) {
          downstream.add(candidate.id);
          grew = true;
        }
      }
    }
    return plan.tasks.filter((t) => !downstream.has(t.id));
  }, [plan.tasks, task]);

  const rolePresets = ROLE_SUGGESTIONS[spaceKind] ?? ROLE_SUGGESTIONS.general;
  const activeLocalCfg = localConfigs ? localConfigs[executor] : undefined;

  const toggleDependency = (depId: string) => {
    setDependsOn((prev) =>
      prev.includes(depId) ? prev.filter((id) => id !== depId) : [...prev, depId]
    );
  };

  const submitForm = async () => {
    if (busy) return;
    setFormError(null);
    if (!title.trim()) {
      setFormError("请填写步骤标题");
      return;
    }
    if (!prompt.trim()) {
      setFormError("请填写执行指令 (Prompt)");
      return;
    }

    setBusy(true);
    try {
      if (isEdit && task) {
        const res = await api.updateTask(task.id, {
          title: title.trim(),
          role: role.trim(),
          description: description.trim(),
          prompt: prompt.trim(),
          acceptanceCriteria: acceptanceCriteria.trim(),
          dependsOn,
          injectUpstreamContext: dependsOn.length > 0 ? injectUpstreamContext : false,
          executor,
          sandbox,
          model: model.trim(),
          reasoningEffort: effort.trim(),
        });
        onSaved(res.snapshot);
        onClose();
        onToast("success", `已保存步骤「${title.trim()}」配置`);
      } else {
        const res = await api.addTask(plan.id, {
          title: title.trim(),
          role: role.trim() || undefined,
          description: description.trim(),
          prompt: prompt.trim(),
          acceptanceCriteria: acceptanceCriteria.trim(),
          dependsOn,
          injectUpstreamContext: dependsOn.length > 0 ? injectUpstreamContext : undefined,
          executor,
          sandbox,
          model: model.trim() || undefined,
          reasoningEffort: effort.trim() || undefined,
        });
        onSaved(res.snapshot, res.createdTaskId);
        onClose();
        onToast("success", `已添加步骤「${title.trim()}」`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFormError(msg);
      onToast("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const handleKeyDownSubmit = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void submitForm();
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      variant="drawer"
      layer="drawer"
      busy={busy}
      title={isEdit && task ? `编辑步骤 #${formatIndex(task.order)}` : "添加工作流步骤"}
      titleIcon={
        isEdit ? (
          <SlidersHorizontal size={16} strokeWidth={1.6} aria-hidden="true" />
        ) : (
          <ListPlus size={16} strokeWidth={1.6} aria-hidden="true" />
        )
      }
      footer={
        <>
          <div>
            {isEdit && task && onRequestDeleteTask ? (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={busy}
                onClick={() => {
                  onClose();
                  onRequestDeleteTask(task);
                }}
              >
                <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />
                <span>删除步骤</span>
              </button>
            ) : (
              <span className="field-hint">
                <kbd className="kbd">{MOD_KEY}</kbd> + <kbd className="kbd">Enter</kbd> 快速保存
              </span>
            )}
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button
              type="submit"
              form={formId}
              className="btn btn-primary btn-sm"
              disabled={busy}
            >
              {busy ? "保存中…" : isEdit ? "保存配置" : "添加步骤"}
            </button>
          </div>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          void submitForm();
        }}
        onKeyDown={handleKeyDownSubmit}
        style={{ display: "flex", flexDirection: "column", gap: 14 }}
        noValidate
      >
        {formError && (
          <div className="field-error" role="alert">
            {formError}
          </div>
        )}

        <div className="form-grid-2">
          <div className="form-field">
            <label htmlFor={titleId} className="field-label">
              步骤标题
            </label>
            <input
              id={titleId}
              type="text"
              className="wb-input"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="例如：竞品多维横评与结论整理"
              required
              disabled={busy}
              data-autofocus
            />
          </div>
          <div className="form-field">
            <label htmlFor={roleId} className="field-label">
              专家角色标签（可选）
            </label>
            <input
              id={roleId}
              type="text"
              className="wb-input"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder={rolePresets.join(" / ")}
              disabled={busy}
            />
          </div>
        </div>

        <div className="role-presets" role="group" aria-label="推荐角色标签">
          {rolePresets.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`filter-pill ${role === preset ? "active" : ""}`}
              aria-pressed={role === preset}
              onClick={() => setRole((cur) => (cur === preset ? "" : preset))}
              disabled={busy}
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="form-field">
          <label htmlFor={descId} className="field-label">
            简要说明（可选）
          </label>
          <input
            id={descId}
            type="text"
            className="wb-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="一句话概括本步骤的边界与产出…"
            disabled={busy}
          />
        </div>

        <div className="form-field">
          <label htmlFor={promptId} className="field-label">
            执行指令 (Prompt)
          </label>
          <textarea
            id={promptId}
            rows={6}
            className="wb-textarea"
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder="写明输入背景、输出格式、约束与需要保存的文件名…"
            required
            disabled={busy}
          />
        </div>

        <div className="form-field">
          <label htmlFor={criteriaId} className="field-label">
            验收标准（成果页与验收时展示，可选）
          </label>
          <input
            id={criteriaId}
            type="text"
            className="wb-input"
            value={acceptanceCriteria}
            onChange={(e) => setAcceptanceCriteria(e.target.value)}
            placeholder="例如：输出结构完整的 report.md 含对比表格与可执行建议"
            disabled={busy}
          />
        </div>

        {availableDependencies.length > 0 && (
          <div className="form-field">
            <span className="field-label">
              前置依赖步骤（勾选后需等上游完成后再执行）
            </span>
            <div className="role-presets" role="group" aria-label="前置依赖步骤">
              {availableDependencies.map((dep) => {
                const checked = dependsOn.includes(dep.id);
                return (
                  <button
                    key={dep.id}
                    type="button"
                    className={`filter-pill ${checked ? "active" : ""}`}
                    aria-pressed={checked}
                    onClick={() => toggleDependency(dep.id)}
                    disabled={busy}
                    title={`#${dep.order} ${dep.title}`}
                  >
                    <Link2 size={12} strokeWidth={1.6} aria-hidden="true" />
                    <span className="step-index">{formatIndex(dep.order)}</span>
                    <span>
                      {dep.title.length > 18 ? `${dep.title.slice(0, 17)}…` : dep.title}
                    </span>
                  </button>
                );
              })}
            </div>
            {dependsOn.length > 0 && (
              <label className="toggle-check" style={{ marginTop: 4 }}>
                <input
                  type="checkbox"
                  checked={injectUpstreamContext}
                  onChange={(e) => setInjectUpstreamContext(e.target.checked)}
                  disabled={busy}
                />
                <span>自动注入上游依赖的最终答复与产出文件摘要（上下文接力）</span>
              </label>
            )}
          </div>
        )}

        <div className="form-grid-2">
          <div className="form-field">
            <label htmlFor={execId} className="field-label">
              执行引擎
            </label>
            <select
              id={execId}
              className="wb-select"
              value={executor}
              onChange={(e) => {
                const next = e.target.value as ExecutorType;
                setExecutor(next);
                setModel("");
                setEffort("");
              }}
              disabled={busy}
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
              disabled={busy}
            >
              <option value="workspace-write">允许读写当前空间（推荐）</option>
              <option value="read-only">仅只读分析</option>
              <option value="danger-full-access">完全访问权限</option>
            </select>
          </div>
        </div>

        <ModelEffortPicker
          executor={executor}
          localConfig={activeLocalCfg}
          model={model}
          effort={effort}
          inheritedModel={plan.executorModels?.[executor]}
          inheritedEffort={plan.executorEfforts?.[executor]}
          onModelChange={setModel}
          onEffortChange={setEffort}
          disabled={busy}
          modelLabel="模型覆盖（可选）"
          effortLabel="思考等级（可选）"
        />

        {activeLocalCfg && (
          <div className="field-hint">
            自动继承本地 {executor === "claude" ? "Claude Code" : "Codex CLI"} 配置：
            {activeLocalCfg.mcpServers.filter((m) => m.enabled).length} 个已启用 MCP ·{" "}
            {activeLocalCfg.skills.length} 个本地技能
          </div>
        )}
      </form>
    </ModalShell>
  );
};
