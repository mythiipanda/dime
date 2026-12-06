"use client";

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { PreviewRailItem } from "@/components/motion/preview-rail";
import type { messageScrollerMessages } from "@/components/motion/agents/message-scroller";

type Translate = (
  key: keyof typeof messageScrollerMessages & string,
  values?: Record<string, string | number>,
) => string;

export function getMessageText(message: HTMLElement) {
  const surface =
    message.querySelector<HTMLElement>('[data-slot="message-bubble-content"]') ??
    message.querySelector<HTMLElement>('[data-slot="message-content"]') ??
    message;
  return (surface.textContent ?? "").replace(/\s+/g, " ").trim();
}

const PREVIEW_TITLE_LENGTH = 56;
const PREVIEW_DESCRIPTION_LENGTH = 88;

function truncateMessageText(text: string, limit: number) {
  if (text.length <= limit) return text;
  const excerpt = text.slice(0, limit);
  const boundary = excerpt.lastIndexOf(" ");
  return `${excerpt.slice(0, boundary > limit * 0.65 ? boundary : limit).trim()}…`;
}

function getMessagePreview(
  message: HTMLElement,
  emptyLabel: string,
  assistantResponse?: HTMLElement,
) {
  const text = getMessageText(message);
  if (!text) {
    return { label: emptyLabel, description: undefined };
  }

  if (text.length <= PREVIEW_TITLE_LENGTH) {
    const responseText = assistantResponse
      ? getMessageText(assistantResponse)
      : "";
    return {
      label: text,
      description: responseText
        ? truncateMessageText(responseText, PREVIEW_DESCRIPTION_LENGTH)
        : undefined,
    };
  }

  const titleExcerpt = text.slice(0, PREVIEW_TITLE_LENGTH);
  const titleBoundary = titleExcerpt.lastIndexOf(" ");
  const titleEnd =
    titleBoundary > PREVIEW_TITLE_LENGTH * 0.65
      ? titleBoundary
      : PREVIEW_TITLE_LENGTH;
  const label = `${text.slice(0, titleEnd).trim()}…`;
  const responseText = assistantResponse
    ? getMessageText(assistantResponse)
    : text.slice(titleEnd).trim();
  return {
    label,
    description: responseText
      ? truncateMessageText(responseText, PREVIEW_DESCRIPTION_LENGTH)
      : undefined,
  };
}

function nearestRailTarget(
  targets: [string, HTMLElement][],
  viewportCenter: number,
) {
  let nearestId = targets[0]?.[0] ?? "";
  let nearestDistance = Number.POSITIVE_INFINITY;

  for (const [id, element] of targets) {
    const rect = element.getBoundingClientRect();
    const messageCenter = rect.top + rect.height / 2;
    const distance = Math.abs(messageCenter - viewportCenter);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestId = id;
    }
  }
  return nearestId;
}

function computeRailItems(
  messages: HTMLElement[],
  railIdRef: RefObject<WeakMap<HTMLElement, string>>,
  railIdCounterRef: RefObject<number>,
  tRef: RefObject<Translate>,
) {
  const targets = new Map<string, HTMLElement>();
  const nextItems = messages.map((message, index) => {
    let id = railIdRef.current.get(message);
    if (!id) {
      railIdCounterRef.current += 1;
      id = `message-rail-${railIdCounterRef.current}`;
      railIdRef.current.set(message, id);
    }
    targets.set(id, message);
    const sender = message.dataset.from ?? "conversation";
    const assistantResponse =
      sender === "user"
        ? messages
            .slice(index + 1)
            .find((candidate) => candidate.dataset.from === "assistant")
        : undefined;
    const preview = getMessagePreview(
      message,
      tRef.current("preview"),
      assistantResponse,
    );

    return {
      id,
      label: preview.label,
      description: preview.description,
      ariaLabel: tRef.current(
        sender === "user"
          ? "goToUser"
          : sender === "assistant"
            ? "goToAssistant"
            : "goToMessage",
        { index: index + 1, total: messages.length },
      ),
    };
  });
  return { targets, nextItems };
}

function railItemsEqual(current: PreviewRailItem[], nextItems: PreviewRailItem[]) {
  return (
    current.length === nextItems.length &&
    current.every(
      (item, index) =>
        item.id === nextItems[index]?.id &&
        item.label === nextItems[index]?.label &&
        item.description === nextItems[index]?.description &&
        item.ariaLabel === nextItems[index]?.ariaLabel,
    )
  );
}

