import { humanizeMachineIdentifier, humanizeSourceName } from "@/lib/provenance";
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

function humanizeColumn(raw: string): string {
  const text = humanizeMachineIdentifier(raw);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function memoCitationText(anchors: Array<MemoAnchor> | undefined): string | undefined {
  if (!anchors?.length) return undefined;
  return groupAnchors(anchors).map((group) => {
    const parts = [humanizeSourceName(group.ref), `Row ${group.row + 1}`];
    if (group.columns.size) parts.push([...group.columns].map(humanizeColumn).join(", "));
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
