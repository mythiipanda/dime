import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

type Edges = { up: boolean; down: boolean };

export function useScrollEdges(ref: RefObject<HTMLElement | null>, deps: readonly unknown[] = []): Edges {
  const [edges, setEdges] = useState<Edges>({ up: false, down: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const next = {
        up: el.scrollTop > 2,
        down: el.scrollTop + el.clientHeight < el.scrollHeight - 2,
      };
      setEdges((prev) => (prev.up === next.up && prev.down === next.down ? prev : next));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resize?.observe(el);
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(update);
    mutations?.observe(el, { childList: true, subtree: true });
    return () => {
      el.removeEventListener("scroll", update);
      resize?.disconnect();
      mutations?.disconnect();
    };
  }, deps);
  return edges;
}

export function ScrollRegion({ label, className, children, fade = "down" }: {
  label: string;
  className?: string;
  children: ReactNode;
  fade?: "down" | "both";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const edges = useScrollEdges(ref);
  return (
    <div className="relative">
      <div ref={ref} className={`${className ?? ""} [scrollbar-width:thin] [scrollbar-color:var(--line-strong)_transparent]`} role="region" aria-label={label} tabIndex={0}>
        {children}
      </div>
      {fade === "both" && (
        <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-7 bg-gradient-to-b from-surface via-surface/80 to-transparent transition-opacity duration-200 ${edges.up ? "opacity-100" : "opacity-0"}`} />
      )}
      <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-9 bg-gradient-to-t from-surface via-surface/80 to-transparent transition-opacity duration-200 ${edges.down ? "opacity-100" : "opacity-0"}`} />
    </div>
  );
}
