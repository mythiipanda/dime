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
import { excerptWidthForViewports, getClientId, getThreads, listArchivedThreads, searchThreads, setThreadArchived, type ThreadInfo } from "../../lib/api";
import { getHomeSnapshot, type HomeSnapshot } from "../../lib/warehouse";
import { readTokenFor, type ObjectMetadata } from "../../lib/objects-client";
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
      <div className="home-metric"><p className="home-metric-value tabular-nums">{games.length}</p><p className="home-metric-label">Games today · {data.date} ET</p></div>
      <div className="home-metric"><p className="home-metric-value">{leader ? leader.TEAM_NAME : "—"}</p><p className="home-metric-label">Net rating leader{leader?.NET_RATING != null ? ` · ${formatSignedNumber(leader.NET_RATING, 1)}` : ""}</p></div>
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
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1"><h2 className="text-meta font-medium text-ink-3">Team ratings</h2><QuietDetails className="mt-0 text-meta text-ink-3" label={<span className="font-normal text-ink-3">{humanizeSourceName(snapshot.table)} · updated {snapshot.last_fetch || "at an unrecorded time"}<span className="sr-only">. Inspect exact source</span></span>}><dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5"><dt className="text-ink-3">Exact source</dt><dd className="break-all text-ink-2">{snapshot.table}</dd></dl></QuietDetails></div>
        {rows.length ? <table className="workspace-measure-table text-left text-[12.5px]"><thead><tr className="text-meta font-medium text-ink-3">
          <th className="pb-2 font-normal"><button type="button" className="home-sort" aria-label={`Sort by team, ${sortLabel("TEAM_NAME")}`} onClick={() => toggleSort("TEAM_NAME")}>Team{sortKey === "TEAM_NAME" ? (sortAsc ? " ↑" : " ↓") : ""}</button></th>
          <th className="pb-2 text-right font-normal"><button type="button" className="home-sort" aria-label={`Sort by games played, ${sortLabel("GP")}`} onClick={() => toggleSort("GP")}>GP{sortKey === "GP" ? (sortAsc ? " ↑" : " ↓") : ""}</button></th>
          <th className="pb-2 text-right font-normal"><button type="button" className="home-sort" aria-label={`Sort by net rating, ${sortLabel("NET_RATING")}`} onClick={() => toggleSort("NET_RATING")}>Net{sortKey === "NET_RATING" ? (sortAsc ? " ↑" : " ↓") : ""}</button></th>
        </tr></thead><tbody>{rows.map(row => <tr key={row.TEAM_NAME} className="border-t border-line-soft"><td className="py-2.5 text-ink">{row.TEAM_NAME}</td><td className="py-2.5 text-right tabular-nums text-ink-2">{row.GP ?? "-"}</td><td className="py-2.5 text-right tabular-nums text-ink">{row.NET_RATING == null ? "-" : formatSignedNumber(row.NET_RATING, 1)}</td></tr>)}</tbody></table> : <p className="py-8 text-ui text-ink-3">No team ratings are available.</p>}
      </section>
      <section aria-label="Today's schedule">
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1"><h2 className="text-meta font-medium text-ink-3">Today’s schedule</h2><span className="text-meta text-ink-3">{humanizeSourceName(schedule.table)}</span></div>
        {games.length ? <ul>{games.map((game, index) => <li key={String(game.GAME_ID ?? game.id ?? index)} className="border-t border-line-soft px-0.5 py-2 first:border-t-0"><p className="text-ui font-medium text-ink">{game.name ? String(game.name) : `${game.VISITOR_TEAM_ABBREVIATION ?? game.VISITOR_TEAM_ID ?? "Away team unavailable"} at ${game.HOME_TEAM_ABBREVIATION ?? game.HOME_TEAM_ID ?? "Home team unavailable"}`}</p><p className="mt-0.5 text-meta tabular-nums text-ink-2">{String(game.GAME_STATUS_TEXT ?? (game.date && Number.isFinite(Date.parse(String(game.date))) ? `${new Date(String(game.date)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET` : "Status unavailable"))}{game.HOME_TEAM_PTS != null && game.VISITOR_TEAM_PTS != null ? ` · ${game.VISITOR_TEAM_PTS}-${game.HOME_TEAM_PTS}` : ""}</p><p className="mt-1 text-meta text-ink-3">{humanizeSourceName(schedule.table)} · {String(game._season ?? "Season unavailable")}</p></li>)}</ul> : <div className="py-4"><h3 className="text-ui font-bold text-ink">No games today</h3><p className="mt-1 text-meta leading-relaxed text-ink-2">{!schedule.available ? "Schedule data is unavailable." : "No games are listed for today."}</p>{schedule.next_date ? <p className="mt-1 text-meta text-ink-3">Next scheduled date: {schedule.next_date}.</p> : null}</div>}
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

