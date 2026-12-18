import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Check, CheckCircle2, Copy, Info, X } from "lucide-react";

export type ToastKind = "info" | "success" | "error";

export interface ToastItemData {
  id: number;
  kind: ToastKind;
  text: string;
  /** Custom auto-dismiss duration in ms; overrides default when autoDismiss is enabled */
  durationMs?: number;
  /** When true, toast remains visible until manually dismissed */
  persistent?: boolean;
}

interface Props {
  items: ToastItemData[];
  onDismiss: (id: number) => void;
  /**
   * When true, ToastStack manages pause-on-hover/focus auto-dismiss timers
   * (info/success: 4.5s, error: persistent unless durationMs specified).
   * Defaults to false for compatibility with callers managing their own timers.
   */
  autoDismiss?: boolean;
}

const TOAST_Z_INDEX = 500;
const DEFAULT_INFO_DURATION_MS = 4500;

interface ToastCardProps {
  item: ToastItemData;
  autoDismiss: boolean;
  onDismiss: (id: number) => void;
}

const ToastCard: React.FC<ToastCardProps> = ({ item, autoDismiss, onDismiss }) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const shouldAutoDismiss =
    !item.persistent &&
    (item.durationMs !== undefined || (autoDismiss && item.kind !== "error"));

  const initialDuration = item.durationMs ?? DEFAULT_INFO_DURATION_MS;
  const remainingRef = useRef<number>(initialDuration);
  const startedAtRef = useRef<number | null>(null);
  const dismissTimerRef = useRef<number | null>(null);
  const pausedRef = useRef(false);

  const clearDismissTimer = () => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  };

  const startTimer = () => {
    if (!shouldAutoDismiss || pausedRef.current) return;
    clearDismissTimer();
    if (remainingRef.current <= 0) {
      onDismissRef.current(item.id);
      return;
    }
    startedAtRef.current = Date.now();
    dismissTimerRef.current = window.setTimeout(() => {
      dismissTimerRef.current = null;
      onDismissRef.current(item.id);
    }, remainingRef.current);
  };

  const pauseTimer = () => {
    if (!shouldAutoDismiss || pausedRef.current) return;
    pausedRef.current = true;
    clearDismissTimer();
    if (startedAtRef.current !== null) {
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
      startedAtRef.current = null;
    }
  };

  const resumeTimer = () => {
    if (!shouldAutoDismiss || !pausedRef.current) return;
    pausedRef.current = false;
    startTimer();
  };

  useEffect(() => {
    remainingRef.current = initialDuration;
    pausedRef.current = false;
    startTimer();
    return () => {
      clearDismissTimer();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, shouldAutoDismiss, initialDuration]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(item.text);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable
    }
  };

  const isError = item.kind === "error";

  return (
    <div
      className={`toast-item ${item.kind}`}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-atomic="true"
      onMouseEnter={pauseTimer}
      onMouseLeave={resumeTimer}
      onFocus={pauseTimer}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          resumeTimer();
        }
      }}
    >
      <span className="toast-icon" aria-hidden="true">
        {item.kind === "success" ? (
          <CheckCircle2 size={14} />
        ) : isError ? (
          <AlertCircle size={14} />
        ) : (
          <Info size={14} />
        )}
      </span>

      <span className="toast-text">{item.text}</span>

      <div className="toast-actions">
        {isError && (
          <button
            type="button"
            className="btn btn-ghost btn-icon-sm toast-copy-btn"
            onClick={() => void handleCopy()}
            title="复制错误信息"
            aria-label="复制错误信息"
          >
            {copied ? (
              <Check size={12} aria-hidden="true" style={{ color: "var(--success-fg)" }} />
            ) : (
              <Copy size={12} aria-hidden="true" />
            )}
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-icon-sm toast-close-btn"
          onClick={() => onDismiss(item.id)}
          title="关闭通知"
          aria-label="关闭通知"
        >
          <X size={12} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export const ToastStack: React.FC<Props> = ({ items, onDismiss, autoDismiss = false }) => {
  if (items.length === 0 || typeof document === "undefined") return null;

  return createPortal(
    <div className="toast-stack" style={{ zIndex: TOAST_Z_INDEX }}>
      {items.map((item) => (
        <ToastCard
          key={item.id}
          item={item}
          autoDismiss={autoDismiss}
          onDismiss={onDismiss}
        />
      ))}
    </div>,
    document.body
  );
};
