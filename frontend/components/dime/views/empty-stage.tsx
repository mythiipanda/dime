import type { ReactNode } from "react";

export function EmptyStage({ children, width = "max-w-[980px]" }: { children: ReactNode; width?: string }) {
  return (
    <div className={`mx-auto flex min-h-[calc(100dvh-13rem)] w-full flex-col justify-center py-6 sm:py-10 ${width}`}>
      {children}
    </div>
  );
}

export function EmptyStageHeader({ title, lede, actions }: { title: string; lede?: string; actions?: ReactNode }) {
  return (
    <header className="text-center">
      <h1 className="font-head text-[1.625rem] font-bold leading-tight tracking-[-0.02em] text-ink sm:text-[2rem]">{title}</h1>
      {lede ? <p className="mx-auto mt-3 max-w-2xl text-body leading-relaxed text-ink-2">{lede}</p> : null}
      {actions ? <div className="mt-7">{actions}</div> : null}
    </header>
  );
}

export function EmptyTeaserSection({ label, meta, children }: { label: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-12 sm:mt-14">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-meta font-bold text-ink-3">{label}</h2>
        {meta ? <span className="text-meta text-ink-3">{meta}</span> : null}
      </div>
      <div className="mt-4 grid items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {children}
      </div>
    </section>
  );
}

export const teaserCardChrome = "flex min-w-0 flex-col rounded-2xl border border-line bg-surface p-5 text-left transition-colors duration-150 hover:border-line-strong hover:bg-hover/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink disabled:opacity-60";
