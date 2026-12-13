export type ExcerptWindow = {
  text: string;
  matchStart: number;
  matchEnd: number;
};

export type ExcerptMeasure = (text: string, weight?: number) => number;

function validWindow(text: string, matchStart: number, matchEnd: number): boolean {
  return Number.isInteger(matchStart) && Number.isInteger(matchEnd) && matchStart >= 0 && matchEnd > matchStart && matchEnd <= text.length;
}

export function excerptWindow(text: string, matchStart: number, matchEnd: number): ExcerptWindow {
  return validWindow(text, matchStart, matchEnd) ? { text, matchStart, matchEnd } : { text, matchStart: 0, matchEnd: 0 };
}

export function excerptWidth(window: ExcerptWindow, measure: ExcerptMeasure): number {
  if (!validWindow(window.text, window.matchStart, window.matchEnd)) return measure(window.text, 400);
  return measure(window.text.slice(0, window.matchStart), 400)
    + measure(window.text.slice(window.matchStart, window.matchEnd), 650)
    + measure(window.text.slice(window.matchEnd), 400);
}

function trimLeft(core: string, lo: number, limit: number): number {
  const next = Math.min(lo + 1, limit);
  const space = core.indexOf(" ", next);
  let out = space !== -1 && space + 1 <= limit ? space + 1 : next;
  while (out < limit && core[out] === " ") out += 1;
  return Math.min(out, limit);
}

function trimRight(core: string, hi: number, limit: number): number {
  const next = Math.max(hi - 1, limit);
  const space = core.lastIndexOf(" ", next);
  const out = space >= limit ? space : next;
  return Math.max(out, limit);
}

function windowWidth(core: string, lo: number, hi: number, matchStart: number, matchEnd: number, leftEllipsis: boolean, rightEllipsis: boolean, measure: ExcerptMeasure): number {
  const body = core.slice(lo, hi);
  const width = excerptWidth({ text: body, matchStart: matchStart - lo, matchEnd: matchEnd - lo }, measure);
  return width + (leftEllipsis ? measure("…", 400) : 0) + (rightEllipsis ? measure("…", 400) : 0);
}

export function fitExcerptToWidth(text: string, matchStart: number, matchEnd: number, maxWidth: number, measure: ExcerptMeasure): ExcerptWindow {
  if (!validWindow(text, matchStart, matchEnd) || maxWidth <= 0) return excerptWindow(text, matchStart, matchEnd);
  let core = text;
  let start = matchStart;
  let end = matchEnd;
  const hadLeftEllipsis = core.startsWith("…");
  if (hadLeftEllipsis) {
    core = core.slice(1);
    start -= 1;
    end -= 1;
  }
  const hadRightEllipsis = core.endsWith("…") && end < core.length;
  if (hadRightEllipsis) core = core.slice(0, -1);
  if (!validWindow(core, start, end)) return excerptWindow(text, matchStart, matchEnd);
  let lo = 0;
  let hi = core.length;
  const widthNow = () => windowWidth(core, lo, hi, start, end, hadLeftEllipsis || lo > 0, hadRightEllipsis || hi < core.length, measure);
  let guard = core.length * 2 + 8;
  while (widthNow() > maxWidth && guard > 0) {
    guard -= 1;
    const canLeft = lo < start;
    const canRight = hi > end;
    if (!canLeft && !canRight) break;
    const leftSize = start - lo;
    const rightSize = hi - end;
    if (canLeft && (leftSize >= rightSize || !canRight)) lo = trimLeft(core, lo, start);
    else hi = trimRight(core, hi, end);
  }
  const body = core.slice(lo, hi);
  const leftEllipsis = hadLeftEllipsis || lo > 0;
  const rightEllipsis = hadRightEllipsis || hi < core.length;
  const prefix = leftEllipsis ? "…" : "";
  return {
    text: prefix + body + (rightEllipsis ? "…" : ""),
    matchStart: start - lo + prefix.length,
    matchEnd: end - lo + prefix.length,
  };
}
