export interface RailTitle {
  text: string;
  stripped: boolean;
}

function commonPrefixLength(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i += 1;
  return i;
}

function wordAlignedCut(label: string, length: number): number {
  if (length <= 0) return 0;
  const space = label.lastIndexOf(" ", length);
  return space > 0 ? space + 1 : 0;
}

const MIN_SHARED_PREFIX = 8;
const MIN_TAIL_CHARS = 3;

export function distinguishingTitle(label: string, others: string[]): RailTitle {
  let cut = 0;
  for (const other of others) {
    if (other === label) continue;
    cut = Math.max(cut, wordAlignedCut(label, commonPrefixLength(label, other)));
  }
  const tail = label.slice(cut);
  if (cut >= MIN_SHARED_PREFIX && tail.trim().length >= MIN_TAIL_CHARS) {
    return { text: `…${tail}`, stripped: true };
  }
  return { text: label, stripped: false };
}

export function railTitles(labels: string[]): RailTitle[] {
  return labels.map((label, index) => distinguishingTitle(label, labels.filter((_, other) => other !== index)));
}

export function truncateAtWordBoundary(measure: (text: string) => number, text: string, width: number): string {
  if (width <= 0 || measure(text) <= width) return text;
  const words = text.split(/\s+/).filter(Boolean);
  let kept = "";
  for (const word of words) {
    const candidate = kept ? `${kept} ${word}` : word;
    if (measure(`${candidate}…`) > width) break;
    kept = candidate;
  }
  if (!kept) return text;
  return `${kept}…`;
}

export function railDate(iso?: string): string | null {
  if (!iso) return null;
  const stamp = new Date(iso);
  if (Number.isNaN(stamp.getTime())) return null;
  const now = new Date();
  const sameDay = stamp.getFullYear() === now.getFullYear() && stamp.getMonth() === now.getMonth() && stamp.getDate() === now.getDate();
  if (sameDay) return stamp.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return stamp.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function railTime(iso?: string): string | null {
  if (!iso) return null;
  const stamp = new Date(iso);
  if (Number.isNaN(stamp.getTime())) return null;
  return stamp.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
