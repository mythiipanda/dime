"use client";

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type DismissReason, useDismiss } from "../vendor-lib/hooks/use-dismiss";
import { useHoverGesture } from "../vendor-lib/hooks/use-hover-gesture";
import { useTapGesture } from "../vendor-lib/hooks/use-tap-gesture";
import { focusFromKeyboard, graceArea, inBox, inPolygon, watchModality } from "./grace";
import type { TooltipAnchor, TooltipPoint } from "./use-position";

export interface OpenMachineLatest {
  open: boolean;
  delay: number;
  closeDelay: number;
  disabled: boolean;
  empty: boolean;
  onOpenChange?: (open: boolean) => void;
  controlled: boolean;
}

let lastClosedAt = 0;
let current: { close: () => void } | null = null;

export function resetTooltipSession() {
  lastClosedAt = 0;
  current = null;
}

export function closeCurrentTooltip(self: { close: () => void }) {
  if (current && current !== self) current.close();
  current = self;
}

export function clearCurrentTooltip(self: { close: () => void }) {
  if (current === self) current = null;
}

export function markTooltipClosed() {
  lastClosedAt = Date.now();
}

export function tooltipSessionWarm(skipDelay: number, self: { close: () => void }) {
  return (current !== null && current !== self) || Date.now() - lastClosedAt < skipDelay;
}

export interface OpenMachineParams {
  controlledOpen?: boolean;
  defaultOpen: boolean;
  onOpenChange?: (open: boolean) => void;
  delay: number;
  closeDelay: number;
  disabled: boolean;
  empty: boolean;
  anchor: TooltipAnchor | null;
}

export function useOpenMachine({
  controlledOpen,
  defaultOpen,
  onOpenChange,
  delay,
  closeDelay,
  disabled,
  empty,
  anchor,
}: OpenMachineParams) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const requestedOpen = controlledOpen ?? uncontrolledOpen;
  const [anchorInert, setAnchorInert] = useState(false);
  const open = requestedOpen && !anchorInert;
  const [instant, setInstant] = useState(false);
  const anchorObject = useRef<TooltipAnchor | null>(null);

  const latest = useRef<OpenMachineLatest>({
    open: requestedOpen,
    delay,
    closeDelay,
    disabled,
    empty,
    onOpenChange,
    controlled: false,
  });
  useLayoutEffect(() => {
    anchorObject.current = anchor;
    latest.current = {
      open: requestedOpen,
      delay,
      closeDelay,
      disabled,
      empty,
      onOpenChange,
      controlled: controlledOpen !== undefined,
    };
  });

  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const grace = useRef<(() => void) | null>(null);
  const self = useRef<{ close: () => void }>({ close: () => {} });

  const clearTimers = useCallback(() => {
    if (openTimer.current) clearTimeout(openTimer.current);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    openTimer.current = null;
    closeTimer.current = null;
  }, []);

  const stopGrace = useCallback(() => {
    grace.current?.();
    grace.current = null;
  }, []);

  const commit = useCallback((next: boolean) => {
    if (latest.current.open === next) return;
    if (!latest.current.controlled) setUncontrolledOpen(next);
    latest.current.onOpenChange?.(next);
  }, []);

  const openNow = useCallback(
    (now = false) => {
      clearTimers();
      stopGrace();
      if (
        latest.current.disabled ||
        latest.current.empty ||
        anchorObject.current?.closest("[inert]")
      ) return;

      closeCurrentTooltip(self.current);
      setInstant(now);
      commit(true);
    },
    [clearTimers, stopGrace, commit],
  );

  const finish = useCallback(
    (now: boolean) => {
      clearTimers();
      stopGrace();
      if (latest.current.open) markTooltipClosed();
      clearCurrentTooltip(self.current);
      if (latest.current.open) setInstant(now);
      commit(false);
    },
    [clearTimers, stopGrace, commit],
  );

  const close = useCallback(() => finish(false), [finish]);
  useLayoutEffect(() => {
    self.current.close = () => finish(true);
  }, [finish]);

  useEffect(
    () => () => {
      clearTimers();
      stopGrace();
      clearCurrentTooltip(self.current);
    },
    [clearTimers, stopGrace],
  );

  return {
    open,
    requestedOpen,
    instant,
    anchorInert,
    setAnchorInert,
    latest,
    anchorObject,
    openTimer,
    closeTimer,
    grace,
    self,
    clearTimers,
    stopGrace,
    commit,
    openNow,
    finish,
    close,
  };
}

