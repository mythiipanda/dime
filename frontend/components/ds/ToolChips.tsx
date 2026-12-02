"use client";

import { useEffect, useId, useState } from "react";
import { CheckCircle2, ChevronDown, CircleAlert, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ToolState } from "@/lib/dime-stream";

function labelForStatus(status: ToolState["status"]): string {
  if (status === "running") return "Running";
  if (status === "ok") return "Done";
  return "Error";
}

function StatusIcon({ status }: { status: ToolState["status"] }) {
  if (status === "running") return <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />;
  if (status === "ok") return <CheckCircle2 aria-hidden="true" className="size-3.5" />;
  return <CircleAlert aria-hidden="true" className="size-3.5" />;
}

function elapsedClock(startedAt: number, now: number): string {
  const total = Math.max(0, Math.floor((now - startedAt) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function ToolChips({ tools, thinking = [], busy = false, startedAt }: { tools: ToolState[]; thinking?: { label: string; detail?: string }[]; busy?: boolean; startedAt?: number }) {
  const [expanded, setExpanded] = useState(busy);
  const [now, setNow] = useState(() => Date.now());
  const panelId = useId();
  useEffect(() => {
    if (!busy || startedAt == null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy, startedAt]);
  if (!busy && tools.length === 0) return null;
  const elapsedSeconds = busy && startedAt != null ? Math.floor((now - startedAt) / 1000) : 0;
  const running = tools.filter(tool => tool.status === "running").length;
  const errors = tools.filter(tool => tool.status === "fail").length;
  const active = tools.find(tool => tool.status === "running");
  const activeArgs = active?.args?.length ? `, ${active.args[0]}` : "";
  const summary = tools.length === 0
    ? "Preparing tools"
    : active
      ? `Querying ${active.label ?? active.name}${activeArgs}`
      : errors > 0
        ? `Used ${tools.length} sources, ${errors} with errors`
        : `Used ${tools.length} ${tools.length === 1 ? "source" : "sources"}`;
  return (
    <section className="tool-chips" aria-label="Tool activity">
      <button type="button" className="tool-chips-summary" aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(value => !value)}>
        <span className={cn("tool-chips-live", busy && "is-running")} aria-hidden="true" />
        <span className="tool-chips-title">{summary}</span>
        {busy && startedAt != null && <span className="tool-chips-elapsed tabular-nums">{elapsedClock(startedAt, now)}</span>}
        {busy && <span className="sr-only" role="status">Tool activity is in progress</span>}
        <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform duration-150", expanded && "rotate-180")} />
      </button>
      {busy && elapsedSeconds >= 60 && <p className="tool-chips-hint">Deep questions can take a few minutes.</p>}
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
                  <span className="tool-chip-icon"><LoaderCircle aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" /></span>
                  <span className="tool-chip-copy">
                    <span className="tool-chip-name">{row.label}</span>
                    {row.detail && <span className="tool-chip-args">{row.detail}</span>}
                  </span>
                  <span className="tool-chip-status">Working</span>
                </li>
              ))}
              {tools.map(tool => (
                <li key={tool.key} className="tool-chip-row" data-status={tool.status}>
                  <span className="tool-chip-icon"><StatusIcon status={tool.status} /></span>
                  <span className="tool-chip-copy">
                    <span className="tool-chip-name">{tool.label ?? tool.name}</span>
                    {(tool.args?.length || tool.rows != null || tool.ms != null || tool.error) && <span className="tool-chip-args">{[...(tool.args ?? []), tool.rows != null ? `${tool.rows} rows` : null, tool.ms != null ? `${tool.ms} ms` : null, tool.error].filter(Boolean).join(" · ")}</span>}
                  </span>
                  <span className="tool-chip-status">{labelForStatus(tool.status)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
