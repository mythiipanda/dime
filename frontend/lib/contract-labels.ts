const CONTRACT_LABELS: Record<string, string> = {
  "DVET-EXT": "designated veteran extension",
  "DRK-EXT": "designated rookie extension",
  "RK-2ND": "second-round rookie contract",
  MAX: "maximum contract",
  "MAX-EXT": "maximum extension",
  Veteran: "veteran contract",
  "Veteran Minimum": "minimum contract",
  "Free Agent": "free-agent contract",
};

export function contractLabel(tag: string | null | undefined): string {
  if (!tag) return "type unavailable";
  if (CONTRACT_LABELS[tag]) return CONTRACT_LABELS[tag];
  if (/^[A-Z][A-Za-z0-9]*(?:[ -][A-Za-z0-9]+)*$/.test(tag) && /[a-z]/.test(tag)) return tag.toLowerCase();
  return "type unavailable";
}

const CONTRACT_NOUN_LABELS: Record<string, string> = {
  "DVET-EXT": "Designated veteran extension",
  "DRK-EXT": "Rookie-scale extension",
  "RK-2ND": "Second-round rookie deal",
  MAX: "Maximum deal",
  "MAX-EXT": "Maximum extension",
  Veteran: "Veteran deal",
  "Veteran Minimum": "Minimum deal",
};

export function contractNounLabel(
  tag: string | null | undefined,
  { underContract }: { underContract: boolean },
): string | null {
  if (!tag || contractLabel(tag) === "type unavailable") return null;
  const exact = CONTRACT_NOUN_LABELS[tag];
  if (exact) return exact;
  const source = tag.trim().replace(/\s+/g, " ");
  const lower = source.toLowerCase();
  if (/^free[- ]agent(?: contract)?$/.test(lower))
    return underContract ? null : "Free agent";
  if (lower.includes("supermax") || lower.includes("designated veteran"))
    return "Designated veteran extension";
  if (
    lower.includes("designated rookie") ||
    (lower.includes("rookie") && lower.includes("extension"))
  )
    return "Rookie-scale extension";
  if (lower.includes("second-round rookie") || lower.includes("second round rookie"))
    return "Second-round rookie deal";
  if (lower.includes("rookie-scale") || lower.includes("rookie scale"))
    return "Rookie-scale deal";
  if (lower.includes("exhibit 10")) return "Exhibit 10 deal";
  if (lower.includes("two-way") || lower.includes("two way")) return "Two-way deal";
  if (lower.includes("sign and trade")) return "Sign-and-trade deal";
  if (lower.includes("maximum") && lower.includes("extension")) return "Maximum extension";
  if (lower.includes("maximum")) return "Maximum deal";
  if (lower.includes("minimum")) return "Minimum deal";
  if (lower.includes("veteran") && lower.includes("extension")) return "Veteran extension";
  if (lower.includes("veteran")) return "Veteran deal";
  return null;
}

const FA_TYPE_LABELS: Record<string, string> = {
  ufa: "unrestricted",
  rfa: "restricted",
  team_option: "team option",
  player_option: "player option",
  two_way: "two-way",
  non_guaranteed: "non-guaranteed",
};

export function faTypeLabel(tag: string | null | undefined): string {
  if (!tag) return "free-agent type unavailable";
  return FA_TYPE_LABELS[tag] ?? "free-agent type unavailable";
}

const EXACTNESS_LABELS: Record<string, string> = {
  exact: "exact",
  derived: "estimated",
  proxy: "approximate",
  unresolved: "unresolved",
  unvalidated: "unverified",
  scenario_derived: "scenario estimate",
  user_declared: "user-entered",
};

export function exactnessLabel(value: string | null | undefined): string {
  if (!value) return "not declared";
  return EXACTNESS_LABELS[value] ?? "not declared";
}

export function exactnessNote(value: string | null | undefined): string | null {
  if (!value || value === "exact") return null;
  return EXACTNESS_LABELS[value] ?? null;
}

const RESTRICTION_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  trigger: "Would trigger",
  inactive: "Not triggered",
  prohibited: "Prohibited",
};

export function restrictionStatusLabel(value: string | null | undefined): string {
  if (!value) return "Status unavailable";
  return RESTRICTION_STATUS_LABELS[value] ?? "Status unavailable";
}

export function hardCapLabel(hardCap: string): string {
  const normalized = hardCap.replace(/_/g, " ").trim();
  const lower = normalized.toLowerCase();
  if (lower.includes("first apron") || lower.includes("apron 1") || lower.includes("ntmle") || lower.includes("bae") || lower === "mle apron") return "first apron";
  if (lower.includes("second apron") || lower.includes("apron 2") || lower.includes("tmle")) return "second apron";
  return normalized;
}
