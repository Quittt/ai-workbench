import React, { useEffect, useId, useState } from "react";
import { Check, Copy, GitBranch, SlidersHorizontal, Trash2, X, Zap } from "lucide-react";
import type {
  ConcurrencyMode,
  ExecutorType,
  LocalConfigsSnapshot,
  Plan,
  ProjectSummary,
} from "../api";
import { ModelEffortPicker } from "./ModelEffortPicker";
import { Popover } from "./ui/Popover";

export interface PlanSettingsPopoverProps {
  plan: Plan;
  space?: ProjectSummary | null;
  isGitRepo: boolean;
  localConfigs?: LocalConfigsSnapshot;
  onUpdateConfig: (patch: Record<string, unknown>) => Promise<void>;
  onRequestDeletePlan: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

export const PlanSettingsPopover: React.FC<PlanSettingsPopoverProps> = ({
  plan,
  space,
  isGitRepo,
  localConfigs,
  onUpdateConfig,
  onRequestDeletePlan,
  onToast,
}) => {
  const [open, setOpen] = useState(false);
  const [modelExec, setModelExec] = useState<ExecutorType>(plan.defaultExecutor);
  const [copiedPath, setCopiedPath] = useState(false);
  const [updating, setUpdating] = useState(false);
  const maxConcId = useId();
  const isQuick = plan.planKind === "quick";

  useEffect(() => {
    setModelExec(plan.defaultExecutor);
  }, [plan.id, plan.defaultExecutor]);

  const applyPatch = async (patch: Record<string, unknown>) => {
    setUpdating(true);
    try {
      await onUpdateConfig(patch);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setUpdating(false);
    }
  };

  const localDefaultModel = localConfigs?.[modelExec]?.defaultModel || "CLI 内置默认";
  const spaceDefaultExecLabel = space
    ? space.defaultExecutor === "claude"
      ? "Claude Code"
      : "Codex CLI"
    : "全局默认";
  const workflowOverrideModel =
    plan.executorModels?.[modelExec] ||
    (plan.defaultExecutor === modelExec ? plan.defaultModel : undefined);

  const summaryParts: string[] = [];
  if (!isQuick) {
    summaryParts.push(
      plan.concurrencyMode === "parallel" ? `并行·${plan.maxConcurrency}` : "串行"
    );
  }
  if (isGitRepo && plan.useWorktree) summaryParts.push("Worktree");
  const activeModel =
    plan.executorModels?.[plan.defaultExecutor] ||
    plan.defaultModel ||
    localConfigs?.[plan.defaultExecutor]?.defaultModel;
  if (activeModel) {
    summaryParts.push(activeModel.length > 14 ? `${activeModel.slice(0, 13)}…` : activeModel);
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

  const handleConcurrencyChange = (mode: ConcurrencyMode) => {
    if (plan.concurrencyMode === mode) return;
    const patch: Record<string, unknown> = { concurrencyMode: mode };
    if (mode === "parallel" && isGitRepo && !plan.useWorktree) {
      patch.useWorktree = true;
    }
    void applyPatch(patch);
  };

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="end"
      ariaLabel={isQuick ? "即时任务设置" : "工作流设置"}
      renderTrigger={({ triggerProps }) => (
        <button
          {...triggerProps}
          type="button"
          className={`btn btn-sm ${open ? "is-active" : ""}`}
          title={
            isQuick
              ? "配置即时任务默认模型与工作目录"
              : "配置执行并发、Git Worktree、默认模型与工作目录"
          }
        >
          <SlidersHorizontal size={14} strokeWidth={1.6} aria-hidden="true" />
          <span>设置</span>
          {summaryParts.length > 0 && (
            <span className="settings-summary-dot">{summaryParts.join(" · ")}</span>
          )}
        </button>
      )}
    >
      {({ close }) => (
        <>
          <div className="popover-head">
            <span className="popover-head-title">
              <SlidersHorizontal size={14} strokeWidth={1.6} aria-hidden="true" />
              <span>{isQuick ? "即时任务流设置" : "工作流运行设置"}</span>
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon-sm"
              onClick={close}
              aria-label="关闭设置"
            >
              <X size={14} strokeWidth={1.6} aria-hidden="true" />
            </button>
          </div>

          {!isQuick && (
            <>
              <div className="popover-section">
                <span className="popover-label">调度模式{isGitRepo ? "与分支隔离" : ""}</span>
                <div className="popover-row">
                  <span style={{ fontSize: "var(--fs-sm)", color: "var(--text-2)" }}>
                    执行方式
                  </span>
                  <div className="seg-group" role="group" aria-label="调度执行方式">
                    <button
                      type="button"
                      className={`seg-btn ${plan.concurrencyMode === "serial" ? "active" : ""}`}
                      aria-pressed={plan.concurrencyMode === "serial"}
                      disabled={updating}
                      onClick={() => handleConcurrencyChange("serial")}
                    >
                      串行
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${plan.concurrencyMode === "parallel" ? "active" : ""}`}
                      aria-pressed={plan.concurrencyMode === "parallel"}
                      disabled={updating}
                      onClick={() => handleConcurrencyChange("parallel")}
                    >
                      <Zap size={12} strokeWidth={1.6} aria-hidden="true" />
                      <span>并行</span>
                    </button>
                  </div>
                </div>

                {plan.concurrencyMode === "parallel" && (
                  <div className="popover-row">
                    <label
                      htmlFor={maxConcId}
                      style={{ fontSize: "var(--fs-sm)", color: "var(--text-2)" }}
                    >
                      最大并发实例数
                    </label>
                    <select
                      id={maxConcId}
                      className="wb-select inline-select"
                      value={plan.maxConcurrency}
                      disabled={updating}
                      onChange={(e) =>
                        void applyPatch({ maxConcurrency: Number(e.target.value) })
                      }
                    >
                      <option value={2}>上限 2 实例</option>
                      <option value={3}>上限 3 实例</option>
                      <option value={4}>上限 4 实例</option>
                      <option value={6}>上限 6 实例</option>
                    </select>
                  </div>
                )}

                {isGitRepo && (
                  <div className="popover-row">
                    <label className="toggle-check">
                      <input
                        type="checkbox"
                        checked={plan.useWorktree}
                        disabled={updating}
                        onChange={(e) => void applyPatch({ useWorktree: e.target.checked })}
                      />
                      <GitBranch size={14} strokeWidth={1.6} aria-hidden="true" />
                      <span>Git Worktree 独立分支隔离</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="popover-divider" />
            </>
          )}

          <div className="popover-section">
            <div className="popover-row">
              <span className="popover-label">默认模型与思考等级</span>
              <div className="seg-group" role="group" aria-label="选择配置的执行引擎">
                <button
                  type="button"
                  className={`seg-btn ${modelExec === "claude" ? "active" : ""}`}
                  aria-pressed={modelExec === "claude"}
                  onClick={() => setModelExec("claude")}
                >
                  Claude
                </button>
                <button
                  type="button"
                  className={`seg-btn ${modelExec === "codex" ? "active" : ""}`}
                  aria-pressed={modelExec === "codex"}
                  onClick={() => setModelExec("codex")}
                >
                  Codex
                </button>
              </div>
            </div>

            <div className="field-hint">
              配置继承：本机（{localDefaultModel}） → 空间（{spaceDefaultExecLabel}） → 当前
              {workflowOverrideModel ? `覆盖（${workflowOverrideModel}）` : "沿用默认"}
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
              customCommitMode="debounced"
              customDebounceMs={420}
              disabled={updating}
              onModelChange={(val) =>
                void applyPatch({
                  executorModels: { [modelExec]: val || null },
                })
              }
              onEffortChange={(val) =>
                void applyPatch({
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
                aria-label="复制工作目录路径"
              >
                {copiedPath ? (
                  <Check
                    size={14}
                    strokeWidth={1.6}
                    aria-hidden="true"
                    style={{ color: "var(--success-fg)" }}
                  />
                ) : (
                  <Copy size={14} strokeWidth={1.6} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div className="popover-divider" />

          <div className="popover-row">
            <span className="field-hint">删除后将移除该工作流的任务与日志记录</span>
            <button
              type="button"
              className="btn btn-danger btn-xs"
              onClick={() => {
                close();
                onRequestDeletePlan();
              }}
            >
              <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />
              <span>删除工作流</span>
            </button>
          </div>
        </>
      )}
    </Popover>
  );
};