export interface RailSyncParams {
  navigation?: "rail";
  followThreshold: number;
  t: Translate;
  tRef: RefObject<Translate>;
  contentRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLElement | null>;
}

export function useRailSync({
  navigation,
  followThreshold,
  t,
  tRef,
  contentRef,
  viewportRef,
}: RailSyncParams) {
  const railFrameRef = useRef<number | undefined>(undefined);
  const railIdRef = useRef(new WeakMap<HTMLElement, string>());
  const railIdCounterRef = useRef(0);
  const railTargetsRef = useRef(new Map<string, HTMLElement>());
  const [railItems, setRailItems] = useState<PreviewRailItem[]>([]);
  const [activeRailId, setActiveRailId] = useState("");
  const [railOverflowing, setRailOverflowing] = useState(false);

  const updateActiveRailItem = useCallback(() => {
    if (navigation !== "rail") return;
    const viewport = viewportRef.current;
    const targets = [...railTargetsRef.current.entries()];
    if (!viewport || targets.length === 0) return;

    const viewportRect = viewport.getBoundingClientRect();
    if (viewport.scrollTop <= followThreshold) {
      const firstId = targets[0]?.[0] ?? "";
      setActiveRailId((current) => (current === firstId ? current : firstId));
      return;
    }

    const distanceFromEnd =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    if (distanceFromEnd <= followThreshold) {
      const lastId = targets.at(-1)?.[0] ?? "";
      setActiveRailId((current) => (current === lastId ? current : lastId));
      return;
    }

    const viewportCenter = viewportRect.top + viewportRect.height / 2;
    const nearestId = nearestRailTarget(targets, viewportCenter);

    setActiveRailId((current) =>
      current === nearestId ? current : nearestId,
    );
  }, [followThreshold, navigation, viewportRef]);

  const syncRailItems = useCallback(() => {
    if (navigation !== "rail") return;
    const content = contentRef.current;
    const viewport = viewportRef.current;
    if (!content || !viewport) return;

    const messages = Array.from(
      content.querySelectorAll<HTMLElement>('[data-slot="message"]'),
    );
    const { targets, nextItems } = computeRailItems(
      messages,
      railIdRef,
      railIdCounterRef,
      tRef,
    );

    railTargetsRef.current = targets;
    setRailItems((current) =>
      railItemsEqual(current, nextItems) ? current : nextItems,
    );
    setRailOverflowing(
      viewport.scrollHeight > viewport.clientHeight + 1 && messages.length > 1,
    );
  }, [navigation, contentRef, viewportRef, tRef]);

  const scheduleRailSync = useCallback(() => {
    if (navigation !== "rail") return;
    if (railFrameRef.current) cancelAnimationFrame(railFrameRef.current);
    railFrameRef.current = requestAnimationFrame(() => {
      syncRailItems();
      updateActiveRailItem();
    });
  }, [navigation, syncRailItems, updateActiveRailItem]);

  useLayoutEffect(() => {
    tRef.current = t;
    scheduleRailSync();
  }, [t, scheduleRailSync, tRef]);

  useEffect(() => {
    if (navigation !== "rail") {
      railTargetsRef.current.clear();
      setRailItems([]);
      setRailOverflowing(false);
      return;
    }

    const content = contentRef.current;
    const viewport = viewportRef.current;
    if (!content || !viewport) return;

    scheduleRailSync();
    const mutationObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(scheduleRailSync);
    mutationObserver?.observe(content, {
      childList: true,
      characterData: true,
      subtree: true,
    });

    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(scheduleRailSync);
    resizeObserver?.observe(content);
    resizeObserver?.observe(viewport);

    return () => {
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
    };
  }, [navigation, scheduleRailSync, contentRef, viewportRef]);

  useEffect(
    () => () => {
      if (railFrameRef.current) cancelAnimationFrame(railFrameRef.current);
    },
    [],
  );

  return {
    railItems,
    activeRailId,
    setActiveRailId,
    railOverflowing,
    railTargetsRef,
    updateActiveRailItem,
    scheduleRailSync,
  };
}

export interface FollowScrollParams {
  followOutput: boolean;
  followThreshold: number;
  smooth: boolean;
  reduce: boolean;
  onFollowChange?: (following: boolean) => void;
  viewportRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  updateActiveRailItem: () => void;
  scheduleRailSync: () => void;
}

