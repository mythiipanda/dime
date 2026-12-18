"use client";

import {
  CheckIcon,
  CaretDownIcon,
  CopyIcon,
  ArrowCounterClockwiseIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useCallback, useId, useState } from "react";
import { AgentDisclosure } from "@/components/motion/agents/agent-disclosure";
import {
  type CitationItem,
  CitationList,
  CitationStack,
} from "@/components/motion/agents/citations";
import { IconSwap as ActionIcon } from "@/components/motion/agents/icon-swap";
import { Tooltip } from "@/components/motion/tooltip";
import { EASE_OUT, SPRING_PRESS, SPRING_SWAP } from "@/lib/ease";
import { useCopy } from "../vendor-lib/hooks/use-copy";
import { useMessages } from "../i18n";
import { cn } from "@/lib/utils";

export type StreamingResponseStatus = "streaming" | "complete" | "error";
export type StreamingResponseFeedback = "up" | "down" | null;

export const streamingResponseMessages = {
  copy: "Copy response",
  copied: "Copied",
  retry: "Retry response",
  helpful: "Helpful",
  notHelpful: "Not helpful",
  source: "{count} source",
  sources: "{count} sources",
};

export type StreamingResponseMessages = typeof streamingResponseMessages;

export interface StreamingResponseProps {

  children: ReactNode;

  status?: StreamingResponseStatus;

  copyText?: string;

  onCopy?: () => void | Promise<void>;

  onRetry?: () => void;

  sources?: CitationItem[];

  sourcesOpen?: boolean;

  defaultSourcesOpen?: boolean;

  onSourcesOpenChange?: (open: boolean) => void;

  sourceIdPrefix?: string;

  feedback?: StreamingResponseFeedback;

  defaultFeedback?: StreamingResponseFeedback;

  onFeedbackChange?: (feedback: StreamingResponseFeedback) => void;

  announce?: boolean;

  showActions?: boolean;

  labels?: Partial<StreamingResponseMessages>;

  className?: string;

  contentClassName?: string;

  actionsClassName?: string;
}

function ResponseAction({
  label,
  active,
  onClick,
  children,
}: {
  label: string;

  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const reduce = useReducedMotion() ?? false;

  return (
    <Tooltip content={label} side="top">
      <motion.button
        type="button"
        aria-label={label}
        aria-pressed={active}
        onClick={onClick}
        whileTap={reduce ? undefined : { scale: 0.95 }}
        transition={SPRING_PRESS}
        className={cn(

          "grid size-7 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          active && "bg-foreground/[0.06] text-foreground",
        )}
      >
        {children}
      </motion.button>
    </Tooltip>
  );
}

interface ActionsBarProps {
  reduce: boolean;
  t: (key: keyof StreamingResponseMessages & string, values?: Record<string, string | number>) => string;
  copied: boolean;
  handleCopy: () => void;
  canCopy: boolean;
  onRetry?: () => void;
  complete: boolean;
  currentFeedback: StreamingResponseFeedback;
  setFeedback: (next: Exclude<StreamingResponseFeedback, null>) => void;
  sources: CitationItem[];
  currentSourcesOpen: boolean;
  setSourcesOpen: (next: boolean) => void;
  sourcesContentId: string;
  resolvedSourcePrefix: string;
  actionsClassName?: string;
}

function CopyAction({
  t,
  copied,
  handleCopy,
}: Pick<ActionsBarProps, "t" | "copied" | "handleCopy">) {
  return (
    <ResponseAction
      label={copied ? t("copied") : t("copy")}
      onClick={handleCopy}
    >
      <ActionIcon id={copied ? "copied" : "copy"}>
        {copied ? (
          <CheckIcon className="size-3.5" />
        ) : (
          <CopyIcon className="size-3.5" />
        )}
      </ActionIcon>
    </ResponseAction>
  );
}

function FeedbackActions({
  t,
  currentFeedback,
  setFeedback,
}: Pick<ActionsBarProps, "t" | "currentFeedback" | "setFeedback">) {
  return (
    <>
      <ResponseAction
        label={t("helpful")}
        active={currentFeedback === "up"}
        onClick={() => setFeedback("up")}
      >
        <ActionIcon id={currentFeedback === "up" ? "up-on" : "up"}>
          <ThumbsUpIcon
            weight={currentFeedback === "up" ? "fill" : "regular"}
            className="size-3.5"
          />
        </ActionIcon>
      </ResponseAction>
      <ResponseAction
        label={t("notHelpful")}
        active={currentFeedback === "down"}
        onClick={() => setFeedback("down")}
      >
        <ActionIcon id={currentFeedback === "down" ? "down-on" : "down"}>
          <ThumbsDownIcon
            weight={currentFeedback === "down" ? "fill" : "regular"}
            className="size-3.5"
          />
        </ActionIcon>
      </ResponseAction>
    </>
  );
}

function SourcesToggle({
  t,
  reduce,
  sources,
  currentSourcesOpen,
  setSourcesOpen,
  sourcesContentId,
}: Pick<
  ActionsBarProps,
  "t" | "reduce" | "sources" | "currentSourcesOpen" | "setSourcesOpen" | "sourcesContentId"
>) {
  return (
    <button
      type="button"
      aria-expanded={currentSourcesOpen}
      aria-controls={sourcesContentId}
      onClick={() => setSourcesOpen(!currentSourcesOpen)}
      className="group ml-1 inline-flex min-h-7 items-center gap-2 rounded-full px-1.5 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <CitationStack citations={sources} />
      <span className="tabular-nums">
        {t(sources.length === 1 ? "source" : "sources", {
          count: sources.length,
        })}
      </span>
      <motion.span
        aria-hidden="true"
        animate={{ rotate: currentSourcesOpen ? 180 : 0 }}
        transition={reduce ? { duration: 0 } : SPRING_SWAP}
        className="text-ink-3 group-hover:text-muted-foreground"
      >
        <CaretDownIcon className="size-3.5" />
      </motion.span>
    </button>
  );
}

function ActionsBar(props: ActionsBarProps) {
  const {
    reduce,
    t,
    copied,
    handleCopy,
    canCopy,
    onRetry,
    complete,
    currentFeedback,
    setFeedback,
    sources,
    currentSourcesOpen,
    setSourcesOpen,
    sourcesContentId,
    resolvedSourcePrefix,
    actionsClassName,
  } = props;
  const hasSources = sources.length > 0;
  return (
    <motion.div
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0.12 : 0.22, ease: EASE_OUT }}
      className="mt-3"
    >
      <div className={cn("flex items-center gap-0.5", actionsClassName)}>
        {canCopy ? (
          <CopyAction t={t} copied={copied} handleCopy={handleCopy} />
        ) : null}
        {onRetry ? (
          <ResponseAction label={t("retry")} onClick={onRetry}>
            <ArrowCounterClockwiseIcon className="size-3.5" />
          </ResponseAction>
        ) : null}
        {complete ? (
          <FeedbackActions
            t={t}
            currentFeedback={currentFeedback}
            setFeedback={setFeedback}
          />
        ) : null}
        {hasSources ? (
          <SourcesToggle
            t={t}
            reduce={reduce}
            sources={sources}
            currentSourcesOpen={currentSourcesOpen}
            setSourcesOpen={setSourcesOpen}
            sourcesContentId={sourcesContentId}
          />
        ) : null}
      </div>

      {hasSources ? (
        <AgentDisclosure
          id={sourcesContentId}
          open={currentSourcesOpen}
        >
          <CitationList
            citations={sources}
            idPrefix={resolvedSourcePrefix}
            className="mt-2 rounded-2xl border border-border p-2"
          />
        </AgentDisclosure>
      ) : null}
    </motion.div>
  );
}

