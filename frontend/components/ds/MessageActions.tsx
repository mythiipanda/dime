"use client";

import type { ComponentPropsWithRef, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function MessageActions({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("turn-actions", className)}>{children}</div>;
}

export function MessageAction({ label, children, pressed = false, ...props }: ComponentPropsWithRef<"button"> & { label: string; pressed?: boolean }) {
  return (
    <button type="button" className="turn-action" aria-label={label} title={label} aria-pressed={pressed || undefined} {...props}>
      {children}
    </button>
  );
}
