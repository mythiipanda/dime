"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { resolveEntities } from "../../lib/api";
import { searchStoredNotebooks } from "../../lib/notebook-store";

export type PaletteEntry = {
  id: string;
  label: string;
  kind: "view" | "action";
  run: () => void;
  detail?: string;
  group?: string;
  keywords?: string[];
};

type EntityKind = "player" | "team";
type EntityHit = { id: number; name: string; abbreviation?: string };
type PaletteResult = PaletteEntry & { group: string; detail?: string; score: number };

function fold(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

function words(value: string): string[] {
  return fold(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function scoreText(text: string, query: string): number {
  const target = fold(text);
  const needle = fold(query);
  if (!needle) return 1;
  if (!target) return 0;
  if (target === needle) return 140;
  if (target.startsWith(needle)) return 115 - Math.min(20, target.length - needle.length);
  const targetWords = words(target);
  const queryWords = words(needle);
  if (queryWords.length && queryWords.every(part => targetWords.some(word => word.startsWith(part)))) return 88 - Math.min(18, targetWords.length * 2);
  if (target.includes(needle)) return 48;
  return 0;
}

function scoreEntry(entry: PaletteEntry, query: string): number {
  if (!fold(query)) return 1;
  const label = scoreText(entry.label, query);
  const keyword = Math.max(0, ...(entry.keywords ?? []).map(value => scoreText(value, query) - 8));
  return Math.max(label, keyword);
}

function groupRank(group: string): number {
  if (group === "Views") return 0;
  if (group === "Conversations") return 1;
  if (group === "Actions") return 2;
  if (group === "Boards" || group === "Recent boards") return 3;
  if (group === "Notebooks" || group === "Recent notebooks") return 4;
  if (group === "Players") return 5;
  if (group === "Teams") return 6;
  return 7;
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
  const [notebookHits, setNotebookHits] = useState<{ id: string; title: string; updated_at?: string }[]>([]);
  const [notebooksLoading, setNotebooksLoading] = useState(false);
  const [notebooksError, setNotebooksError] = useState(false);
  const [notebookAttempt, setNotebookAttempt] = useState(0);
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
    setNotebookHits([]);
    setNotebooksLoading(false);
    setNotebooksError(false);
    setNotebookAttempt(0);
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

  useEffect(() => {
    if (!open || !onOpenNotebook || query.trim().length < 2) {
      setNotebookHits([]);
      setNotebooksLoading(false);
      setNotebooksError(false);
      return;
    }
    let cancelled = false;
    setNotebooksLoading(true);
    setNotebooksError(false);
    const timer = setTimeout(() => {
      void searchStoredNotebooks(query.trim(), 8).then((hits) => {
        if (cancelled) return;
        setNotebookHits(hits.map((hit) => ({ id: hit.object_id, title: hit.title ?? "Untitled notebook", updated_at: hit.updated_at })));
        setNotebooksLoading(false);
      }).catch(() => {
        if (cancelled) return;
        setNotebookHits([]);
        setNotebooksLoading(false);
        setNotebooksError(true);
      });
    }, 140);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, onOpenNotebook, query, notebookAttempt]);

  const results = useMemo<PaletteResult[]>(() => {
    const staticResults = entries
      .map((entry, order) => ({ entry, order, score: scoreEntry(entry, query) }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .map(({ entry, score }) => ({
        ...entry,
        score,
        group: entry.group ?? (entry.kind === "view" ? "Views" : "Actions"),
      }));
    const matchingBoards = (boards ?? [])
      .map((board, order) => ({ board, order, score: scoreText(board.title, query) }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || (b.board.updated_at ?? "").localeCompare(a.board.updated_at ?? "") || a.order - b.order)
      .slice(0, query.trim() ? 5 : 3)
      .map(({ board, score }) => ({
        id: `board-${board.id}`,
        label: board.title,
        kind: "view" as const,
        group: query.trim() ? "Boards" : "Recent boards",
        detail: "Saved board",
        score,
        run: () => onOpenBoard?.(board.id),
      }));
    const notebookPool: { id: string; title: string; updated_at?: string }[] = [];
    const seenNotebooks = new Set<string>();
    for (const notebook of [...notebookHits, ...(notebooks ?? [])]) {
      if (seenNotebooks.has(notebook.id)) continue;
      seenNotebooks.add(notebook.id);
      notebookPool.push(notebook);
    }
    const matchingNotebooks = notebookPool
      .map((notebook, order) => ({ notebook, order, score: scoreText(notebook.title, query) }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || (b.notebook.updated_at ?? "").localeCompare(a.notebook.updated_at ?? "") || a.order - b.order)
      .slice(0, query.trim() ? 5 : 3)
      .map(({ notebook, score }) => ({ id: `notebook-${notebook.id}`, label: notebook.title, kind: "view" as const, group: query.trim() ? "Notebooks" : "Recent notebooks", detail: "Saved notebook", score, run: () => onOpenNotebook?.(notebook.id) }));
    const savedResults = [...matchingBoards, ...matchingNotebooks];
    if (!onEntity || query.trim().length < 2) {
      if (!query.trim()) return [...savedResults, ...staticResults];
      return [...savedResults, ...staticResults].sort((a, b) => groupRank(a.group) - groupRank(b.group) || b.score - a.score);
    }
    const players = entities.players
      .map((hit, order) => ({ hit, order, score: Math.max(1, scoreText(hit.name, query)) }))
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .map(({ hit, score }) => ({
        id: `player-${hit.id}`,
        label: hit.name,
        kind: "view" as const,
        group: "Players",
        detail: "History",
        score,
        run: () => onEntity("player", hit),
      }));
    const teams = entities.teams
      .map((hit, order) => ({ hit, order, score: Math.max(1, scoreText(hit.name, query)) }))
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .map(({ hit, score }) => ({
        id: `team-${hit.id}`,
        label: hit.name,
        kind: "view" as const,
        group: "Teams",
        detail: "Cap sheet",
        score,
        run: () => onEntity("team", hit),
      }));
    return [...staticResults, ...players, ...teams, ...savedResults].sort((a, b) => groupRank(a.group) - groupRank(b.group) || b.score - a.score);
  }, [entries, entities, onEntity, query, boards, notebooks, notebookHits, onOpenBoard, onOpenNotebook]);

  const grouped = useMemo(() => {
    const groups: { name: string; items: { entry: PaletteResult; index: number }[] }[] = [];
    results.forEach((entry, index) => {
      let group = groups.find(item => item.name === entry.group);
      if (!group) {
        group = { name: entry.group, items: [] };
        groups.push(group);
      }
      group.items.push({ entry, index });
    });
    return groups;
  }, [results]);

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

  const move = (next: number | ((current: number) => number)) => {
    setActive(current => {
      if (!results.length) return 0;
      const value = typeof next === "function" ? next(current) : next;
      return Math.max(0, Math.min(results.length - 1, value));
    });
  };

  const onKey = (event: React.KeyboardEvent) => {
    if (event.target !== inputRef.current) return;
    const key = event.key;
    const plainCtrl = event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
    if (key === "ArrowDown" || (plainCtrl && key.toLowerCase() === "n")) {
      event.preventDefault();
      move(current => (current + 1) % Math.max(1, results.length));
    } else if (key === "ArrowUp" || (plainCtrl && key.toLowerCase() === "p")) {
      event.preventDefault();
      move(current => (current - 1 + results.length) % Math.max(1, results.length));
    } else if (key === "Home" && !query) {
      event.preventDefault();
      move(0);
    } else if (key === "End" && !query) {
      event.preventDefault();
      move(results.length - 1);
    } else if (key === "Enter") {
      event.preventDefault();
      const selected = results[active];
      if (selected) run(selected);
    }
  };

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
        <DialogTitle className="sr-only">Search players, teams, views and actions</DialogTitle>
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
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="dime-palette-list"
            aria-activedescendant={results.length ? `dime-palette-${active}` : undefined}
            className="min-w-0 flex-1 bg-transparent text-ui text-ink outline-none placeholder:text-ink-3 [@media(pointer:coarse)]:text-body"
          />
          <DialogClose aria-label="Close command palette" className="shrink-0 rounded-md bg-field px-2 py-1 text-meta text-ink-2 shadow-hairline [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11">esc</DialogClose>
        </div>
        {(entitiesLoading || entitiesError || notebooksLoading || notebooksError) && <div className="border-t border-line px-3 py-2 text-meta">
          {entitiesLoading && query.trim().length >= 2 ? <span role="status" className="text-ink-3">Searching the league…</span> : null}
          {entitiesError ? <div role="alert" className="flex items-center justify-between gap-3 text-red">
            <span>Player and team search is unavailable.</span>
            <button type="button" className="shrink-0 rounded-full border border-line px-2 py-1 text-meta font-bold text-ink-2 hover:bg-field [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3" onClick={() => setEntityAttempt((current) => current + 1)}>Try again</button>
          </div> : null}
          {notebooksLoading && query.trim().length >= 2 ? <span role="status" className="text-ink-3">Searching notebooks…</span> : null}
          {notebooksError ? <div role="alert" className="flex items-center justify-between gap-3 text-red">
            <span>Notebook search is unavailable.</span>
            <button type="button" className="shrink-0 rounded-full border border-line px-2 py-1 text-meta font-bold text-ink-2 hover:bg-field [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3" onClick={() => setNotebookAttempt((current) => current + 1)}>Try again</button>
          </div> : null}
        </div>}
        <div ref={listRef} id="dime-palette-list" role="listbox" aria-label="Players, teams, views and actions" className="max-h-[46dvh] min-h-[116px] overflow-y-auto overscroll-contain p-1.5">
          {results.length === 0 && !entitiesLoading && !entitiesError && !notebooksLoading && !notebooksError && (
            <div role="option" aria-disabled="true" aria-selected="false" className="flex flex-col items-center justify-center gap-1 px-4 py-8">
              <span className="text-ui font-bold text-ink">No matches</span>
              <span className="text-meta text-ink-3">Try a player, team, view, or action.</span>
            </div>
          )}
          {grouped.map(group => <div role="group" aria-label={group.name} key={group.name}>
            <div className="px-2.5 pb-0.5 pt-1.5 text-meta font-bold text-ink-3">{group.name}</div>
            {group.items.map(({ entry, index }, groupIndex) => <button
              type="button"
              tabIndex={-1}
              role="option"
              id={`dime-palette-${index}`}
              aria-selected={index === active}
              aria-posinset={groupIndex + 1}
              aria-setsize={group.items.length}
              data-palette-index={index}
              key={entry.id}
              onClick={() => run(entry)}
              onMouseMove={() => setActive(index)}
              className={`flex min-h-[40px] w-full touch-manipulation select-none items-center gap-2.5 rounded-[8px] px-2.5 text-left text-ui transition-[background-color,color] duration-100 [@media(pointer:coarse)]:min-h-[44px] ${
                index === active ? "bg-hover-2 text-ink" : "text-ink-2"
              }`}
            >
              <span className="min-w-0 flex-1 truncate font-bold">{entry.label}</span>
              {entry.detail && <span className="shrink-0 text-meta text-ink-3">{entry.detail}</span>}
              {!entry.detail && entry.kind === "view" && <span className="shrink-0 text-meta text-ink-3">view</span>}
            </button>)}
          </div>)}
        </div>
        <div className="sr-only" aria-live="polite">{results.length} {results.length === 1 ? "result" : "results"}</div>
        <div className="flex items-center gap-3 px-3.5 py-2 text-meta text-ink-3">
          <span>Arrow keys or Ctrl+N/P navigate</span>
          <span>Enter open</span>
          <span>Esc close</span>
          <span className="hidden sm:inline">Ctrl/⌘ Alt arrows switch views</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
