"use client";

import { ArrowDownIcon } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  type ComponentPropsWithRef,
  type Ref,
  useCallback,
  useRef,
} from "react";
import {
  PreviewRail,
  type PreviewRailItem,
} from "@/components/motion/preview-rail";
import {
  useFollowScroll,
  useRailScroll,
  useRailSync,
} from "@/components/motion/agents/use-message-scroller";
import { Tooltip } from "@/components/motion/tooltip";
import { EASE_OUT } from "@/lib/ease";
import { useMessages } from "../i18n";
import { cn } from "@/lib/utils";

const JUMP_IN = { duration: 0.2, ease: EASE_OUT } as const;
const JUMP_OUT = { duration: 0.14, ease: EASE_OUT } as const;

export const messageScrollerMessages = {
  label: "Conversation",
  jumpToLatest: "Jump to latest",
  navigationLabel: "Message navigation",
  preview: "Message",
  goToUser: "Go to user message {index} of {total}",
  goToAssistant: "Go to assistant message {index} of {total}",
  goToMessage: "Go to conversation message {index} of {total}",
};

export type MessageScrollerMessages = typeof messageScrollerMessages;

export interface MessageScrollerProps extends ComponentPropsWithRef<"div"> {

  followOutput?: boolean;

  followThreshold?: number;

  smooth?: boolean;

  onFollowChange?: (following: boolean) => void;

  label?: string;

  busy?: boolean;

  navigation?: "rail";

  jumpButton?: boolean;

  navigationLabel?: string;

  viewportClassName?: string;

  contentClassName?: string;

  railClassName?: string;

  viewportRef?: Ref<HTMLElement>;

  viewportProps?: Omit<
    ComponentPropsWithRef<"section">,
    "children" | "className" | "ref"
  >;

  contentProps?: Omit<
    ComponentPropsWithRef<"div">,
    "children" | "className" | "ref"
  >;

  labels?: Partial<MessageScrollerMessages>;
}


interface ScrollerViewportProps {
  setViewportRef: (node: HTMLElement | null) => void;
  label?: string;
  restViewportProps: Omit<ComponentPropsWithRef<"section">, "children" | "className" | "ref">;
  handleScroll: () => void;
  leaveLiveEdge: () => void;
  onViewportScroll?: React.UIEventHandler<HTMLElement>;
  onViewportWheel?: React.WheelEventHandler<HTMLElement>;
  onViewportTouchStart?: React.TouchEventHandler<HTMLElement>;
  onViewportKeyDown?: React.KeyboardEventHandler<HTMLElement>;
  navigation?: "rail";
  railOverflowing: boolean;
  viewportClassName?: string;
  contentRef: React.RefObject<HTMLDivElement | null>;
  busy?: boolean;
  contentClassName?: string;
  contentProps?: Omit<ComponentPropsWithRef<"div">, "children" | "className" | "ref">;
  children?: React.ReactNode;
  labelFallback: string;
}

