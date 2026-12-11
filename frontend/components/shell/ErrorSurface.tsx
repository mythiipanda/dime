"use client";

import { Button } from "@/components/ds/Button";

export function digestOf(error: unknown): string | null {
  if (error instanceof Error && "digest" in error) {
    const value = (error as Error & { digest?: unknown }).digest;
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

type ErrorSurfaceProps = {
  title: string;
  detail: string;
  digest?: string | null;
  onRetry: () => void;
  retryLabel?: string;
  homeLabel?: string;
  homeHref?: string;
  onHome?: () => void;
  compact?: boolean;
  level?: 1 | 2;
};

export function ErrorSurface({
  title,
  detail,
  digest,
  onRetry,
  retryLabel = "Try again",
  homeLabel,
  homeHref,
  onHome,
  compact = false,
  level = 1,
}: ErrorSurfaceProps) {
  const Heading = level === 2 ? "h2" : "h1";
  return (
    <div role="alert" className={`flex flex-1 flex-col items-center justify-center px-6 text-center ${compact ? "min-h-[55vh] py-16" : "min-h-screen bg-canvas py-24"}`}>
      <Heading className={`font-head font-medium tracking-[-0.015em] text-ink ${compact ? "" : "text-title"}`} style={compact ? { fontSize: "1.25rem" } : undefined}>{title}</Heading>
      <p className="mt-3 max-w-[420px] text-body leading-relaxed text-ink-2">{detail}</p>
      {digest ? <p className="mt-3 font-mono text-meta text-ink-3">Reference {digest}</p> : null}
      <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
        <Button variant="primary" onClick={onRetry}>{retryLabel}</Button>
        {homeLabel && homeHref ? <Button variant="secondary" asChild><a href={homeHref}>{homeLabel}</a></Button> : null}
        {homeLabel && !homeHref && onHome ? <Button variant="secondary" onClick={onHome}>{homeLabel}</Button> : null}
      </div>
    </div>
  );
}
