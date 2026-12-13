type InjuryStatus = { label: string; tone: "red" | "orange" | "neutral"; rank: number };

export type AvailabilityEntry = {
  player: string;
  detail: string | null;
  status: InjuryStatus;
  index: number;
};

function injuryStatus(note: string): InjuryStatus | null {
  const text = note.toLowerCase();
  if (/\bout\b|won't play|will not play|inactive|sidelined|ruled out|(?:will|expected to)\s+miss/.test(text)) return { label: "Out", tone: "red", rank: 0 };
  if (/doubtful/.test(text)) return { label: "Doubtful", tone: "red", rank: 1 };
  if (/questionable|game-time|gameday/.test(text)) return { label: "Questionable", tone: "orange", rank: 2 };
  if (/day[- ]to[- ]day/.test(text)) return { label: "Day-to-day", tone: "orange", rank: 3 };
  if (/probable/.test(text)) return { label: "Probable", tone: "neutral", rank: 4 };
  return null;
}

function splitInjuryNote(note: string): { player: string | null; rest: string } {
  const paren = note.match(/^(.+?)\s*\(([^)]*)\)\s*(.*)$/);
  if (paren && paren[1].length <= 40) {
    return { player: `${paren[1].trim()} (${paren[2].trim()})`, rest: paren[3] };
  }
  const lead = note.match(/^(\p{Lu}[\p{L}'’.-]+(?:\s+\p{Lu}[\p{L}'’.-]+)+)\s+(?=[a-z])/u);
  if (lead && !/^The\s/.test(lead[1]) && lead[1].split(/\s+/).length <= 3 && lead[1].length <= 32) {
    return { player: lead[1], rest: note.slice(lead[1].length).trim() };
  }
  return { player: null, rest: note };
}

function sentenceCase(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  const capitalized = trimmed.replace(/^[a-z]/, letter => letter.toUpperCase());
  return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

function availabilityDetail(rest: string): string | null {
  let detail = rest.trim();
  detail = detail.replace(/^(?:is|remains|listed as|was)\s+(?:out|doubtful|questionable|probable|day[- ]to[- ]day)\b/i, "");
  detail = detail.replace(/^(?:won't|will not)\s+play\b/i, "");
  detail = detail.replace(/^is\s+expected\s+to\s+miss\b/i, "");
  detail = detail.replace(/^will\s+miss\b/i, "");
  detail = detail.replace(/^(?:is\s+)?(?:a\s+)?game[- ]time decision\b/i, "");
  detail = detail.replace(/^[\s,.;:–-]+/, "").replace(/^(?:and|but)\s+/i, "").trim();
  detail = detail.replace(/^for\s+the\s+remainder\s+of\s+(?:the\s+)?/i, "remainder of ");
  detail = detail.replace(/^for\s+(at least|approximately|about|another)(?=\s)/i, "$1");
  detail = detail.replace(/^for\s+(\d)/i, "$1");
  if (!detail) return null;
  if (/^(?:against|in\b|to play\b)/i.test(detail)) return null;
  if (/^for\s+(?!at least|approximately|about|another|\d|the remainder)/i.test(detail)) return null;
  const firstSentence = detail.match(/^[^.!?]+[.!?]?/)?.[0]?.trim() ?? detail;
  if (!/re-?evaluat|return|indefinitely|surgery|surgically|weeks?|months?|timeline|mri|imaging|cleared|practic|remainder/i.test(firstSentence)) return null;
  return sentenceCase(firstSentence);
}

function bySeverityThenFeedOrder(a: AvailabilityEntry, b: AvailabilityEntry) {
  return a.status.rank - b.status.rank || a.index - b.index;
}

function uniquePlayers(entries: AvailabilityEntry[]): AvailabilityEntry[] {
  const seen = new Set<string>();
  return entries.filter(entry => {
    const key = entry.player.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function availabilityEntries(entries: string[] | null): AvailabilityEntry[] {
  const parsed = (entries ?? []).flatMap((note, index) => {
    const status = injuryStatus(note);
    const { player, rest } = splitInjuryNote(note);
    if (!status || !player) return [];
    return [{ player, detail: availabilityDetail(rest), status, index }];
  });
  return uniquePlayers(parsed).sort(bySeverityThenFeedOrder);
}

function stringField(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function structuredAvailabilityEntries(rows: readonly Record<string, unknown>[] | null | undefined): AvailabilityEntry[] {
  const parsed = (rows ?? []).flatMap((row, index) => {
    const player = stringField(row, ["player", "PLAYER", "name", "displayName"]);
    if (!player || player === "?") return [];
    const statusText = stringField(row, ["status", "STATUS"]);
    const detailText = stringField(row, ["detail", "return_estimate", "RETURN_ESTIMATE", "note"]);
    const status = injuryStatus([statusText, detailText].filter(Boolean).join(" "));
    if (!status) return [];
    const injury = stringField(row, ["injury", "INJURY"]);
    const playerLabel = injury && injury.length <= 32 && !player.toLowerCase().includes(injury.toLowerCase()) ? `${player} (${injury})` : player;
    const parsedDetail = splitInjuryNote(detailText);
    const detail = availabilityDetail(parsedDetail.player ? parsedDetail.rest : detailText);
    return [{ player: playerLabel, detail, status, index }];
  });
  return uniquePlayers(parsed).sort(bySeverityThenFeedOrder);
}