function ScrollerViewport({
  setViewportRef,
  label,
  labelFallback,
  restViewportProps,
  handleScroll,
  leaveLiveEdge,
  onViewportScroll,
  onViewportWheel,
  onViewportTouchStart,
  onViewportKeyDown,
  navigation,
  railOverflowing,
  viewportClassName,
  contentRef,
  busy,
  contentClassName,
  contentProps,
  children,
}: ScrollerViewportProps) {
  return (
    <section
      ref={setViewportRef}
      aria-label={label ?? labelFallback}
      {...restViewportProps}
      onScroll={(event) => {
        handleScroll();
        onViewportScroll?.(event);
      }}
      onWheel={(event) => {
        leaveLiveEdge();
        onViewportWheel?.(event);
      }}
      onTouchStart={(event) => {
        leaveLiveEdge();
        onViewportTouchStart?.(event);
      }}
      onKeyDown={(event) => {
        if (["ArrowUp", "PageUp", "Home"].includes(event.key)) {
          leaveLiveEdge();
        }
        onViewportKeyDown?.(event);
      }}
      className={cn(
        "h-full overflow-y-auto overscroll-contain outline-none [overflow-anchor:none] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        navigation === "rail"
          ? "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          : "[scrollbar-gutter:stable]",
        viewportClassName,
        navigation === "rail" && railOverflowing && "pr-10",
      )}
    >
      <div
        ref={contentRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-busy={busy}
        className={contentClassName}
        {...contentProps}
      >
        {children}
      </div>
    </section>
  );
}

function JumpToLatestButton({
  reduce,
  jumpToLatest,
  label,
}: {
  reduce: boolean;
  jumpToLatest: () => void;
  label: string;
}) {
  return (
    <motion.div
      key="jump"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: JUMP_IN }}
      exit={reduce ? { opacity: 0, transition: JUMP_OUT } : { opacity: 0, y: 8, scale: 0.95, transition: JUMP_OUT }}
      className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center"
    >
      <Tooltip content={label} side="top">
        <button
          type="button"
          onClick={jumpToLatest}
          aria-label={label}

          className="pointer-events-auto inline-flex size-8 items-center justify-center rounded-full border border-(--color-border-strong) bg-card text-muted-foreground shadow-overlay outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
        >
          <ArrowDownIcon aria-hidden="true" className="size-4" />
        </button>
      </Tooltip>
    </motion.div>
  );
}




function splitViewportHandlers(
  viewportProps?: Omit<ComponentPropsWithRef<"section">, "children" | "className" | "ref">,
) {
  const {
    onScroll: onViewportScroll,
    onWheel: onViewportWheel,
    onTouchStart: onViewportTouchStart,
    onKeyDown: onViewportKeyDown,
    ...restViewportProps
  } = viewportProps ?? {};
  return {
    onViewportScroll,
    onViewportWheel,
    onViewportTouchStart,
    onViewportKeyDown,
    restViewportProps,
  };
}

function renderScrollerViewport(props: ScrollerViewportProps) {
  return <ScrollerViewport {...props} />;
}

interface RailShellProps {
  railItems: PreviewRailItem[];
  railOverflowing: boolean;
  navigationLabel?: string;
  navigationLabelFallback: string;
  activeRailId: string;
  scrollToRailItem: (item: PreviewRailItem) => void;
  railClassName?: string;
  viewport: React.ReactNode;
}

function RailShell({
  railItems,
  railOverflowing,
  navigationLabel,
  navigationLabelFallback,
  activeRailId,
  scrollToRailItem,
  railClassName,
  viewport,
}: RailShellProps) {
  return (
    <PreviewRail
      items={railOverflowing ? railItems : []}
      label={navigationLabel ?? navigationLabelFallback}
      activeId={activeRailId}
      onItemSelect={scrollToRailItem}
      previewSide="before"
      highlightActive
      itemSize={14}
      className="h-full min-h-0 overflow-hidden"
      previewContainerClassName="right-8 left-3"
      previewClassName="mr-1 w-64 max-w-full [&_[data-slot=preview-rail-card]]:h-20 [&_[data-slot=preview-rail-card]]:overflow-hidden [&_[data-slot=preview-rail-card]]:p-3 [&_[data-slot=preview-rail-title]]:line-clamp-1 [&_[data-slot=preview-rail-title]]:text-xs [&_[data-slot=preview-rail-title]]:leading-4 [&_[data-slot=preview-rail-description]]:line-clamp-2 [&_[data-slot=preview-rail-description]]:text-xs [&_[data-slot=preview-rail-description]]:leading-4"
      railClassName={cn(
        "absolute inset-y-3 right-1 w-7 content-center py-1 [&_[data-slot=preview-rail-item]]:w-7 [&_[data-slot=preview-rail-item]]:justify-end [&_[data-slot=preview-rail-tick]]:h-px [&_[data-slot=preview-rail-tick]]:w-4 [&_[data-slot=preview-rail-tick]]:origin-right",
        railOverflowing
          ? "pointer-events-auto opacity-100"
          : "pointer-events-none opacity-0",
        railClassName,
      )}
    >
      {viewport}
    </PreviewRail>
  );
}

