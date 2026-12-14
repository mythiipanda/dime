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
  const wrapper = element.closest<HTMLElement>(".source-table-wrap");
  if (!wrapper) return;
  const behavior = scrollBehaviorNow();
  const wrapRect = wrapper.getBoundingClientRect();
  const rowRect = element.getBoundingClientRect();
  const headerHeight = wrapper.querySelector("thead tr")?.getBoundingClientRect().height ?? 0;
  const topBound = wrapRect.top + headerHeight + 4;
  let deltaY = 0;
  if (rowRect.top < topBound) deltaY = rowRect.top - topBound;
  else if (rowRect.bottom > wrapRect.bottom - 2) deltaY = rowRect.bottom - wrapRect.bottom + 4;
  if (!horizontalTarget) {
    if (Math.abs(deltaY) > 2) wrapper.scrollBy({ top: deltaY, behavior });
    return;
  }
  const row = horizontalTarget.parentElement;
  const cells = row ? Array.from(row.querySelectorAll("td")) : [];
  const firstCell = cells[0];
  const pinnedWidth = firstCell?.getBoundingClientRect().width ?? 0;
  const freeLeft = wrapRect.left + pinnedWidth + 2;
  const cellRect = horizontalTarget.getBoundingClientRect();
  const current = wrapper.scrollLeft;
  let deltaX = 0;
  if (cellRect.left < freeLeft) {
    deltaX = cellRect.left - freeLeft;
  } else if (cellRect.right > wrapRect.right + 1) {
    deltaX = cellRect.right - wrapRect.right + 4;
    const maxBeforePinned = cellRect.left - freeLeft;
    if (deltaX > maxBeforePinned) deltaX = maxBeforePinned;
  }
  if (cells.length > 2) {
    const contentX = (rect: DOMRect) => rect.left - wrapRect.left + current;
    const targetStart = contentX(cellRect);
    const targetEnd = targetStart + cellRect.width;
    const fits = (scroll: number) =>
      targetStart >= scroll + pinnedWidth && targetEnd <= scroll + wrapRect.width;
    const desired = current + deltaX;
    let best: number | null = fits(desired) ? desired : null;
    for (let i = 1; i < cells.length; i += 1) {
      const boundaryScroll = contentX(cells[i].getBoundingClientRect()) - pinnedWidth;
      if (!fits(boundaryScroll)) continue;
      if (best === null || Math.abs(boundaryScroll - desired) < Math.abs(best - desired)) best = boundaryScroll;
    }
    if (best !== null) deltaX = best - current;
  }
  const finalY = Math.abs(deltaY) > 2 ? deltaY : 0;
  const finalX = Math.abs(deltaX) > 2 ? deltaX : 0;
  if (finalY !== 0 || finalX !== 0) wrapper.scrollBy({ top: finalY, left: finalX, behavior });
}
