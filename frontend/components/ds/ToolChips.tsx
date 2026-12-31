"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircleIcon, WarningCircleIcon, MinusCircleIcon, WrenchIcon } from "@phosphor-icons/react";
import type { ToolState } from "@/lib/dime-stream";
import { humanizeMachineIdentifier } from "@/lib/provenance";
import { ToolResult } from "@/components/motion/agents/tool-result";

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function elapsedLabel(value: number) {
  const minutes = Math.floor(value / 60);
  const seconds = value % 60;
  const prefix = minutes ? `${minutes} minute${minutes === 1 ? "" : "s"} ` : "";
  return `${prefix}${seconds} second${seconds === 1 ? "" : "s"} elapsed`;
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
  const key = line.match(/^(\w+)\s*[:=]/)?.[1]?.toLowerCase();
  if (key === "sql") return true;
  const text = line.replace(/^\w+[:=]\s*/, "").trim().toLowerCase();
  return /^select\b/.test(text) || /^with\b/.test(text);
}

function isPythonLine(toolName: string, line: string): boolean {
  if (!/python|codemode/i.test(toolName)) return false;
  return /^code[:=]\s*/i.test(line) || /^python[:=]\s*/i.test(line);
}

function isCodeLine(toolName: string, line: string): boolean {
  return isSqlLine(line) || isPythonLine(toolName, line);
}

function stripCodePrefix(line: string): string {
  return line.replace(/^\w+[:=]\s*/, "");
}

function chromeArgumentLines(tool: ToolState): string[] {
  return (tool.args ?? []).filter(line => !isCodeLine(tool.name, line));
}

function chromeDetail(tool: ToolState): string {
  const rows = tool.rows != null ? `${tool.rows} ${tool.rows === 1 ? "row" : "rows"}` : null;
  return [...chromeArgumentLines(tool), rows].filter(Boolean).join(", ");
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
  return "Failed";
}

function formatStepMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
}

function compactDurationMs(ms: number): string | null {
  if (!Number.isFinite(ms) || ms < 1000) return null;
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  return minutes > 0 ? `${minutes}m ${totalSeconds % 60}s` : `${totalSeconds}s`;
}

function failureLead(name: string): string {
  const human = humanizeMachineIdentifier(name);
  return `${human.charAt(0).toUpperCase()}${human.slice(1)}`;
}

function StatusIcon({ status, guard }: { status: ToolState["status"]; guard?: string }) {
  if (status === "running") return <span aria-hidden="true" className="tool-chip-pulse" />;
  if (status === "ok") return <CheckCircleIcon aria-hidden="true" className="size-3.5" />;
  if (guard) return <MinusCircleIcon aria-hidden="true" className="size-3.5" />;
  return <WarningCircleIcon aria-hidden="true" className="size-3.5" />;
}

function revealFirstFailure(list: HTMLOListElement | null) {
  if (!list) return;
  const failed = list.querySelector('[data-status="fail"]');
  if (!(failed instanceof HTMLElement)) return;
  let scroller: HTMLElement | null = list.parentElement;
  while (scroller && scroller.scrollHeight <= scroller.clientHeight + 1) scroller = scroller.parentElement;
  if (!scroller || scroller === document.body) return;
  const rows = [...list.querySelectorAll<HTMLElement>("[data-status]")];
  if (rows.length === 0) return;
  const scrollerRect = scroller.getBoundingClientRect();
  const toDocument = (el: HTMLElement) => scroller.scrollTop + el.getBoundingClientRect().top - scrollerRect.top;
  const rowPositions = rows.map(row => ({ start: toDocument(row), end: toDocument(row) + row.getBoundingClientRect().height }));
  const failedIndex = rows.indexOf(failed);
  const failedRow = rowPositions[failedIndex];
  const minimum = Math.max(0, failedRow.end - scroller.clientHeight);
  let target = rowPositions[rowPositions.length - 1].start;
  for (const position of rowPositions) {
    if (position.start >= minimum - 1) {
      target = position.start;
      break;
    }
  }
  const contentEnd = rowPositions[rowPositions.length - 1].end + (scroller.scrollHeight - rowPositions[rowPositions.length - 1].end > 0 ? scroller.scrollHeight - rowPositions[rowPositions.length - 1].end : 0);
  const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  if (target > maxScroll) {
    const shortage = target - maxScroll;
    const currentPadding = parseFloat(getComputedStyle(list).paddingBottom) || 0;
    const needed = shortage + 1;
    if (needed > currentPadding) list.style.paddingBottom = `${needed}px`;
  }
  scroller.scrollTop = target;
}

const openChoices = new Map<string, boolean>();

function rememberChoice(key: string, open: boolean) {
  if (openChoices.size > 100) {
    const oldest = openChoices.keys().next().value;
    if (oldest !== undefined) openChoices.delete(oldest);
  }
  openChoices.set(key, open);
}

