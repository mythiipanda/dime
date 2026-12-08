"use client";

import { useEffect, useRef, useState } from "react";
import { useOverflowEdges } from "./use-overflow";

export function TableScrollRegion({ label, maxHeight, version = 0, fadeStart = 0, clampY = true, snapRows = false, bottomReserve = 20, verticalRail = false, children }: { label: string; maxHeight: string; version?: unknown; fadeStart?: number; clampY?: boolean; snapRows?: boolean; bottomReserve?: number; verticalRail?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fillHeight, setFillHeight] = useState(0);
  const edges = useOverflowEdges(ref, version);
  useEffect(() => {
    if (!clampY) return undefined;
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const top = el.getBoundingClientRect().top;
      const available = Math.max(snapRows ? 128 : 320, Math.floor(window.innerHeight - top - bottomReserve));
      if (!snapRows) {
        setFillHeight(available);
        return;
      }
      const headerHeight = el.querySelector("thead tr")?.getBoundingClientRect().height ?? 0;
      const rowHeight = el.querySelector("tbody tr")?.getBoundingClientRect().height ?? 0;
      if (!headerHeight || !rowHeight) {
        setFillHeight(available);
        return;
      }
      const rowsVisible = Math.max(3, Math.floor((available - headerHeight - 2) / rowHeight));
      setFillHeight(Math.ceil(headerHeight + rowsVisible * rowHeight + 2));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [version, clampY, snapRows, bottomReserve, edges.maxScroll]);
  const horizontal = edges.maxScroll > 1;
  const vertical = verticalRail && edges.maxScrollY > 1;
  const thumbWidth = horizontal ? Math.max(44, (edges.clientWidth / edges.scrollWidth) * edges.clientWidth) : 44;
  const thumbHeight = vertical ? Math.max(32, (edges.clientHeight / edges.scrollHeight) * edges.clientHeight) : 32;
  const keyboardStep = Math.max(1, Math.round(edges.clientWidth / 8));
  const verticalStep = Math.max(1, Math.round(edges.clientHeight / 8));
  return <div>
    {horizontal ? <input
      type="range"
      min={0}
      max={Math.ceil(edges.maxScroll)}
      step={keyboardStep}
      value={Math.round(edges.scrollLeft)}
      aria-label={`${label} horizontal scroll`}
      style={{ "--scroll-thumb-width": `${thumbWidth}px` } as React.CSSProperties}
      onChange={event => { if (ref.current) ref.current.scrollLeft = Number(event.target.value); }}
      className="mb-2 block h-5 w-full cursor-pointer touch-manipulation appearance-none bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-moz-range-thumb]:h-2 [&::-moz-range-thumb]:w-[var(--scroll-thumb-width)] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-ink-2 [&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-line [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-line [&::-webkit-slider-thumb]:mt-[-2px] [&::-webkit-slider-thumb]:h-2 [&::-webkit-slider-thumb]:w-[var(--scroll-thumb-width)] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-ink-2"
    /> : null}
    <div className="relative">
      <div
        ref={ref}
        style={{ scrollbarWidth: verticalRail ? "none" : "thin", scrollbarColor: "var(--ink-3) var(--inset)", maxHeight: clampY && fillHeight ? `${fillHeight}px` : undefined }}
        className={`${clampY ? (fillHeight ? "" : maxHeight) : ""} overflow-auto border-t border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${verticalRail ? "[&::-webkit-scrollbar]:hidden" : "[&::-webkit-scrollbar]:h-2! [&::-webkit-scrollbar]:w-2! [&::-webkit-scrollbar-track]:bg-inset! [&::-webkit-scrollbar-thumb]:rounded-full! [&::-webkit-scrollbar-thumb]:bg-ink-3!"}`}
        role="region"
        aria-label={label}
        tabIndex={0}
      >{children}</div>
      <span aria-hidden="true" style={{ left: `${fadeStart}px` }} className={`pointer-events-none absolute inset-y-0 z-40 w-8 bg-gradient-to-r from-page via-page/80 to-transparent transition-opacity duration-150 ${edges.left ? "opacity-100" : "opacity-0"}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 right-0 z-40 w-8 bg-gradient-to-l from-page via-page/80 to-transparent transition-opacity duration-150 ${edges.right ? "opacity-100" : "opacity-0"}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 bottom-0 z-40 h-2 bg-gradient-to-t from-page to-transparent transition-opacity duration-150 ${edges.bottom ? "opacity-100" : "opacity-0"}`} />
      {vertical ? <input
        type="range"
        min={0}
        max={Math.ceil(edges.maxScrollY)}
        step={verticalStep}
        value={Math.round(edges.scrollTop)}
        aria-label={`${label} vertical scroll`}
        style={{ "--scroll-thumb-height": `${thumbHeight}px`, writingMode: "vertical-lr", left: "auto", right: "-16px", top: 0, bottom: "auto", height: fillHeight ? `${fillHeight}px` : "100%" } as React.CSSProperties}
        onChange={event => { if (ref.current) ref.current.scrollTop = Number(event.target.value); }}
        className="absolute -right-4 inset-y-0 z-50 w-4 cursor-pointer touch-manipulation appearance-none bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-moz-range-thumb]:h-[var(--scroll-thumb-height)] [&::-moz-range-thumb]:w-1 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-line-strong [&::-moz-range-track]:w-0.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-transparent [&::-webkit-slider-runnable-track]:w-0.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:h-[var(--scroll-thumb-height)] [&::-webkit-slider-thumb]:w-1 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-line-strong"
      /> : null}
    </div>
  </div>;
}
