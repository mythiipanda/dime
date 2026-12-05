"use client";

import { useEffect, useId, useState } from "react";
import { CheckCircle2, ChevronDown, CircleAlert, CircleMinus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ToolState } from "@/lib/dime-stream";

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function useElapsedSeconds(startedAt: number | undefined, busy: boolean): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!busy || startedAt === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy, startedAt]);
  if (!busy || startedAt === undefined) return null;
  return Math.max(0, Math.floor((now - startedAt) / 1000));
}

function isSqlLine(line: string): boolean {
  const text = line.replace(/^\w+[:=]\s*/, "").trim().toLowerCase();
  return (text.startsWith("select") || text.startsWith("with")) && text.includes("from");
}

function isCodeLine(toolName: string, line: string): boolean {
  if (isSqlLine(line)) return true;
  if (!/python|codemode/i.test(toolName)) return false;
  return /^code[:=]\s*/i.test(line) || /^python[:=]\s*/i.test(line);
}

function stripSqlPrefix(line: string): string {
  return line.replace(/^\w+[:=]\s*/, "");
}

const GUARD_LABELS: Record<string, string> = {
  repeat: "Deduped",
  gate: "Deduped",
  fanout: "Blocked",
  breaker: "Skipped",
  ceiling: "Paused",
  ceiling_stop: "Stopped",
  repeat_stop: "Stopped",
};

function labelForStatus(status: ToolState["status"], guard?: string): string {
  if (status === "running") return "Running";
  if (status === "ok") return "Done";
  if (guard && GUARD_LABELS[guard]) return GUARD_LABELS[guard];
  return "Error";
}

function formatStepMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
}

function StatusIcon({ status, guard }: { status: ToolState["status"]; guard?: string }) {
  if (status === "running") return <span aria-hidden="true" className="tool-chip-pulse animate-pulse motion-reduce:animate-none" />;
  if (status === "ok") return <CheckCircle2 aria-hidden="true" className="size-3.5" />;
  if (guard) return <CircleMinus aria-hidden="true" className="size-3.5" />;
  return <CircleAlert aria-hidden="true" className="size-3.5" />;
}

export function ToolChips({ tools, thinking = [], busy = false, startedAt }: { tools: ToolState[]; thinking?: { label: string; detail?: string }[]; busy?: boolean; startedAt?: number }) {
  const [expanded, setExpanded] = useState(busy);
  const elapsed = useElapsedSeconds(startedAt, busy);
  const panelId = useId();
  useEffect(() => {
    if (busy) setExpanded(true);
  }, [busy]);
  if (!busy && tools.length === 0) return null;
  const running = tools.filter(tool => tool.status === "running").length;
  const errors = tools.filter(tool => tool.status === "fail" && !tool.guard).length;
  const active = tools.find(tool => tool.status === "running");
  const activeArgs = active?.args?.length ? `, ${active.args[0]}` : "";
  const summary = active
    ? `Querying ${active.label ?? active.name}${activeArgs}`
    : busy
      ? "Thinking"
      : errors > 0
        ? `Used ${tools.length} sources, ${errors} with errors`
        : `Used ${tools.length} ${tools.length === 1 ? "source" : "sources"}`;
  return (
    <section className="tool-chips" aria-label="Tool activity">
      <button type="button" className="tool-chips-summary" aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(value => !value)}>
        <span className={cn("tool-chips-live", busy && "is-running")} aria-hidden="true" />
        <span className="tool-chips-title">{summary}</span>
        {elapsed !== null && <span className="ml-auto shrink-0 tabular-nums text-meta text-ink-3" aria-label={elapsed < 60 ? `${elapsed} seconds elapsed` : `${Math.floor(elapsed / 60)} minutes ${elapsed % 60} seconds elapsed`}>{formatElapsed(elapsed)}</span>}
        {busy && <span className="sr-only" role="status">Tool activity is in progress</span>}
        <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform duration-150", expanded && "rotate-180")} />
      </button>
      {expanded && (
        <div id={panelId} className="tool-chips-panel" role="region" aria-label="Tool details" tabIndex={0} onKeyDown={event => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          event.currentTarget.scrollBy({ top: event.key === "ArrowDown" ? 44 : -44, behavior: "smooth" });
        }}>
          {tools.length === 0 && thinking.length === 0 ? (
            <p className="tool-chips-empty">Dime is choosing the data tools it needs.</p>
          ) : (
            <ol className="tool-chips-list">
              {(tools.length === 0 ? thinking : []).map((row, index) => (
                <li key={`thinking-${index}`} className="tool-chip-row" data-status="running">
                  <span className="tool-chip-icon"><span aria-hidden="true" className="tool-chip-pulse animate-pulse motion-reduce:animate-none" /></span>
                  <span className="tool-chip-copy">
                    <span className="tool-chip-name">{row.label}</span>
                    {row.detail && <span className="tool-chip-args">{row.detail}</span>}
                  </span>
                  <span className="tool-chip-status">Working</span>
                </li>
              ))}
              {tools.map(tool => (
                <li key={tool.key} className="tool-chip-row" data-status={tool.status === "fail" && tool.guard ? "guard" : tool.status}>
                  <span className="tool-chip-icon"><StatusIcon status={tool.status} guard={tool.guard} /></span>
                  <span className="tool-chip-copy">
                    <span className="tool-chip-name">{tool.label ?? tool.name}</span>
                    {(tool.args?.length || tool.rows != null || tool.error) && <span className="tool-chip-args">{[...(tool.args ?? []).filter(line => !isCodeLine(tool.name, line)), tool.rows != null ? `${tool.rows} ${tool.rows === 1 ? "row" : "rows"}` : null, tool.error].filter(Boolean).join(" · ")}</span>}
                    {(tool.args ?? []).filter(line => isCodeLine(tool.name, line)).map((line, sqlIndex) => (
                      <code key={`${tool.key}-sql-${sqlIndex}`} className="tool-chip-sql">{stripSqlPrefix(line)}</code>
                    ))}
                  </span>
                  <span className="tool-chip-status">
                    <span className="tool-chip-status-label">{labelForStatus(tool.status, tool.guard)}</span>
                    {tool.ms != null && tool.status !== "running" ? <span className="tool-chip-ms">{formatStepMs(tool.ms)}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
