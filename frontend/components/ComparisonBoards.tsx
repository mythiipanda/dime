"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowLeftRight, ArrowRight, Columns3, Plus, RefreshCw, Share2, Users, X } from "lucide-react";
import { resolvePlayers, type PlayerHit } from "../lib/api";
import { fetchOwnedObject, listObjects, shareLink, type ObjectMetadata } from "../lib/objects-client";
import { comparisonBoardUrlSegment, createComparisonBoard, emptyComparisonBoard, evaluateComparisonBoard, isComparisonBoardPayload, listComparisonBoards, newEntityId, pinComparisonBoardShare, saveComparisonBoard, searchLineups, type ComparisonBoardPayload, type ComparisonEntity, type ComparisonEntityType, type ComparisonEvaluation, type LineupSearchRow } from "../lib/comparison-boards";
import type { SharedTradeLeg } from "../lib/shared";
import { MintedLink, copyToClipboard } from "./dime/MintedLink";
import { ComparisonTable } from "./dime/views/ComparisonTable";
import { Button } from "./ds/Button";
import { PageHeader } from "./ds/Panel";
import { SegmentedControl } from "./ds/SegmentedControl";
import { TextField } from "./ds/TextField";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

const typeLabels: Record<ComparisonEntityType, string> = { player: "Players", lineup: "Lineups", trade: "Trades" };
const entityNouns: Record<ComparisonEntityType, string> = { player: "player", lineup: "lineup", trade: "trade" };
const seasonOptions = ["2025-26", "2024-25", "2023-24"];

function AddPlayerEntity({ disabled, onAdd }: { disabled: boolean; onAdd: (hit: PlayerHit) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PlayerHit[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (query.trim().length < 2) return;
    let active = true;
    const timeout = setTimeout(() => { setLoading(true); void resolvePlayers(query, 6).then(rows => { if (active) { setHits(rows); setLoading(false); } }).catch(() => { if (active) setLoading(false); }); }, 200);
    return () => { active = false; clearTimeout(timeout); };
  }, [query]);
  return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button size="sm" disabled={disabled}><Plus size={14} />Add player</Button></PopoverTrigger>
    <PopoverContent align="start" aria-label="Add a compared player" className="w-80 bg-surface text-ink">
      <TextField autoFocus aria-label="Find a player" placeholder="Jayson Tatum" value={query} onChange={event => { setQuery(event.target.value); setHits([]); setLoading(event.target.value.trim().length >= 2); }} />
      <div aria-live="polite" className="max-h-64 overflow-auto">{query.trim().length < 2 ? <p className="p-3 text-meta text-ink-3">Keep typing to search players.</p> : loading ? <p className="p-3 text-meta text-ink-3">Searching players…</p> : hits.length ? hits.map(hit => <Button key={hit.id} variant="quiet" className="w-full justify-start" onClick={() => { onAdd(hit); setQuery(""); setHits([]); setOpen(false); }}>{hit.name}</Button>) : <p className="p-3 text-meta text-ink-3">No players match. Try a full name.</p>}</div>
    </PopoverContent>
  </Popover>;
}

