"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowsOutSimpleIcon, ChatCircleIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { WORKBENCH_EVENT } from "@/lib/workbench-navigation";
import { boundedViewContext, type ViewContext } from "@/lib/view-context";

export const SelectionContext = createContext<((selection: ViewContext | undefined) => void) | null>(null);

export function useToolSelection(selection: ViewContext | undefined) {
  const publish = useContext(SelectionContext);
  const serialized = publish && selection ? JSON.stringify(selection) : "";
  const current = useRef(selection);
  current.current = selection;
  useEffect(() => {
    publish?.(current.current && boundedViewContext(current.current));
    return () => publish?.(undefined);
  }, [serialized, publish]);
}

export function starterQuestions(context?: ViewContext) {
  switch (context?.kind) {
    case "notebook":
    case "dashboard":
      return ["Trace these results back to their sources.", "Check for missing or double-counted rows."];
    case "trade":
    case "cap_sheet":
    case "scenario_simulator":
      return ["Which cap rules limit our options?", "Show the payroll impact by season."];
    case "compare":
    case "career_arc":
      return ["How does playing time affect these numbers?", "Which stats changed most year over year?"];
    case "scout_dossier":
    case "draft_scout":
    case "matchup_dossier":
      return ["Which matchups should I watch on film?", "Find evidence against the scouting report."];
    case "source": {
      const { analysis, selected, spending_limit_usd, source_kind } = context.entities;
      if (analysis === "payroll_plan") return [
        spending_limit_usd ? "How much room does this plan leave?" : "Which contracts account for most of this payroll?",
        "Check my selections for missing costs and double counting.",
      ];
      if (analysis === "ranking") return [
        Array.isArray(selected) && selected.length > 1 ? "Compare these players across the other stats." : "What stands out in this ranking?",
        "Which rows or filters could change this result?",
      ];
      if (source_kind === "film") return ["What should I check on the next play?", "Find related plays in my film notes."];
      return ["What does this source cover?", "Find related evidence in my other projects."];
    }
    default:
      return ["What changed in this project recently?", "Summarize the sources in this project."];
  }
}

type StarterProps = { composer: ReactNode; context?: ViewContext; onSuggest?: (text: string) => void };

export function ToolAgentStart({ composer, context, onSuggest }: StarterProps) {
  return <div className="tool-agent-start">
    <div>
      {onSuggest && <div className="tool-agent-questions">
        <h2>Suggested questions</h2>
        {starterQuestions(context).map(text => <Button key={text} variant="quiet" onClick={() => onSuggest(text)}>
          <ChatCircleIcon size={16} aria-hidden="true" />{text}
        </Button>)}
      </div>}
      <p>Dime can search your projects and connected sources.</p>
    </div>
    {composer}
  </div>;
}

type Props = {
  children: ReactNode;
  onClose: () => void;
  onExpand: () => void;
};

export function ToolAgent({ children, onClose, onExpand }: Props) {
  const [overlay, setOverlay] = useState(() => window.matchMedia("(max-width: 1220px)").matches);
  const pane = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1220px)");
    const update = () => setOverlay(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!overlay) {
      const input = pane.current?.querySelector<HTMLTextAreaElement>("textarea:not([disabled])");
      (input ?? pane.current)?.focus();
    }
  }, [overlay]);
  useEffect(() => {
    if (!overlay) return;
    window.addEventListener("dime:navigate", onClose);
    window.addEventListener(WORKBENCH_EVENT, onClose);
    window.addEventListener("popstate", onClose);
    return () => {
      window.removeEventListener("dime:navigate", onClose);
      window.removeEventListener(WORKBENCH_EVENT, onClose);
      window.removeEventListener("popstate", onClose);
    };
  }, [overlay, onClose]);
  const restoreFocus = () => requestAnimationFrame(() => document.querySelector<HTMLButtonElement>("#dime-agent-toggle")?.focus());
  const close = () => {
    onClose();
    restoreFocus();
  };
  const content = <div className="tool-agent" ref={pane} tabIndex={-1} onKeyDown={event => {
    if (!overlay && event.key === "Escape" && !event.defaultPrevented) close();
  }}>
    <header>
      <strong>Ask Dime</strong>
      <Button variant="quiet" size="icon" aria-label="Open full conversation" title="Open full conversation" onClick={onExpand}><ArrowsOutSimpleIcon size={16} aria-hidden="true" /></Button>
      <Button variant="quiet" size="icon" aria-label="Close assistant" title="Close assistant" onClick={close}><XIcon size={16} aria-hidden="true" /></Button>
    </header>
    {children}
  </div>;
  if (!overlay) return <aside aria-label="Project assistant" className="tool-agent-aside">{content}</aside>;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="tool-agent-drawer" onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      <DialogTitle className="sr-only">Ask Dime</DialogTitle>
      <DialogDescription className="sr-only">Ask a question about the current tool and your projects.</DialogDescription>
      {content}
    </DialogContent>
  </Dialog>;
}
