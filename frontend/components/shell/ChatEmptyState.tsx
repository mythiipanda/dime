"use client";

import type { ReactNode } from "react";
import { bostonTax as example } from "../../lib/boston-tax";
import { RecordsTable } from "../ds/RecordsTable";

export type StarterPrompt = { text: string };

function BostonTaxExample() {
  return (
    <article className="mb-8" aria-label="Boston payroll example">
      <p className="text-ui text-ink-2">Worked example · {example.season} · {example.date}</p>
      <h2 className="mt-2 font-head text-xl font-bold">{example.question}</h2>
      <p className="mt-4 text-body leading-relaxed tabular-nums">
        Boston’s <strong>{example.payroll}</strong> in committed payroll puts it <strong>{example.gap} below</strong> the {example.tax} tax line. {example.note}
      </p>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-5 text-body text-accent-ink">
        <a href="/cap?team=BOS" className="py-3 font-bold hover:underline">Open Boston’s cap sheet</a>
        <a href="/compare" className="py-3 hover:underline">Compare players</a>
      </div>
      <details>
        <summary className="cursor-pointer py-3 text-ui text-ink-2">Inspect {example.rows.length} contracts</summary>
        <RecordsTable title="Boston salaries" rows={example.rows.map(row => ({ Player: row.player, Salary: row.salary, Status: "option" in row ? "Team option" : "Committed" }))} source={example.source} />
      </details>
    </article>
  );
}

export function ChatEmptyState({ composer, promptsBlocked, historyLoading, historyError, showExample, starters, onStarter }: { composer: ReactNode; promptsBlocked: boolean; historyLoading: boolean; historyError: string | null; showExample: boolean; starters: StarterPrompt[]; onStarter: (text: string) => void }) {
  return (
    <section className="chat-empty" aria-label="Ask Dime">
      <h1 className="mb-4 font-head text-title font-bold tracking-tight">Ask Dime</h1>
      {showExample && <BostonTaxExample />}
      {composer}
      {!promptsBlocked && !historyLoading && starters.length > 0 && <div className="chat-prompt-list">{starters.map(prompt => <div key={prompt.text} className="chat-prompt-row">
        <button type="button" className="chat-prompt" onClick={() => onStarter(prompt.text)}>
          <span className="chat-prompt-text">{prompt.text}</span>
        </button>
      </div>)}</div>}
      {historyLoading && <p role="status" className="mt-4 text-meta text-ink-3">Loading conversation…</p>}
      {historyError && <p role="alert" className="mt-4 text-meta text-red">{historyError}</p>}
    </section>
  );
}