function AddLineupEntity({ disabled, season, onAdd }: { disabled: boolean; season: string; onAdd: (row: LineupSearchRow) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [team, setTeam] = useState("");
  const [rows, setRows] = useState<LineupSearchRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      setLoading(true); setError(false);
      searchLineups({ query, season, team }).then(result => { if (active) { setRows(result); setLoading(false); } }).catch(() => { if (active) { setRows([]); setLoading(false); setError(true); } });
    }, 220);
    return () => { active = false; clearTimeout(timeout); };
  }, [query, season, team]);
  return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button size="sm" disabled={disabled}><Plus size={14} />Add lineup</Button></PopoverTrigger>
    <PopoverContent align="start" aria-label="Add a compared lineup" className="w-96 rounded-2xl border-line-strong bg-surface p-2 text-ink">
      <div className="grid gap-2 p-1 sm:grid-cols-[minmax(0,1fr)_7rem]">
        <label className="grid gap-1 text-meta font-normal text-ink" htmlFor="lineup-player-search">Players<TextField id="lineup-player-search" autoFocus aria-label="Search lineup players" placeholder="Gobert, Edwards…" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <label className="grid gap-1 text-meta font-normal text-ink" htmlFor="lineup-team-filter">Team<TextField id="lineup-team-filter" aria-label="Team filter" placeholder="MIN" value={team} maxLength={3} onChange={event => setTeam(event.target.value.toUpperCase())} /></label>
      </div>
      <div aria-live="polite" className="max-h-72 overflow-auto">{loading ? <p className="p-3 text-meta text-ink-3">Searching warehouse lineups…</p> : error ? <p role="alert" className="p-3 text-meta text-red">Lineup search is unavailable.</p> : rows.length ? rows.map(row => <Button key={row.group_id} variant="quiet" className="h-auto w-full justify-start rounded-lg px-3 py-2 text-left" onClick={() => { onAdd(row); setOpen(false); }}><span><span className="block font-bold leading-snug">{row.group_name}</span><span className="mt-1 block text-meta tabular-nums text-ink-3">{row.team_abbreviation} · {row.min.toFixed(0)} minutes · net {row.net_rating == null ? "-" : `${row.net_rating > 0 ? "+" : ""}${row.net_rating.toFixed(1)}`}</span></span></Button>) : <p className="p-3 text-meta text-ink-3">No regular-season advanced lineup rows match.</p>}</div>
    </PopoverContent>
  </Popover>;
}

