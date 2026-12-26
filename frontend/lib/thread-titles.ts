type RailMeasure = (text: string, weight?: number) => number;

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

function measuredPrefixLength(text: string, width: number, measure: RailMeasure, weight: number): number {
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measure(text.slice(0, mid), weight) <= width) low = mid;
    else high = mid - 1;
  }
  return low;
}

function visiblePrefixLength(label: string, width: number, measure: RailMeasure, weight: number): number {
  if (width <= 0 || measure(label, weight) <= width) return label.length;
  const words = label.split(/\s+/).filter(Boolean);
  let lines = 1;
  let line = "";
  let position = 0;
  let visible = 0;
  for (const word of words) {
    const wordStart = position === 0 ? position : position + 1;
    const candidate = line ? `${line} ${word}` : word;
    if (measure(candidate, weight) <= width) {
      line = candidate;
      visible = wordStart + word.length;
      position = visible;
      continue;
    }
    if (line) {
      if (lines >= 2) return visible;
      lines += 1;
      line = "";
    }
    if (measure(word, weight) <= width) {
      line = word;
      visible = wordStart + word.length;
      position = visible;
      continue;
    }
    const first = measuredPrefixLength(word, width, measure, weight);
    if (lines >= 2) return wordStart + first;
    lines += 1;
    return wordStart + first + measuredPrefixLength(word.slice(first), width, measure, weight);
  }
  return label.length;
}

function fitsTwoLines(text: string, width: number, measure: RailMeasure, weight: number): boolean {
  const fittingWidth = Math.max(24, width - 10);
  const words = text.split(/\s+/).filter(Boolean);
  let lines = 1;
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (measure(candidate, weight) <= fittingWidth) {
      line = candidate;
      continue;
    }
    if (line) lines += 1;
    if (lines > 2) return false;
    if (measure(word, weight) <= fittingWidth) {
      line = word;
      continue;
    }
    lines += Math.max(0, Math.ceil(measure(word, weight) / fittingWidth) - 1);
    if (lines > 2) return false;
    line = word;
  }
  return lines <= 2;
}

function shortenedCollisionTitles(labels: string[], sharedLength: number, width: number, measure: RailMeasure, weight: number): string[] {
  const question = labels.find(label => label.length === sharedLength && /[?!.]$/.test(label));
  if (question && labels.every(label => label === question || label.startsWith(question + " "))) {
    return labels.map(label => label === question ? label : label.slice(sharedLength).trim());
  }
  const tailStart = wordAlignedCut(labels[0], sharedLength);
  const tails = labels.map(label => label.slice(tailStart));
  const openingWords = labels[0].slice(0, tailStart).trimEnd().split(/\s+/).filter(Boolean);
  for (let start = 1; start < openingWords.length; start += 1) {
    const opening = openingWords.slice(start).join(" ");
    const candidates = tails.map(tail => `…${opening} ${tail}`);
    if (candidates.every(candidate => fitsTwoLines(candidate, width, measure, weight))) return candidates;
  }
  return tails.map(tail => `…${tail}`);
}

function union(parent: number[], index: number): number {
  let root = index;
  while (parent[root] !== root) root = parent[root];
  while (parent[index] !== index) {
    const next = parent[index];
    parent[index] = root;
    index = next;
  }
  return root;
}

const MIN_SHARED_PREFIX = 8;

function collisionGroups(labels: string[], width: number, measure: RailMeasure, weights: number[]): number[][] {
  const capacities = labels.map((label, index) => visiblePrefixLength(label, width, measure, weights[index] ?? 400));
  const parent = labels.map((_, index) => index);
  for (let a = 0; a < labels.length; a += 1) {
    for (let b = a + 1; b < labels.length; b += 1) {
      if (labels[a] === labels[b]) continue;
      if (capacities[a] >= labels[a].length && capacities[b] >= labels[b].length) continue;
      const shared = commonPrefixLength(labels[a], labels[b]);
      if (shared >= Math.min(capacities[a], capacities[b])) {
        const rootA = union(parent, a);
        const rootB = union(parent, b);
        if (rootA !== rootB) parent[rootB] = rootA;
      }
    }
  }
  const groups = new Map<number, number[]>();
  labels.forEach((_, index) => {
    const root = union(parent, index);
    groups.set(root, [...(groups.get(root) ?? []), index]);
  });
  return [...groups.values()];
}

export function collisionAwareTitles(labels: string[], width: number, measure: RailMeasure | null, weights: number[] = []): string[] {
  if (!measure || width <= 0 || labels.length < 2) return labels;
  let working = [...labels];
  for (let pass = 0; pass < 4; pass += 1) {
    const groups = collisionGroups(working, width, measure, weights);
    const next = [...working];
    for (const group of groups) {
      if (group.length < 2 || new Set(group.map(index => labels[index])).size < 2) continue;
      let shared = labels[group[0]].length;
      for (let a = 0; a < group.length; a += 1) {
        for (let b = a + 1; b < group.length; b += 1) shared = Math.min(shared, commonPrefixLength(labels[group[a]], labels[group[b]]));
      }
      const cut = wordAlignedCut(labels[group[0]], shared);
      if (cut < MIN_SHARED_PREFIX) continue;
      const weight = Math.max(...group.map(index => weights[index] ?? 400));
      const shortened = shortenedCollisionTitles(group.map(index => labels[index]), shared, width, measure, weight);
      group.forEach((index, position) => { next[index] = shortened[position]; });
    }
    if (next.every((title, index) => title === working[index])) return next;
    working = next;
  }
  return working;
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
