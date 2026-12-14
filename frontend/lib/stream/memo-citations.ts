import { humanizeSourceName, SOURCE_WORD_LABELS } from "@/lib/provenance";
import type { MemoAnchor } from "./artifact-types.generated";

interface MemoCitationGroup {
  ref: string;
  row: number;
  columns: Set<string>;
}

function groupAnchors(anchors: Array<MemoAnchor>): Array<MemoCitationGroup> {
  const groups = new Map<string, MemoCitationGroup>();
  for (const anchor of anchors) {
    const key = `${anchor.ref}#${anchor.row}`;
    let group = groups.get(key);
    if (!group) {
      group = { ref: anchor.ref, row: anchor.row, columns: new Set() };
      groups.set(key, group);
    }
    for (const column of anchor.columns ?? []) group.columns.add(column);
  }
  return [...groups.values()];
}

export function humanizeColumnName(raw: string): string {
  const words = String(raw ?? "").trim().replace(/[/_-]+/g, " ").split(/\s+/).filter(Boolean)
    .map((word) => SOURCE_WORD_LABELS[word.toLowerCase()] ?? word.toLowerCase());
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function memoCitationText(anchors: Array<MemoAnchor> | undefined): string | undefined {
  if (!anchors?.length) return undefined;
  const entries = groupAnchors(anchors).map((group) => ({ group, label: humanizeSourceName(group.ref) }));
  const refsByLabel = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!refsByLabel.has(entry.label)) refsByLabel.set(entry.label, new Set());
    refsByLabel.get(entry.label)?.add(entry.group.ref);
  }
  return entries.map(({ group, label }) => {
    const collides = (refsByLabel.get(label)?.size ?? 0) > 1;
    const parts = [collides ? `${label} (${group.ref})` : label, `Row ${group.row + 1}`];
    if (group.columns.size) parts.push([...group.columns].map(humanizeColumnName).join(", "));
    return parts.join(" · ");
  }).join("; ");
}

export function memoCitationRaw(anchors: Array<MemoAnchor> | undefined): string | undefined {
  if (!anchors?.length) return undefined;
  return groupAnchors(anchors).map((group) => {
    const columns = [...group.columns].join(", ");
    return `${group.ref} row ${group.row}${columns ? ` (${columns})` : ""}`;
  }).join("; ");
}