type LibraryItem = { id: string; title: string; updated: string; meta: string; kind: "thread" | "project" | "board" | "artifact"; preview?: string };
function cleanPreviewText(raw: string | undefined): string | undefined {
  if (!raw) return raw;
  const withoutTables = raw.split(/\n\s*\|| \| /)[0] ?? raw;
  const cleaned = withoutTables
    .replace(/[#>*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || undefined;
}
type Project = { id: string; goal: string; status: string; updated_at: string };

type WorkspaceArtifactState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; artifact: DimeArtifact; capturedAt: string | null; evidenceCount: number };

function WorkspaceArtifactDetail({ object, onClose }: { object: ObjectMetadata; onClose: () => void }) {
  const [state, setState] = useState<WorkspaceArtifactState>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    const token = readTokenFor(object.object_id);
    if (!token) {
      setState({ status: "error", message: "This artifact is saved in your workspace, but it can’t be opened in this browser." });
      return;
    }
    fetch(`${BACKEND}/s/${encodeURIComponent(token)}`, { cache: "no-store" })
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
        <p className="mt-1 text-meta text-ink-3">Saved in this workspace{state.status === "ready" && state.capturedAt ? ` · captured ${new Date(state.capturedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}</p>
      </div>
      <Button variant="quiet" size="sm" onClick={onClose} aria-label="Close artifact"><XIcon width={14} height={14} /></Button>
    </div>
    {state.status === "loading" ? <p role="status" className="py-10 text-center text-ui text-ink-3">Loading the saved artifact…</p> : state.status === "error" ? <div role="alert" className="rounded-lg bg-inset p-4"><p className="text-ui font-bold text-ink">This artifact can&apos;t be opened</p><p className="mt-1 text-meta leading-relaxed text-ink-3">{state.message}</p></div> : <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="overflow-hidden rounded-xl border border-line bg-surface"><ArtifactBody artifact={state.artifact} /></div>
      <aside className="lg:border-l lg:border-line-soft lg:pl-5">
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

function ArchivedLibraryView({ query, onThread, onChanged }: { query: string; onThread: (id: string) => void; onChanged: () => void }) {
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
    const base = items ?? [];
    if (!phrase) return base;
    if (serverCurrent) return serverCurrent;
    const needle = phrase.toLowerCase();
    return base.filter(item => (item.title || "").toLowerCase().includes(needle));
  }, [items, phrase, serverCurrent]);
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
  if (items === null && !error) return <p role="status" className="py-16 text-center text-ui text-ink-3">Loading archived conversations…</p>;
  if (error) return <div role="alert" className="rounded-xl bg-surface p-8"><p className="mb-4 text-ui text-red">Archived conversations could not be loaded.</p><Button size="sm" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div>;
  if (!visible.length) return <div className="py-16 text-center">
    <h2 className="text-body font-bold">{phrase ? "No matching archived conversations" : "No archived conversations"}</h2>
    <p className="mx-auto mt-1 max-w-sm text-ui text-ink-3">{phrase ? `Nothing archived matches “${phrase}”.` : "Conversations you archive from the sidebar land here."}</p>
  </div>;
  return <div className="grid gap-px overflow-hidden rounded-[var(--radius-panel)] border border-line bg-line-soft">{visible.map(item => {
    const excerpt = item.match?.excerpt;
    const fallback = cleanPreviewText(item.preview) ?? "";
    return <div key={item.id} className="flex flex-col overflow-hidden bg-surface transition-colors duration-150 hover:bg-hover sm:flex-row sm:items-center">
      <div className="flex min-w-0 items-center sm:contents">
        <button type="button" onClick={() => onThread(item.id)} className="flex min-w-0 flex-1 basis-0 items-center gap-4 overflow-hidden rounded-none px-4 py-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent-ink">
          <span className="min-w-0 flex-1 truncate text-ui font-bold text-ink sm:w-56 sm:flex-none">{item.title || "Untitled conversation"}</span>
          {excerpt ? <span className="hidden min-w-0 flex-1 basis-0 truncate text-meta text-ink-2 sm:inline"><ArchivedExcerpt excerpt={excerpt} start={item.match?.excerpt_start} end={item.match?.excerpt_end} /></span> : <span className="hidden min-w-0 flex-1 basis-0 truncate text-meta text-ink-2 lg:inline">{fallback}</span>}
          <span className="hidden shrink-0 text-meta text-ink-3 sm:inline">Archived{item.archived_at ? ` ${new Date(item.archived_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}</span>
          <span className="hidden shrink-0 whitespace-nowrap text-meta tabular-nums text-ink-3 sm:inline">{item.turns} {item.turns === 1 ? "turn" : "turns"} · {new Date(item.updated).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
        </button>
        <Button variant="quiet" size="sm" className="mr-2 shrink-0" loading={busyId === item.id} onClick={() => restore(item)}><BoxArrowUpIcon width={14} height={14} aria-hidden="true" />Restore</Button>
      </div>
      {(excerpt || fallback) && <button type="button" onClick={() => onThread(item.id)} className="block w-full truncate px-4 pb-2.5 text-left text-meta text-ink-2 sm:hidden">{excerpt ? <ArchivedExcerpt excerpt={excerpt} start={item.match?.excerpt_start} end={item.match?.excerpt_end} /> : fallback}</button>}
    </div>;
  })}</div>;
}

export function LibraryView({ onThread, onBoard, onAsk }: { onThread: (id: string) => void; onBoard?: (id: string) => void; onAsk?: () => void }) {
  const [boards, setBoards] = useState<Board[]>([]);
  useEffect(() => {
    const update = () => setBoards(listBoards());
    update(); window.addEventListener("storage", update); window.addEventListener("dime:boards", update);
    return () => { window.removeEventListener("storage", update); window.removeEventListener("dime:boards", update); };
  }, []);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [artifactObjects, setArtifactObjects] = useState<ObjectMetadata[]>([]);
  const [artifactStatus, setArtifactStatus] = useState<"loading" | "ready" | "error">("loading");
  const [openArtifactId, setOpenArtifactId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [projectsError, setProjectsError] = useState(false);
  const [threadsError, setThreadsError] = useState(false);
  const [cachedThreads, setCachedThreads] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<"grid" | "list">(() => (typeof window !== "undefined" && window.localStorage.getItem("dime_library_view") === "list" ? "list" : "grid"));
  const changeView = (next: "grid" | "list") => { setView(next); window.localStorage.setItem("dime_library_view", next); };
  useEffect(() => {
    const artifact = new URLSearchParams(window.location.search).get("artifact");
    if (artifact) setOpenArtifactId(artifact);
  }, []);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(false); setProjectsError(false); setThreadsError(false);
    const projectsUrl = `${BACKEND}/api/projects?client=${encodeURIComponent(getClientId())}`;
    Promise.allSettled([getThreads({ withStatus: true }), fetch(projectsUrl).then(async response => { if (!response.ok) throw new Error("Could not load projects"); const body = await response.json() as { projects?: unknown } | null; if (!body || !Array.isArray(body.projects)) throw new Error("Could not load projects"); return body as { projects: Project[] }; })])
      .then(([threadResult, projectResult]) => {
        if (cancelled) return;
        setProjectsError(projectResult.status === "rejected");
        const threadsFailed = threadResult.status === "rejected" || !!threadResult.value.error;
        setThreadsError(threadsFailed);
        const threads = threadResult.status === "fulfilled" ? threadResult.value.rows : [];
        const projects = projectResult.status === "fulfilled" ? projectResult.value.projects ?? [] : [];
        setCachedThreads(threadResult.status === "fulfilled" && threadResult.value.fromCache && threads.length > 0);
        setError((threadsFailed || projectResult.status === "rejected") && !threads.length && !projects.length);
        setItems([
          ...threads.filter((item: ThreadInfo) => !item.archived).map((item: ThreadInfo): LibraryItem => ({ id: item.id, title: item.title || "Untitled conversation", updated: item.updated, meta: `${item.turns} ${item.turns === 1 ? "turn" : "turns"}`, kind: "thread", preview: cleanPreviewText(item.preview) })),
          ...projects.map((item): LibraryItem => ({ id: item.id, title: item.goal || "Untitled project", updated: item.updated_at, meta: item.status, kind: "project" })),
        ].sort((a, b) => b.updated.localeCompare(a.updated)));
      }).catch(() => { if (!cancelled) setError(true); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [attempt]);
  useEffect(() => {
    let cancelled = false;
    setArtifactStatus("loading");
    listValidatedObjects("artifact_ref", "Artifacts could not be loaded.").then(objects => {
      if (cancelled) return;
      setArtifactObjects(objects.filter(object => !object.archived));
      setArtifactStatus("ready");
    }).catch(() => {
      if (cancelled) return;
      setArtifactObjects([]);
      setArtifactStatus("error");
    });
    return () => { cancelled = true; };
  }, [attempt]);
  const artifactItems = useMemo(() => artifactObjects.map((object): LibraryItem => ({
    id: object.object_id,
    title: object.title || "Untitled artifact",
    updated: object.updated_at,
    meta: object.parent_id ? "Forked analytical artifact" : "Shared analytical artifact",
    kind: "artifact",
  })), [artifactObjects]);
  const allItems = useMemo(() => [...items, ...artifactItems, ...boards.map((board): LibraryItem => ({ id: board.id, title: board.title, updated: board.updated_at, meta: `${board.season} · ${board.rows.length} players · Saved in this browser`, kind: "board" }))].sort((a, b) => b.updated.localeCompare(a.updated)), [items, artifactItems, boards]);
  const visible = useMemo(() => allItems.filter(item => (filter === "all" || item.kind === filter) && `${item.title} ${item.meta}`.toLowerCase().includes(query.toLowerCase())), [allItems, query, filter]);
  const openArtifact = openArtifactId ? artifactObjects.find(object => object.object_id === openArtifactId) ?? null : null;
  const closeArtifact = () => {
    setOpenArtifactId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("artifact");
    window.history.replaceState(null, "", url);
  };
  const failed = error && !boards.length && !artifactItems.length;
  const countsSettled = !loading && artifactStatus !== "loading";
  const researchCountKnown = countsSettled && !threadsError && !projectsError && artifactStatus !== "error";
  const countLabel = (label: string, count: number, known: boolean) => countsSettled && known ? `${label} (${count})` : label;
  return <div className="workspace-page">
    <PageHeader title="Library" />
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3"><SegmentedControl options={["all", "thread", "project", "board", "artifact", "archived"]} value={filter} onChange={setFilter} label="Library filters" labels={{ all: countLabel("All research", allItems.length, !failed && researchCountKnown), thread: countLabel("Conversations", allItems.filter(item => item.kind === "thread").length, !failed && !threadsError), project: countLabel("Projects", allItems.filter(item => item.kind === "project").length, !failed && !projectsError), board: countLabel("Boards", allItems.filter(item => item.kind === "board").length, !failed), artifact: countLabel("Artifacts", allItems.filter(item => item.kind === "artifact").length, !failed && artifactStatus === "ready"), archived: "Archived" }} /></div>
      <div className="flex items-center gap-1"><div className="relative w-full sm:w-64"><MagnifyingGlassIcon aria-hidden="true" width={14} height={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" /><TextField type="search" aria-label="Search library" placeholder="Search your research…" value={query} onChange={event => setQuery(event.target.value)} className="pl-9" /></div>
      {filter !== "archived" && <div role="group" aria-label="Library view" className="flex">
        <Button variant="quiet" size="icon" aria-label="Grid view" aria-pressed={view === "grid"} className={view === "grid" ? "text-ink" : "text-ink-3"} onClick={() => changeView("grid")}><SquaresFourIcon width={14} height={14} aria-hidden="true" /></Button>
        <Button variant="quiet" size="icon" aria-label="List view" aria-pressed={view === "list"} className={view === "list" ? "text-ink" : "text-ink-3"} onClick={() => changeView("list")}><RowsIcon width={14} height={14} aria-hidden="true" /></Button>
      </div>}</div>
    </div>
    {openArtifact && <WorkspaceArtifactDetail object={openArtifact} onClose={closeArtifact} />}
    {filter === "archived" ? <ArchivedLibraryView query={query} onThread={onThread} onChanged={() => { setAttempt(value => value + 1); window.dispatchEvent(new Event("dime:threads-changed")); }} /> : <>
    {!loading && !failed && artifactStatus === "error" && <p role="status" className="mb-4 text-meta text-ink-3">Artifacts could not be loaded and may be missing from this list. <button className="underline" onClick={() => setAttempt(value => value + 1)}>Retry artifacts</button></p>}
    {!loading && !failed && projectsError && <p role="status" className="mb-4 text-meta text-ink-3">Projects could not be loaded. Conversations are still available. <button className="underline" onClick={() => setAttempt(value => value + 1)}>Retry projects</button></p>}
    {!loading && !failed && threadsError && <p role="status" className="mb-4 text-meta text-ink-3">Conversations could not be loaded.{cachedThreads ? " Showing conversations saved in this browser." : ""} <button className="underline" onClick={() => setAttempt(value => value + 1)}>Retry conversations</button></p>}
    {loading && !boards.length ? <p role="status" className="py-16 text-center text-ui text-ink-3">Loading your library…</p> : failed ? <div role="alert" className="rounded-xl bg-surface p-8"><p className="mb-4 text-ui text-red">Could not load your library.</p><Button size="sm" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div> : !visible.length ? <div className="py-16 text-center">{allItems.length ? <>
      <h2 className="text-body font-bold">No matching research</h2>
      <p className="mt-1 text-ui text-ink-3">{query ? `Nothing matches “${query}”.` : "Nothing matches this filter."}</p>
      <Button variant="quiet" size="sm" className="mt-3" onClick={() => { setQuery(""); setFilter("all"); }}>Clear search and filters</Button>
    </> : <>
      <h2 className="text-body font-bold">Nothing saved yet</h2>
      <p className="mx-auto mt-1 max-w-sm text-ui text-ink-3">Conversations, boards and artifacts you keep land here.</p>
      {onAsk && <Button variant="accent" size="sm" className="mt-4" onClick={onAsk}>Ask a question</Button>}
    </>}</div> : view === "list" ? <div className="grid gap-px overflow-hidden rounded-[var(--radius-panel)] border border-line bg-line-soft">{visible.map(item => {
      const open = item.kind === "board" ? () => onBoard?.(item.id) : item.kind === "artifact" ? () => setOpenArtifactId(item.id) : item.kind === "thread" ? () => onThread(item.id) : null;
      const kindLabel = item.kind === "thread" ? "Conversation" : item.kind === "board" ? "Board" : item.kind === "artifact" ? "Artifact" : "Project";
      const row = <div className="flex min-w-0 flex-1 items-center gap-4 px-4 py-2.5 text-left">
        <span className="w-56 shrink-0 truncate text-ui font-bold text-ink max-md:w-36">{item.title}</span>
        {item.preview ? <span className="min-w-0 flex-1 basis-0 truncate text-meta text-ink-2 max-lg:hidden">{item.preview}</span> : <span className="min-w-0 flex-1 basis-0 max-lg:hidden" />}
        <span className="hidden shrink-0 text-meta text-ink-3 sm:inline">{kindLabel}</span>
        <span className="shrink-0 whitespace-nowrap text-meta tabular-nums text-ink-3">{item.meta} · {new Date(item.updated).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
      </div>;
      return <div key={`${item.kind}-${item.id}`} className="flex items-center overflow-hidden bg-surface transition-colors duration-150 hover:bg-hover">{open ? <button type="button" onClick={open} className="flex min-w-0 flex-1 basis-0 items-center overflow-hidden rounded-none text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent-ink">{row}</button> : row}
        {item.kind === "board" && <Button variant="quiet" size="icon" aria-label={`Delete board ${item.title}`} title="Delete board" className="mr-2" onClick={() => { if (window.confirm(`Delete the board "${item.title}"? This cannot be undone.`)) { deleteBoard(item.id); setBoards(listBoards()); window.dispatchEvent(new Event("dime:boards")); } }}><TrashIcon width={14} height={14} aria-hidden="true" /></Button>}
      </div>;
    })}</div>
    : <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">{visible.map(item => {
      const open = item.kind === "board" ? () => onBoard?.(item.id) : item.kind === "artifact" ? () => setOpenArtifactId(item.id) : item.kind === "thread" ? () => onThread(item.id) : null;
      return <Surface key={`${item.kind}-${item.id}`} className={open ? "relative transition-all duration-150 border-line-strong hover:-translate-y-px hover:shadow-[0_4px_12px_rgb(0_0_0/0.06)]" : undefined}>
      {open ? <h2 className="mb-1.5 text-body font-bold leading-snug"><button type="button" onClick={open} className="line-clamp-2 break-words rounded-[var(--radius-chip)] text-left transition-colors duration-150 after:absolute after:inset-0 after:content-[''] hover:text-accent-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink">{item.title}</button></h2> : <h2 className="mb-1.5 line-clamp-2 break-words text-body font-bold leading-snug">{item.title}</h2>}
      {item.preview ? <p className="mb-2 line-clamp-2 text-meta leading-5 text-ink-2">{item.preview}</p> : null}
      <div className="flex items-center justify-between gap-2 pt-3">
        <p className="text-meta text-ink-3">{item.kind === "thread" ? "Conversation" : item.kind === "board" ? "Board" : item.kind === "artifact" ? "Artifact" : "Project"} · {item.meta} · {new Date(item.updated).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p>
        {item.kind === "board" && <Button variant="quiet" size="icon" aria-label={`Delete board ${item.title}`} title="Delete board" className="relative z-10 shrink-0" onClick={() => { if (window.confirm(`Delete the board "${item.title}"? This cannot be undone.`)) { deleteBoard(item.id); setBoards(listBoards()); window.dispatchEvent(new Event("dime:boards")); } }}><TrashIcon width={14} height={14} aria-hidden="true" /></Button>}
      </div>
    </Surface>;
    })}</div>}
    </>}
  </div>;
}

export function DataView() {
  return <div className="workspace-page workspace-page-compact workspace-page-data lg:flex lg:h-full lg:min-h-0 lg:flex-col">
    <div className="lg:min-h-0 lg:flex-1"><WarehouseView /></div>
  </div>;
}
