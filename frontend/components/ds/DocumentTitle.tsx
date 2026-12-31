"use client";

import { useLayoutEffect, useRef } from "react";

export function DocumentTitle({ id, label, value, onChange, onBlur, className = "max-w-3xl" }: {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const field = ref.current;
    if (!field || window.CSS?.supports?.("field-sizing", "content")) return;
    const fit = () => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight}px`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (field.clientWidth === width) return;
      width = field.clientWidth;
      fit();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [value]);

  return <textarea
    ref={ref}
    id={id}
    aria-label={label}
    value={value}
    rows={1}
    maxLength={160}
    onChange={event => onChange(event.currentTarget.value.replace(/\n+/g, " ").slice(0, 160))}
    onBlur={onBlur}
    onKeyDown={event => {
      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.currentTarget.blur();
      }
    }}
    className={`ds-page-title field-sizing-content block w-full resize-none overflow-hidden border-0 bg-transparent p-0 outline-none focus-visible:outline-2 focus-visible:outline-accent-ink ${className}`}
  />;
}
