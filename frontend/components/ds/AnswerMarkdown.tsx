"use client";

import { lazy, Suspense, type ComponentProps } from "react";
import type { Streamdown as StreamdownComponent } from "streamdown";
import { cn } from "@/lib/utils";

const Streamdown = lazy(() => import("streamdown").then(module => ({ default: module.Streamdown })));

type StreamdownComponents = ComponentProps<typeof StreamdownComponent>["components"];

export function AnswerMarkdown({ children, animating = false, className, components }: { children: string; animating?: boolean; className?: string; components?: StreamdownComponents }) {
  const classNames = cn("answer-markdown", className);
  return (
    <Suspense fallback={<div data-markdown-fallback className={classNames}>{children}</div>}>
      <Streamdown
        mode={animating ? "streaming" : "static"}
        isAnimating={animating}
        controls={{ table: false, code: false, mermaid: false, image: false }}
        className={classNames}
        components={components}
      >
        {children}
      </Streamdown>
    </Suspense>
  );
}
