const CONTRACT_LABELS: Record<string, string> = {
  "DVET-EXT": "designated veteran extension",
  "DRK-EXT": "designated rookie extension",
  "RK-2ND": "second-round rookie contract",
  "Rookie Scale": "Rookie Scale",
  "Rookie Extension": "Rookie Extension",
  "Sign and Trade": "Sign and Trade",
  "Two-way": "Two-way",
  "Veteran": "veteran contract",
  "Veteran Minimum": "minimum contract",
  "Free Agent": "free-agent contract",
};

export function contractLabel(tag: string | null | undefined): string {
  if (!tag) return "contract";
  return CONTRACT_LABELS[tag] ?? "contract";
}
