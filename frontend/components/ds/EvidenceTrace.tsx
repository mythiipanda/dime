"use client";

import { useState } from "react";
import type { ToolState } from "@/lib/dime-stream";
import { Shimmer } from "./Shimmer";

function RunningMark() {
  return <span className="size-2 shrink-0 rounded-sm bg-accent" aria-hidden="true" />;
}

function DoneMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--ink-3)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

function GuardMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--ink-3)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12h8" />
    </svg>
  );
}

function ErrorMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--red)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
      <path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    </svg>
  );
}

function toolMeta(tool: ToolState): string | null {
  const parts: string[] = [];
  if (tool.rows !== undefined) parts.push(`${tool.rows} ${tool.rows === 1 ? "row" : "rows"}`);
  if (tool.ms !== undefined) parts.push(`${tool.ms}ms`);
  return parts.length ? parts.join(" · ") : null;
}

export function EvidenceTrace({ busy, thinking, tools }: {
  busy: boolean;
  thinking: { label: string }[];
  tools: ToolState[];
}) {
  const [manualExpanded, setManualExpanded] = useState<boolean | null>(null);
  const expanded = manualExpanded ?? busy;
  const count = tools.length;
  const statusLabel = busy
    ? (thinking.length ? thinking[thinking.length - 1].label : "Working through the evidence")
    : null;

  if (!busy && count === 0) return null;

  return (
    <div className="mb-3 flex w-full flex-col">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setManualExpanded((current) => !(current ?? busy))}
        className="-mx-1.5 flex w-fit items-center gap-2 rounded-control px-1.5 py-1 transition-colors duration-100 hover:bg-hover-2"
      >
        <span role="status" className="contents">
          {busy ? (
            <Shimmer className="text-ui font-bold whitespace-nowrap">{statusLabel}</Shimmer>
          ) : (
            <span className="text-ui font-bold whitespace-nowrap text-ink-2">
              Evidence · {count} {count === 1 ? "step" : "steps"}
            </span>
          )}
        </span>
        <svg
          width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ink-3)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
          style={{ transform: expanded ? "rotate(180deg)" : "rotate(0)" }}
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {expanded && (
        <div className="relative mt-1 ml-[5px] pl-4">
          <div className="flex flex-col gap-1 py-1">
            {tools.map((tool) => {
              const meta = toolMeta(tool);
              return (
                <div key={tool.key} className="flex min-h-7 w-full items-center gap-2 rounded-[6px] px-1.5 py-0.5">
                  {tool.status === "running" ? <RunningMark /> : tool.status === "fail" ? (tool.guard ? <GuardMark /> : <ErrorMark />) : <DoneMark />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-bold text-ink">{tool.label}</span>
                    {tool.args?.length ? <span className="block truncate text-meta leading-tight text-ink-3">{tool.args.join(" · ")}</span> : null}
                  </span>
                  {meta && <span className="shrink-0 text-meta tabular-nums text-ink-3">{meta}</span>}
                  {tool.status === "fail" && tool.error && (
                    <span className={tool.guard ? "min-w-0 truncate text-meta text-ink-3" : "min-w-0 truncate text-meta text-red"}>{tool.error}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
