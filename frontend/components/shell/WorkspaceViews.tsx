"use client";

import { useEffect, useMemo, useState } from "react";
import { BoxArrowUpIcon, ArrowRightIcon, SquaresFourIcon, RowsIcon, MagnifyingGlassIcon, TrashIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import WarehouseView from "../dime/views/WarehouseView";
import MorningPage from "../dime/views/MorningPage";
import ArtifactChart from "../dime/ArtifactChart";
import { Button } from "../ds/Button";
import { Chip } from "../ds/Chip";
import { PageHeader, Surface } from "../ds/Panel";
import { deleteBoard, listBoards, type Board } from "../../lib/boards";
import { SegmentedControl } from "../ds/SegmentedControl";
import { TextField } from "../ds/TextField";
import { BACKEND } from "../../lib/chat";
import { humanizeProvenanceText, humanizeSourceName } from "../../lib/provenance";
import { SourceLine } from "../ds/SourceLine";
import { QuietDetails } from "../ds/QuietDetails";
import { excerptWidthForViewports, getThreads, listArchivedThreads, searchThreads, setThreadArchived, type ThreadInfo } from "../../lib/api";
import { getHomeSnapshot, type HomeSnapshot } from "../../lib/warehouse";
import { projectItems } from "../../lib/analyst-projects";
import { listSources, type SourceSummary } from "../../lib/integrations";
import { openRecent, openWorkLocation } from "../../lib/open-work";
import { cleanPreviewText, groups, libraryItems, type LibraryFilter, type LibraryItem } from "./library-items";
import type { ProjectIndex } from "./useProjects";
import { fetchOwnedObject, readTokenFor, type ObjectMetadata } from "../../lib/objects-client";
import { listValidatedObjects } from "../object-listing";
import { ArtifactBody, ProvenancePanel } from "../site/harness/ArtifactsView";
import { asResolvedArtifacts } from "../../lib/stream/artifacts";
import { undeclaredProvenance, type DimeArtifact } from "../../lib/dime-stream";
import { formatSignedNumber } from "../../lib/numeric-semantics";

export function HomeContent({ data }: { data: HomeSnapshot }) {
  const schedule = data.schedule ?? { available: false, table: "", games: [], next_date: null, seasons: [], last_fetch: null };
  const snapshot = data.snapshot ?? { table: "", season: null, rows: [], last_fetch: null };
  const [sortKey, setSortKey] = useState<"NET_RATING" | "GP" | "TEAM_NAME">("NET_RATING");
  const [sortAsc, setSortAsc] = useState(false);
  const snapshotRows = snapshot.rows ?? [];
  const games = schedule.games ?? [];
  const seasons = schedule.seasons ?? [];
  const rows = [...snapshotRows].sort((a, b) => {
    const av = a[sortKey] ?? (sortAsc ? Infinity : -Infinity);
    const bv = b[sortKey] ?? (sortAsc ? Infinity : -Infinity);
    if (typeof av === "string" || typeof bv === "string") return sortAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
    return sortAsc ? (av as number) - (bv as number) : (bv as number) - (av as number);
  });
  const chartRows = [...snapshotRows].filter(row => row.NET_RATING != null).slice(0, 10);
  const leader = chartRows.reduce<{ TEAM_NAME: string; NET_RATING: number | null } | null>((best, row) => best == null || (row.NET_RATING ?? -Infinity) > (best.NET_RATING ?? -Infinity) ? row : best, null);
  const toggleSort = (key: "NET_RATING" | "GP" | "TEAM_NAME") => {
    if (sortKey === key) setSortAsc(value => !value);
    else { setSortKey(key); setSortAsc(key === "TEAM_NAME"); }
  };
  const sortLabel = (key: "NET_RATING" | "GP" | "TEAM_NAME") => sortKey === key ? (sortAsc ? "ascending" : "descending") : "not sorted";
  return <div className="home-dashboard">
    <section className="home-metrics" aria-label="League snapshot metrics">
      <div className="home-metric"><p className="home-metric-value tabular-nums">{games.length}</p><p className="home-metric-label">Games today, {data.date} ET</p></div>
      <div className="home-metric"><p className="home-metric-value">{leader ? leader.TEAM_NAME : "—"}</p><p className="home-metric-label">Net rating leader{leader?.NET_RATING != null ? `, ${formatSignedNumber(leader.NET_RATING, 1)}` : ""}</p></div>
      <div className="home-metric"><p className="home-metric-value">{snapshot.season || "—"}</p><p className="home-metric-label">Season</p></div>
    </section>
    <section className="home-chart" aria-label="Net rating chart">
      <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1"><h2 className="text-meta font-medium text-ink-3">Net rating, top teams</h2><span className="text-meta text-ink-3">{snapshot.season || "Season unavailable"}</span></div>
      {chartRows.length ? <ArtifactChart
        variant="bar"
        series={[{ name: "Net rating", values: chartRows.map(row => row.NET_RATING) }]}
        xLabels={chartRows.map(row => row.TEAM_NAME)}
        title="Net rating, top teams"
        height={Math.max(180, chartRows.length * 34 + 54)}
      /> : <p className="py-8 text-ui text-ink-3">No team ratings are available.</p>}
    </section>
    <div className="home-lower">
      <section aria-label="Team ratings table">
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1"><h2 className="text-meta font-medium text-ink-3">Team ratings</h2><QuietDetails className="mt-0 text-meta text-ink-3" label={<span className="font-normal text-ink-3">{humanizeSourceName(snapshot.table)}, updated {snapshot.last_fetch || "at an unrecorded time"}<span className="sr-only">. Inspect exact source</span></span>}><dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1 text-meta leading-5"><dt className="text-ink-3">Exact source</dt><dd className="break-all text-ink-2">{snapshot.table}</dd></dl></QuietDetails></div>
        {rows.length ? <table className="workspace-measure-table text-left text-[12.5px]"><thead><tr className="text-meta font-medium text-ink-3">
          <th className="pb-2 font-normal"><button type="button" className="home-sort" aria-label={`Sort by team, ${sortLabel("TEAM_NAME")}`} onClick={() => toggleSort("TEAM_NAME")}>Team{sortKey === "TEAM_NAME" ? (sortAsc ? " ↑" : " ↓") : ""}</button></th>
          <th className="pb-2 text-right font-normal"><button type="button" className="home-sort" aria-label={`Sort by games played, ${sortLabel("GP")}`} onClick={() => toggleSort("GP")}>GP{sortKey === "GP" ? (sortAsc ? " ↑" : " ↓") : ""}</button></th>
          <th className="pb-2 text-right font-normal"><button type="button" className="home-sort" aria-label={`Sort by net rating, ${sortLabel("NET_RATING")}`} onClick={() => toggleSort("NET_RATING")}>Net{sortKey === "NET_RATING" ? (sortAsc ? " ↑" : " ↓") : ""}</button></th>
        </tr></thead><tbody>{rows.map(row => <tr key={row.TEAM_NAME} className="border-t border-line-soft"><td className="py-2 text-ink">{row.TEAM_NAME}</td><td className="py-2 text-right tabular-nums text-ink-2">{row.GP ?? "-"}</td><td className="py-2 text-right tabular-nums text-ink">{row.NET_RATING == null ? "-" : formatSignedNumber(row.NET_RATING, 1)}</td></tr>)}</tbody></table> : <p className="py-8 text-ui text-ink-3">No team ratings are available.</p>}
      </section>
      <section aria-label="Today's schedule">
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1"><h2 className="text-meta font-medium text-ink-3">Today’s schedule</h2><span className="text-meta text-ink-3">{humanizeSourceName(schedule.table)}</span></div>
        {games.length ? <ul>{games.map((game, index) => <li key={String(game.GAME_ID ?? game.id ?? index)} className="border-t border-line-soft px-0 py-2 first:border-t-0"><p className="text-ui font-medium text-ink">{game.name ? String(game.name) : `${game.VISITOR_TEAM_ABBREVIATION ?? game.VISITOR_TEAM_ID ?? "Away team unavailable"} at ${game.HOME_TEAM_ABBREVIATION ?? game.HOME_TEAM_ID ?? "Home team unavailable"}`}</p><p className="mt-0 text-meta tabular-nums text-ink-2">{String(game.GAME_STATUS_TEXT ?? (game.date && Number.isFinite(Date.parse(String(game.date))) ? `${new Date(String(game.date)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET` : "Status unavailable"))}{game.HOME_TEAM_PTS != null && game.VISITOR_TEAM_PTS != null ? `, ${game.VISITOR_TEAM_PTS}-${game.HOME_TEAM_PTS}` : ""}</p><p className="mt-1 text-meta text-ink-3">{humanizeSourceName(schedule.table)}, {String(game._season ?? "Season unavailable")}</p></li>)}</ul> : <div className="py-4"><h3 className="text-ui font-bold text-ink">No games today</h3><p className="mt-1 text-meta leading-relaxed text-ink-2">{!schedule.available ? "Schedule data is unavailable." : "No games are listed for today."}</p>{schedule.next_date ? <p className="mt-1 text-meta text-ink-3">Next scheduled date: {schedule.next_date}.</p> : null}</div>}
        <SourceLine table={schedule.table} asOf={schedule.last_fetch || undefined} extra={humanizeProvenanceText(seasons.join(", ") || "No season rows for today")} />
      </section>
    </div>
  </div>;
}

function validHomeSnapshot(value: unknown): value is HomeSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<HomeSnapshot>;
  return typeof candidate.date === "string"
    && !!candidate.schedule && typeof candidate.schedule === "object"
    && typeof candidate.schedule.available === "boolean"
    && Array.isArray(candidate.schedule.games)
    && Array.isArray(candidate.schedule.seasons)
    && !!candidate.snapshot && typeof candidate.snapshot === "object"
    && Array.isArray(candidate.snapshot.rows);
}

