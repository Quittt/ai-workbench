import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, GitBranch, SlidersHorizontal, Trash2, X } from "lucide-react";
import type { ExecutorType, LocalConfigsSnapshot, Plan } from "../api";
import { ModelEffortPicker } from "./ModelEffortPicker";

interface Props {
  plan: Plan;
  isGitRepo: boolean;
  localConfigs?: LocalConfigsSnapshot;
  onUpdateConfig: (patch: Record<string, unknown>) => Promise<void>;
  onRequestDeletePlan: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

export const PlanSettingsPopover: React.FC<Props> = ({
  plan,
  isGitRepo,
  localConfigs,
  onUpdateConfig,
  onRequestDeletePlan,
  onToast,
}) => {
  const [open, setOpen] = useState(false);
  const [modelExec, setModelExec] = useState<ExecutorType>(plan.defaultExecutor);
  const [copiedPath, setCopiedPath] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setModelExec(plan.defaultExecutor);
  }, [plan.id, plan.defaultExecutor]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  const summaryParts: string[] = [];
  if (plan.concurrencyMode === "parallel") summaryParts.push(`${plan.maxConcurrency}并发`);
  if (isGitRepo && plan.useWorktree) summaryParts.push("WT");
  const activeModel =
    plan.executorModels?.[plan.defaultExecutor] ||
    plan.defaultModel ||
    localConfigs?.[plan.defaultExecutor]?.defaultModel;
  if (activeModel) {
    summaryParts.push(activeModel.length > 16 ? `${activeModel.slice(0, 15)}…` : activeModel);
  }

  const handleCopyWorkdir = async () => {
    try {
      await navigator.clipboard.writeText(plan.workdir);
      setCopiedPath(true);
      onToast("success", "已复制工作目录路径");
      window.setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      onToast("error", "复制路径失败");
    }
  };

  return (
    <div className="popover-anchor" ref={anchorRef}>
      <button
        type="button"
        className={`btn btn-sm ${open ? "is-active" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="配置最大并发、Git Worktree、默认模型与工作目录"
      >
        <SlidersHorizontal size={12} />
        <span>计划设置</span>
        {summaryParts.length > 0 && (
          <span className="settings-summary-dot">{summaryParts.join(" · ")}</span>
        )}
      </button>

      {open && (
        <div className="popover-panel" role="dialog" aria-label="计划设置">
          <div className="popover-head">
            <span className="popover-head-title">
              <SlidersHorizontal size={13} style={{ color: "var(--accent)" }} />
              计划运行设置
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon-sm"
              onClick={() => setOpen(false)}
              aria-label="关闭设置"
            >
              <X size={13} />
            </button>
          </div>

          {(isGitRepo || plan.concurrencyMode === "parallel") && (
            <>
              <div className="popover-section">
                <span className="popover-label">并发{isGitRepo ? "与分支隔离" : "控制"}</span>
                {isGitRepo && (
                  <div className="popover-row">
                    <label className="toggle-check">
                      <input
                        type="checkbox"
                        checked={plan.useWorktree}
                        onChange={(e) => void onUpdateConfig({ useWorktree: e.target.checked })}
                      />
                      <GitBranch size={12} />
                      <span>Git Worktree 独立分支隔离</span>
                    </label>
                  </div>
                )}

                {plan.concurrencyMode === "parallel" && (
                  <div className="popover-row">
                    <span style={{ fontSize: 12, color: "var(--text-2)" }}>最大并发实例数</span>
                    <select
                      className="inline-select"
                      value={plan.maxConcurrency}
                      onChange={(e) => void onUpdateConfig({ maxConcurrency: Number(e.target.value) })}
                    >
                      <option value={2}>上限 2 实例</option>
                      <option value={3}>上限 3 实例</option>
                      <option value={4}>上限 4 实例</option>
                      <option value={6}>上限 6 实例</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="popover-divider" />
            </>
          )}

          <div className="popover-section">
            <div className="popover-row">
              <span className="popover-label">默认模型 &amp; 思考等级</span>
              <div className="seg-group">
                <button
                  type="button"
                  className={`seg-btn ${modelExec === "codex" ? "active" : ""}`}
                  onClick={() => setModelExec("codex")}
                >
                  Codex
                </button>
                <button
                  type="button"
                  className={`seg-btn ${modelExec === "claude" ? "active" : ""}`}
                  onClick={() => setModelExec("claude")}
                >
                  Claude
                </button>
              </div>
            </div>

            <ModelEffortPicker
              executor={modelExec}
              localConfig={localConfigs ? localConfigs[modelExec] : undefined}
              model={
                plan.executorModels?.[modelExec] ??
                (plan.defaultExecutor === modelExec ? plan.defaultModel ?? "" : "")
              }
              effort={
                plan.executorEfforts?.[modelExec] ??
                (plan.defaultExecutor === modelExec ? plan.defaultReasoningEffort ?? "" : "")
              }
              onModelChange={(val) =>
                void onUpdateConfig({
                  executorModels: { [modelExec]: val || null },
                })
              }
              onEffortChange={(val) =>
                void onUpdateConfig({
                  executorEfforts: { [modelExec]: val || null },
                })
              }
              modelLabel="默认模型"
              effortLabel="思考等级"
            />
          </div>

          <div className="popover-divider" />

          <div className="popover-section">
            <span className="popover-label">工作目录</span>
            <div className="popover-workdir" title={plan.workdir}>
              <span className="popover-workdir-text">{plan.workdir}</span>
              <button
                type="button"
                className="btn btn-ghost btn-icon-sm"
                onClick={() => void handleCopyWorkdir()}
                title="复制路径"
              >
                {copiedPath ? <Check size={12} style={{ color: "var(--success-fg)" }} /> : <Copy size={12} />}
              </button>
            </div>
          </div>

          <div className="popover-divider" />

          <div className="popover-row">
            <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>删除后无法恢复该计划记录</span>
            <button
              type="button"
              className="btn btn-danger btn-xs"
              onClick={() => {
                setOpen(false);
                onRequestDeletePlan();
              }}
            >
              <Trash2 size={11} /> 删除计划
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
