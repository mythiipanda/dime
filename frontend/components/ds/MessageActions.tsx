"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function MessageActions({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("turn-actions", className)}>{children}</div>;
}

export function MessageAction({ label, onClick, children, pressed = false }: { label: string; onClick: () => void; children: ReactNode; pressed?: boolean }) {
  return (
    <button type="button" className="turn-action" aria-label={label} title={label} aria-pressed={pressed || undefined} onClick={onClick}>
      {children}
    </button>
  );
}
