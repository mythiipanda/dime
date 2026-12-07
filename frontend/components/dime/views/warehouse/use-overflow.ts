import { useEffect, useState } from "react";

export function useOverflowEdges(ref: React.RefObject<HTMLElement | null>, version: unknown = 0) {
  const [edges, setEdges] = useState({ left: false, right: false, scrollLeft: 0, maxScroll: 0, clientWidth: 0, scrollWidth: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => {
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      setEdges(current => {
        const next = { left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1, scrollLeft: el.scrollLeft, maxScroll, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth };
        return current.left === next.left && current.right === next.right && current.scrollLeft === next.scrollLeft && current.maxScroll === next.maxScroll && current.clientWidth === next.clientWidth && current.scrollWidth === next.scrollWidth ? current : next;
      });
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    Array.from(el.children).forEach(child => observer.observe(child));
    return () => { el.removeEventListener("scroll", update); observer.disconnect(); };
  }, [ref, version]);
  return edges;
}

export function useVerticalOverflowEdges(ref: React.RefObject<HTMLDivElement | null>, version: number) {
  const [edges, setEdges] = useState({ top: false, bottom: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => {
      const next = { top: el.scrollTop > 1, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 1 };
      setEdges(current => current.top === next.top && current.bottom === next.bottom ? current : next);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    Array.from(el.children).forEach(child => observer.observe(child));
    return () => { el.removeEventListener("scroll", update); observer.disconnect(); };
  }, [ref, version]);
  return edges;
}
