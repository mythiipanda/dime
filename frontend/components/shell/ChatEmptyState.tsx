"use client";

import { ArrowUpLeftIcon, ArrowUpRightIcon, BankIcon, ChatCircleIcon, CourtBasketballIcon, UsersThreeIcon } from "@phosphor-icons/react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { PayrollNotebook } from "./PayrollNotebook";
import { starterQuestions } from "./ToolAgent";
import type { ViewContext } from "../../lib/view-context";
import { bostonTax as example } from "../../lib/boston-tax";
import { Button } from "../ds/Button";
import { TeamMark } from "../dime/TeamDot";
import { DataBar } from "../ds/DataBar";
import { QuietDetails } from "../ds/QuietDetails";
import { RecordsTable } from "../ds/RecordsTable";
import { Button as PromptButton, ButtonLink } from "../motion/button/base";
import { Checkbox } from "../motion/checkbox";

const questions = [
  { text: "Where did Boston take its shots in 2024-25?", icon: CourtBasketballIcon },
  { text: "Which Hornets lineups led in net rating in 2024-25?", icon: UsersThreeIcon },
  { text: "How much cap room did Brooklyn have in July 2025?", icon: BankIcon },
];

function followExample(event: MouseEvent<HTMLAnchorElement>) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const thread = new URLSearchParams(window.location.search).get("thread");
  if (!thread) return;
  event.preventDefault();
  const url = new URL(event.currentTarget.href);
  url.searchParams.set("thread", thread);
  window.history.pushState({}, "", url);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function BostonTaxExample({ importsOnly, projectId }: { importsOnly?: boolean; projectId?: string }) {
  const [includeOptions, setIncludeOptions] = useState(false);
  const projection = includeOptions ? example.withOptions : example;
  return (
    <article className="payroll-example" aria-label="Boston payroll example">
      <div className="flex items-center gap-3">
        <TeamMark team="BOS" className="size-11" />
        <div>
          <p className="text-meta text-ink-3">Worked example · {example.date}</p>
          <h2 className="font-head text-xl leading-snug font-semibold tracking-tight text-balance">{example.question}</h2>
        </div>
      </div>
      <div className="mt-6 tabular-nums" aria-live="polite" aria-atomic="true">
        <p className="font-head text-title leading-tight font-bold tracking-tight text-balance">{projection.gap} below the tax line</p>
        <p className="mt-1 text-ui text-ink-2">Boston’s {example.season} salaries, before other adjustments.</p>
        <div className="mt-6 mb-2 flex justify-between gap-3 text-meta text-ink-2">
          <span>Payroll <strong className="font-medium text-ink">{projection.payroll}</strong></span>
          <span>Tax line <strong className="font-medium text-ink">{example.tax}</strong></span>
        </div>
        <DataBar value={projection.share} domain={[0, 1]} tone="team" team="BOS" trackClassName="h-2 bg-line-strong" />
      </div>
      <Checkbox
        className="mt-3 min-h-11 [&>span>span:last-child]:text-meta"
        checked={includeOptions}
        onCheckedChange={setIncludeOptions}
        label={`Include all three team options (+${example.optionCost})`}
        description={includeOptions ? `Without the options, Boston is ${example.gap} below the line.` : `That would leave ${example.withOptions.gap} below the line.`}
      />
      <QuietDetails subtle className="mt-2 [&>summary]:min-h-11" label={`Inspect ${example.rows.length} contracts`}>
        <RecordsTable
          title="Boston salaries"
          rows={example.rows.map(row => ({
            Player: row.player,
            Salary: row.salary,
            Status: row.option ? "Team option" : "Committed",
          }))}
          source={example.source}
        />
      </QuietDetails>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        {importsOnly ? projectId && <PayrollNotebook projectId={projectId} startWithExample={includeOptions ? "all" : "signed"} trigger={
          <Button variant="accent">Create payroll dashboard</Button>
        } /> : <>
          <ButtonLink href="/cap?team=BOS" onClick={followExample} className="min-h-11 bg-accent-ink px-3 text-ui text-page hover:bg-accent-ink hover:opacity-90 sm:px-4">
            <span>Open cap sheet<span className="sr-only sm:not-sr-only"> for Boston</span></span> <ArrowUpRightIcon size={16} aria-hidden="true" />
          </ButtonLink>
          <ButtonLink href="/compare" onClick={followExample} variant="ghost" className="min-h-11 px-2 text-ui text-ink-2 sm:px-4">
            Compare players <ArrowUpRightIcon size={16} aria-hidden="true" />
          </ButtonLink>
        </>}
      </div>
    </article>
  );
}

interface ChatEmptyStateProps {
  composer: ReactNode;
  promptsBlocked: boolean;
  historyLoading: boolean;
  historyError: string | null;
  draftInProgress: boolean;
  context?: ViewContext | null;
  importsOnly?: boolean;
  projectId?: string;
  onStarter: (text: string) => void;
}

export function ChatEmptyState({
  composer, promptsBlocked, historyLoading, historyError, draftInProgress, onStarter, context, importsOnly, projectId,
}: ChatEmptyStateProps) {
  const ready = !historyLoading && !historyError && !draftInProgress;
  const showExample = ready && promptsBlocked && !context;
  const canSuggest = ready && !promptsBlocked;
  const suggestions = context || importsOnly
    ? starterQuestions(context ?? undefined).map(text => ({ text, icon: ChatCircleIcon }))
    : questions;
  return (
    <section className="chat-empty" aria-label="Ask Dime">
      <h1 className={showExample ? "sr-only" : "mb-6 text-center font-head text-title font-bold tracking-tight"}>Ask Dime</h1>
      {showExample && <BostonTaxExample importsOnly={importsOnly} projectId={projectId} />}
      {composer}
      {historyLoading && <p role="status" className="mt-4 text-meta text-ink-3">Loading conversation…</p>}
      {historyError && <p role="alert" className="mt-4 text-meta text-red">{historyError}</p>}
      {canSuggest && (
        <ul className="chat-prompt-list" aria-label="Suggested questions">
          {suggestions.map(({ text, icon: Icon }) => (
            <li key={text} className="chat-prompt-row">
              <PromptButton variant="ghost" className="chat-prompt" onClick={() => onStarter(text)}>
                <Icon aria-hidden="true" size={20} />
                <span>{text}</span>
                <ArrowUpLeftIcon aria-hidden="true" size={16} />
              </PromptButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
