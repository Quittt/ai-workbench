import React from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ToastKind = "info" | "success" | "error";

export interface ToastItemData {
  id: number;
  kind: ToastKind;
  text: string;
}

interface Props {
  items: ToastItemData[];
  onDismiss: (id: number) => void;
}

export const ToastStack: React.FC<Props> = ({ items, onDismiss }) => {
  if (items.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast-item ${item.kind}`}>
          <span className="toast-icon">
            {item.kind === "success" ? (
              <CheckCircle2 size={14} />
            ) : item.kind === "error" ? (
              <AlertCircle size={14} />
            ) : (
              <Info size={14} />
            )}
          </span>
          <span className="toast-text">{item.text}</span>
          <button
            type="button"
            className="btn btn-ghost btn-icon-sm"
            onClick={() => onDismiss(item.id)}
            aria-label="关闭通知"
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
};