function AddTradeEntity({ disabled, onAdd }: { disabled: boolean; onAdd: (object: ObjectMetadata, legs: SharedTradeLeg[], season?: string) => void }) {
  const [objects, setObjects] = useState<ObjectMetadata[] | null>(null);
  const [error, setError] = useState(false);
  const load = () => {
    setError(false);
    listObjects("trade_scenario").then(rows => setObjects(rows.filter(row => !row.archived))).catch(() => setError(true));
  };
  const choose = async (object: ObjectMetadata) => {
    const detail = await fetchOwnedObject(object.object_id);
    const payload = detail?.payload as { legs?: SharedTradeLeg[]; season?: string } | undefined;
    if (!detail || detail.kind !== "trade_scenario" || !Array.isArray(payload?.legs)) {
      setError(true);
      return;
    }
    onAdd(object, payload.legs, payload.season);
  };
  return <Dialog><DialogTrigger asChild><Button size="sm" disabled={disabled} onClick={load}><Plus size={14} />Add trade</Button></DialogTrigger>
    <DialogContent className="max-w-xl p-6"><div className="flex items-start justify-between gap-4"><div><DialogTitle className="text-body font-bold">Choose a saved trade construction</DialogTitle><DialogDescription className="mt-2 text-meta text-ink-3">The saved trade is copied into this comparison so the shared version keeps its details.</DialogDescription></div><DialogClose asChild><Button size="icon" variant="quiet" aria-label="Close trade picker"><X size={16} /></Button></DialogClose></div>
      {error && <p role="alert" className="mt-4 text-meta text-red">Saved trades could not be loaded. Try again.</p>}
      <div className="mt-5 max-h-[55vh] overflow-auto">{objects == null ? <p role="status" className="py-8 text-center text-ui text-ink-3">Loading saved trades…</p> : objects.length ? objects.map(object => <div key={object.object_id} className="flex items-center justify-between gap-4 py-3"><div className="min-w-0"><p className="truncate text-body font-bold">{object.title}</p><p className="mt-1 text-meta text-ink-3">Updated {new Date(object.updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p></div><DialogClose asChild><Button size="sm" onClick={() => void choose(object)}>Add</Button></DialogClose></div>) : <p className="py-8 text-center text-ui text-ink-3">No saved trade constructions are available in this workspace. Build one in Trades first.</p>}</div>
    </DialogContent>
  </Dialog>;
}

export function ComparisonBoardsIndex({ onOpen }: { onOpen: (id: string) => void }) {
  const [boards, setBoards] = useState<ObjectMetadata[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState<ComparisonEntityType | null>(null);
  const load = useCallback(() => {
    setError("");
    listComparisonBoards().then(setBoards).catch(() => setError("Comparison boards could not be loaded."));
  }, []);
  useEffect(load, [load]);
  const create = async (entityType: ComparisonEntityType) => {
    if (creating) return;
    setCreating(entityType); setError("");
    try {
      const minted = await createComparisonBoard(`Untitled ${entityNouns[entityType]} comparison`, emptyComparisonBoard(entityType));
      onOpen(comparisonBoardUrlSegment(minted.object_id));
    } catch {
      setError("Could not create the comparison board. Try again.");
    } finally {
      setCreating(null);
    }
  };
  return <section className="mt-10 border-t border-line-soft pt-5" aria-labelledby="comparison-boards-heading">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3"><div><h2 id="comparison-boards-heading" className="text-[10px] font-semibold uppercase tracking-[0.07em] text-ink-3">Comparison workspaces</h2><p className="mt-1 max-w-2xl text-meta leading-5 text-ink-3">Saved side-by-side comparisons for players, lineups and trade constructions.</p></div><div className="flex flex-wrap gap-2">{(Object.keys(typeLabels) as ComparisonEntityType[]).map(type => <Button key={type} size="sm" variant="quiet" loading={creating === type} onClick={() => void create(type)}><Plus size={14} />{typeLabels[type]}</Button>)}</div></div>
    {error ? <p role="alert" className="text-body text-red">{error} <Button size="sm" className="ml-2" onClick={load}>Retry</Button></p> : boards == null ? <p role="status" className="py-6 text-ui text-ink-3">Loading comparison boards…</p> : boards.length ? <div className="border-t border-line-soft">{boards.map(board => <div key={board.object_id} className="grid gap-3 border-b border-line-soft px-1 py-2.5 transition-colors duration-150 hover:bg-hover sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <button type="button" className="min-w-0 text-left" onClick={() => onOpen(comparisonBoardUrlSegment(board.object_id))}>
        <span className="block truncate text-[13.5px] font-medium text-ink">{board.title}</span>
        <span className="mt-0.5 block text-[11.5px] text-ink-3">{board.parent_id ? "Forked" : "Saved"} comparison · updated {new Date(board.updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
      </button>
      <Button size="sm" variant="quiet" onClick={() => onOpen(comparisonBoardUrlSegment(board.object_id))}>Open <ArrowRight size={13} /></Button>
    </div>)}</div> : <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] bg-inset px-4 py-2.5"><div className="flex min-w-0 items-center gap-3"><Columns3 className="shrink-0 text-ink-3" size={16} /><p className="text-meta leading-5 text-ink-3"><span className="font-bold text-ink-2">No comparison workspaces yet.</span> Start with players, lineups or saved trades — the comparison saves as you edit.</p></div></div>}
  </section>;
}

export function ComparisonBoardEditor({ objectId, onOpen }: { objectId: string; onOpen: (id: string | null) => void }) {
  const [title, setTitle] = useState("");
  const [payload, setPayload] = useState<ComparisonBoardPayload | null>(null);
  const [readToken, setReadToken] = useState("");
  const [evaluation, setEvaluation] = useState<ComparisonEvaluation | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "missing" | "ready">("loading");
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [share, setShare] = useState<{ phase: "idle" | "sharing" | "error" } | { phase: "minted"; link: string; copied: boolean }>({ phase: "idle" });
  const titleRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const resize = () => {
      const element = titleRef.current;
      if (!element) return;
      element.style.height = "0px";
      element.style.height = `${element.scrollHeight}px`;
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [title]);
  useEffect(() => {
    let active = true;
    setLoadState("loading"); setError(""); setShare({ phase: "idle" });
    fetchOwnedObject(objectId).then(object => {
      if (!active) return;
      if (!object || object.kind !== "comparison_board" || !isComparisonBoardPayload(object.payload)) {
        setLoadState("missing");
        return;
      }
      setTitle(object.title);
      setPayload(object.payload);
      setReadToken(object.read_token);
      setLoadState("ready");
    });
    return () => { active = false; };
  }, [objectId]);
  const persist = useCallback((nextPayload: ComparisonBoardPayload, nextTitle = title) => {
    setPayload(nextPayload); setTitle(nextTitle); setSaveState("saving");
    void saveComparisonBoard(objectId, nextTitle, nextPayload).then(ok => setSaveState(ok ? "saved" : "error"));
  }, [objectId, title]);
  const signature = useMemo(() => payload ? JSON.stringify(payload) : "", [payload]);
  const evaluate = useCallback(() => {
    if (!payload?.entities.length) {
      setEvaluation(null); setEvaluating(false);
      return;
    }
    const ctrl = new AbortController();
    setEvaluating(true); setError("");
    evaluateComparisonBoard(payload).then(result => {
      if (!ctrl.signal.aborted) setEvaluation(result);
    }).catch(reason => {
      if (!ctrl.signal.aborted) setError(reason instanceof Error ? reason.message : "Comparison evaluation failed.");
    }).finally(() => { if (!ctrl.signal.aborted) setEvaluating(false); });
    return ctrl;
  }, [payload]);
  useEffect(() => {
    const ctrl = evaluate();
    return () => ctrl?.abort();
  }, [signature, evaluate]);
  if (loadState === "loading") return <div className="workspace-page"><PageHeader title="Loading comparison" /><p role="status" className="py-16 text-center text-ui text-ink-3">Loading the comparison…</p></div>;
  if (loadState === "missing" || !payload) return <div className="workspace-page"><PageHeader title="Comparison not found" description="This comparison may belong to another browser, have been removed, or be unavailable." actions={<Button onClick={() => onOpen(null)}>All boards</Button>} /></div>;
  const addEntity = (entity: ComparisonEntity) => persist({ ...payload, entities: [...payload.entities, entity].slice(0, 6) });
  const move = (index: number, direction: -1 | 1) => {
    const next = [...payload.entities];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    persist({ ...payload, entities: next });
  };
  const remove = (id: string) => persist({ ...payload, entities: payload.entities.filter(entity => entity.id !== id) });
  const shareBoard = async () => {
    if (share.phase === "sharing") return;
    setShare({ phase: "sharing" });
    const ok = await pinComparisonBoardShare(objectId);
    if (!ok || !readToken) {
      setShare({ phase: "error" });
      return;
    }
    setShare({ phase: "minted", link: shareLink(readToken), copied: false });
  };
  const copy = (link: string) => copyToClipboard(link, () => setShare(current => current.phase === "minted" ? { ...current, copied: true } : current));
  return <div className="workspace-page">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><Button size="sm" variant="quiet" onClick={() => onOpen(null)}><ArrowLeft size={14} />All boards</Button><p className={`text-meta ${saveState === "error" ? "text-red" : "text-ink-3"}`}>{saveState === "saving" ? "Saving…" : saveState === "error" ? "Save failed" : "Saved"}</p></div>
    <header className="ds-page-header">
      <div className="min-w-0 w-full sm:w-auto sm:flex-1">
        <textarea ref={titleRef} aria-label="Board title" value={title} maxLength={160} rows={1} onChange={event => setTitle(event.target.value)} onBlur={() => persist(payload, title.trim() || "Untitled comparison")} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} className="ds-page-title font-head w-full max-w-3xl resize-none overflow-hidden border-0 bg-transparent p-0 outline-none focus-visible:outline-2 focus-visible:outline-accent-ink" />
        <p className="ds-page-description">Compare metrics side by side with units, sources and missing values clearly marked.</p>
      </div>
      <span className="text-meta tabular-nums text-ink-3">{payload.entities.length} of 6 entries</span>
    </header>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-y border-line py-3">
      <div className="flex flex-wrap items-center gap-3"><span className="text-meta text-ink-3">Season</span><SegmentedControl label="Comparison season" options={[...new Set([payload.season, ...seasonOptions])]} value={payload.season} onChange={season => persist({ ...payload, season, entities: payload.entities.map(entity => ({ ...entity, season: undefined })) })} /></div>
      <div className="flex flex-wrap gap-2">
        {payload.entity_type === "player" && <AddPlayerEntity disabled={payload.entities.length >= 6} onAdd={hit => addEntity({ id: newEntityId(), kind: "player", player_id: hit.id, label: hit.name })} />}
        {payload.entity_type === "lineup" && <AddLineupEntity disabled={payload.entities.length >= 6} season={payload.season} onAdd={row => addEntity({ id: newEntityId(), kind: "lineup", group_id: row.group_id, label: row.group_name, team: row.team_abbreviation })} />}
        {payload.entity_type === "trade" && <AddTradeEntity disabled={payload.entities.length >= 6} onAdd={(object, legs, season) => addEntity({ id: newEntityId(), kind: "trade", legs, label: object.title, ...(season ? { season } : {}) })} />}
        {payload.entities.length > 0 && share.phase !== "minted" && <Button size="sm" variant="quiet" loading={share.phase === "sharing"} onClick={() => void shareBoard()}><Share2 size={13} />Share</Button>}
        <Button size="sm" variant="quiet" loading={evaluating} disabled={!payload.entities.length} onClick={() => { const ctrl = evaluate(); void ctrl; }}><RefreshCw size={13} />Refresh</Button>
      </div>
    </div>
    {share.phase === "minted" && <div className="mb-5 max-w-xl"><MintedLink link={share.link} copied={share.copied} onCopy={copy} note="Share link created. Recipients see current warehouse values and can save their own copy." /></div>}
    {share.phase === "error" && <p role="alert" className="mb-5 text-body text-red">Could not create the share link. The board is unchanged. Try again.</p>}
    {error && <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3"><p className="text-body text-red">{error}</p><Button size="sm" onClick={() => { const ctrl = evaluate(); void ctrl; }}>Retry</Button></div>}
    {saveState === "error" && <p role="alert" className="mb-5 text-body text-red">The latest edit could not be saved. Refresh before making more changes.</p>}
    {!payload.entities.length ? <div className="border-y border-line px-4 py-14 text-center"><Users className="mx-auto mb-4 text-ink-3" size={22} /><h2 className="font-head text-body font-bold text-ink">Add the first {payload.entity_type === "player" ? "player" : payload.entity_type === "lineup" ? "lineup" : "trade construction"}</h2><p className="mx-auto mt-2 max-w-md text-ui leading-6 text-ink-3">Each entry becomes a column, with shared metric rows underneath. Add, remove and reorder up to six.</p></div> : evaluation ? <ComparisonTable caption={`${title} comparison table`} rows={evaluation.rows} entities={evaluation.entities} controls={(entity, index) => <>
      <Button size="icon" variant="quiet" aria-label={`Move ${entity.label} left`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowLeft size={13} /></Button>
      <Button size="icon" variant="quiet" aria-label={`Move ${entity.label} right`} disabled={index === payload.entities.length - 1} onClick={() => move(index, 1)}><ArrowRight size={13} /></Button>
      <Button size="icon" variant="quiet" aria-label={`Remove ${entity.label}`} onClick={() => remove(entity.id)}><X size={13} /></Button>
    </>} /> : <div className="border-y border-line p-10"><p role="status" className="text-center text-ui text-ink-3"><ArrowLeftRight className="mr-2 inline" size={15} />{evaluating ? "Evaluating comparison…" : "Comparison values are unavailable."}</p></div>}
  </div>;
}
