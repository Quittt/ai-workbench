import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { registerOverlay } from "./ModalShell";

export type PopoverSide = "bottom" | "top";
export type PopoverAlign = "start" | "end";
export type PopoverPlacement = `${PopoverSide}-${PopoverAlign}`;

export interface PopoverTriggerRenderProps {
  open: boolean;
  setOpen: (next: boolean) => void;
  toggle: () => void;
  triggerProps: {
    ref: React.RefObject<HTMLButtonElement | null>;
    "aria-expanded": boolean;
    "aria-haspopup": "dialog";
    "aria-controls": string | undefined;
    onClick: () => void;
  };
}

export interface PopoverProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: PopoverSide;
  align?: PopoverAlign;
  offset?: number;
  viewportPadding?: number;
  ariaLabel: string;
  panelClassName?: string;
  panelStyle?: React.CSSProperties;
  closeOnFocusOut?: boolean;
  renderTrigger: (props: PopoverTriggerRenderProps) => React.ReactNode;
  children: React.ReactNode | ((helpers: { close: () => void }) => React.ReactNode);
}

interface Coordinates {
  top: number;
  left: number;
  maxHeight: number;
  placement: PopoverPlacement;
}

const POPOVER_Z_INDEX = 100;

export const Popover: React.FC<PopoverProps> = ({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  side = "bottom",
  align = "start",
  offset = 6,
  viewportPadding = 12,
  ariaLabel,
  panelClassName,
  panelStyle,
  closeOnFocusOut = true,
  renderTrigger,
  children,
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange]
  );

  const toggle = useCallback(() => setOpen(!open), [open, setOpen]);

  const overlayId = useId();
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<Coordinates | null>(null);

  const closeAndRestoreFocus = useCallback(() => {
    setOpen(false);
    window.requestAnimationFrame(() => {
      triggerRef.current?.focus({ preventScroll: true });
    });
  }, [setOpen]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;

    const triggerRect = trigger.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const spaceBelow = vh - triggerRect.bottom - offset - viewportPadding;
    const spaceAbove = triggerRect.top - offset - viewportPadding;

    let resolvedSide: PopoverSide = side;
    if (side === "bottom" && panelRect.height > spaceBelow && spaceAbove > spaceBelow) {
      resolvedSide = "top";
    } else if (side === "top" && panelRect.height > spaceAbove && spaceBelow > spaceAbove) {
      resolvedSide = "bottom";
    }

    const availableHeight = Math.max(
      160,
      resolvedSide === "bottom" ? spaceBelow : spaceAbove
    );
    const effectiveHeight = Math.min(panelRect.height, availableHeight);

    let top =
      resolvedSide === "bottom"
        ? triggerRect.bottom + offset
        : triggerRect.top - offset - effectiveHeight;

    // Clamp vertical within viewport
    top = Math.max(viewportPadding, Math.min(top, vh - effectiveHeight - viewportPadding));

    // Horizontal alignment + viewport collision shift
    let resolvedAlign: PopoverAlign = align;
    let left =
      align === "end"
        ? triggerRect.right - panelRect.width
        : triggerRect.left;

    if (align === "start" && left + panelRect.width > vw - viewportPadding) {
      const endLeft = triggerRect.right - panelRect.width;
      if (endLeft >= viewportPadding) {
        left = endLeft;
        resolvedAlign = "end";
      }
    } else if (align === "end" && left < viewportPadding) {
      const startLeft = triggerRect.left;
      if (startLeft + panelRect.width <= vw - viewportPadding) {
        left = startLeft;
        resolvedAlign = "start";
      }
    }

    left = Math.max(
      viewportPadding,
      Math.min(left, vw - panelRect.width - viewportPadding)
    );

    setCoords({
      top: Math.round(top),
      left: Math.round(left),
      maxHeight: Math.round(availableHeight),
      placement: `${resolvedSide}-${resolvedAlign}`,
    });
  }, [side, align, offset, viewportPadding]);

  // Register on shared Escape stack
  useEffect(() => {
    if (!open) return;
    return registerOverlay({
      id: overlayId,
      onEscape: closeAndRestoreFocus,
      isBusy: () => false,
      closeOnEscape: () => true,
    });
  }, [open, overlayId, closeAndRestoreFocus]);

  // Position calculation on open, resize, scroll, and content resize
  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updatePosition();

    const onViewportChange = () => updatePosition();
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && panelRef.current) {
      ro = new ResizeObserver(() => updatePosition());
      ro.observe(panelRef.current);
    }

    return () => {
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
      ro?.disconnect();
    };
  }, [open, updatePosition]);

  // Outside pointerdown & optional focusout close
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (!closeOnFocusOut) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("focusin", handleFocusIn, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("focusin", handleFocusIn, true);
    };
  }, [open, closeOnFocusOut, setOpen]);

  const panelContent =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label={ariaLabel}
            className={["popover-panel", panelClassName].filter(Boolean).join(" ")}
            data-placement={coords?.placement ?? `${side}-${align}`}
            style={{
              position: "fixed",
              top: coords ? coords.top : -9999,
              left: coords ? coords.left : -9999,
              maxHeight: coords ? coords.maxHeight : "80vh",
              overflowY: "auto",
              overscrollBehavior: "contain",
              zIndex: POPOVER_Z_INDEX,
              visibility: coords ? "visible" : "hidden",
              ...panelStyle,
            }}
          >
            {typeof children === "function"
              ? children({ close: () => setOpen(false) })
              : children}
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {renderTrigger({
        open,
        setOpen,
        toggle,
        triggerProps: {
          ref: triggerRef,
          "aria-expanded": open,
          "aria-haspopup": "dialog",
          "aria-controls": open ? panelId : undefined,
          onClick: toggle,
        },
      })}
      {panelContent}
    </>
  );
};
