import React, { useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";

export interface ConfirmDialogState {
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

interface Props {
  dialog: ConfirmDialogState | null;
  busy?: boolean;
  onClose: () => void;
}

export const ConfirmDialog: React.FC<Props> = ({ dialog, busy = false, onClose }) => {
  useEffect(() => {
    if (!dialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [dialog, busy, onClose]);

  if (!dialog) return null;

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 130 }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="modal-dialog" style={{ maxWidth: 420 }} role="alertdialog" aria-modal="true">
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {dialog.danger && <AlertTriangle size={16} style={{ color: "var(--danger-fg)", flexShrink: 0 }} />}
            <h3>{dialog.title}</h3>
          </div>
          <button className="btn btn-ghost btn-icon-sm" onClick={onClose} disabled={busy} aria-label="关闭">
            <X size={14} />
          </button>
        </div>

        <div className="confirm-body">{dialog.description}</div>

        <div className="modal-footer">
          <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
            {dialog.cancelText || "取消"}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${dialog.danger ? "btn-danger-solid" : "btn-primary"}`}
            disabled={busy}
            onClick={() => void dialog.onConfirm()}
          >
            {busy ? "处理中..." : dialog.confirmText || "确认"}
          </button>
        </div>
      </div>
    </div>
  );
};
