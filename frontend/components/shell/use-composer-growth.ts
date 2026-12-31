import { useCallback, useEffect, useRef } from "react";

export function useComposerGrowthCompensation(scrollRef: React.RefObject<HTMLElement | null>, followingRef: React.RefObject<boolean>) {
  const observerRef = useRef<ResizeObserver | null>(null);
  const lastHeight = useRef(0);
  const attach = useCallback((dock: HTMLElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!dock || typeof ResizeObserver !== "function") return;
    lastHeight.current = dock.offsetHeight;
    const observer = new ResizeObserver(() => {
      const next = dock.offsetHeight;
      const delta = next - lastHeight.current;
      lastHeight.current = next;
      if (delta > 0 && followingRef.current && dock.contains(document.activeElement)) {
        const el = scrollRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      }
    });
    observer.observe(dock);
    observerRef.current = observer;
  }, [scrollRef, followingRef]);
  useEffect(() => () => observerRef.current?.disconnect(), []);
  return attach;
}
