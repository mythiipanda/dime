"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { Command, CommandEmpty, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList, CommandStatus } from "@ui-sdk/react/command";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { resolveEntities } from "../../lib/api";
import { listStoredNotebooks } from "../../lib/notebook-store";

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

  useEffect(() => {
    if (!open) return;
    setQuery("");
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
    const controller = new AbortController();
    setNotebooksLoading(true);
    setNotebooksError(false);
    const timer = setTimeout(() => {
      void listStoredNotebooks({ search: query.trim(), limit: 8, signal: controller.signal }).then((hits) => {
        if (controller.signal.aborted) return;
        setNotebookHits(hits.map((hit) => ({ id: hit.object_id, title: hit.title ?? "Untitled notebook", updated_at: hit.updated_at })));
        setNotebooksLoading(false);
      }).catch(() => {
        if (controller.signal.aborted) return;
        setNotebookHits([]);
        setNotebooksLoading(false);
        setNotebooksError(true);
      });
    }, 140);
    return () => { controller.abort(); clearTimeout(timer); };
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

  const run = (entry: PaletteResult) => {
    onClose();
    entry.run();
  };

  const runAction = (value: string) => {
    const selected = results.find(entry => entry.id === value);
    if (selected) run(selected);
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const key = event.key.toLowerCase();
    const plainCtrl = event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
    const apple = /Mac|iPhone|iPad|iPod/.test(window.navigator.platform || window.navigator.userAgent);
    const reissue = (keyName: string, metaKey = false) => {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.dispatchEvent(new KeyboardEvent("keydown", { key: keyName, metaKey, bubbles: true, cancelable: true }));
    };
    if (plainCtrl && !apple && (key === "n" || key === "p")) {
      reissue(key === "n" ? "ArrowDown" : "ArrowUp");
    } else if ((event.key === "Home" || event.key === "End") && !query) {
      reissue(event.key === "Home" ? "ArrowUp" : "ArrowDown", true);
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
      }} className="overflow-x-hidden">
        <DialogTitle className="sr-only">{onEntity ? "Search players, teams, views and actions" : "Search projects, sources, views and actions"}</DialogTitle>
        <DialogDescription className="sr-only">Use arrow keys to navigate and Enter to open.</DialogDescription>
        <Command
          query={query}
          onQueryChange={(next, details) => {
            setQuery(next);
            if (details.reason === "escape-key") onClose();
          }}
          onAction={runAction}
          filter={false}
          autoHighlight
          loop
          status={entitiesLoading || notebooksLoading ? "loading" : entitiesError || notebooksError ? "error" : "idle"}
        >
          <div className="flex h-12 items-center gap-2 px-4">
            <MagnifyingGlassIcon width={16} height={16} aria-hidden="true" className="shrink-0 text-ink-3" />
            <CommandInput
              ref={inputRef}
              placeholder={onEntity ? "Jayson Tatum, Celtics, cap" : "Search projects, sources and saved work"}
              aria-label={onEntity ? "Search players, teams, views, and actions" : "Search projects, sources, views, and actions"}
              onKeyDown={onInputKeyDown}
              className="min-w-0 flex-1 bg-transparent text-ui text-ink outline-none placeholder:text-ink-3 [@media(pointer:coarse)]:text-body"
            />
            <DialogClose aria-label="Esc to close command palette" aria-keyshortcuts="Escape" className="shrink-0 rounded-md bg-field px-2 py-1 text-meta text-ink-2 shadow-hairline [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11">esc</DialogClose>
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
          <CommandList aria-label="Players, teams, views and actions" className="max-h-[46dvh] min-h-[116px] overflow-y-auto overscroll-contain p-2">
            {results.length === 0 && !entitiesLoading && !entitiesError && !notebooksLoading && !notebooksError && (
              <CommandEmpty className="flex flex-col items-center justify-center gap-1 px-4 py-8">
                <span className="text-ui font-bold text-ink">No matches</span>
                <span className="text-meta text-ink-3">Try a player, team, view, or action.</span>
              </CommandEmpty>
            )}
            {grouped.map(group => <CommandGroup key={group.name}>
              <CommandGroupLabel className="px-2 pb-0 pt-1 text-meta font-bold text-ink-3">{group.name}</CommandGroupLabel>
              {group.items.map(({ entry, index }) => <CommandItem
                value={entry.id}
                label={entry.label}
                keywords={entry.keywords}
                index={index}
                data-palette-index={index}
                key={entry.id}
                render={<button type="button" />}
                tabIndex={-1}
                className={state => `flex min-h-[40px] w-full touch-manipulation select-none items-center gap-3 rounded-control px-2 text-left text-ui transition-[background-color,color] duration-100 [@media(pointer:coarse)]:min-h-[44px] ${
                  state.highlighted ? "bg-hover-2 text-ink" : "text-ink-2"
                }`}
              >
                <span className="min-w-0 flex-1 truncate font-bold">{entry.label}</span>
                {entry.detail && <span className="shrink-0 text-meta text-ink-3">{entry.detail}</span>}
                {!entry.detail && entry.kind === "view" && <span className="shrink-0 text-meta text-ink-3">view</span>}
              </CommandItem>)}
            </CommandGroup>)}
          </CommandList>
          <CommandStatus className="sr-only">{results.length} {results.length === 1 ? "result" : "results"}</CommandStatus>
        </Command>
        <div className="flex items-center gap-3 px-4 py-2 text-meta text-ink-3">
          <span>Arrow keys or Ctrl+N/P navigate</span>
          <span>Enter open</span>
          <span>Esc close</span>
          <span className="hidden sm:inline">Ctrl/⌘ Alt arrows switch views</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
