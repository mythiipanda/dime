import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ChevronDown } from "lucide-react";

export function QuietDetails({ label, children, id, className = "" }: { label: ReactNode; children: ReactNode; id?: string; className?: string }) {
  return (
    <details id={id} className={cn("group mt-3", className)}>
      <summary className="flex min-h-11 w-fit cursor-pointer list-none select-none items-center gap-1.5 rounded-control border border-line-strong bg-hover px-2.5 py-1 text-left text-meta font-bold text-ink-2 transition-colors duration-100 hover:bg-hover-2 hover:text-ink group-open:bg-hover-2 group-open:text-ink sm:min-h-8 [&::-webkit-details-marker]:hidden">
        <ChevronDown width={11} height={11} strokeWidth={2.2} className="-rotate-90 text-ink-3 transition-transform duration-150 group-open:rotate-0 group-open:text-ink-2" />
        {label}
      </summary>
      <div className="mt-1 ml-[5px] border-l border-line pl-4 pb-1">
        {children}
      </div>
    </details>
  );
}
