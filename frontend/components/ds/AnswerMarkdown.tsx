import { Streamdown } from "streamdown";
import { cn } from "@/lib/utils";

export function AnswerMarkdown({ children, animating = false, className }: { children: string; animating?: boolean; className?: string }) {
  return (
    <Streamdown
      mode={animating ? "streaming" : "static"}
      isAnimating={animating}
      controls={{ table: false, code: false, mermaid: false, image: false }}
      className={cn("answer-markdown", className)}
    >
      {children}
    </Streamdown>
  );
}
