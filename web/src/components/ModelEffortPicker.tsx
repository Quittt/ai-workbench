import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check } from "lucide-react";
import type { ExecutorType, LocalExecutorConfig } from "../api";

const EFFORT_LABELS: Record<string, string> = {
  minimal: "minimal · 极简",
  low: "low · 低",
  medium: "medium · 中",
  high: "high · 高",
  xhigh: "xhigh · 超高",
  max: "max · 极高",
  ultra: "ultra · 极致",
};

export function formatEffortLabel(effort: string): string {
  return EFFORT_LABELS[effort.toLowerCase()] || effort;
}

export type CustomModelCommitMode = "immediate" | "debounced" | "explicit";

export interface ModelEffortPickerProps {
  executor: ExecutorType;
  localConfig?: LocalExecutorConfig | null;
  model: string;
  effort: string;
  inheritedModel?: string;
  inheritedEffort?: string;
  onModelChange: (model: string) => void;
  onEffortChange: (effort: string) => void;
  compact?: boolean;
  disabled?: boolean;
  modelLabel?: string;
  effortLabel?: string;
  /**
   * Controls when custom model text input invokes onModelChange:
   * - "immediate" (default): calls on every keystroke (ideal for local form state)
   * - "debounced": debounces keystrokes (380ms) and flushes on Enter/Blur (ideal for live PATCH popovers)
   * - "explicit": commits only on Enter, Blur, or Apply button click
   */
  customCommitMode?: CustomModelCommitMode;
  customDebounceMs?: number;
}

const CUSTOM_SENTINEL = "__custom__";

