"use client";

import { Slot } from "@radix-ui/react-slot";
import { SpinnerGapIcon } from "@phosphor-icons/react";
import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "ds-button",
  {
    variants: {
      variant: {
        primary: "bg-accent-ink text-page hover:opacity-90",
        secondary: "bg-surface text-ink shadow-btn hover:bg-inset aria-expanded:bg-hover",
        ghost: "bg-hover-2 text-ink hover:bg-line-strong",
        accent: "bg-accent-ink text-page hover:opacity-90",
        success: "bg-green text-page hover:opacity-90",
        destructive: "bg-red text-page hover:opacity-90",

        accentTint: "bg-accent-tint text-accent-ink hover:opacity-90",
        quiet: "text-ink hover:bg-hover",
      },
      size: {

        xs: "ds-button-xs",

        sm: "ds-button-sm",
        md: "ds-button-md",
        icon: "ds-button-icon",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);


export const Button = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean; loading?: boolean }>(function Button({
  variant,
  size,
  className,
  loading = false,
  disabled,
  asChild = false,
  children,
  type = "button",
  onClick,
  onClickCapture,
  ...props
}, ref) {
  const Component = asChild ? Slot : "button";
  return <Component {...props} ref={ref} {...(!asChild && { type, disabled })} aria-disabled={disabled || loading || undefined} aria-busy={loading || undefined} data-loading={loading || undefined} data-variant={variant ?? "secondary"} data-unavailable={disabled || undefined} onClickCapture={event => {
    if (disabled || loading) { event.preventDefault(); event.stopPropagation(); return; }
    onClickCapture?.(event);
  }} onClick={event => {
    if (disabled || loading) { event.preventDefault(); event.stopPropagation(); return; }
    onClick?.(event);
  }} className={cn(buttonVariants({ variant, size }), className)}>
    {asChild ? children : <><span className={cn("inline-flex items-center justify-center gap-[inherit]", loading && "opacity-0")}>{children}</span>{loading && <SpinnerGapIcon aria-hidden="true" className="absolute size-4 animate-spin motion-reduce:animate-none" />}</>}
  </Component>;
});
