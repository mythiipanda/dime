import { useLayoutEffect, useRef } from "react";
import { noteExcerpt, type Clip } from "./film";

export function FilmNote({ clip, query, mode }: { clip: Clip; query: string; mode: "excerpt" | "full" | "review" }) {
  const { notes } = clip;
  const { before, hit, rest } = noteExcerpt(notes, query, mode !== "excerpt");
  const text = <>{before}{hit && <mark className="bg-accent-tint font-medium text-accent-ink">{hit}</mark>}{rest}</>;
  const body = useRef<HTMLDivElement>(null);
  const review = mode === "review";
  const scroll = review || notes.length > 500 || notes.split("\n", 9).length > 8;
  const style = review ? "col-span-full max-h-[4lh] text-ui [@media(max-height:30rem)]:max-h-[3lh]"
    : `-mt-3 max-w-prose text-body ${scroll ? "max-h-64" : ""}`;
  useLayoutEffect(() => {
    const area = body.current;
    if (!area || !scroll) return;
    const match = area.querySelector("mark");
    area.scrollTop = match ? Math.max(0, match.offsetTop - area.clientHeight / 3) : 0;
  }, [scroll, query, clip]);

  if (mode === "excerpt") return <span className="col-span-full line-clamp-2 text-ui text-ink-2 [overflow-wrap:anywhere] @md:col-start-2">{text}</span>;
  return <div ref={body}
    className={`relative whitespace-pre-wrap [overflow-wrap:anywhere] ${style} ${scroll ? "overflow-y-auto" : ""}`}
    {...(scroll && { role: "region", "aria-label": review ? "Clip notes" : "Full notes", tabIndex: 0 })}>
    {text}
  </div>;
}
