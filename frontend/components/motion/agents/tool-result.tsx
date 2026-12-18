"use client";

import {
  ProhibitIcon,
  BracketsCurlyIcon,
  CheckIcon,
  CaretDownIcon,
  CheckCircleIcon,
  XCircleIcon,
  CopyIcon,
  SpinnerGapIcon,
  ArrowCounterClockwiseIcon,
  TerminalWindowIcon,
  WrenchIcon,
} from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useId, useLayoutEffect, useRef } from "react";
import {
  AgentCode,
  type AgentCodeLanguage,
} from "@/components/motion/agents/agent-code";
import { AgentDisclosure } from "@/components/motion/agents/agent-disclosure";
import { IconSwap } from "@/components/motion/agents/icon-swap";
import { ActionSwapRollText } from "@/components/motion/action-swap-roll";
import { Tooltip } from "@/components/motion/tooltip";
import { SPRING_PRESS, SPRING_SWAP } from "@/lib/ease";
import { useCopy } from "../vendor-lib/hooks/use-copy";
import { useStatusOpen } from "../vendor-lib/hooks/use-status-open";
import { useMessages } from "../i18n";
import { cn } from "@/lib/utils";

export type ToolResultStatus = "running" | "success" | "error" | "cancelled";
export type ToolResultKind = "terminal" | "request" | "custom";

export const toolResultMessages = {
  running: "Running",
  success: "Completed",
  error: "Failed",
  cancelled: "Cancelled",
  copy: "Copy result",
  copied: "Copied",
  retry: "Run again",
};

export type ToolResultMessages = typeof toolResultMessages;

export interface ToolResultProps {

  tool: ReactNode;

  title: ReactNode;
  children: ReactNode;

  status?: ToolResultStatus;

  kind?: ToolResultKind;

  meta?: ReactNode;

  icon?: ReactNode;

  open?: boolean;

  defaultOpen?: boolean;

  onOpenChange?: (open: boolean) => void;

  collapseOnComplete?: boolean;

  maxHeight?: number;

  copyText?: string;

  onCopy?: () => void | Promise<void>;

  onRetry?: () => void;

  labels?: Partial<ToolResultMessages>;

  statusVisible?: boolean;

  wrapTitle?: boolean;

  className?: string;

  contentClassName?: string;
}

export interface ToolResultOutputProps {
  children: string;

  language?: AgentCodeLanguage;

  className?: string;
}

function getSwapKey(value: ReactNode, fallback: string) {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : fallback;
}

function getStatusClass(status: ToolResultStatus) {
  if (status === "running") {
    return "text-accent-ink";
  }
  if (status === "success") {
    return "text-green";
  }
  if (status === "error") {
    return "text-red";
  }
  return "text-muted-foreground";
}

function KindIcon({ kind }: { kind: ToolResultKind }) {
  if (kind === "terminal") return <TerminalWindowIcon className="size-4" />;
  if (kind === "request") return <BracketsCurlyIcon className="size-4" />;
  return <WrenchIcon className="size-4" />;
}

function StatusIcon({
  status,
  reduce,
}: {
  status: ToolResultStatus;
  reduce: boolean;
}) {
  if (status === "running") {
    return <SpinnerGapIcon className={cn("size-3.5", !reduce && "animate-spin")} />;
  }
  if (status === "success") return <CheckCircleIcon className="size-3.5" />;
  if (status === "error") return <XCircleIcon className="size-3.5" />;
  return <ProhibitIcon className="size-3.5" />;
}

function ToolResultAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const reduce = useReducedMotion() ?? false;

  return (
    <Tooltip content={label} side="top">
      <motion.button
        type="button"
        aria-label={label}
        onClick={onClick}
        whileTap={reduce ? undefined : { scale: 0.95 }}
        transition={SPRING_PRESS}

        className="grid size-7 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {children}
      </motion.button>
    </Tooltip>
  );
}

export function ToolResultOutput({
  children,
  language = "bash",
  className,
}: ToolResultOutputProps) {
  return (
    <AgentCode
      code={children}
      language={language}
      className={cn(
        "whitespace-pre-wrap break-words text-foreground/80",
        className,
      )}
    />
  );
}


