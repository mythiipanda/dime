import { useEffect, useState } from "react";

export function useOverflowEdges(ref: React.RefObject<HTMLElement | null>, version: unknown = 0) {
  const [edges, setEdges] = useState({ left: false, right: false, top: false, bottom: false, scrollLeft: 0, scrollTop: 0, maxScroll: 0, maxScrollY: 0, clientWidth: 0, clientHeight: 0, scrollWidth: 0, scrollHeight: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => {
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      const maxScrollY = Math.max(0, el.scrollHeight - el.clientHeight);
      setEdges(current => {
        const next = { left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1, top: el.scrollTop > 1, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 1, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, maxScroll, maxScrollY, clientWidth: el.clientWidth, clientHeight: el.clientHeight, scrollWidth: el.scrollWidth, scrollHeight: el.scrollHeight };
        return current.left === next.left && current.right === next.right && current.top === next.top && current.bottom === next.bottom && current.scrollLeft === next.scrollLeft && current.scrollTop === next.scrollTop && current.maxScroll === next.maxScroll && current.maxScrollY === next.maxScrollY && current.clientWidth === next.clientWidth && current.clientHeight === next.clientHeight && current.scrollWidth === next.scrollWidth && current.scrollHeight === next.scrollHeight ? current : next;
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
