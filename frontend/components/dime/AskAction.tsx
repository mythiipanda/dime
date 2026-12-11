"use client";

import { Button } from "@/components/ds/Button";
import type { ViewContext } from "@/lib/view-context";

export type AskActionHandler = (text: string, context?: ViewContext) => void;

export function AskAction({
  onAsk,
  text,
  context,
  label,
  size = "sm",
  variant = "secondary",
  className,
  disabled,
  testId,
}: {
  onAsk?: AskActionHandler;
  text: string;
  context: ViewContext | undefined;
  label: string;
  size?: "xs" | "sm" | "md";
  variant?: "secondary" | "quiet" | "primary" | "accent";
  className?: string;
  disabled?: boolean;
  testId?: string;
}) {
  if (!onAsk) return null;
  return (
    <Button
      size={size}
      variant={variant}
      className={className}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onAsk(text, context)}
    >
      {label}
    </Button>
  );
}