export function ToolChips({ tools, thinking = [], busy = false, stopping = false, startedAt, durationMs, turnKey }: { tools: ToolState[]; thinking?: { label: string; detail?: string }[]; busy?: boolean; stopping?: boolean; startedAt?: number; durationMs?: number; turnKey?: string }) {
  const elapsed = useElapsedSeconds(startedAt, busy);
  const [choice, setChoice] = useState<boolean | null>(() => turnKey ? openChoices.get(turnKey) ?? null : null);
  const listRef = useRef<HTMLOListElement>(null);
  const open = choice ?? false;
  useEffect(() => {
    if (!open) return;
    if (!tools.some(tool => tool.status === "fail" && !tool.guard)) return;
    const timer = window.setTimeout(() => revealFirstFailure(listRef.current), 300);
    return () => window.clearTimeout(timer);
  }, [open, tools]);
  if (!busy && tools.length === 0) return null;
  const active = busy ? tools.find(tool => tool.status === "running") : undefined;
  const failures = tools.filter(tool => tool.status === "fail" && !tool.guard);
  const succeededCount = tools.filter(tool => tool.status === "ok").length;
  const hasFailures = failures.length > 0;
  const interrupted = !busy && tools.length > 0 && tools.some(tool => tool.status === "running");
  const compact = !busy && durationMs !== undefined ? compactDurationMs(durationMs) : null;
  const lookupWord = (count: number) => `${count} ${count === 1 ? "lookup" : "lookups"}`;
  const progress = stopping ? "Waiting for Dime to stop…" : "Data lookup activity is in progress";
  const summary = stopping ? progress : active
    ? (active.label ?? active.name)
    : busy
      ? "Working"
      : hasFailures
        ? `${failures.length === 1 ? `${failureLead(failures[0].name)} failed` : `${lookupWord(failures.length)} failed`}${succeededCount > 0 ? `, ${succeededCount} other ${succeededCount === 1 ? "lookup" : "lookups"} completed` : ""}`
        : interrupted
          ? `Interrupted${succeededCount > 0 ? `, ${lookupWord(succeededCount)} completed` : ""}`
          : `${lookupWord(tools.length)}${compact ? `, ${compact}` : ""}`;
  const meta = elapsed !== null
    ? <span aria-label={elapsedLabel(elapsed)}>{formatElapsed(elapsed)}</span>
    : undefined;
  if (tools.length === 0 && thinking.length === 0) {
    return (
      <section className="tool-chips" aria-label="Data lookup activity">
        <div className="flex min-h-9 w-full items-center gap-2 rounded-full py-1">
          <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center text-muted-foreground"><WrenchIcon className="size-4" /></span>
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="min-w-0 font-medium text-foreground/90">{summary}</span>
            {meta ? <span className="shrink-0 text-xs text-ink-3">{meta}</span> : null}
          </span>
        </div>
        {busy && <span className="sr-only" role="status">{progress}</span>}
      </section>
    );
  }
  return (
    <section className="tool-chips" aria-label="Data lookup activity">
      <ToolResult
        tool={null}
        title={summary}
        status={busy ? "running" : hasFailures ? "error" : interrupted ? "cancelled" : "success"}
        meta={meta}
        open={open}
        defaultOpen={false}
        collapseOnComplete={false}
        wrapTitle
        onOpenChange={(next) => {
          setChoice(next);
          if (turnKey) rememberChoice(turnKey, next);
        }}
        maxHeight={180}
        statusVisible={false}
        contentClassName="p-1"
      >
        <ol className="tool-chips-list" ref={listRef}>
            {(tools.length === 0 ? thinking : []).map((row, index) => (
              <li key={`thinking-${index}`} className="tool-chip-row" data-status="running">
                <span className="tool-chip-icon"><span aria-hidden="true" className="tool-chip-pulse" /></span>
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
                  {chromeDetail(tool) && <span className="tool-chip-args">{chromeDetail(tool)}</span>}
                  {(tool.args ?? []).filter(line => isPythonLine(tool.name, line)).map((line, codeIndex) => (
                    <code key={`${tool.key}-code-${codeIndex}`} className="tool-chip-sql">{stripCodePrefix(line)}</code>
                  ))}
                </span>
                <span className="tool-chip-status">
                  <span className="tool-chip-status-label">{labelForStatus(tool.status, tool.guard)}</span>
                  {tool.ms != null && tool.status !== "running" ? <span className="tool-chip-ms">{formatStepMs(tool.ms)}</span> : null}
                </span>
              </li>
            ))}
          </ol>
      </ToolResult>
      {busy && <span className="sr-only" role="status">{progress}</span>}
    </section>
  );
}
