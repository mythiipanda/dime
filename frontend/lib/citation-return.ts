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

function scrollBehaviorNow(): ScrollBehavior {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

export function panWithinTranscript(element: HTMLElement, horizontalTarget?: HTMLElement | null) {
  const transcript = element.closest<HTMLElement>(".conversation");
  if (transcript) {
    const rect = element.getBoundingClientRect();
    const shell = transcript.getBoundingClientRect();
    const delta = rect.top - shell.top - (shell.height - rect.height) / 2;
    if (Math.abs(delta) > 2) transcript.scrollBy({ top: delta, behavior: scrollBehaviorNow() });
  }
  if (!horizontalTarget) return;
  const wrapper = horizontalTarget.closest<HTMLElement>(".source-table-wrap");
  if (!wrapper) return;
  const cellRect = horizontalTarget.getBoundingClientRect();
  const wrapRect = wrapper.getBoundingClientRect();
  const deltaX = cellRect.left - wrapRect.left - (wrapRect.width - cellRect.width) / 2;
  if (Math.abs(deltaX) > 2) wrapper.scrollBy({ left: deltaX, behavior: scrollBehaviorNow() });
}
