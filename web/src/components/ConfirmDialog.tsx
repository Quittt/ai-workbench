import React, { useId, useRef } from "react";
import { AlertTriangle } from "lucide-react";
import { ModalShell } from "./ui/ModalShell";

export interface ConfirmDialogState {
  title: string;
  description: string;
  /** Optional structured preview (e.g. git branch/files summary) */
  detail?: React.ReactNode;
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
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  if (!dialog) return null;

  return (
    <ModalShell
      open={Boolean(dialog)}
      onClose={onClose}
      role="alertdialog"
      layer="confirm"
      size="sm"
      busy={busy}
      ariaDescribedBy={descId}
      initialFocusRef={dialog.danger ? cancelBtnRef : confirmBtnRef}
      title={dialog.title}
      titleIcon={
        dialog.danger ? (
          <AlertTriangle
            size={16}
            aria-hidden="true"
            style={{ color: "var(--danger-fg)", flexShrink: 0 }}
          />
        ) : undefined
      }
      footer={
        <>
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            disabled={busy}
          >
            {dialog.cancelText || "取消"}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            className={`btn btn-sm ${dialog.danger ? "btn-danger-solid" : "btn-primary"}`}
            disabled={busy}
            onClick={() => void dialog.onConfirm()}
          >
            {busy ? "处理中…" : dialog.confirmText || "确认"}
          </button>
        </>
      }
    >
      <div id={descId} className="confirm-body">
        {dialog.description}
      </div>
      {dialog.detail && <div className="confirm-detail">{dialog.detail}</div>}
    </ModalShell>
  );
};