export function HomeView({ onAsk, onMorningAsk }: { onAsk: () => void; onMorningAsk?: (text: string, context?: import("../../lib/view-context").ViewContext) => void }) {
  const [data, setData] = useState<HomeSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(false);
    getHomeSnapshot().then(value => {
      if (!validHomeSnapshot(value)) throw new Error("malformed home snapshot");
      if (active) setData(value);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [attempt]);
  return <div className="workspace-page">
    <PageHeader title="Around the league" description="Today’s schedule and league ratings." actions={<Button size="sm" variant="quiet" onClick={onAsk}>Explore workflows <ArrowRightIcon width={14} height={14} /></Button>} />
    <MorningPage onAsk={onMorningAsk} />
    {error ? <div role="alert" className="rounded-xl border border-line p-6"><p className="mb-4 text-ui text-red">League data could not be loaded. No sample data is shown.</p><Button size="sm" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div> : data ? <HomeContent data={data} /> : <p role="status" className="py-12 text-ui text-ink-3">Loading league data…</p>}
  </div>;
}

type WorkspaceArtifactState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; artifact: DimeArtifact; capturedAt: string | null; evidenceCount: number };

function WorkspaceArtifactDetail({ object, onClose }: { object: ObjectMetadata; onClose: () => void }) {
  const [state, setState] = useState<WorkspaceArtifactState>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    const resolve = async () => {
      const token = readTokenFor(object.object_id) ?? (await fetchOwnedObject(object.object_id))?.read_token;
      if (!token || cancelled) throw new Error("unavailable");
      return fetch(`${BACKEND}/s/${encodeURIComponent(token)}`, { cache: "no-store" });
    };
    resolve()
      .then(async response => {
        if (!response.ok) throw new Error("unavailable");
        return response.json() as Promise<Record<string, unknown>>;
      })
      .then(body => {
        if (cancelled) return;
        const resolved = body.artifact && typeof body.artifact === "object" ? asResolvedArtifacts([body.artifact as Record<string, unknown>]) : [];
        if (!resolved.length) {
          setState({ status: "error", message: "The saved artifact is incomplete and can’t be opened." });
          return;
        }
        setState({
          status: "ready",
          artifact: resolved[0],
          capturedAt: typeof body.captured_at === "string" ? body.captured_at : null,
          evidenceCount: Array.isArray(body.evidence) ? body.evidence.length : 0,
        });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error", message: "This artifact could not be loaded." });
      });
    return () => { cancelled = true; };
  }, [object.object_id]);
  return <section className="mb-6 border-t border-line pt-6" aria-label="Workspace artifact">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="mb-2 flex items-center gap-2"><Chip>{object.parent_id ? "Forked artifact" : "Shared artifact"}</Chip></div>
        <h2 className="font-head text-[15px] font-semibold tracking-[-0.01em] text-ink">{object.title}</h2>
        <p className="mt-1 text-meta text-ink-3">Saved in this workspace{state.status === "ready" && state.capturedAt ? `, captured ${new Date(state.capturedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}</p>
      </div>
      <Button variant="quiet" size="sm" onClick={onClose} aria-label="Close artifact"><XIcon size={16} aria-hidden="true" /></Button>
    </div>
    {state.status === "loading" ? <p role="status" className="py-8 text-center text-ui text-ink-3">Loading the saved artifact…</p> : state.status === "error" ? <div role="alert" className="rounded-control bg-inset p-4"><p className="text-ui font-bold text-ink">This artifact can&apos;t be opened</p><p className="mt-1 text-meta leading-relaxed text-ink-3">{state.message}</p></div> : <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="overflow-hidden rounded-xl border border-line bg-surface"><ArtifactBody artifact={state.artifact} /></div>
      <aside className="lg:border-l lg:border-line-soft lg:pl-4">
        <h3 className="text-ui font-bold">Provenance</h3>
        <ProvenancePanel provenance={state.artifact.provenance ?? undeclaredProvenance()} source={state.artifact.source} />
        <p className="mt-3 pt-3 text-meta leading-relaxed text-ink-3">This copy is independent of the original share. {state.evidenceCount ? `${state.evidenceCount} pinned evidence ${state.evidenceCount === 1 ? "source is" : "sources are"} preserved with it.` : "No pinned evidence rows were preserved with it."}</p>
      </aside>
    </div>}
  </section>;
}


function ArchivedExcerpt({ excerpt, start, end }: { excerpt: string; start?: number; end?: number }) {
  if (typeof start !== "number" || typeof end !== "number" || end <= start) return <>{excerpt}</>;
  return <>{excerpt.slice(0, start)}<mark className="sidebar-hit-mark">{excerpt.slice(start, end)}</mark>{excerpt.slice(end)}</>;
}

function ArchivedLibraryView({ query, belongs, onThread, onChanged }: { query: string; belongs?: (id: string) => boolean; onThread: (id: string) => void; onChanged: () => void }) {
  const [items, setItems] = useState<ThreadInfo[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busyId, setBusyId] = useState("");
  const [serverResult, setServerResult] = useState<{ query: string; rows: ThreadInfo[] | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    setError(false);
    listArchivedThreads().then(rows => {
      if (cancelled) return;
      if (rows) setItems(rows);
      else setError(true);
    });
    return () => { cancelled = true; };
  }, [attempt]);
  const phrase = query.trim();
  useEffect(() => {
    if (phrase.length < 2) { setServerResult(null); return; }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const rows = await searchThreads(phrase, "only", excerptWidthForViewports());
      if (!cancelled) setServerResult({ query: phrase, rows });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [phrase]);
  const serverCurrent = serverResult && serverResult.query === phrase ? serverResult.rows : null;
  const visible = useMemo(() => {
    const base = (serverCurrent ?? items ?? []).filter(item => !belongs || belongs(item.id));
    if (!phrase || serverCurrent) return base;
    const needle = phrase.toLowerCase();
    return base.filter(item => (item.title || "").toLowerCase().includes(needle));
  }, [items, phrase, serverCurrent, belongs]);
  const restore = (item: ThreadInfo) => {
    setBusyId(item.id);
    void setThreadArchived(item.id, false).then(result => {
      setBusyId("");
      if (!result.ok) {
        toast.error("Could not restore the conversation", { description: result.error || "Try again in a moment." });
        return;
      }
      setItems(current => current ? current.filter(row => row.id !== item.id) : current);
      setServerResult(current => current ? { ...current, rows: current.rows ? current.rows.filter(row => row.id !== item.id) : current.rows } : current);
      toast(`Restored “${(item.title || "Conversation").slice(0, 60)}”`);
      onChanged();
    });
  };
  if (items === null && !error) return <p role="status" className="py-12 text-center text-ui text-ink-3">Loading archived conversations…</p>;
  if (error) return <div role="alert" className="rounded-xl bg-surface p-8"><p className="mb-4 text-ui text-red">Archived conversations could not be loaded.</p><Button size="sm" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div>;
  if (!visible.length) return <div className="py-12 text-center">
    <h2 className="text-body font-bold">{phrase ? "No matching archived conversations" : "No archived conversations"}</h2>
    <p className="mx-auto mt-1 max-w-sm text-ui text-ink-3">{phrase ? `Nothing archived matches “${phrase}”.` : "Conversations you archive from the sidebar land here."}</p>
  </div>;
  return <div className="grid divide-y divide-line overflow-hidden rounded-card border border-line bg-line-soft">{visible.map(item => {
    const excerpt = item.match?.excerpt;
    const fallback = cleanPreviewText(item.preview) ?? "";
    return <div key={item.id} className="flex flex-col overflow-hidden bg-surface transition-colors duration-150 hover:bg-hover sm:flex-row sm:items-center">
      <div className="flex min-w-0 items-center sm:contents">
        <button type="button" onClick={() => onThread(item.id)} className="flex min-w-0 flex-1 basis-0 items-center gap-4 overflow-hidden rounded-none px-4 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent-ink">
          <span className="min-w-0 flex-1 truncate text-ui font-bold text-ink sm:w-56 sm:flex-none">{item.title || "Untitled conversation"}</span>
          {excerpt ? <span className="hidden min-w-0 flex-1 basis-0 truncate text-meta text-ink-2 sm:inline"><ArchivedExcerpt excerpt={excerpt} start={item.match?.excerpt_start} end={item.match?.excerpt_end} /></span> : <span className="hidden min-w-0 flex-1 basis-0 truncate text-meta text-ink-2 lg:inline">{fallback}</span>}
          <span className="hidden shrink-0 text-meta text-ink-3 sm:inline">Archived{item.archived_at ? ` ${new Date(item.archived_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}</span>
          <span className="hidden shrink-0 whitespace-nowrap text-meta tabular-nums text-ink-3 sm:inline">{item.turns} {item.turns === 1 ? "turn" : "turns"}, {new Date(item.updated).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
        </button>
        <Button variant="quiet" size="sm" className="mr-2 shrink-0" loading={busyId === item.id} onClick={() => restore(item)}><BoxArrowUpIcon size={16} aria-hidden="true" />Restore</Button>
      </div>
      {(excerpt || fallback) && <button type="button" onClick={() => onThread(item.id)} className="block w-full truncate px-4 pb-3 text-left text-meta text-ink-2 sm:hidden">{excerpt ? <ArchivedExcerpt excerpt={excerpt} start={item.match?.excerpt_start} end={item.match?.excerpt_end} /> : fallback}</button>}
    </div>;
  })}</div>;
}

