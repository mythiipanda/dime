import { provenanceLine } from "@/lib/provenance";

export function reportProvenanceLine(table: string | null | undefined, asOf: string | null | undefined): string {
  return provenanceLine(table, asOf).replace(" · as of ", ", as of ");
}
