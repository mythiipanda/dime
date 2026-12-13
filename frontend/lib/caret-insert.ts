export function caretInsertion(current: string, start: number, end: number, text: string): { next: string; caret: number } {
  const safeStart = Math.min(Math.max(0, start), current.length);
  const safeEnd = Math.min(Math.max(safeStart, end), current.length);
  const spaceBefore = safeStart > 0 && !/\s/.test(current[safeStart - 1]) ? " " : "";
  const spaceAfter = safeEnd < current.length && !/\s/.test(current[safeEnd]) ? " " : "";
  const insert = spaceBefore + text + spaceAfter;
  return { next: current.slice(0, safeStart) + insert + current.slice(safeEnd), caret: safeStart + insert.length };
}