export function MessageScroller({
  followOutput = true,
  followThreshold = 56,
  smooth = true,
  onFollowChange,
  label,
  busy,
  navigation,
  jumpButton = true,
  navigationLabel,
  viewportClassName,
  contentClassName,
  railClassName,
  viewportRef: externalViewportRef,
  viewportProps,
  contentProps,
  className,
  children,
  labels,
  ...props
}: MessageScrollerProps) {
  const reduce = useReducedMotion() ?? false;
  const t = useMessages("messageScroller", messageScrollerMessages, labels);

  const tRef = useRef(t);
  const viewportRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const {
    railItems,
    activeRailId,
    setActiveRailId,
    railOverflowing,
    railTargetsRef,
    scheduleRailSync,
    updateActiveRailItem,
  } = useRailSync({ navigation, followThreshold, t, tRef, contentRef, viewportRef });
  const {
    atLiveEdge,
    setFollowing,
    scrollToEnd,
    handleScroll,
    leaveLiveEdge,
    releaseAfterScroll,
    beginProgrammaticScroll,
  } = useFollowScroll({
    followOutput,
    followThreshold,
    smooth,
    reduce,
    onFollowChange,
    viewportRef,
    contentRef,
    updateActiveRailItem,
    scheduleRailSync,
  });

  const {
    onViewportScroll,
    onViewportWheel,
    onViewportTouchStart,
    onViewportKeyDown,
    restViewportProps,
  } = splitViewportHandlers(viewportProps);

  const setViewportRef = useCallback(
    (node: HTMLElement | null) => {
      viewportRef.current = node;
      if (typeof externalViewportRef === "function") {
        externalViewportRef(node);
      } else if (externalViewportRef) {
        externalViewportRef.current = node;
      }
    },
    [externalViewportRef],
  );

  const scrollToRailItem = useRailScroll({
    railItems,
    reduce,
    smooth,
    viewportRef,
    railTargetsRef,
    setActiveRailId,
    setFollowing,
    scrollToEnd,
    releaseAfterScroll,
    beginProgrammaticScroll,
  });

  const viewport = renderScrollerViewport({
    setViewportRef,
    label,
    labelFallback: t("label"),
    restViewportProps,
    handleScroll,
    leaveLiveEdge,
    onViewportScroll,
    onViewportWheel,
    onViewportTouchStart,
    onViewportKeyDown,
    navigation,
    railOverflowing,
    viewportClassName,
    contentRef,
    busy,
    contentClassName,
    contentProps,
    children,
  });

  const jumpToLatest = () => {
    setFollowing(true);
    scrollToEnd(reduce || !smooth ? "auto" : "smooth");
  };
  const showJump = jumpButton && followOutput && !atLiveEdge;

  return (
    <div
      data-slot="message-scroller"
      className={cn("relative min-h-0", className)}
      {...props}
    >
      {navigation === "rail" ? (
        <RailShell
          railItems={railItems}
          railOverflowing={railOverflowing}
          navigationLabel={navigationLabel}
          navigationLabelFallback={t("navigationLabel")}
          activeRailId={activeRailId}
          scrollToRailItem={scrollToRailItem}
          railClassName={railClassName}
          viewport={viewport}
        />
      ) : (
        viewport
      )}
      <AnimatePresence>
        {showJump ? (
          <JumpToLatestButton
            reduce={reduce}
            jumpToLatest={jumpToLatest}
            label={t("jumpToLatest")}
          />
        ) : null}
      </AnimatePresence>
    </div>
  );
}
