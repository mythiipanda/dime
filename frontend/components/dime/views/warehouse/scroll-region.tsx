"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useOverflowEdges } from "./use-overflow";

export function TableScrollRegion({ label, maxHeight, version = 0, fadeStart = 0, snapRows = false, bottomReserve = 20, children }: { label: string; maxHeight: string; version?: unknown; fadeStart?: number; snapRows?: boolean; bottomReserve?: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fillHeight, setFillHeight] = useState(0);
  const edges = useOverflowEdges(ref, version);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const top = el.getBoundingClientRect().top;
      const available = Math.max(snapRows ? 128 : 320, Math.floor(window.innerHeight - top - bottomReserve));
      if (!snapRows) {
        setFillHeight(available);
        return;
      }
      const headerRect = el.querySelector("thead")?.getBoundingClientRect();
      const rowHeight = el.querySelector("tbody tr")?.getBoundingClientRect().height ?? 0;
      if (!headerRect?.height || !rowHeight) {
        setFillHeight(available);
        return;
      }
      const borderOffset = headerRect.top - el.getBoundingClientRect().top;
      const rowsVisible = Math.max(3, Math.floor((available - borderOffset - headerRect.height) / rowHeight));
      setFillHeight(Math.floor(borderOffset + headerRect.height + rowsVisible * rowHeight));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [version, snapRows, bottomReserve, edges.maxScroll, edges.maxScrollY]);
  const keyboardStep = Math.max(1, Math.round(edges.clientWidth / 4));
  const scrollHorizontal = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    event.currentTarget.scrollLeft += event.key === "ArrowRight" ? keyboardStep : -keyboardStep;
  };
  return <div>
    <div className="relative">
      <div
        ref={ref}
        style={{ maxHeight: fillHeight ? `${fillHeight}px` : undefined }}
        className={`${fillHeight ? "" : maxHeight} overflow-auto border-t border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent`}
        role="region"
        aria-label={label}
        tabIndex={0}
        onKeyDown={scrollHorizontal}
      >{children}</div>
      <span aria-hidden="true" style={{ left: `${fadeStart}px` }} className={`pointer-events-none absolute inset-y-0 z-40 w-8 bg-gradient-to-r from-page via-page/80 to-transparent transition-opacity duration-150 motion-reduce:transition-none ${edges.left ? "opacity-100" : "opacity-0"}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 right-0 z-40 w-3 bg-gradient-to-l from-page/85 via-page/40 to-transparent transition-opacity duration-150 motion-reduce:transition-none ${edges.right ? "opacity-100" : "opacity-0"}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 bottom-0 z-40 h-2 bg-gradient-to-t from-page to-transparent transition-opacity duration-150 motion-reduce:transition-none ${edges.bottom ? "opacity-100" : "opacity-0"}`} />
    </div>
  </div>;
}
