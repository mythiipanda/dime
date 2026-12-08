"use client";

import { useEffect, useState, type ReactNode } from "react";

export type ContinuationEdges = { up: boolean; down: boolean; left: boolean; right: boolean };

const EMPTY_EDGES: ContinuationEdges = { up: false, down: false, left: false, right: false };

export function useScrollContinuation(): {
  ref: (node: HTMLElement | null) => void;
  edges: ContinuationEdges;
} {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [edges, setEdges] = useState<ContinuationEdges>(EMPTY_EDGES);
  useEffect(() => {
    if (!node) {
      setEdges((current) =>
        current.up || current.down || current.left || current.right ? EMPTY_EDGES : current,
      );
      return;
    }
    const update = () => {
      const next: ContinuationEdges = {
        up: node.scrollTop > 1,
        down: node.scrollTop + node.clientHeight < node.scrollHeight - 1,
        left: node.scrollLeft > 1,
        right: node.scrollLeft + node.clientWidth < node.scrollWidth - 1,
      };
      setEdges((current) =>
        current.up === next.up &&
        current.down === next.down &&
        current.left === next.left &&
        current.right === next.right
          ? current
          : next,
      );
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resize?.observe(node);
    Array.from(node.children).forEach((child) => resize?.observe(child));
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(update);
    mutations?.observe(node, { childList: true, subtree: true });
    return () => {
      node.removeEventListener("scroll", update);
      resize?.disconnect();
      mutations?.disconnect();
    };
  }, [node]);
  return { ref: setNode, edges };
}

export type ContinuationTone = "surface" | "page";

const toneGradient: Record<ContinuationTone, string> = {
  surface: "from-surface/75 via-surface/35",
  page: "from-page/75 via-page/35",
};

const edgePlacement: Record<keyof ContinuationEdges, string> = {
  up: "inset-x-0 top-0 h-7 bg-gradient-to-b",
  down: "inset-x-0 bottom-0 h-6 bg-gradient-to-t",
  left: "inset-y-0 left-0 w-10 bg-gradient-to-r",
  right: "inset-y-0 right-0 w-10 bg-gradient-to-l",
};

export function ContinuationFade({
  edge,
  visible,
  tone = "surface",
}: {
  edge: keyof ContinuationEdges;
  visible: boolean;
  tone?: ContinuationTone;
}) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute z-20 ${edgePlacement[edge]} ${toneGradient[tone]} to-transparent transition-opacity duration-200 ${visible ? "opacity-100" : "opacity-0"}`}
    />
  );
}

export function ScrollContinuation({
  label,
  className,
  tone = "surface",
  fade = "down",
  children,
}: {
  label: string;
  className?: string;
  tone?: ContinuationTone;
  fade?: "down" | "both";
  children: ReactNode;
}) {
  const { ref, edges } = useScrollContinuation();
  return (
    <div className="relative">
      <div
        ref={ref as (node: HTMLDivElement | null) => void}
        role="region"
        aria-label={label}
        tabIndex={0}
        className={`${className ?? ""} [scrollbar-width:thin] [scrollbar-color:var(--line-strong)_transparent]`}
      >
        {children}
      </div>
      {fade === "both" && <ContinuationFade edge="up" visible={edges.up} tone={tone} />}
      <ContinuationFade edge="down" visible={edges.down} tone={tone} />
    </div>
  );
}