type LibraryIndex = Pick<ProjectIndex, "current" | "projects" | "error" | "reload">;
type LibraryData = {
  projectId?: string;
  threads: ThreadInfo[];
  objects: ObjectMetadata[];
  sources: SourceSummary[];
  errors: string[];
};

function useLibrary(index: LibraryIndex, attempt: number) {
  const [boards, setBoards] = useState<Board[]>([]);
  const [data, setData] = useState<LibraryData>();
  const { current, projects, error } = index;
  useEffect(() => {
    const update = () => setBoards(listBoards());
    update();
    window.addEventListener("storage", update);
    window.addEventListener("dime:boards", update);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("dime:boards", update);
    };
  }, []);
  useEffect(() => {
    if (!current && !error) return;
    const controller = new AbortController();
    const request = async () => {
      const [threads, objects, sources] = await Promise.all([
        getThreads({ withStatus: true }),
        current ? listValidatedObjects(undefined, "Saved work could not be loaded.").catch(() => null) : [],
        current ? listSources(current.id, controller.signal).catch(() => null) : [],
      ]);
      if (controller.signal.aborted) return;
      const errors = [];
      if (error) errors.push(error);
      if (threads.error) errors.push("Conversations could not be loaded." + (threads.fromCache && threads.rows.length ? " Showing conversations saved in this browser." : ""));
      if (!objects) errors.push("Notebooks, analyses and saved boards could not be loaded.");
      const validSources = Array.isArray(sources) && sources.every(source => typeof source?.id === "string" && typeof source.project_id === "string"
        && typeof source.updated_at === "string" && typeof source.title === "string");
      if (!validSources) errors.push("Sources could not be loaded.");
      setData({
        projectId: current?.id, threads: threads.rows, objects: objects ?? [],
        sources: validSources ? sources : [], errors,
      });
    };
    void request();
    return () => controller.abort();
  }, [current, error, attempt]);
  const loaded = data && data.projectId === current?.id && (current || error) ? data : undefined;
  const items = useMemo(() => libraryItems(current, projects, loaded?.threads ?? [], loaded?.objects ?? [], loaded?.sources ?? [], boards), [current, projects, loaded, boards]);
  return { items, errors: loaded?.errors ?? [], loading: !loaded };
}

