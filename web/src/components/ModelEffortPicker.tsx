import React, { useMemo, useState } from "react";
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

interface Props {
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
}

const CUSTOM_SENTINEL = "__custom__";

export const ModelEffortPicker: React.FC<Props> = ({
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
}) => {
  const models = localConfig?.models ?? [];
  const knownIds = useMemo(() => new Set(models.map((m) => m.id)), [models]);
  const [customMode, setCustomMode] = useState<boolean>(() => Boolean(model && !knownIds.has(model)));

  const isCustomActive = customMode || Boolean(model && !knownIds.has(model));

  const activeModelId = model || inheritedModel || localConfig?.defaultModel || "";
  const selectedModelMeta = useMemo(
    () => models.find((m) => m.id === activeModelId) ?? null,
    [models, activeModelId]
  );

  const effortOptions = useMemo(() => {
    const base =
      selectedModelMeta?.supportedEfforts && selectedModelMeta.supportedEfforts.length > 0
        ? selectedModelMeta.supportedEfforts
        : localConfig?.supportedReasoningEfforts && localConfig.supportedReasoningEfforts.length > 0
          ? localConfig.supportedReasoningEfforts
          : ["low", "medium", "high", "xhigh", "max"];
    if (effort && !base.includes(effort)) {
      return [...base, effort];
    }
    return base;
  }, [selectedModelMeta, localConfig, effort]);

  const defaultModelHint = inheritedModel
    ? `继承计划 (${inheritedModel})`
    : localConfig?.defaultModel
      ? `本地默认 (${localConfig.defaultModel})`
      : `跟随 ${executor === "claude" ? "Claude" : "Codex"} 本地默认`;

  const defaultEffortHint = inheritedEffort
    ? `继承计划 (${inheritedEffort})`
    : selectedModelMeta?.defaultEffort
      ? `模型默认 (${selectedModelMeta.defaultEffort})`
      : localConfig?.defaultReasoningEffort
        ? `本地默认 (${localConfig.defaultReasoningEffort})`
        : "跟随本地默认";

  const handleModelSelectChange = (val: string) => {
    if (val === CUSTOM_SENTINEL) {
      setCustomMode(true);
      return;
    }
    setCustomMode(false);
    onModelChange(val);
  };

  if (compact) {
    return (
      <div className="model-effort-inline">
        <select
          className="inline-select"
          value={isCustomActive ? CUSTOM_SENTINEL : model}
          disabled={disabled}
          onChange={(e) => handleModelSelectChange(e.target.value)}
          title={`${executor === "claude" ? "Claude Code" : "Codex"} 模型配置`}
        >
          <option value="">{defaultModelHint}</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          <option value={CUSTOM_SENTINEL}>自定义模型...</option>
        </select>

        {isCustomActive && (
          <input
            type="text"
            className="inline-input"
            value={model}
            disabled={disabled}
            onChange={(e) => onModelChange(e.target.value)}
            placeholder="输入模型 ID"
            style={{ width: 136 }}
          />
        )}

        <select
          className="inline-select"
          value={effort}
          disabled={disabled}
          onChange={(e) => onEffortChange(e.target.value)}
          title={`${executor === "claude" ? "Claude Code" : "Codex"} 思考等级`}
        >
          <option value="">思考: {defaultEffortHint}</option>
          {effortOptions.map((lvl) => (
            <option key={lvl} value={lvl}>
              思考: {formatEffortLabel(lvl)}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="form-grid-2">
      <div className="form-field">
        <label>{modelLabel}</label>
        <select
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
          <option value={CUSTOM_SENTINEL}>自定义模型...</option>
        </select>
        {isCustomActive && (
          <input
            type="text"
            value={model}
            disabled={disabled}
            onChange={(e) => onModelChange(e.target.value)}
            placeholder={
              executor === "claude"
                ? "例如：glm-5.4[1M] / sonnet / opus"
                : "例如：gpt-6-astra / gpt-6.2-astra"
            }
            style={{ marginTop: 4 }}
          />
        )}
      </div>

      <div className="form-field">
        <label>{effortLabel}</label>
        <select
          value={effort}
          disabled={disabled}
          onChange={(e) => onEffortChange(e.target.value)}
        >
          <option value="">{defaultEffortHint}</option>
          {effortOptions.map((lvl) => (
            <option key={lvl} value={lvl}>
              {formatEffortLabel(lvl)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};