interface ToolResultTriggerProps {
  wrapTitle?: boolean;
  triggerId: string;
  contentId: string;
  currentOpen: boolean;
  setOpen: (next: boolean) => void;
  icon?: ReactNode;
  kind: ToolResultKind;
  titleKey: string;
  title: ReactNode;
  meta?: ReactNode;
  metaKey: string;
  toolKey: string;
  tool: ReactNode;
  status: ToolResultStatus;
  statusLabel: string;
  statusVisible: boolean;
  reduce: boolean;
}

function ToolResultTrigger({
  triggerId,
  contentId,
  currentOpen,
  setOpen,
  icon,
  kind,
  titleKey,
  title,
  meta,
  metaKey,
  toolKey,
  tool,
  status,
  statusLabel,
  statusVisible,
  reduce,

  wrapTitle,}: ToolResultTriggerProps) {
  return (
    <button
      id={triggerId}
      type="button"
      aria-expanded={currentOpen}
      aria-controls={contentId}
      onClick={() => setOpen(!currentOpen)}
      className="group flex min-h-9 w-full items-center gap-2 rounded-full py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <span
        aria-hidden="true"
        className="grid size-4 shrink-0 place-items-center text-muted-foreground"
      >
        {icon ?? <KindIcon kind={kind} />}
      </span>
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        {wrapTitle ? (
          <span className="min-w-0 flex-1 whitespace-normal font-medium text-foreground/90">{title}</span>
        ) : (
          <span className="min-w-0 truncate font-medium text-foreground/90">
            <ActionSwapRollText value={titleKey}>
              {title}
            </ActionSwapRollText>
          </span>
        )}
        {meta ? (
          <span className="shrink-0 text-xs text-ink-3">
            <ActionSwapRollText value={metaKey}>
              {meta}
            </ActionSwapRollText>
          </span>
        ) : null}
        <span className="min-w-0 truncate font-mono text-meta text-ink-3">
          <ActionSwapRollText value={toolKey}>
            {tool}
          </ActionSwapRollText>
        </span>
      </span>
      {statusVisible ? (
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 text-meta font-medium",
            getStatusClass(status),
          )}
        >
          <IconSwap id={status}>
            <StatusIcon status={status} reduce={reduce} />
          </IconSwap>
          <ActionSwapRollText value={status}>{statusLabel}</ActionSwapRollText>
        </span>
      ) : null}
      <motion.span
        aria-hidden="true"
        animate={{ rotate: currentOpen ? 180 : 0 }}
        transition={reduce ? { duration: 0 } : SPRING_SWAP}
        className="shrink-0 text-ink-3 transition-colors group-hover:text-muted-foreground"
      >
        <CaretDownIcon className="size-3.5" />
      </motion.span>
    </button>
  );
}

interface ToolResultContentProps {
  contentId: string;
  triggerId: string;
  currentOpen: boolean;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  maxHeight: number;
  contentClassName?: string;
  children: ReactNode;
  canCopy: boolean;
  onRetry?: () => void;
  copied: boolean;
  handleCopy: () => void;
  t: (key: keyof ToolResultMessages & string, values?: Record<string, string | number>) => string;
}

function ToolResultCopyAction({
  t,
  copied,
  handleCopy,
}: Pick<ToolResultContentProps, "t" | "copied" | "handleCopy">) {
  return (
    <ToolResultAction
      label={copied ? t("copied") : t("copy")}
      onClick={handleCopy}
    >
      <IconSwap id={copied ? "copied" : "copy"}>
        {copied ? (
          <CheckIcon className="size-3.5" />
        ) : (
          <CopyIcon className="size-3.5" />
        )}
      </IconSwap>
    </ToolResultAction>
  );
}

