"use client";

import { CalendarIcon } from "@phosphor-icons/react";
import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const DateField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function DateField({ className, ...props }, ref) {
  return <span className="relative block">
    <input
      ref={ref}
      type="date"
      className={cn("ds-field pr-10 font-medium [color-scheme:light] dark:[color-scheme:dark] [&::-webkit-calendar-picker-indicator]:opacity-0", className)}
      {...props}
    />
    <CalendarIcon aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
  </span>;
});