export type OpenMachine = ReturnType<typeof useOpenMachine>;

export function useAnchorInert(
  anchor: TooltipAnchor | null,
  requestedOpen: boolean,
  finish: (now: boolean) => void,
  setAnchorInert: (inert: boolean) => void,
) {
  useLayoutEffect(() => {
    if (!requestedOpen || !anchor) {
      setAnchorInert(false);
      return;
    }

    let wasInert: boolean | undefined;
    const check = () => {
      const isInert = Boolean(anchor.closest("[inert]"));
      if (isInert === wasInert) return;
      wasInert = isInert;
      setAnchorInert(isInert);
      if (isInert) finish(true);
    };
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === "childList")) observeAncestors();
      check();
    });
    const observeAncestors = () => {
      observer.disconnect();
      observer.observe(anchor, { attributes: true, attributeFilter: ["inert"] });
      for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
        observer.observe(parent, { attributes: true, attributeFilter: ["inert"], childList: true });
      }

      if (!anchor.isConnected) {
        observer.observe(anchor.ownerDocument, { childList: true, subtree: true });
      }
    };
    observeAncestors();
    check();
    return () => observer.disconnect();
  }, [anchor, requestedOpen, finish, setAnchorInert]);
}

export interface TriggerListenerDeps {
  trigger: TooltipAnchor;
  followCursor: boolean;
  floatingRef: RefObject<HTMLSpanElement | null>;
  hover: ReturnType<typeof useHoverGesture>;
  tap: ReturnType<typeof useTapGesture<boolean>>;
  latest: RefObject<OpenMachineLatest>;
  openTimer: RefObject<ReturnType<typeof setTimeout> | null>;
  closeTimer: RefObject<ReturnType<typeof setTimeout> | null>;
  clearTimers: () => void;
  stopGrace: () => void;
  openNow: (now?: boolean) => void;
  close: () => void;
  finish: (now: boolean) => void;
  requestOpen: () => void;
  requestClose: () => void;
  startGrace: (exit: TooltipPoint, from: Element, to: Element | null) => void;
}

export function attachTriggerListeners({
  trigger,
  followCursor,
  floatingRef,
  hover,
  tap,
  latest,
  openTimer,
  closeTimer,
  clearTimers,
  stopGrace,
  openNow,
  close,
  finish,
  requestOpen,
  requestClose,
  startGrace,
}: TriggerListenerDeps) {
  watchModality();

  let suppressed = false;

  let keyboardFocus = false;

  const onEnter = (event: PointerEvent) => {
    if (!hover.enter(event)) return;
    stopGrace();
    if (closeTimer.current) clearTimeout(closeTimer.current);
    if (!suppressed) requestOpen();
  };
  const onLeave = (event: PointerEvent) => {
    if (!hover.leave(event)) return;
    suppressed = false;
    if (keyboardFocus) return;
    if (openTimer.current) {
      clearTimers();
      return;
    }
    if (latest.current.open && !followCursor) {
      startGrace({ x: event.clientX, y: event.clientY }, trigger, floatingRef.current);
    } else requestClose();
  };
  const onDown = (event: PointerEvent) => {
    tap.start(event, latest.current.open);
    if (event.pointerType === "mouse") {
      suppressed = true;
      close();
    }
  };

  const onClick = () => {
    const gesture = tap.take();
    if (!gesture || gesture.pointerType === "mouse") return;
    if (gesture.state) close();
    else openNow();
  };
  const onKey = () => tap.drop();
  const onFocusIn = () => {
    if (!focusFromKeyboard()) return;
    keyboardFocus = true;
    openNow(true);
  };
  const onFocusOut = (event: FocusEvent) => {
    if (trigger.contains(event.relatedTarget as Node | null)) return;
    const fromKeyboard = keyboardFocus;
    keyboardFocus = false;

    if (trigger.closest("[inert]")) return;
    finish(fromKeyboard);
  };

  const el = trigger as HTMLElement;
  el.addEventListener("pointerenter", onEnter);
  el.addEventListener("pointerleave", onLeave);
  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointercancel", tap.drop);
  el.addEventListener("click", onClick);
  el.addEventListener("keydown", onKey);
  el.addEventListener("focusin", onFocusIn);
  el.addEventListener("focusout", onFocusOut);
  return () => {
    el.removeEventListener("pointerenter", onEnter);
    el.removeEventListener("pointerleave", onLeave);
    el.removeEventListener("pointerdown", onDown);
    el.removeEventListener("pointercancel", tap.drop);
    el.removeEventListener("click", onClick);
    el.removeEventListener("keydown", onKey);
    el.removeEventListener("focusin", onFocusIn);
    el.removeEventListener("focusout", onFocusOut);
  };
}