function ToolResultContent({
  contentId,
  triggerId,
  currentOpen,
  viewportRef,
  maxHeight,
  contentClassName,
  children,
  canCopy,
  onRetry,
  copied,
  handleCopy,
  t,
}: ToolResultContentProps) {
  return (
    <AgentDisclosure
      id={contentId}
      role="region"
      aria-labelledby={triggerId}
      open={currentOpen}
    >
      <div className="pl-6 pt-1.5">
        <div className="overflow-hidden rounded-2xl bg-muted/80">
        <div
          ref={viewportRef}
          role="log"
          aria-live="polite"
          tabIndex={0}
          className="scrollbar-hide overflow-y-auto"
          style={{ maxHeight }}
        >
          <div className={cn("p-3", contentClassName)}>{children}</div>
        </div>

          {canCopy || onRetry ? (
            <div className="flex items-center gap-0.5 px-2 pb-1.5">
            {canCopy ? (
              <ToolResultCopyAction t={t} copied={copied} handleCopy={handleCopy} />
            ) : null}
            {onRetry ? (
              <ToolResultAction label={t("retry")} onClick={onRetry}>
                <ArrowCounterClockwiseIcon className="size-3.5" />
              </ToolResultAction>
            ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </AgentDisclosure>
  );
}

export function ToolResult({
  tool,
  title,
  children,
  status = "running",
  kind = "custom",
  meta,
  icon,
  open,
  defaultOpen = true,
  onOpenChange,
  collapseOnComplete = true,
  maxHeight = 220,
  copyText,
  onCopy,
  onRetry,
  labels,
  statusVisible = true,
  wrapTitle = false,
  className,
  contentClassName,
}: ToolResultProps) {
  const t = useMessages("toolResult", toolResultMessages, labels);
  const reduce = useReducedMotion() ?? false;
  const baseId = useId();
  const triggerId = `${baseId}-trigger`;
  const contentId = `${baseId}-content`;
  const viewportRef = useRef<HTMLDivElement>(null);
  const { copied, copy: handleCopy } = useCopy({ text: copyText, onCopy });

  const [currentOpen, setOpen] = useStatusOpen({
    status,
    open,
    defaultOpen,
    onOpenChange,
    decide: (previous, next) => {
      if (previous !== "running" && next === "running") return true;
      if (previous === "running" && next !== "running" && collapseOnComplete) return false;
      return undefined;
    },
  });
  const running = status === "running";
  const canCopy = Boolean(copyText || onCopy);
  const titleKey = getSwapKey(title, status);
  const metaKey = getSwapKey(meta, `${status}-meta`);
  const toolKey = getSwapKey(tool, `${status}-tool`);
  const statusLabel = t(status);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !currentOpen || !running) return;

    const scrollToEnd = () => {
      if (typeof viewport.scrollTo === "function") {
        viewport.scrollTo({
          top: viewport.scrollHeight,
          behavior: reduce ? "auto" : "smooth",
        });
      } else {
        viewport.scrollTop = viewport.scrollHeight;
      }
    };
    if (typeof requestAnimationFrame !== "function") {
      scrollToEnd();
      return;
    }
    const frame = requestAnimationFrame(scrollToEnd);
    return () => cancelAnimationFrame(frame);
  });

  return (
    <div
      data-state={status}
      aria-busy={running}
      className={cn("w-full text-sm", className)}
    >
      <ToolResultTrigger
        triggerId={triggerId}
        contentId={contentId}
        currentOpen={currentOpen}
        setOpen={setOpen}
        icon={icon}
        kind={kind}
        titleKey={titleKey}
        title={title}
        meta={meta}
        metaKey={metaKey}
        toolKey={toolKey}
        tool={tool}
        status={status}
        statusLabel={statusLabel}
        statusVisible={statusVisible}
        wrapTitle={wrapTitle}
        reduce={reduce}
      />

      <ToolResultContent
        contentId={contentId}
        triggerId={triggerId}
        currentOpen={currentOpen}
        viewportRef={viewportRef}
        maxHeight={maxHeight}
        contentClassName={contentClassName}
        canCopy={canCopy}
        onRetry={onRetry}
        copied={copied}
        handleCopy={handleCopy}
        t={t}
      >
        {children}
      </ToolResultContent>
    </div>
  );
}