const libraryFilters = Object.keys(groups) as LibraryFilter[];

type LibraryProps = {
  index: LibraryIndex;
  onThread: (id: string) => void;
  onBoard?: (id: string) => void;
  onAsk?: () => void;
};

export function LibraryView({ index, onThread, onBoard, onAsk }: LibraryProps) {
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [view, setView] = useState<"grid" | "list">(() => typeof window !== "undefined" && window.localStorage.getItem("dime_library_view") === "list" ? "list" : "grid");
  const [artifactId, setArtifactId] = useState<string | null>(null);
  const { items, loading, errors } = useLibrary(index, attempt);
  const retry = () => {
    if (index.error) index.reload();
    setAttempt(n => n + 1);
  };
  useEffect(() => {
    const read = () => setArtifactId(new URLSearchParams(window.location.search).get("artifact"));
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const showArtifact = (id: string | null) => {
    setArtifactId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("artifact", id);
    else url.searchParams.delete("artifact");
    window.history.replaceState(window.history.state, "", url);
  };
  const open = (item: LibraryItem) => {
    if (item.kind === "thread") return onThread(item.id);
    if (item.kind === "local_board") return onBoard?.(item.id);
    if (item.artifact) return showArtifact(item.id);
    void openRecent(item).catch(() => toast.error(`Couldn’t open “${item.title}”. Refresh the library and try again.`));
  };
  const changeView = (next: "grid" | "list") => {
    setView(next);
    window.localStorage.setItem("dime_library_view", next);
  };
  const phrase = query.trim().toLowerCase();
  const visible = items.filter(item => (filter === "all" || item.group === filter)
    && [item.title, item.label, item.detail, item.preview, item.pins ? "Dashboard" : ""].some(text => text?.toLowerCase().includes(phrase)));
  const artifact = artifactId ? items.find(item => item.id === artifactId)?.artifact : undefined;
  const labels = loading || errors.length ? groups : { ...groups, all: `All work (${items.length})` };
  const archive = filter === "archived";
  const belongs = index.current ? projectItems(index.current, index.projects, "thread") : () => !index.projects.length;
  return <div className="workspace-page px-4! py-6! sm:p-8!">
    <PageHeader title="Library" actions={<div className="flex min-w-0 items-center gap-2 max-sm:w-full">
      <div className="relative min-w-0 flex-1 sm:w-64">
        <MagnifyingGlassIcon aria-hidden="true" size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
        <TextField type="search" aria-label="Search library" placeholder={archive ? "Search archived chats" : "Search library"} value={query} onChange={event => setQuery(event.target.value)} className="pl-8" />
      </div>
      {!archive && <div role="group" aria-label="Library view" className="flex">
        <Button variant="quiet" size="icon" aria-label="Grid view" aria-pressed={view === "grid"} className={view === "grid" ? "text-ink" : "text-ink-3"} onClick={() => changeView("grid")}><SquaresFourIcon size={20} aria-hidden="true" /></Button>
        <Button variant="quiet" size="icon" aria-label="List view" aria-pressed={view === "list"} className={view === "list" ? "text-ink" : "text-ink-3"} onClick={() => changeView("list")}><RowsIcon size={20} aria-hidden="true" /></Button>
      </div>}
    </div>} />
    <div className="mb-6">
      <SegmentedControl options={libraryFilters} value={filter} onChange={setFilter} label="Library filters" labels={labels}
        className="max-sm:flex max-sm:[&>.ds-segment]:grow max-sm:[&>.ds-segment]:px-2" />
    </div>
    {!index.current && !index.error ? <p role="status" className="py-12 text-center text-ui text-ink-3">Loading your library…</p>
      : archive ? <ArchivedLibraryView query={query} belongs={belongs} onThread={onThread} onChanged={() => {
      setAttempt(n => n + 1);
      window.dispatchEvent(new window.Event("dime:threads-changed"));
    }} /> : <>
      {artifact && <WorkspaceArtifactDetail key={artifact.object_id} object={artifact} onClose={() => showArtifact(null)} />}
      {!!errors.length && <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 text-ui text-ink-2">
        <span>{!items.length && errors.length > 1 ? "Could not load your library." : errors.join(" ")}</span>
        <Button size="sm" onClick={retry}>Try again</Button>
      </div>}
      {loading && !items.length ? <p role="status" className="py-12 text-center text-ui text-ink-3">Loading your library…</p>
        : visible.length ? <div className={view === "list" ? "divide-y divide-line-soft" : "grid gap-4 md:grid-cols-2 xl:grid-cols-3"}>
          {visible.map(item => <LibraryEntry key={item.kind + item.id} item={item} view={view} onOpen={() => open(item)} />)}
        </div>
        : !errors.length && <div className="py-12 text-center">
          {phrase || filter !== "all" ? <>
            <h2 className="text-body font-medium [overflow-wrap:anywhere]">{phrase ? `No matches for “${query.trim()}”` : `No ${groups[filter].toLowerCase()} in this project`}</h2>
            <Button variant="quiet" size="sm" className="mt-3" onClick={() => { setQuery(""); setFilter("all"); }}>Show all work</Button>
          </> : <>
            <h2 className="text-body font-medium">No saved work in this project</h2>
            {onAsk && <Button variant="accent" size="sm" className="mt-4" onClick={onAsk}>Ask a question</Button>}
          </>}
        </div>}
    </>}
  </div>;
}

function LibraryEntry({ item, view, onOpen }: { item: LibraryItem; view: "grid" | "list"; onOpen: () => void }) {
  const date = new Date(item.updated).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const meta = [item.label, item.detail, date].filter(Boolean).join(" · ");
  const action = item.kind === "local_board"
    ? <Button variant="quiet" size="icon" aria-label={`Delete board ${item.title} from this browser`} title="Delete from this browser" className="relative shrink-0" onClick={() => {
      if (!window.confirm(`Delete “${item.title}” from this browser? This cannot be undone.`)) return;
      deleteBoard(item.id);
      window.dispatchEvent(new window.Event("dime:boards"));
    }}><TrashIcon size={16} aria-hidden="true" /></Button>
    : item.kind === "notebook" && !!item.pins
      ? <Button variant="quiet" size="sm" className="relative shrink-0" aria-label={`Open dashboard for ${item.title}`} onClick={() => openWorkLocation("dashboards", "nb", item.id)}>Dashboard</Button>
      : null;
  if (view === "list") return <div className="flex min-w-0 items-center gap-3 hover:bg-hover">
    <button type="button" onClick={onOpen} className="min-w-0 flex-1 px-2 py-3 text-left">
      <span title={item.title} className="block truncate text-ui font-medium text-ink">{item.title}</span>
      <span className="block truncate text-meta text-ink-3">{meta}</span>
      {item.preview && <span className="block truncate text-meta text-ink-2">{item.preview}</span>}
    </button>
    {action}
  </div>;
  return <Surface className="relative flex flex-col gap-3 p-4 hover:border-line-strong">
    <h2 className="text-body font-medium leading-snug">
      <button type="button" onClick={onOpen} title={item.title} className="line-clamp-2 text-left [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] hover:text-accent-ink">{item.title}</button>
    </h2>
    {item.preview && <p className="line-clamp-2 text-meta text-ink-2 [overflow-wrap:anywhere]">{item.preview}</p>}
    <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
      <span className="text-meta text-ink-3">{meta}</span>
      {action}
    </div>
  </Surface>;
}

export function DataView() {
  return <div className="workspace-page workspace-page-compact workspace-page-data lg:flex lg:h-full lg:min-h-0 lg:flex-col">
    <div className="lg:min-h-0 lg:flex-1"><WarehouseView /></div>
  </div>;
}
