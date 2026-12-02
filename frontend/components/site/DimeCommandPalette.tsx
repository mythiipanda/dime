"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { resolveEntities } from "../../lib/api";

export type PaletteEntry = {
  id: string;
  label: string;
  kind: "view" | "action";
  run: () => void;
};

type EntityKind = "player" | "team";
type EntityHit = { id: number; name: string; abbreviation?: string };
type PaletteResult = PaletteEntry & { group: string; detail?: string };

function fuzzy(hay: string, needle: string): boolean {
  const h = hay.toLowerCase();
  const n = needle.toLowerCase().trim();
  if (!n) return true;
  let j = 0;
  for (let i = 0; i < h.length && j < n.length; i++) {
    if (h[i] === n[j]) j++;
  }
  return j === n.length;
}

export default function DimeCommandPalette({
  open,
  entries,
  onClose,
  onEntity,
  boards,
  onOpenBoard,
  notebooks,
  onOpenNotebook,
}: {
  open: boolean;
  entries: PaletteEntry[];
  onClose: () => void;
  onEntity?: (kind: EntityKind, hit: EntityHit) => void;
  boards?: { id: string; title: string; updated_at?: string }[];
  onOpenBoard?: (id: string) => void;
  notebooks?: { id: string; title: string; updated_at?: string }[];
  onOpenNotebook?: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [entities, setEntities] = useState<{ players: EntityHit[]; teams: (EntityHit & { abbreviation?: string })[] }>({ players: [], teams: [] });
  const [entitiesLoading, setEntitiesLoading] = useState(false);
  const [entitiesError, setEntitiesError] = useState(false);
  const [entityAttempt, setEntityAttempt] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    setEntities({ players: [], teams: [] });
    setEntitiesLoading(false);
    setEntitiesError(false);
    setEntityAttempt(0);
  }, [open]);

  useEffect(() => {
    if (!open || !onEntity || query.trim().length < 2) {
      setEntities({ players: [], teams: [] });
      setEntitiesLoading(false);
      setEntitiesError(false);
      return;
    }
    let cancelled = false;
    setEntitiesLoading(true);
    setEntitiesError(false);
    const timer = setTimeout(() => {
      void resolveEntities(query.trim(), 4).then((hits) => {
        if (cancelled) return;
        setEntities({
          players: hits.players.map((hit) => ({ id: hit.id, name: hit.name })),
          teams: hits.teams.map((hit) => ({ id: hit.id, name: hit.name, abbreviation: hit.abbreviation })),
        });
        setEntitiesLoading(false);
      }).catch(() => {
        if (cancelled) return;
        setEntities({ players: [], teams: [] });
        setEntitiesLoading(false);
        setEntitiesError(true);
      });
    }, 140);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, onEntity, query, entityAttempt]);

  const results = useMemo<PaletteResult[]>(() => {
    const staticResults = entries
      .filter((entry) => fuzzy(entry.label, query))
      .map((entry) => ({ ...entry, group: entry.kind === "view" ? "Views" : "Actions" }));
    const matchingBoards = (boards ?? [])
      .filter((board) => fuzzy(board.title, query))
      .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
      .slice(0, query.trim() ? 5 : 3)
      .map((board) => ({
        id: `board-${board.id}`,
        label: board.title,
        kind: "view" as const,
        group: query.trim() ? "Boards" : "Recent boards",
        detail: "Saved board",
        run: () => onOpenBoard?.(board.id),
      }));
    const matchingNotebooks = (notebooks ?? [])
      .filter((notebook) => fuzzy(notebook.title, query))
      .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
      .slice(0, query.trim() ? 5 : 3)
      .map((notebook) => ({ id: `notebook-${notebook.id}`, label: notebook.title, kind: "view" as const, group: query.trim() ? "Notebooks" : "Recent notebooks", detail: "Saved notebook", run: () => onOpenNotebook?.(notebook.id) }));
    if (!onEntity || query.trim().length < 2) return [...matchingBoards, ...matchingNotebooks, ...staticResults];
    const players = entities.players.map((hit) => ({
      id: `player-${hit.id}`,
      label: hit.name,
      kind: "view" as const,
      group: "Players",
      detail: "History",
      run: () => onEntity("player", hit),
    }));
    const teams = entities.teams.map((hit) => ({
      id: `team-${hit.id}`,
      label: hit.name,
      kind: "view" as const,
      group: "Teams",
      detail: "Cap sheet",
      run: () => onEntity("team", hit),
    }));
    return [...players, ...teams, ...matchingBoards, ...matchingNotebooks, ...staticResults];
  }, [entries, entities, onEntity, query, boards, notebooks, onOpenBoard, onOpenNotebook]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (active < results.length) return;
    setActive(0);
  }, [active, results.length]);

  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-palette-index="${active}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const run = (entry: PaletteResult) => {
    onClose();
    entry.run();
  };

  const onKey = (event: React.KeyboardEvent) => {
    if (event.target !== inputRef.current) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => (results.length ? (current + 1) % results.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => (results.length ? (current - 1 + results.length) % results.length : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const selected = results[active];
      if (selected) run(selected);
    }
  };

  let previousGroup = "";

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <DialogContent onOpenAutoFocus={event => {
        returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        event.preventDefault();
        inputRef.current?.focus();
      }} onCloseAutoFocus={event => {
        if (!returnFocusRef.current?.isConnected) return;
        event.preventDefault();
        returnFocusRef.current.focus({ preventScroll: true });
      }} onKeyDown={onKey} className="overflow-x-hidden">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Search players, teams, views and actions. Use arrow keys to navigate and Enter to open.</DialogDescription>
        <div className="flex h-12 items-center gap-2 px-3.5">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--ink-3)" strokeWidth="2" strokeLinecap="round" className="shrink-0">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Jayson Tatum, Celtics, cap"
            aria-label="Search players, teams, views, and actions"
            role="combobox"
            aria-expanded="true"
            aria-controls="dime-palette-list"
            aria-activedescendant={results.length ? `dime-palette-${active}` : undefined}
            className="min-w-0 flex-1 bg-transparent text-ui text-ink outline-none placeholder:text-ink-3 [@media(pointer:coarse)]:text-body"
          />
          <DialogClose aria-label="Close command palette" className="shrink-0 rounded-md bg-field px-2 py-1 text-meta text-ink-2 shadow-hairline [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11">esc</DialogClose>
        </div>
        <div ref={listRef} id="dime-palette-list" role="listbox" aria-label="Players, teams, views and actions" className="max-h-[46dvh] min-h-[116px] overflow-y-auto overscroll-contain p-1.5">
          {entitiesError && (
            <div role="alert" className="flex items-center justify-between gap-3 px-3 py-2 text-meta text-red">
              <span>Player and team search is unavailable.</span>
              <button type="button" className="shrink-0 rounded-[6px] border border-line px-2 py-1 text-meta font-bold text-ink-2 hover:bg-field" onClick={() => setEntityAttempt((current) => current + 1)}>Try again</button>
            </div>
          )}
          {results.length === 0 && !entitiesLoading && !entitiesError && (
            <div className="flex flex-col items-center justify-center gap-1 px-4 py-8">
              <span className="text-ui font-bold text-ink">No matches</span>
              <span className="text-meta text-ink-3">Try a player, team, view, or action.</span>
            </div>
          )}
          {entitiesLoading && query.trim().length >= 2 && (
            <div role="status" className="px-3 py-2 text-meta text-ink-3">Searching the league…</div>
          )}
          {results.map((entry, index) => {
            const groupHeading = entry.group !== previousGroup ? entry.group : null;
            previousGroup = entry.group;
            return (
              <div key={entry.id}>
                {groupHeading && <div className="px-2.5 pb-0.5 pt-1.5 text-meta font-bold text-ink-3">{groupHeading}</div>}
                <button
                  type="button"
                  tabIndex={-1}
                  role="option"
                  id={`dime-palette-${index}`}
                  aria-selected={index === active}
                  data-palette-index={index}
                  onClick={() => run(entry)}
                  onMouseMove={() => setActive(index)}
                  className={`flex min-h-[40px] w-full touch-manipulation select-none items-center gap-2.5 rounded-[8px] px-2.5 text-left text-ui transition-[background-color,color] duration-100 [@media(pointer:coarse)]:min-h-[44px] ${
                    index === active ? "bg-hover-2 text-ink" : "text-ink-2"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate font-bold">{entry.label}</span>
                  {entry.detail && <span className="shrink-0 text-meta text-ink-3">{entry.detail}</span>}
                  {!entry.detail && entry.kind === "view" && <span className="shrink-0 text-meta text-ink-3">view</span>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-3 px-3.5 py-2 text-meta text-ink-3">
          <span>Arrow keys navigate</span>
          <span>Enter open</span>
          <span>Esc close</span>
          <span className="hidden sm:inline">Ctrl Alt arrows switch views</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
