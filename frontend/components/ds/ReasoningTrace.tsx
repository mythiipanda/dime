"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { AgentDisclosure } from "@/components/motion/agents/agent-disclosure";

function thoughtLabel(ms: number | undefined): string {
  if (ms === undefined || ms < 1500) return "Reasoning";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `Thought for ${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `Thought for ${minutes}m ${rest}s` : `Thought for ${minutes}m`;
}

export function ReasoningTrace({ text, streaming, durationMs }: { text: string; streaming: boolean; durationMs?: number }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const streamRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  useEffect(() => {
    if (!streaming || !pinnedRef.current) return;
    const el = streamRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [text, streaming]);
  if (!text.trim()) return null;
  if (streaming) {
    return (
      <section className="reasoning-trace" aria-label="Reasoning in progress" aria-live="off">
        <div className="reasoning-trace-live">
          <span aria-hidden="true" className="tool-chip-pulse animate-pulse motion-reduce:animate-none" />
          <span>Thinking…</span>
        </div>
        <div
          className="reasoning-trace-stream"
          ref={streamRef}
          tabIndex={0}
          onScroll={() => {
            const el = streamRef.current;
            if (!el) return;
            pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >{text}</div>
      </section>
    );
  }
  return (
    <section className="reasoning-trace" aria-label="Reasoning trace">
      <button type="button" className="reasoning-trace-summary" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(value => !value)}>
        <ChevronRight aria-hidden="true" className={open ? "reasoning-trace-caret size-3.5 is-open" : "reasoning-trace-caret size-3.5"} />
        <span>{thoughtLabel(durationMs)}</span>
      </button>
      <AgentDisclosure open={open}>
        <div id={bodyId} className="reasoning-trace-body" tabIndex={0}>{text}</div>
      </AgentDisclosure>
    </section>
  );
}
