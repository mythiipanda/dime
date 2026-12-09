"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

export function useContainerWidth<T extends HTMLElement = HTMLDivElement>(minWidth = 280): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(minWidth, node.clientWidth || 640));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [minWidth]);
  return [ref, width];
}
