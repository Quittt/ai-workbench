import React, { useEffect, useState } from "react";
import { Play, Sparkles, X, Zap } from "lucide-react";
import {
  api,
  type ExecutorType,
  type LocalConfigsSnapshot,
  type ProjectSummary,
  type SandboxMode,
  type WorkbenchSnapshot,
} from "../api";
import { ModelEffortPicker } from "./ModelEffortPicker";

interface Props {
  spaces: ProjectSummary[];
  defaultSpaceId?: string | null;
  defaultExecutor: ExecutorType;
  defaultSandbox: SandboxMode;
  localConfigs?: LocalConfigsSnapshot;
  onClose: () => void;
  onCreated: (createdTaskId: string, snapshot: WorkbenchSnapshot) => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

const ROLE_PRESETS = [
  "",
  "深度调研员",
  "写作主编",
  "魔鬼代言人",
  "创意分镜导演",
  "AI 配乐顾问",
  "数据分析师",
  "软件架构师",
];

export const QuickTaskModal: React.FC<Props> = ({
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
  const [sandbox, setSandbox] = useState<SandboxMode>(defaultSandbox);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [autoRun, setAutoRun] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [busy, onClose]);

  const submitQuickTask = async () => {
    if (!prompt.trim() || busy) return;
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
        onToast("success", autoRun ? "即时任务已启动并上墙" : "已添加到即时任务流");
      }
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal-dialog" style={{ maxWidth: 580 }}>
        <div className="modal-head">
          <h3 style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Zap size={15} style={{ color: "var(--accent)" }} />
            快速发起即时任务
          </h3>
          <button
            type="button"
            className="btn btn-ghost btn-icon-sm"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={15} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuickTask();
          }}
          style={{ display: "flex", flexDirection: "column", gap: 11 }}
        >
          <div className="form-field">
            <label>你想让 AI 完成什么？（支持调研、写作、脑暴、数据分析、创意脚本/素材或代码任务）</label>
            <textarea
              rows={5}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void submitQuickTask();
                }
              }}
              placeholder="例如：对比 2026 年主流 AI 音乐生成工具的音质、可控性和价格，输出 Markdown 对比报告并保存为 music-tools.md..."
              required
              autoFocus
            />
          </div>

          <div className="form-field">
            <label>快捷角色视角（可选）</label>
            <div className="role-presets">
              {ROLE_PRESETS.map((r) => (
                <button
                  key={r || "none"}
                  type="button"
                  className={`filter-pill ${role === r ? "active" : ""}`}
                  onClick={() => setRole(r)}
                >
                  {r || "通用助手"}
                </button>
              ))}
            </div>
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <label>归属工作空间</label>
              <select value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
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
              <label>执行引擎</label>
              <select
                value={executor}
                onChange={(e) => {
                  setExecutor(e.target.value as ExecutorType);
                  setModel("");
                  setEffort("");
                }}
              >
                <option value="claude">Claude Code</option>
                <option value="codex">Codex CLI</option>
              </select>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <label className="toggle-check">
              <input
                type="checkbox"
                checked={autoRun}
                onChange={(e) => setAutoRun(e.target.checked)}
              />
              <span>创建后立即执行</span>
            </label>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <Sparkles size={11} /> {showAdvanced ? "收起高级选项" : "标题 / 模型 / 权限设置"}
            </button>
          </div>

          {showAdvanced && (
            <div className="draft-box">
              <div className="form-grid-2">
                <div className="form-field">
                  <label>自定义标题（可选，默认取首句）</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="自动生成"
                  />
                </div>
                <div className="form-field">
                  <label>文件写入权限</label>
                  <select
                    value={sandbox}
                    onChange={(e) => setSandbox(e.target.value as SandboxMode)}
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
                modelLabel="模型覆盖（可选）"
                effortLabel="思考等级（可选）"
              />
            </div>
          )}

          <div className="modal-footer">
            <span style={{ fontSize: 11, color: "var(--text-3)", marginRight: "auto" }}>
              Ctrl + Enter 快速发送
            </span>
            <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !prompt.trim()}>
              <Play size={12} /> {busy ? "启动中..." : autoRun ? "立即执行" : "加入即时流"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
