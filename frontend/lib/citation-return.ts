type CitationReturnListener = () => void;

let activeChipId: string | null = null;
const listeners = new Set<CitationReturnListener>();

function emit() {
  for (const listener of listeners) listener();
}

export function showCitationReturn(chipId: string) {
  activeChipId = chipId;
  emit();
}

export function clearCitationReturn() {
  if (!activeChipId) return;
  activeChipId = null;
  emit();
}

export function getCitationReturn(): string | null {
  return activeChipId;
}

export function subscribeCitationReturn(listener: CitationReturnListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
