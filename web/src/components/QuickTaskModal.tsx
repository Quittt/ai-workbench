import React, { useId, useMemo, useState } from "react";
import { Play, SlidersHorizontal, Zap } from "lucide-react";
import {
  api,
  type ExecutorType,
  type LocalConfigsSnapshot,
  type ProjectSummary,
  type SandboxMode,
  type SpaceKind,
  type WorkbenchSnapshot,
} from "../api";
import { ModelEffortPicker } from "./ModelEffortPicker";
import { ModalShell } from "./ui/ModalShell";

export interface QuickTaskModalProps {
  spaces: ProjectSummary[];
  defaultSpaceId?: string | null;
  defaultExecutor: ExecutorType;
  defaultSandbox: SandboxMode;
  localConfigs?: LocalConfigsSnapshot;
  onClose: () => void;
  onCreated: (createdTaskId: string, snapshot: WorkbenchSnapshot) => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

const ROLE_PRESETS_BY_KIND: Record<SpaceKind, string[]> = {
  general: ["", "深度调研员", "魔鬼代言人", "务实顾问", "数据分析师", "软件架构师"],
  research: ["", "行业研究员", "对比分析师", "写作主编", "审校专家"],
  creative: ["", "创意编剧", "视觉分镜导演", "提示词专家", "配乐总监"],
  knowledge: ["", "信息提炼师", "知识架构师", "复盘教练", "效率助理"],
  dev: ["", "软件架构师", "研发工程师", "测试验收", "Code Reviewer"],
};

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const MOD_KEY = isMac ? "⌘" : "Ctrl";

export const QuickTaskModal: React.FC<QuickTaskModalProps> = ({
  spaces,
  defaultSpaceId,
  defaultExecutor,
  defaultSandbox,
  localConfigs,
  onClose,
  onCreated,
  onToast,
}) => {
  const [spaceId, setSpaceId] = useState(defaultSpaceId || spaces[0]?.id || "");
  const [title, setTitle] = useState("");
  const [role, setRole] = useState("");
  const [prompt, setPrompt] = useState("");
  const [executor, setExecutor] = useState<ExecutorType>(defaultExecutor);
  const [execTouched, setExecTouched] = useState(false);
  const [sandbox, setSandbox] = useState<SandboxMode>(defaultSandbox);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [autoRun, setAutoRun] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const formId = useId();
  const promptId = useId();
  const spaceSelectId = useId();
  const execSelectId = useId();
  const titleId = useId();
  const sandboxId = useId();

  const selectedSpace = useMemo(
    () => spaces.find((s) => s.id === spaceId) ?? null,
    [spaces, spaceId]
  );

  const activeKind: SpaceKind =
    selectedSpace?.kind ?? (selectedSpace?.isGitRepo ? "dev" : "general");

  const rolePresets = ROLE_PRESETS_BY_KIND[activeKind] ?? ROLE_PRESETS_BY_KIND.general;

  const handleSpaceChange = (nextId: string) => {
    setSpaceId(nextId);
    const nextSpace = spaces.find((s) => s.id === nextId);
    if (nextSpace) {
      if (!execTouched) {
        setExecutor(nextSpace.defaultExecutor);
        setModel("");
        setEffort("");
      }
      setSandbox(nextSpace.defaultSandbox);
    }
  };

  const submitQuickTask = async () => {
    if (busy) return;
    setFormError(null);
    if (!prompt.trim()) {
      setFormError("请先输入想让 AI 完成的任务内容");
      return;
    }

    setBusy(true);
    try {
      const res = await api.createQuickTask({
        projectId: spaceId || undefined,
        title: title.trim() || undefined,
        role: role.trim() || undefined,
        prompt: prompt.trim(),
        executor,
        sandbox,
        model: model.trim() || undefined,
        reasoningEffort: effort.trim() || undefined,
        autoRun,
      });
      onCreated(res.createdTaskId, res.snapshot);
      onClose();
      if (autoRun && !res.started && res.startError) {
        onToast("error", `已创建任务，但未能立即启动：${res.startError}`);
      } else {
        onToast("success", autoRun ? "即时任务已启动" : "已加入即时任务流");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFormError(msg);
      onToast("error", msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      open
      onClose={onClose}
      size="md"
      busy={busy}
      title="快速发起即时任务"
      titleIcon={<Zap size={16} strokeWidth={1.6} aria-hidden="true" />}
      footer={
        <>
          <span className="field-hint" style={{ marginRight: "auto" }}>
            <kbd className="kbd">{MOD_KEY}</kbd> + <kbd className="kbd">Enter</kbd> 快速发送
          </span>
          <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="submit"
            form={formId}
            className="btn btn-primary btn-sm"
            disabled={busy || !prompt.trim()}
          >
            <Play size={14} strokeWidth={1.6} aria-hidden="true" />
            <span>{busy ? "启动中…" : autoRun ? "立即执行" : "加入即时流"}</span>
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuickTask();
        }}
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
        noValidate
      >
        {formError && (
          <div className="field-error" role="alert">
            {formError}
          </div>
        )}

        <div className="form-field">
          <label htmlFor={promptId} className="field-label">
            任务内容（支持调研、写作、脑暴、知识归档、创意脚本或代码任务）
          </label>
          <textarea
            id={promptId}
            rows={5}
            className="wb-textarea"
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value);
              if (formError) setFormError(null);
            }}
            onKeyDown={(e) => {
              if (
                (e.metaKey || e.ctrlKey) &&
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                void submitQuickTask();
              }
            }}
            placeholder={
              activeKind === "dev"
                ? "例如：分析当前仓库鉴权中间件的边界漏洞，补充单元测试并运行验证…"
                : activeKind === "creative"
                  ? "例如：策划一支 45 秒赛博朋克短片分镜脚本与中英文生图提示词，保存为 storyboard.md…"
                  : activeKind === "knowledge"
                    ? "例如：将当前目录下的会议纪要提炼为结构化知识卡片与待办清单…"
                    : "例如：对比 2026 年主流 AI 工具的能力边界与成本，输出 Markdown 对比报告…"
            }
            required
            disabled={busy}
            data-autofocus
          />
        </div>

        <div className="form-field">
          <span className="field-label">快捷角色视角（随所选空间场景匹配）</span>
          <div className="role-presets" role="group" aria-label="快捷角色视角">
            {rolePresets.map((r) => (
              <button
                key={r || "none"}
                type="button"
                className={`filter-pill ${role === r ? "active" : ""}`}
                aria-pressed={role === r}
                onClick={() => setRole(r)}
                disabled={busy}
              >
                {r || "通用助手"}
              </button>
            ))}
          </div>
        </div>

        <div className="form-grid-2">
          <div className="form-field">
            <label htmlFor={spaceSelectId} className="field-label">
              归属工作空间
            </label>
            <select
              id={spaceSelectId}
              className="wb-select"
              value={spaceId}
              onChange={(e) => handleSpaceChange(e.target.value)}
              disabled={busy}
            >
              {spaces.length === 0 ? (
                <option value="">自动创建「通用工作空间」</option>
              ) : (
                spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor={execSelectId} className="field-label">
              执行引擎
            </label>
            <select
              id={execSelectId}
              className="wb-select"
              value={executor}
              onChange={(e) => {
                setExecTouched(true);
                setExecutor(e.target.value as ExecutorType);
                setModel("");
                setEffort("");
              }}
              disabled={busy}
            >
              <option value="claude">Claude Code</option>
              <option value="codex">Codex CLI</option>
            </select>
          </div>
        </div>

        <div className="popover-row">
          <label className="toggle-check">
            <input
              type="checkbox"
              checked={autoRun}
              onChange={(e) => setAutoRun(e.target.checked)}
              disabled={busy}
            />
            <span>创建后立即执行</span>
          </label>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
            disabled={busy}
          >
            <SlidersHorizontal size={14} strokeWidth={1.6} aria-hidden="true" />
            <span>{showAdvanced ? "收起高级选项" : "标题 / 模型 / 权限"}</span>
          </button>
        </div>

        {showAdvanced && (
          <div className="draft-box">
            <div className="form-grid-2">
              <div className="form-field">
                <label htmlFor={titleId} className="field-label">
                  自定义标题（可选，默认取首句）
                </label>
                <input
                  id={titleId}
                  type="text"
                  className="wb-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="自动生成"
                  disabled={busy}
                />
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
              localConfig={localConfigs ? localConfigs[executor] : undefined}
              model={model}
              effort={effort}
              onModelChange={setModel}
              onEffortChange={setEffort}
              disabled={busy}
              modelLabel="模型覆盖（可选）"
              effortLabel="思考等级（可选）"
            />
          </div>
        )}
      </form>
    </ModalShell>
  );
};
