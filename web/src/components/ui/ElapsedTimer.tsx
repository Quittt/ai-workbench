import React, { useEffect, useState } from "react";
import { formatDuration } from "../../api";

export interface ElapsedTimerProps {
  /** ISO date string or Unix timestamp (ms) when the task/operation started */
  startedAt?: string | number | null;
  /** Whether the timer should tick every intervalMs */
  running?: boolean;
  /** Static duration (ms) to display when not running or when startedAt is absent */
  fallbackDurationMs?: number;
  /** Tick interval in ms (default 1000) */
  intervalMs?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  title?: string;
}

function parseStartMs(startedAt?: string | number | null): number | null {
  if (typeof startedAt === "number" && Number.isFinite(startedAt)) return startedAt;
  if (typeof startedAt === "string" && startedAt.trim()) {
    const parsed = Date.parse(startedAt);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export const ElapsedTimer: React.FC<ElapsedTimerProps> = ({
  startedAt,
  running = false,
  fallbackDurationMs,
  intervalMs = 1000,
  prefix,
  suffix,
  className,
  title,
}) => {
  const startMs = parseStartMs(startedAt);
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!running || startMs === null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [running, startMs, intervalMs]);

  const elapsedMs =
    running && startMs !== null
      ? Math.max(0, now - startMs)
      : fallbackDurationMs;

  if (elapsedMs === undefined) return null;

  return (
    <span
      className={["elapsed-timer", className].filter(Boolean).join(" ")}
      style={{ fontVariantNumeric: "tabular-nums" }}
      title={title}
    >
      {prefix}
      {formatDuration(elapsedMs)}
      {suffix}
    </span>
  );
};