export interface SensorParams {
  machine: OpenMachine;
  anchorRef?: RefObject<TooltipAnchor | null>;
  trigger: TooltipAnchor | null;
  followCursor: boolean;
  floatingRef: RefObject<HTMLSpanElement | null>;
  skipDelay: number;
  disabled: boolean;
  empty: boolean;
}

export function useTooltipSensors({
  machine,
  anchorRef,
  trigger,
  followCursor,
  floatingRef,
  skipDelay,
  disabled,
  empty,
}: SensorParams) {
  const {
    open,
    latest,
    anchorObject,
    openTimer,
    closeTimer,
    grace,
    self,
    clearTimers,
    stopGrace,
    openNow,
    close,
    finish,
  } = machine;
  const hover = useHoverGesture();
  const tap = useTapGesture<boolean>();

  const requestOpen = useCallback(() => {
    clearTimers();
    if (
      latest.current.open ||
      latest.current.disabled ||
      latest.current.empty ||
      anchorObject.current?.closest("[inert]")
    ) return;

    if (tooltipSessionWarm(skipDelay, self.current)) openNow(true);
    else if (latest.current.delay <= 0) openNow();
    else openTimer.current = setTimeout(() => openNow(), latest.current.delay);
  }, [clearTimers, openNow, skipDelay, latest, anchorObject, openTimer, self]);

  const requestClose = useCallback(() => {
    clearTimers();
    if (latest.current.closeDelay > 0) {
      closeTimer.current = setTimeout(close, latest.current.closeDelay);
    } else close();
  }, [clearTimers, close, latest, closeTimer]);

  const startGrace = useCallback(
    (exit: TooltipPoint, from: Element, to: Element | null) => {
      stopGrace();
      if (!to) return requestClose();
      const target = to.getBoundingClientRect();
      const origin = from.getBoundingClientRect();
      const corridor = graceArea(exit, target);
      const onMove = (event: PointerEvent) => {
        const point = { x: event.clientX, y: event.clientY };
        if (inBox(point, target) || inBox(point, origin)) return;
        if (!inPolygon(point, corridor)) requestClose();
      };
      document.addEventListener("pointermove", onMove);
      grace.current = () => document.removeEventListener("pointermove", onMove);
    },
    [stopGrace, requestClose, grace],
  );

  useEffect(() => {
    if (anchorRef || !trigger) return;
    return attachTriggerListeners({
      trigger,
      followCursor,
      floatingRef,
      hover,
      tap,
      latest,
      openTimer,
      closeTimer,
      clearTimers,
      stopGrace,
      openNow,
      close,
      finish,
      requestOpen,
      requestClose,
      startGrace,
    });
  }, [
    anchorRef,
    trigger,
    followCursor,
    floatingRef,
    hover,
    tap,
    latest,
    openTimer,
    closeTimer,
    clearTimers,
    stopGrace,
    openNow,
    close,
    finish,
    requestOpen,
    requestClose,
    startGrace,
  ]);

  useEffect(() => {
    if (!open || anchorRef || !trigger) return;
    const observer = new MutationObserver(() => {
      if (trigger.matches(":disabled, [aria-disabled='true']")) close();
    });
    observer.observe(trigger, { attributes: true, attributeFilter: ["disabled", "aria-disabled"] });
    window.addEventListener("blur", close);

    return () => {
      observer.disconnect();
      window.removeEventListener("blur", close);
    };
  }, [open, anchorRef, trigger, close]);

  useEffect(() => {
    if (disabled || (empty && !anchorRef)) close();
  }, [disabled, empty, anchorRef, close]);

  const insideTooltip = useCallback(
    (target: Element) => Boolean(floatingRef.current?.contains(target)),
    [floatingRef],
  );

  const dismiss = useCallback(
    (reason: DismissReason) => finish(reason === "escape"),
    [finish],
  );

  useDismiss(open, dismiss, anchorObject, { ignore: insideTooltip, layerRef: floatingRef });

  return { requestOpen, requestClose, startGrace };
}