export function useFollowScroll({
  followOutput,
  followThreshold,
  smooth,
  reduce,
  onFollowChange,
  viewportRef,
  contentRef,
  updateActiveRailItem,
  scheduleRailSync,
}: FollowScrollParams) {
  const followingRef = useRef(followOutput);
  const programmaticScrollRef = useRef(false);
  const scrollTimerRef = useRef<number | undefined>(undefined);
  const frameRef = useRef<number | undefined>(undefined);
  const [atLiveEdge, setAtLiveEdge] = useState(true);

  const setFollowing = useCallback(
    (next: boolean) => {
      if (followingRef.current === next) return;
      followingRef.current = next;
      setAtLiveEdge(next);
      onFollowChange?.(next);
    },
    [onFollowChange],
  );

  const releaseAfterScroll = useCallback(
    (viewport: HTMLElement, behavior: ScrollBehavior) => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      const release = () => {
        programmaticScrollRef.current = false;
        viewport.removeEventListener("scrollend", release);
        if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      };
      if (behavior !== "smooth") {
        scrollTimerRef.current = window.setTimeout(release, 0);
        return;
      }
      const hasScrollEnd = "onscrollend" in window;
      if (hasScrollEnd) viewport.addEventListener("scrollend", release);
      scrollTimerRef.current = window.setTimeout(release, hasScrollEnd ? 1200 : 320);
    },
    [],
  );

  const scrollToEnd = useCallback(
    (behavior: ScrollBehavior) => {
      const viewport = viewportRef.current;
      if (!viewport) return;

      programmaticScrollRef.current = true;
      if (typeof viewport.scrollTo === "function") {
        viewport.scrollTo({ top: viewport.scrollHeight, behavior });
      } else {
        viewport.scrollTop = viewport.scrollHeight;
      }
      releaseAfterScroll(viewport, behavior);
    },
    [releaseAfterScroll, viewportRef],
  );

  const handleScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport || programmaticScrollRef.current) return;

    const distance =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    setFollowing(distance <= followThreshold);
    updateActiveRailItem();
  }, [followThreshold, setFollowing, updateActiveRailItem, viewportRef]);

  const leaveLiveEdge = useCallback(() => {
    programmaticScrollRef.current = false;
  }, []);

  useLayoutEffect(() => {
    followingRef.current = followOutput;
    if (!followOutput) return;

    frameRef.current = requestAnimationFrame(() => scrollToEnd("auto"));
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [followOutput, scrollToEnd]);

  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      scheduleRailSync();
      if (!followOutput || !followingRef.current) return;
      scrollToEnd(reduce || !smooth ? "auto" : "smooth");
    });
    observer.observe(content);

    return () => observer.disconnect();
  }, [followOutput, reduce, scheduleRailSync, scrollToEnd, smooth, contentRef]);

  useEffect(
    () => () => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const beginProgrammaticScroll = useCallback(() => {
    programmaticScrollRef.current = true;
  }, []);

  return {
    atLiveEdge,
    setFollowing,
    scrollToEnd,
    handleScroll,
    leaveLiveEdge,
    releaseAfterScroll,
    beginProgrammaticScroll,
  };
}

export interface RailScrollParams {
  railItems: PreviewRailItem[];
  reduce: boolean;
  smooth: boolean;
  viewportRef: RefObject<HTMLElement | null>;
  railTargetsRef: RefObject<Map<string, HTMLElement>>;
  setActiveRailId: (id: string) => void;
  setFollowing: (next: boolean) => void;
  scrollToEnd: (behavior: ScrollBehavior) => void;
  releaseAfterScroll: (viewport: HTMLElement, behavior: ScrollBehavior) => void;
  beginProgrammaticScroll: () => void;
}

export function useRailScroll({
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
}: RailScrollParams) {
  return useCallback(
    (item: PreviewRailItem) => {
      const viewport = viewportRef.current;
      const target = railTargetsRef.current.get(item.id);
      if (!viewport || !target) return;

      const lastItem = railItems.at(-1)?.id === item.id;
      setActiveRailId(item.id);
      if (lastItem) {
        setFollowing(true);
        scrollToEnd(reduce || !smooth ? "auto" : "smooth");
        return;
      }

      setFollowing(false);
      beginProgrammaticScroll();
      const viewportRect = viewport.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const top =
        viewport.scrollTop +
        targetRect.top -
        viewportRect.top -
        (viewport.clientHeight - targetRect.height) / 2;
      const behavior = reduce || !smooth ? "auto" : "smooth";

      if (typeof viewport.scrollTo === "function") {
        viewport.scrollTo({ top, behavior });
      } else {
        viewport.scrollTop = top;
      }
      releaseAfterScroll(viewport, behavior);
    },
    [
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
    ],
  );
}
