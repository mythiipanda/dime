"use client";

import { CheckIcon, CaretDownIcon } from "@phosphor-icons/react";
import { forwardRef, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

type SelectOption = {
  value: string;
  label: ReactNode;
};

interface SelectProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "value" | "onChange"> {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  contentClassName?: string;
  prefix?: string;
}

function optionButtons(list: HTMLDivElement | null) {
  return Array.from(list?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
}

export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select({
  value,
  onValueChange,
  options,
  placeholder = "Select…",
  className,
  contentClassName,
  prefix,
  onKeyDown,
  ...props
}, ref) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const typeahead = useRef("");
  const typeaheadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selected = options.find(option => option.value === value);
  const valueId = useId();
  const labelId = props["aria-labelledby"];

  useEffect(() => () => {
    if (typeaheadTimer.current) clearTimeout(typeaheadTimer.current);
  }, []);

  function focusOption(index: number) {
    const buttons = optionButtons(listRef.current);
    if (!buttons.length) return;
    buttons[Math.max(0, Math.min(index, buttons.length - 1))]?.focus();
  }

  function focusSelected() {
    const index = Math.max(0, options.findIndex(option => option.value === value));
    requestAnimationFrame(() => focusOption(index));
  }

  function choose(next: string) {
    onValueChange(next);
    setOpen(false);
  }

  function triggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  }

  function listKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = optionButtons(listRef.current);
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      focusOption(index < 0 ? 0 : (index + step + buttons.length) % buttons.length);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusOption(event.key === "Home" ? 0 : buttons.length - 1);
      return;
    }
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    typeahead.current += event.key.toLocaleLowerCase();
    if (typeaheadTimer.current) clearTimeout(typeaheadTimer.current);
    typeaheadTimer.current = setTimeout(() => { typeahead.current = ""; }, 500);
    const match = buttons.findIndex(button => (button.textContent ?? "").trim().toLocaleLowerCase().startsWith(typeahead.current));
    if (match >= 0) {
      event.preventDefault();
      focusOption(match);
    }
  }

  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button ref={ref} type="button" aria-haspopup="listbox" aria-expanded={open} {...props} aria-labelledby={labelId ? `${labelId} ${valueId}` : undefined} onKeyDown={triggerKeyDown} className={cn("ds-field flex items-center justify-between gap-3 text-left font-medium", className)}>
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          {prefix ? <span className="shrink-0 font-normal text-ink-3">{prefix}</span> : null}
          <span id={valueId} className="min-w-0 truncate">{selected?.label ?? placeholder}</span>
        </span>
        <CaretDownIcon aria-hidden="true" className={cn("size-4 shrink-0 text-ink-3 transition-transform duration-[var(--motion-fast)] motion-reduce:transition-none", open && "rotate-180")} />
      </button>
    </PopoverTrigger>
    <PopoverContent
      align="start"
      sideOffset={6}
      onOpenAutoFocus={event => { event.preventDefault(); focusSelected(); }}
      className={cn("w-[var(--radix-popper-trigger-width)] min-w-40 max-w-[calc(100vw-2rem)] gap-0 rounded-card border-line bg-surface p-2 text-ink shadow-overlay", contentClassName)}
    >
      <div ref={listRef} role="listbox" aria-label={props["aria-label"]} aria-labelledby={labelId} onKeyDown={listKeyDown} className="flex max-h-72 flex-col gap-0 overflow-y-auto">
        {options.map(option => {
          const active = option.value === value;
          return <button key={option.value} type="button" role="option" aria-selected={active} tabIndex={-1} onClick={() => choose(option.value)} className="flex w-full items-center justify-between gap-3 rounded-control any-pointer-coarse:min-h-11 px-3 py-2 text-left text-ui font-medium text-ink outline-none transition-colors duration-[var(--motion-fast)] hover:bg-hover focus:bg-hover focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none">
            <span className="min-w-0 truncate">{option.label}</span>
            <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">{active ? <CheckIcon className="size-3.5 text-ink" /> : null}</span>
          </button>;
        })}
      </div>
    </PopoverContent>
  </Popover>;
});
