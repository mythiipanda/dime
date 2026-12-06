"use client";

import { ChevronsUpDown, Search } from "lucide-react";
import {
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
  useMemo,
} from "react";
import { useTouchCapable } from "@/lib/hooks/use-touch-capable";
import { mergeRefs } from "@/lib/merge-refs";
import { cn } from "@/lib/utils";
import { useComboboxContext } from "./context";

export interface ComboboxTriggerProps {
  children: ReactNode;

  className?: string;
}

export function ComboboxTrigger({ children, className }: ComboboxTriggerProps) {
  const context = useComboboxContext("ComboboxTrigger");

  return (
    <div
      ref={context.triggerRef}
      id={context.triggerId}
      data-state={context.open ? "open" : "closed"}
      onPointerDown={(event) => {
        if (context.disabled || event.target === context.inputRef.current) return;
        event.preventDefault();
        context.inputRef.current?.focus({ preventScroll: true });
        context.setOpen(true);
      }}
      className={cn(
        "relative z-20 flex h-10 w-full min-w-52 cursor-text items-center justify-between gap-3 rounded-full border border-line bg-transparent px-4 text-sm text-ink transition-[border-color] hover:border-(--color-line-strong)",
        "focus-within:ring-2 focus-within:ring-ink/20",
        context.disabled && "pointer-events-none opacity-50",
        className,
      )}
    >
      <span className="min-w-0 flex-1 text-left">{children}</span>
      <span aria-hidden className="shrink-0 text-ink-2">
        <ChevronsUpDown className="size-4" />
      </span>
    </div>
  );
}

export interface ComboboxValueProps {

  placeholder?: ReactNode;
  children?:
    | ReactNode
    | ((value: string | undefined, label: string | undefined) => ReactNode);

  className?: string;
}

export function ComboboxValue({
  placeholder,
  children,
  className,
}: ComboboxValueProps) {
  const context = useComboboxContext("ComboboxValue");
  const label = context.labelFor(context.value);
  const content =
    typeof children === "function"
      ? children(context.value, label)
      : children ?? label ?? placeholder ?? context.t("valuePlaceholder");

  return (
    <span
      className={cn(
        "block truncate",
        context.value === undefined
          ? "text-ink-2"
          : "text-ink",
        className,
      )}
    >
      {content}
    </span>
  );
}

export interface ComboboxInputProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "defaultValue" | "value"
  > {

  ref?: Ref<HTMLInputElement>;

  wrapperClassName?: string;
}

export function ComboboxInput({
  ref,
  className,
  wrapperClassName,
  id,
  "aria-label": ariaLabel,
  onChange,
  onClick,
  onFocus,
  onKeyDown,
  onPointerDown,
  placeholder,
  ...props
}: ComboboxInputProps) {
  const context = useComboboxContext("ComboboxInput");
  const { inputRef } = context;
  const mergedRef = useMemo(() => mergeRefs(ref, inputRef), [ref, inputRef]);
  const canTouch = useTouchCapable();
  const selectedLabel = context.labelFor(context.value);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();

      if (!context.open) {
        context.setOpen(true);
        return;
      }
      context.moveActive(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Home" && context.open) {
      event.preventDefault();
      context.moveActive("first");
    } else if (event.key === "End" && context.open) {
      event.preventDefault();
      context.moveActive("last");
    } else if (event.key === "Enter") {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (context.open) context.selectActive();
      else context.setOpen(true);
    } else if (event.key === "Escape" && context.open) {
      event.preventDefault();
      context.setOpen(false, true);
    }
  };

  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2",
        wrapperClassName,
      )}
    >
      <Search aria-hidden className="size-4 shrink-0 text-ink-2" />
      <input
        {...props}
        ref={mergedRef}
        id={id ?? context.inputId}
        role="combobox"
        aria-label={ariaLabel ?? context.t("inputLabel")}
        aria-autocomplete="list"
        aria-expanded={context.open}
        aria-controls={context.listId}
        aria-activedescendant={
          context.open ? context.activeItemId : undefined
        }
        autoComplete="off"
        disabled={context.disabled}
        value={context.open ? context.query : (selectedLabel ?? "")}
        placeholder={placeholder ?? context.t("inputPlaceholder")}
        onPointerDown={(event) => {
          onPointerDown?.(event);
          if (event.defaultPrevented || context.open) return;
          event.preventDefault();
          context.inputRef.current?.focus({ preventScroll: true });
          context.setOpen(true);
        }}
        onFocus={(event) => {
          context.setOpen(true);
          onFocus?.(event);
        }}
        onClick={(event) => {
          context.setOpen(true);
          onClick?.(event);
        }}
        onChange={(event) => {
          context.setOpen(true);
          context.setQuery(event.target.value);
          onChange?.(event);
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          "h-10 min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-2 disabled:cursor-not-allowed",

          "text-[length:var(--combobox-input-size,--theme(--text-sm,inherit))]/[--theme(--text-sm--line-height,inherit)]",

          "any-pointer-coarse:[--combobox-input-size:max(16px,--theme(--text-base,1rem))]",
          canTouch && "[--combobox-input-size:max(16px,--theme(--text-base,1rem))]",
          className,
        )}
      />
    </div>
  );
}
