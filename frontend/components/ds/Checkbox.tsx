"use client";

import type { ComponentPropsWithoutRef } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export function Checkbox({ className, ...props }: ComponentPropsWithoutRef<"input">) {
  return (
    <span className="relative inline-flex size-4 shrink-0 items-center justify-center">
      <input
        {...props}
        type="checkbox"
        className={cn(
          "peer m-0 size-4 cursor-pointer appearance-none rounded-sm border border-[color:var(--control-edge)] bg-surface opacity-70 transition-[background-color,border-color,opacity] duration-[var(--motion-fast)] motion-reduce:transition-none group-hover:opacity-100 checked:border-ink-2 checked:bg-ink-2 checked:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink disabled:cursor-not-allowed disabled:opacity-25",
          className,
        )}
      />
      <Check aria-hidden="true" className="pointer-events-none absolute size-3 text-page opacity-0 transition-opacity duration-[var(--motion-fast)] motion-reduce:transition-none peer-checked:opacity-100" strokeWidth={3.25} />
    </span>
  );
}
