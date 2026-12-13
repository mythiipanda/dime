import { humanizeProvenanceText } from "@/lib/provenance";

export function compareBlockError(error: string | null | undefined, fallback: string) {
  const text = humanizeProvenanceText(error).trim().replace(/[.\s]+$/, "");
  if (!text || text.length > 90 || /[{}\[\]<>]/.test(text)) return fallback;
  return text;
}
