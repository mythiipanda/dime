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


export function columnSnapDelta(wrapper: HTMLElement, targetCell: HTMLElement): number {
  const row = targetCell.parentElement;
  const cells = row ? Array.from(row.querySelectorAll("td")) : [];
  const firstCell = cells[0];
  const pinnedWidth = firstCell?.getBoundingClientRect().width ?? 0;
  const wrapRect = wrapper.getBoundingClientRect();
  const freeLeft = wrapRect.left + pinnedWidth + 2;
  const cellRect = targetCell.getBoundingClientRect();
  const current = wrapper.scrollLeft;
  let minimal = 0;
  if (cellRect.left < freeLeft) {
    minimal = cellRect.left - freeLeft;
  } else if (cellRect.right > wrapRect.right + 1) {
    minimal = cellRect.right - wrapRect.right + 4;
    const maxBeforePinned = cellRect.left - freeLeft;
    if (minimal > maxBeforePinned) minimal = maxBeforePinned;
  }
  const desired = current + minimal;
  let deltaX = minimal;
  if (cells.length > 2) {
    const contentX = (rect: DOMRect) => rect.left - wrapRect.left + current;
    const targetStart = contentX(cellRect);
    const targetEnd = targetStart + cellRect.width;
    const fits = (scroll: number) =>
      targetStart >= scroll + pinnedWidth && targetEnd <= scroll + wrapRect.width;
    const maxScroll = Math.max(0, wrapper.scrollWidth - wrapper.clientWidth);
    const pickBoundary = (limit: number) => {
      let best: number | null = null;
      for (let i = 1; i < cells.length; i += 1) {
        const boundaryScroll = contentX(cells[i].getBoundingClientRect()) - pinnedWidth;
        if (boundaryScroll < -1 || boundaryScroll > limit + 1) continue;
        if (!fits(boundaryScroll)) continue;
        if (best === null || Math.abs(boundaryScroll - desired) < Math.abs(best - desired)) best = boundaryScroll;
      }
      return best;
    };
    let best = pickBoundary(maxScroll);
    if (best === null) {
      const extended = pickBoundary(Number.POSITIVE_INFINITY);
      if (extended !== null && extended > maxScroll + 1) {
        const padding = parseFloat(getComputedStyle(wrapper).paddingRight) || 0;
        wrapper.style.paddingRight = `${padding + Math.ceil(extended - maxScroll) + 2}px`;
        best = extended;
      }
    }
    if (best !== null) deltaX = best - current;
  }
  return deltaX;
}

export function panWithinTranscript(element: HTMLElement, horizontalTarget?: HTMLElement | null) {
  const behavior = scrollBehaviorNow();
  const transcript = element.closest<HTMLElement>(".conversation");
  const wrapper = element.closest<HTMLElement>(".source-table-wrap");
  if (!wrapper) {
    if (transcript) {
      const rect = element.getBoundingClientRect();
      const shell = transcript.getBoundingClientRect();
      const delta = rect.top - shell.top - (shell.height - rect.height) / 2;
      if (Math.abs(delta) > 2) transcript.scrollBy({ top: delta, behavior });
    }
    return;
  }
  const wrapRect = wrapper.getBoundingClientRect();
  const rowRect = element.getBoundingClientRect();
  const headerHeight = wrapper.querySelector("thead tr")?.getBoundingClientRect().height ?? 0;
  const topBound = wrapRect.top + headerHeight + 4;
  let deltaY = 0;
  if (rowRect.top < topBound) deltaY = rowRect.top - topBound;
  else if (rowRect.bottom > wrapRect.bottom - 2) deltaY = rowRect.bottom - wrapRect.bottom + 4;
  const deltaX = horizontalTarget ? columnSnapDelta(wrapper, horizontalTarget) : 0;
  if (transcript) {
    const shell = transcript.getBoundingClientRect();
    const clearance = 22 + 24;
    const headerTargetTop = shell.top + clearance;
    let delta = 0;
    if (wrapRect.top < headerTargetTop) {
      delta = wrapRect.top - headerTargetTop;
    } else if (wrapRect.bottom > shell.bottom - 10) {
      delta = Math.min(wrapRect.bottom - shell.bottom + 10, wrapRect.top - headerTargetTop);
    }
    if (Math.abs(delta) > 2) transcript.scrollBy({ top: delta, behavior });
  }
  const finalY = Math.abs(deltaY) > 2 ? deltaY : 0;
  const finalX = Math.abs(deltaX) > 2 ? deltaX : 0;
  if (finalY !== 0 || finalX !== 0) wrapper.scrollBy({ top: finalY, left: finalX, behavior });
}