export const ModelEffortPicker: React.FC<ModelEffortPickerProps> = ({
  executor,
  localConfig,
  model,
  effort,
  inheritedModel,
  inheritedEffort,
  onModelChange,
  onEffortChange,
  compact = false,
  disabled = false,
  modelLabel = "模型配置",
  effortLabel = "思考等级",
  customCommitMode = "immediate",
  customDebounceMs = 380,
}) => {
  const modelSelectId = useId();
  const customInputId = useId();
  const effortSelectId = useId();

  const models = localConfig?.models ?? [];
  const knownIds = useMemo(() => new Set(models.map((m) => m.id)), [models]);

  // Scoped to executor so switching Codex <-> Claude automatically exits stale custom mode
  const [customModeForExec, setCustomModeForExec] = useState<ExecutorType | null>(() =>
    model && !knownIds.has(model) ? executor : null
  );
  const [customDraft, setCustomDraft] = useState<string>(model);

  const debounceTimerRef = useRef<number | null>(null);
  const customInputRef = useRef<HTMLInputElement | null>(null);
  const prevExecutorRef = useRef<ExecutorType>(executor);
  const onModelChangeRef = useRef(onModelChange);
  onModelChangeRef.current = onModelChange;

  const clearDebounce = () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  };

  // Sync draft when external model or executor changes, without clobbering active typing
  useEffect(() => {
    const execChanged = prevExecutorRef.current !== executor;
    prevExecutorRef.current = executor;

    if (execChanged) {
      clearDebounce();
      setCustomDraft(model);
      setCustomModeForExec(model && !knownIds.has(model) ? executor : null);
      return;
    }

    const isFocusedCustom =
      typeof document !== "undefined" &&
      customInputRef.current !== null &&
      document.activeElement === customInputRef.current;

    if (!isFocusedCustom) {
      clearDebounce();
      setCustomDraft(model);
      if (model && !knownIds.has(model)) {
        setCustomModeForExec(executor);
      } else if (model && knownIds.has(model)) {
        setCustomModeForExec(null);
      }
    }
  }, [executor, model, knownIds]);

  useEffect(() => () => clearDebounce(), []);

  const isCustomActive =
    customModeForExec === executor || Boolean(model && !knownIds.has(model));

  const effectiveModelId =
    (isCustomActive ? customDraft.trim() : model) ||
    inheritedModel ||
    localConfig?.defaultModel ||
    "";

  const selectedModelMeta = useMemo(
    () => models.find((m) => m.id === effectiveModelId) ?? null,
    [models, effectiveModelId]
  );

  const supportedBaseEfforts = useMemo(() => {
    if (selectedModelMeta?.supportedEfforts && selectedModelMeta.supportedEfforts.length > 0) {
      return selectedModelMeta.supportedEfforts;
    }
    if (localConfig?.supportedReasoningEfforts && localConfig.supportedReasoningEfforts.length > 0) {
      return localConfig.supportedReasoningEfforts;
    }
    return ["low", "medium", "high", "xhigh", "max"];
  }, [selectedModelMeta, localConfig]);

  const isEffortUnsupported = Boolean(effort && !supportedBaseEfforts.includes(effort));

  const effortOptions = useMemo(() => {
    if (isEffortUnsupported && effort) {
      return [...supportedBaseEfforts, effort];
    }
    return supportedBaseEfforts;
  }, [supportedBaseEfforts, isEffortUnsupported, effort]);

  const execDisplayName = executor === "claude" ? "Claude Code" : "Codex";
  const execShortName = executor === "claude" ? "Claude" : "Codex";

  const defaultModelHint = inheritedModel
    ? `继承计划 (${inheritedModel})`
    : localConfig?.defaultModel
      ? `本地默认 (${localConfig.defaultModel})`
      : `跟随 ${execShortName} 本地默认`;

  const defaultEffortHint = inheritedEffort
    ? `继承计划 (${inheritedEffort})`
    : selectedModelMeta?.defaultEffort
      ? `模型默认 (${selectedModelMeta.defaultEffort})`
      : localConfig?.defaultReasoningEffort
        ? `本地默认 (${localConfig.defaultReasoningEffort})`
        : "跟随本地默认";

  const commitCustomValue = (raw: string) => {
    clearDebounce();
    const trimmed = raw.trim();
    if (trimmed !== model) {
      onModelChangeRef.current(trimmed);
    }
  };

  const handleModelSelectChange = (val: string) => {
    clearDebounce();
    if (val === CUSTOM_SENTINEL) {
      setCustomModeForExec(executor);
      setCustomDraft(model);
      return;
    }
    setCustomModeForExec(null);
    setCustomDraft(val);
    onModelChange(val);
  };

  const handleCustomInputChange = (nextVal: string) => {
    setCustomDraft(nextVal);
    if (customCommitMode === "immediate") {
      onModelChange(nextVal);
    } else if (customCommitMode === "debounced") {
      clearDebounce();
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        onModelChangeRef.current(nextVal.trim());
      }, customDebounceMs);
    }
  };

  const handleCustomInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && customCommitMode !== "immediate") {
      e.preventDefault();
      commitCustomValue(customDraft);
    }
  };

  const handleCustomInputBlur = () => {
    if (customCommitMode !== "immediate") {
      commitCustomValue(customDraft);
    }
  };

  const customDirty = customCommitMode !== "immediate" && customDraft.trim() !== model;

  if (compact) {
    return (
      <div className="model-effort-inline">
        <select
          id={modelSelectId}
          className="wb-select inline-select"
          value={isCustomActive ? CUSTOM_SENTINEL : model}
          disabled={disabled}
          onChange={(e) => handleModelSelectChange(e.target.value)}
          aria-label={`${execDisplayName} ${modelLabel}`}
          title={`${execDisplayName} 模型配置`}
        >
          <option value="">{defaultModelHint}</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          <option value={CUSTOM_SENTINEL}>自定义模型…</option>
        </select>

        {isCustomActive && (
          <div className="model-effort-custom-row">
            <input
              ref={customInputRef}
              id={customInputId}
              type="text"
              className="wb-input inline-input"
              value={customDraft}
              disabled={disabled}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => handleCustomInputChange(e.target.value)}
              onKeyDown={handleCustomInputKeyDown}
              onBlur={handleCustomInputBlur}
              placeholder="输入模型 ID"
              aria-label={`自定义 ${execDisplayName} 模型 ID`}
              style={{ width: 136 }}
            />
            {customCommitMode === "explicit" && customDirty && (
              <button
                type="button"
                className="btn btn-xs btn-primary"
                disabled={disabled}
                onClick={() => commitCustomValue(customDraft)}
                aria-label="应用自定义模型"
              >
                <Check size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        <select
          id={effortSelectId}
          className="wb-select inline-select"
          value={effort}
          disabled={disabled}
          onChange={(e) => onEffortChange(e.target.value)}
          aria-label={`${execDisplayName} ${effortLabel}`}
          title={`${execDisplayName} 思考等级`}
        >
          <option value="">思考: {defaultEffortHint}</option>
          {effortOptions.map((lvl) => (
            <option key={lvl} value={lvl}>
              思考: {formatEffortLabel(lvl)}
              {isEffortUnsupported && lvl === effort ? "（当前模型不支持）" : ""}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="form-grid-2">
      <div className="form-field">
        <label htmlFor={modelSelectId}>{modelLabel}</label>
        <select
          id={modelSelectId}
          className="wb-select"
          value={isCustomActive ? CUSTOM_SENTINEL : model}
          disabled={disabled}
          onChange={(e) => handleModelSelectChange(e.target.value)}
        >
          <option value="">{defaultModelHint}</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          <option value={CUSTOM_SENTINEL}>自定义模型…</option>
        </select>

        {isCustomActive && (
          <div className="model-effort-custom-row">
            <input
              ref={customInputRef}
              id={customInputId}
              type="text"
              className="wb-input"
              value={customDraft}
              disabled={disabled}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => handleCustomInputChange(e.target.value)}
              onKeyDown={handleCustomInputKeyDown}
              onBlur={handleCustomInputBlur}
              aria-label={`自定义 ${execDisplayName} 模型 ID`}
              placeholder={
                executor === "claude"
                  ? "例如：claude-sonnet-4-5 / opus"
                  : "例如：gpt-5.4 / o3-pro"
              }
            />
            {customCommitMode !== "immediate" && customDirty && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={disabled}
                onClick={() => commitCustomValue(customDraft)}
                title="保存自定义模型 ID (Enter)"
              >
                <Check size={13} aria-hidden="true" />
                <span>应用</span>
              </button>
            )}
          </div>
        )}

        {selectedModelMeta?.description && !isCustomActive && (
          <div className="model-effort-hint">{selectedModelMeta.description}</div>
        )}
      </div>

      <div className="form-field">
        <label htmlFor={effortSelectId}>{effortLabel}</label>
        <select
          id={effortSelectId}
          className="wb-select"
          value={effort}
          disabled={disabled}
          aria-invalid={isEffortUnsupported || undefined}
          onChange={(e) => onEffortChange(e.target.value)}
        >
          <option value="">{defaultEffortHint}</option>
          {effortOptions.map((lvl) => (
            <option key={lvl} value={lvl}>
              {formatEffortLabel(lvl)}
              {isEffortUnsupported && lvl === effort ? "（当前模型不支持）" : ""}
            </option>
          ))}
        </select>

        {isEffortUnsupported && (
          <div className="model-effort-warn" role="status">
            <AlertTriangle size={12} aria-hidden="true" />
            <span>
              当前模型不支持 <code>{effort}</code>
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              disabled={disabled}
              onClick={() => onEffortChange("")}
            >
              重置默认
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
