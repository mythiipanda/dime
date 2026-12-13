import { Streamdown } from "streamdown";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

type StreamdownComponents = ComponentProps<typeof Streamdown>["components"];

export function AnswerMarkdown({ children, animating = false, className, components }: { children: string; animating?: boolean; className?: string; components?: StreamdownComponents }) {
  return (
    <Streamdown
      mode={animating ? "streaming" : "static"}
      isAnimating={animating}
      controls={{ table: false, code: false, mermaid: false, image: false }}
      className={cn("answer-markdown", className)}
      components={components}
    >
      {children}
    </Streamdown>
  );
}
