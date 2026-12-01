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
  if (!tag) return "contract type unavailable";
  if (CONTRACT_LABELS[tag]) return CONTRACT_LABELS[tag];
  if (/^[A-Z][A-Za-z0-9]*(?:[ -][A-Za-z0-9]+)*$/.test(tag) && /[a-z]/.test(tag)) return tag;
  return "contract type unavailable";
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

export function humanizeMachineLabel(value: string | null | undefined, fallback = "Not declared"): string {
  if (!value) return fallback;
  if (!/[_A-Z]/.test(value)) return value;
  const words = value.replace(/_/g, " ").trim();
  return words ? words : fallback;
}
