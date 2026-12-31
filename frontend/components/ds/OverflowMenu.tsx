"use client";

import { DotsThreeIcon } from "@phosphor-icons/react";
import { createContext, useContext, useState, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./Button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

const CloseContext = createContext<() => void>(() => {});

export function OverflowMenu({ label = "More actions", align = "end", trigger, triggerRef, triggerClassName, variant = "quiet", size = "sm", contentClassName, children }: {
  label?: string;
  align?: "start" | "center" | "end";
  trigger?: ReactNode;
  triggerRef?: Ref<HTMLButtonElement>;
  triggerClassName?: string;
  variant?: "quiet" | "ghost" | "secondary";
  size?: "sm" | "icon";
  contentClassName?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button ref={triggerRef} size={size} variant={variant} aria-label={label} className={cn(triggerClassName, variant === "quiet" ? "text-ink-2" : undefined)}>{trigger ?? <DotsThreeIcon size={16} aria-hidden="true" />}</Button>
      </PopoverTrigger>
<PopoverContent align={align} aria-label={label} className={cn("z-[70] w-56 gap-0 p-2", contentClassName)}>
        <CloseContext.Provider value={() => setOpen(false)}>{children}</CloseContext.Provider>
      </PopoverContent>
    </Popover>
  );
}

export function OverflowMenuItem({ children, onSelect, disabled, destructive = false }: {
  children: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  const close = useContext(CloseContext);
  return (
    <Button
      variant="quiet"
      size="sm"
      disabled={disabled}
      className={cn("w-full justify-start", destructive && "text-red hover:bg-red-tint")}
      onClick={() => { close(); onSelect(); }}
    >
      {children}
    </Button>
  );
}

export function OverflowMenuSeparator() {
  return <div role="separator" className="mx-1 my-1 border-t border-line-soft" />;
}
