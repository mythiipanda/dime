"use client";

import { motion } from "motion/react";
import { SPRING_LAYOUT } from "@/lib/ease";
import { cn } from "@/lib/utils";

export const MENU_ITEM_CLASS =
  "relative isolate flex w-full select-none items-center rounded-control px-3 py-1 text-left text-sm outline-none";

export interface MenuItemHighlightProps {

  layoutId: string;
  tone?: "default" | "destructive";
  reduce: boolean;

  instant?: boolean;
}

export function MenuItemHighlight({
  layoutId,
  tone = "default",
  reduce,
  instant = false,
}: MenuItemHighlightProps) {
  return (
    <motion.span
      aria-hidden="true"
      layoutId={layoutId}
      className={cn(
        "absolute inset-0 -z-10 rounded-control",
        tone === "destructive" ? "bg-destructive/10" : "bg-foreground/[0.07]",
      )}
      transition={reduce || instant ? { duration: 0 } : SPRING_LAYOUT}
    />
  );
}
