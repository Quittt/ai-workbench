import React, { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

/* =========================================================
   Shared Top-Most Overlay Stack (Modal / Lightbox / Confirm / Popover)
   Ensures Escape only dismisses the active top-most layer and
   prevents busy overlays from leaking Escape to background handlers.
   ========================================================= */

interface OverlayStackEntry {
  id: string;
  onEscape: () => void;
  isBusy: () => boolean;
  closeOnEscape: () => boolean;
}

const overlayStack: OverlayStackEntry[] = [];
let globalEscAttached = false;

function handleGlobalOverlayKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (overlayStack.length === 0) return;

  const top = overlayStack[overlayStack.length - 1];
  // Always capture Escape while any overlay is mounted so background listeners
  // (e.g., focus mode exit or parent modals) never fire underneath.
  e.preventDefault();
  e.stopPropagation();

  if (top.isBusy()) return;
  if (!top.closeOnEscape()) return;
  top.onEscape();
}

export function registerOverlay(entry: OverlayStackEntry): () => void {
  overlayStack.push(entry);
  if (!globalEscAttached && typeof window !== "undefined") {
    window.addEventListener("keydown", handleGlobalOverlayKeyDown, true);
    globalEscAttached = true;
  }

  return () => {
    const idx = overlayStack.findIndex((item) => item.id === entry.id);
    if (idx !== -1) {
      overlayStack.splice(idx, 1);
    }
    if (overlayStack.length === 0 && globalEscAttached && typeof window !== "undefined") {
      window.removeEventListener("keydown", handleGlobalOverlayKeyDown, true);
      globalEscAttached = false;
    }
  };
}

export function hasOpenOverlay(): boolean {
  return overlayStack.length > 0;
}

/* =========================================================
   Focus Trap Utilities
   ========================================================= */

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "audio[controls]",
  "video[controls]",
].join(",");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute("inert") || el.closest("[inert]")) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return el.offsetParent !== null || style.position === "fixed";
  });
}

/* =========================================================
   ModalShell Component
   ========================================================= */

export type ModalLayer = "drawer" | "modal" | "command" | "lightbox" | "confirm";
export type ModalSize = "sm" | "md" | "lg" | "xl" | "auto";
export type ModalVariant = "dialog" | "drawer" | "raw";

const LAYER_Z_INDEX: Record<ModalLayer, number> = {
  drawer: 150,
  modal: 200,
  command: 250,
  lightbox: 300,
  confirm: 400,
};

export interface ModalShellProps {
  open?: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  titleIcon?: React.ReactNode;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  role?: "dialog" | "alertdialog";
  layer?: ModalLayer;
  size?: ModalSize;
  /** "dialog" (default centered card), "drawer" (right slide-in panel), or "raw" (custom inner box like CommandPalette/Lightbox) */
  variant?: ModalVariant;
  busy?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  showCloseButton?: boolean;
  hideHeader?: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  dialogClassName?: string;
  backdropClassName?: string;
  dialogStyle?: React.CSSProperties;
  children: React.ReactNode;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  open = true,
  onClose,
  title,
  titleIcon,
  headerActions,
  footer,
  ariaLabel,
  ariaDescribedBy,
  role = "dialog",
  layer = "modal",
  size = "md",
  variant = "dialog",
  busy = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = true,
  hideHeader = false,
  initialFocusRef,
  dialogClassName,
  backdropClassName,
  dialogStyle,
  children,
}) => {
  const overlayId = useId();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pointerDownOnBackdropRef = useRef(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const closeOnEscapeRef = useRef(closeOnEscape);
  closeOnEscapeRef.current = closeOnEscape;

  // Register on shared Escape stack
  useEffect(() => {
    if (!open) return;
    return registerOverlay({
      id: overlayId,
      onEscape: () => onCloseRef.current(),
      isBusy: () => busyRef.current,
      closeOnEscape: () => closeOnEscapeRef.current,
    });
  }, [open, overlayId]);

  // Initial focus & focus restoration on close/unmount
  useEffect(() => {
    if (!open) return;

    const active = document.activeElement;
    previousFocusRef.current = active instanceof HTMLElement ? active : null;

    const rafId = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;

      // Respect explicit ref, then autofocus element inside dialog, then first focusable
      const target =
        initialFocusRef?.current ??
        dialog.querySelector<HTMLElement>("[data-autofocus], [autofocus]") ??
        getFocusableElements(dialog)[0] ??
        dialog;

      if (target && !dialog.contains(document.activeElement)) {
        target.focus({ preventScroll: true });
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected) {
        window.requestAnimationFrame(() => {
          prev.focus({ preventScroll: true });
        });
      }
    };
  }, [open, initialFocusRef]);

  // Tab / Shift+Tab focus trap
  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const focusables = getFocusableElements(dialog);
    if (focusables.length === 0) {
      e.preventDefault();
      dialog.focus();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const current = document.activeElement as HTMLElement | null;

    if (e.shiftKey) {
      if (!current || current === first || !dialog.contains(current)) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (!current || current === last || !dialog.contains(current)) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  if (!open || typeof document === "undefined") return null;

  const sizeClass = variant === "dialog" && size !== "auto" ? `modal-${size}` : "";
  const layerClass = layer !== "modal" ? `modal-backdrop--${layer}` : "";
  const isDrawer = variant === "drawer";
  const isRaw = variant === "raw";

  const surfaceClass = isRaw
    ? [dialogClassName].filter(Boolean).join(" ")
    : isDrawer
      ? ["drawer-panel", dialogClassName].filter(Boolean).join(" ")
      : ["modal-dialog", sizeClass, dialogClassName].filter(Boolean).join(" ");

  const headClass = isDrawer ? "drawer-head" : "modal-head";
  const bodyClass = isDrawer ? "drawer-body" : "modal-body";
  const footerClass = isDrawer ? "drawer-footer" : "modal-footer";

  const content = (
    <div
      className={["modal-backdrop", layerClass, backdropClassName].filter(Boolean).join(" ")}
      data-layer={layer}
      style={{ zIndex: LAYER_Z_INDEX[layer] }}
      onPointerDown={(e) => {
        pointerDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const startedOnBackdrop = pointerDownOnBackdropRef.current;
        pointerDownOnBackdropRef.current = false;
        if (startedOnBackdrop && e.target === e.currentTarget && closeOnBackdrop && !busy) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={surfaceClass}
        style={{ overscrollBehavior: "contain", ...dialogStyle }}
        role={role}
        aria-modal="true"
        aria-labelledby={!isRaw && !hideHeader && title ? titleId : undefined}
        aria-label={isRaw || hideHeader || !title ? ariaLabel : undefined}
        aria-describedby={ariaDescribedBy}
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
      >
        {isRaw ? (
          children
        ) : (
          <>
            {!hideHeader && (title || headerActions || showCloseButton) && (
              <div className={headClass}>
                <div className="modal-head-title">
                  {titleIcon}
                  {title && (
                    <h2
                      id={titleId}
                      style={{
                        margin: 0,
                        fontSize: "var(--fs-title, 15px)",
                        fontWeight: 600,
                        color: "var(--text-1)",
                      }}
                    >
                      {title}
                    </h2>
                  )}
                </div>
                <div className="modal-head-actions">
                  {headerActions}
                  {showCloseButton && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon-sm"
                      onClick={onClose}
                      disabled={busy}
                      aria-label="关闭弹窗"
                      title="关闭 (Esc)"
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className={bodyClass}>{children}</div>

            {footer && <div className={footerClass}>{footer}</div>}
          </>
        )}
      </div>
    </div>
  );

  return createPortal(content, document.body);
};
