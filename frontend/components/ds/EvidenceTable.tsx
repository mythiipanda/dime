import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

type EvidenceAlignment = { numeric?: boolean };

export function EvidenceTh({ numeric = false, className, ...props }: ComponentPropsWithoutRef<"th"> & EvidenceAlignment) {
  return <th {...props} className={cn("ds-table-header", className, numeric ? "text-right tabular-nums" : "text-left")} />;
}

export function EvidenceTd({ numeric = false, className, ...props }: ComponentPropsWithoutRef<"td"> & EvidenceAlignment) {
  return <td {...props} className={cn(className, numeric ? "ds-data-cell text-right" : "text-left")} />;
}