export function StreamingResponse({
  children,
  status = "streaming",
  copyText,
  onCopy,
  onRetry,
  sources = [],
  sourcesOpen,
  defaultSourcesOpen = false,
  onSourcesOpenChange,
  sourceIdPrefix,
  feedback,
  defaultFeedback = null,
  onFeedbackChange,
  announce = true,
  showActions = true,
  labels,
  className,
  contentClassName,
  actionsClassName,
}: StreamingResponseProps) {
  const t = useMessages("streamingResponse", streamingResponseMessages, labels);
  const reduce = useReducedMotion() ?? false;
  const baseId = useId();
  const { copied, copy: handleCopy } = useCopy({ text: copyText, onCopy });
  const [internalFeedback, setInternalFeedback] =
    useState<StreamingResponseFeedback>(defaultFeedback);
  const [internalSourcesOpen, setInternalSourcesOpen] =
    useState(defaultSourcesOpen);
  const currentFeedback = feedback ?? internalFeedback;
  const currentSourcesOpen = sourcesOpen ?? internalSourcesOpen;
  const streaming = status === "streaming";
  const complete = status === "complete";
  const canCopy = Boolean(copyText || onCopy);
  const hasSources = sources.length > 0;
  const shouldShowActions =
    showActions && !streaming && (canCopy || onRetry || complete || hasSources);
  const sourcesContentId = `${baseId}-sources`;
  const resolvedSourcePrefix =
    sourceIdPrefix ?? `response-source-${baseId.replace(/:/g, "")}`;

  const setFeedback = (next: Exclude<StreamingResponseFeedback, null>) => {
    const value = currentFeedback === next ? null : next;
    if (feedback === undefined) setInternalFeedback(value);
    onFeedbackChange?.(value);
  };

  const setSourcesOpen = useCallback(
    (next: boolean) => {
      if (sourcesOpen === undefined) setInternalSourcesOpen(next);
      onSourcesOpenChange?.(next);
    },
    [onSourcesOpenChange, sourcesOpen],
  );

  return (
    <div
      data-state={status}
      aria-busy={streaming}
      className={cn("w-full", className)}
    >
      <div
        aria-live={announce ? "polite" : "off"}
        className={cn(
          "text-sm leading-6 text-foreground/90 [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-4 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em] [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_p+p]:mt-3 [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-control [&_pre]:border [&_pre]:border-border [&_pre]:bg-muted/45 [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:my-3 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5",
          contentClassName,
        )}
      >
        {children}
      </div>

      <AnimatePresence initial={false}>
        {shouldShowActions ? (
          <ActionsBar
            reduce={reduce}
            t={t}
            copied={copied}
            handleCopy={handleCopy}
            canCopy={canCopy}
            onRetry={onRetry}
            complete={complete}
            currentFeedback={currentFeedback}
            setFeedback={setFeedback}
            sources={sources}
            currentSourcesOpen={currentSourcesOpen}
            setSourcesOpen={setSourcesOpen}
            sourcesContentId={sourcesContentId}
            resolvedSourcePrefix={resolvedSourcePrefix}
            actionsClassName={actionsClassName}
          />
        ) : null}
      </AnimatePresence>
    </div>
  );
}
