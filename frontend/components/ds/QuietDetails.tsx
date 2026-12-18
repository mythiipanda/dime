import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CaretDownIcon } from "@phosphor-icons/react/dist/ssr/CaretDown";

export function QuietDetails({ label, children, id, className = "", subtle = false }: { label: ReactNode; children: ReactNode; id?: string; className?: string; subtle?: boolean }) {
  return (
    <details id={id} className={cn("group mt-3", className)}>
      <summary className={subtle
        ? "-ml-1 flex min-h-8 w-fit cursor-pointer list-none select-none items-center gap-1.5 rounded-control px-1 py-0.5 text-left text-meta font-medium text-ink-3 transition-colors duration-[var(--motion-fast)] hover:text-ink group-open:text-ink [&::-webkit-details-marker]:hidden"
        : "flex min-h-11 w-fit cursor-pointer list-none select-none items-center gap-1.5 rounded-control border border-line-strong bg-hover px-2.5 py-1 text-left text-meta font-bold text-ink-2 transition-colors duration-[var(--motion-fast)] hover:bg-hover-2 hover:text-ink group-open:bg-hover-2 group-open:text-ink sm:min-h-8 [&::-webkit-details-marker]:hidden"}>
        <CaretDownIcon width={14} height={14} className="-rotate-90 text-ink-3 transition-transform duration-[var(--motion-fast)] motion-reduce:transition-none group-open:rotate-0 group-open:text-ink-2" />
        {label}
      </summary>
      <div className={subtle ? "mt-1" : "mt-1 ml-[5px] border-l border-line pl-4 pb-1"}>
        {children}
      </div>
    </details>
  );
}
