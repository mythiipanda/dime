"use client";

import { contractLabel } from "@/lib/contract-labels";
import { provenanceLine } from "@/lib/provenance";
import { SourceLine } from "@/components/ds/SourceLine";
import { Fragment, useEffect, useMemo, useState } from "react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { moneyMillions } from "@/lib/money";
import type { DimeArtifact } from "@/lib/dime-stream";
import { boardReportHtml, boardReportMarkdown, type BoardReport, type ReportBlock } from "@/lib/board-report";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import PinButton from "../PinButton";
import PlayerSearch from "../PlayerSearch";
import ArtifactShotChart, { ShotChartLegend, shotZoneName } from "../ArtifactShotChart";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "../../ds/Button";
import { comparisonBoardUrlSegment, createComparisonBoard, newEntityId } from "@/lib/comparison-boards";
import { Skeleton } from "../../ds/Skeleton";
import { DataBar, DataBarScale, type DataBarTone } from "../../ds/DataBar";
import { ArrowRight, ChevronDown, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { playerInitials } from "@/lib/player-initials";

const PICKS_KEY = "dime_compare_v1";
const DEFAULT_SEASON = "2025-26";
const money = moneyMillions;
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const seasonLabel = (endYear: number) => `${endYear - 1}-${String(endYear % 100).padStart(2, "0")}`;

type Cite = { table?: string; as_of?: string | null };
type Block<T> = { ok?: boolean; error?: string; provenance?: Cite } & T;

type Zone = { zone: string; label?: string; x: number; y: number; att: number; makes: number; pct: number; league_pct?: number | null; delta_pp?: number | null };
type SeasonLine = { season: number; age: number; team: string; gp: number; mpg: number; ppg: number; rpg: number; apg: number; spg: number; bpg: number; fg_pct: number; fg3_pct: number; ft_pct: number; ts_pct: number; usg_pct: number; off_rating: number; def_rating: number; net_rating: number };
type ArcRow = { season: number; age: number | null; gp: number; pts: number; ts_pct: number; usg_pct: number };

type ComparePlayer = {
  player_id: number;
  name: string;
  season: string;
  season_line: Block<{ row?: SeasonLine }>;
  impact: Block<{ raptor_total?: number; war_total?: number; mp?: number; rank?: number; of?: number }>;
  zones: Block<{ zones?: Zone[] }>;
  contract: Block<{ row?: { team: string; salary: number; contract_type: string; guaranteed: boolean; player_option: boolean; team_option: boolean }; season?: string }>;
  arc: Block<{ rows?: ArcRow[] }>;
};
type CompareData = { ok: boolean; season: string; players: ComparePlayer[]; error?: string };

type ExamplePlayer = { id: number; name: string; team: string };
type ExampleMatchup = { key: string; names: string[]; label: string; players: ExamplePlayer[] };

const EXAMPLES: ExampleMatchup[] = [
  {
    key: "jokic-embiid",
    names: ["Nikola Jokic", "Joel Embiid"],
    label: "Jokić vs Embiid",
    players: [
      { id: 203999, name: "Nikola Jokić", team: "DEN" },
      { id: 203954, name: "Joel Embiid", team: "PHI" },
    ],
  },
  {
    key: "wemby-chet",
    names: ["Victor Wembanyama", "Chet Holmgren"],
    label: "Wembanyama vs Holmgren",
    players: [
      { id: 1641705, name: "Victor Wembanyama", team: "SAS" },
      { id: 1631096, name: "Chet Holmgren", team: "OKC" },
    ],
  },
  {
    key: "ant-sga",
    names: ["Anthony Edwards", "Shai Gilgeous-Alexander"],
    label: "Edwards vs Gilgeous-Alexander",
    players: [
      { id: 1630162, name: "Anthony Edwards", team: "MIN" },
      { id: 1628983, name: "Shai Gilgeous-Alexander", team: "OKC" },
    ],
  },
];

const PREVIEW_METRIC_KEYS: (keyof SeasonLine)[] = ["ppg", "rpg", "apg", "spg", "bpg", "ts_pct", "usg_pct", "net_rating"];

type Pick = { id: number; name: string; season: string };
type ResolvePlayer = { id: number; full_name: string; is_active?: boolean };

function Section({ title, cite, artifact, children, wide }: { title: string; cite?: Cite; artifact?: DimeArtifact; children: React.ReactNode; wide?: boolean }) {
  return (
    <section className={`min-w-0 border-t border-line pt-4 ${wide ? "xl:col-span-2" : ""}`}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="font-head text-body font-bold tracking-[-0.015em] text-ink">{title}</h3>
        {artifact && <PinButton artifact={artifact} />}
      </div>
      {children}
      <SourceLine table={cite?.table} asOf={cite?.as_of ? String(cite.as_of) : null} className="border-t border-line/70" />
    </section>
  );
}

const METRIC_SCALE_CEILINGS: Partial<Record<keyof SeasonLine, number>> = {
  gp: 82,
  mpg: 40,
  ppg: 36,
  rpg: 16,
  apg: 13,
  spg: 3,
  bpg: 4,
  fg_pct: 1,
  fg3_pct: 1,
  ft_pct: 1,
  ts_pct: 1,
  usg_pct: 1,
  off_rating: 135,
  def_rating: 135,
  net_rating: 20,
};

function metricScaleCeiling(key: keyof SeasonLine): number {
  return METRIC_SCALE_CEILINGS[key] ?? 1;
}

function shortPlayerName(name: string) {
  return name.trim().split(/\s+/).filter(Boolean).at(-1) ?? name;
}

function metricComparison(values: unknown[], direction: "higher" | "lower" = "higher") {
  const numeric = values
    .map((value, index) => ({ value: typeof value === "number" ? value : Number.NaN, index }))
    .filter(entry => Number.isFinite(entry.value));
  if (numeric.length < 2) return null;
  numeric.sort((a, b) => direction === "lower" ? a.value - b.value : b.value - a.value);
  const [best, next] = numeric;
  const margin = Math.abs(best.value - next.value);
  return { leaderIndex: best.index, margin, tied: margin < 0.000001 };
}

function metricMarginLabel(key: keyof SeasonLine, margin: number) {
  if (key.endsWith("_pct")) return `${(margin * 100).toFixed(1)} pp`;
  if (key === "gp") return margin.toFixed(0);
  return margin.toFixed(1);
}

function metricCountNoun(count: number) {
  return count === 1 ? "metric" : "metrics";
}

function playerBarTone(index: number): DataBarTone {
  return index === 0 ? "accent" : "ink";
}

function zoneText(zone: Zone) {
  return `${zone.zone ?? ""} ${zone.label ?? ""}`.toLowerCase();
}

function zoneFamilyRank(zone: Zone) {
  const raw = (zone.zone ?? "").toLowerCase();
  if (raw === "rim") return 0;
  if (raw === "short_mid") return 1;
  if (raw === "long_mid") return 2;
  if (raw === "corner_3") return 3;
  if (raw === "atb_3") return 4;
  const value = zoneText(zone);
  if (value.includes("restricted") || value.includes("rim")) return 0;
  if (value.includes("paint")) return 1;
  if (value.includes("mid")) return 2;
  if (value.includes("corner")) return 3;
  if (value.includes("break") || value.includes("three") || value.includes("atb") || value.includes("3")) return 4;
  return 5;
}

function zoneSideRank(zone: Zone) {
  const value = `${zone.label ?? ""} ${zone.zone ?? ""}`.toLowerCase();
  if (/(?:^|[\s_-])l(?:$|[\s_-])/.test(value) || value.includes("left")) return 1;
  if (/(?:^|[\s_-])r(?:$|[\s_-])/.test(value) || value.includes("right")) return 2;
  return 0;
}

function canonicalZoneSort(zones: Zone[]): Zone[] {
  return [...zones].sort((a, b) => {
    const family = zoneFamilyRank(a) - zoneFamilyRank(b);
    if (family !== 0) return family;
    const side = zoneSideRank(a) - zoneSideRank(b);
    if (side !== 0) return side;
    const distance = Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y);
    if (distance !== 0) return distance;
    return zoneText(a).localeCompare(zoneText(b));
  });
}

const PLAYER_SLOT_COLORS = ["var(--accent)", "var(--orange)", "var(--ink)", "var(--ink-3)"];
const PLAYER_SLOT_BAR_CLASSES: (string | undefined)[] = [undefined, "bg-orange", undefined, "bg-ink-3"];

function playerSlotColor(index: number) {
  return PLAYER_SLOT_COLORS[index % PLAYER_SLOT_COLORS.length];
}

function playerBarClassName(index: number) {
  return PLAYER_SLOT_BAR_CLASSES[index % PLAYER_SLOT_BAR_CLASSES.length];
}

function PlayerSlotDot({ index, className }: { index: number; className?: string }) {
  return <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 rounded-full ${className ?? ""}`} style={{ backgroundColor: playerSlotColor(index) }} />;
}

function zeroAnchoredValueDomain(values: (number | null)[], key: keyof SeasonLine): [number, number] {
  const ceiling = metricScaleCeiling(key);
  const present = values.filter((value): value is number => value != null);
  if (present.length === 0) return [0, ceiling];
  const max = Math.max(...present);
  const min = Math.min(...present);
  const hi = Math.max(ceiling, max + Math.max(Math.abs(max) * 0.02, ceiling * 0.02));
  if (min >= 0) return [0, hi];
  const lo = min - Math.max(Math.abs(min) * 0.05, hi * 0.02);
  return [lo, hi];
}

function PairedMetricBars({
  entries,
  playerNames,
  leaderIndex,
  tied,
  emphasis,
  metricKey,
  fmtTick,
  showScale,
}: {
  entries: { value: unknown; formatted: string; team?: string | null }[];
  playerNames: string[];
  leaderIndex: number | null;
  tied: boolean;
  emphasis?: boolean;
  metricKey: keyof SeasonLine;
  fmtTick: (value: number) => string;
  showScale?: boolean;
}) {
  const numericValues = entries.map(entry => (typeof entry.value === "number" && Number.isFinite(entry.value) ? entry.value : null));
  const domain = zeroAnchoredValueDomain(numericValues, metricKey);
  const signed = domain[0] < 0;
  const scaleTick = (value: number) => fmtTick(value).replace(/\.0(\D*)$/, "$1");
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5">
      {entries.map((entry, index) => {
        const leader = leaderIndex != null && !tied && leaderIndex === index;
        return (
          <Fragment key={index}>
            <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap leading-none">
              <PlayerSlotDot index={index} className="self-center" />
              <span className={`text-meta ${leader ? "font-bold text-ink" : "text-ink-2"}`}>{shortPlayerName(playerNames[index] ?? "")}</span>
            </span>
            <DataBar
              value={numericValues[index]}
              domain={domain}
              anchor="left"
              signed={signed}
              tone={playerBarTone(index)}
              team={entry.team}
              barClassName={playerBarClassName(index)}
              trackClassName="h-2"
              className="w-full min-w-0"
              labelPosition="hidden"
            />
            <span className={`whitespace-nowrap text-right tabular-nums leading-none ${emphasis ? "text-ui" : "text-meta"} ${leader ? "font-bold text-ink" : emphasis ? "text-ink" : "text-ink-2"}`}>
              {entry.formatted}
            </span>
          </Fragment>
        );
      })}
      {showScale !== false && (
        <>
          <span aria-hidden="true" />
          <DataBarScale domain={domain} signed={signed} format={scaleTick} className="min-w-0" />
          <span aria-hidden="true" />
        </>
      )}
    </div>
  );
}

type MetricDef = { key: keyof SeasonLine; label: string; group: string; primary?: boolean; fmt: (v: number) => string; direction?: "higher" | "lower" };

function MetricCompareRows({
  metricDefs,
  playerNames,
  entriesFor,
  valuesFor,
  showGroups,
}: {
  metricDefs: MetricDef[];
  playerNames: string[];
  entriesFor: (metric: MetricDef) => { value: unknown; formatted: string; team?: string | null }[];
  valuesFor: (metric: MetricDef) => unknown[];
  showGroups: boolean;
}) {
  const seenScaleDomains = new Set<string>();
  return (
    <div className="grid min-w-0 gap-x-10 sm:grid-cols-2">
      {metricDefs.map((metric, metricIndex) => {
        const values = valuesFor(metric);
        const comparison = metricComparison(values, metric.direction);
        const numerics = values.map(value => (typeof value === "number" && Number.isFinite(value) ? value : null));
        const domainKey = zeroAnchoredValueDomain(numerics, metric.key).join("/");
        const scaleShared = seenScaleDomains.has(domainKey);
        seenScaleDomains.add(domainKey);
        const groupStart = showGroups && (metricIndex === 0 || metricDefs[metricIndex - 1].group !== metric.group);
        return (
          <Fragment key={metric.key}>
            {groupStart && (
              <div className={`sm:col-span-2 ${metricIndex === 0 ? "pt-0" : "pt-4"} pb-1`}>
                <span className={`block pt-2 text-meta font-bold uppercase tracking-[0.08em] leading-none text-ink-2 ${metricIndex === 0 ? "" : "border-t border-line-strong"}`}>{metric.group}</span>
              </div>
            )}
            <div className="min-w-0 border-b border-line/70 px-1 py-2 transition-colors duration-150 hover:bg-hover/60">
              <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <span className={`leading-tight ${metric.primary ? "font-bold text-ink" : "font-bold text-ink-2"}`}>{metric.label}</span>
                {comparison != null && !comparison.tied ? (
                  <span className="flex items-center gap-1.5 whitespace-nowrap leading-tight">
                    <PlayerSlotDot index={comparison.leaderIndex} />
                    <span className="font-bold text-ink">{shortPlayerName(playerNames[comparison.leaderIndex] ?? "")}</span>
                    <span className="tabular-nums text-ink-2">by {metricMarginLabel(metric.key, comparison.margin)}</span>
                  </span>
                ) : (
                  <span className="whitespace-nowrap leading-tight text-ink-3">{comparison?.tied ? "Even" : "-"}</span>
                )}
              </div>
              <PairedMetricBars
                entries={entriesFor(metric)}
                playerNames={playerNames}
                leaderIndex={comparison?.leaderIndex ?? null}
                tied={comparison?.tied ?? false}
                emphasis={metric.primary}
                metricKey={metric.key}
                fmtTick={metric.key === "gp" ? value => String(Math.round(value)) : metric.fmt}
                showScale={!scaleShared}
              />
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

function CompareHeadshot({ id, name, team, className }: { id: number; name: string; team: string; className: string }) {
  const [failed, setFailed] = useState(false);
  const url = playerHeadshotUrl(id);
  const color = teamColor(team);
  const frameClass = `shrink-0 overflow-hidden rounded-lg border bg-inset ${className}`;
  if (!url || failed) {
    return (
      <span
        aria-hidden="true"
        className={`${frameClass} flex items-center justify-center border-line font-head text-meta font-bold leading-none text-ink`}
        style={color ? { backgroundColor: `${color}24`, borderColor: `${color}66` } : undefined}
      >
        {playerInitials(name)}
      </span>
    );
  }
  return <img src={url} alt="" loading="lazy" width={104} height={76} className={`${frameClass} border-canvas object-cover object-top`} onError={() => setFailed(true)} />;
}


export default function CompareView({ onAsk, initialPicks, onOpenBoard }: { onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void; initialPicks?: Pick[]; onOpenBoard?: (id: string) => void }) {
  const [picks, setPicks] = useState<Pick[]>(initialPicks ?? []);
  const [data, setData] = useState<CompareData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [savingBoard, setSavingBoard] = useState(false);
  const [exampleData, setExampleData] = useState<Record<string, ComparePlayer[]>>({});
  const [previewReady, setPreviewReady] = useState(false);

  useEffect(() => {
    if (!initialPicks) {
      try {
        const saved = JSON.parse(window.localStorage.getItem(PICKS_KEY) ?? "[]");
        if (Array.isArray(saved)) setPicks(saved.filter((item): item is Pick => typeof item?.id === "number" && typeof item?.name === "string").slice(0, 4));
      } catch {}
    }
    setHydrated(true);
  }, [initialPicks]);

  useEffect(() => {
    if (!hydrated) return;
    try { window.localStorage.setItem(PICKS_KEY, JSON.stringify(picks)); } catch {}
    if (picks.length < 2) { setData(null); setError(null); return; }
    let active = true;
    setLoading(true);
    setError(null);
    const playersParam = picks.map(pick => `${pick.id}:${pick.season}`).join(",");
    fetch(`${BACKEND}${apiPath(`/compare?players=${encodeURIComponent(playersParam)}`)}`)
      .then(response => response.json())
      .then(value => {
        if (!active) return;
        if (!value.ok) setError(value.error ?? "Could not load the comparison");
        else setData(value);
      })
      .catch(() => { if (active) setError("Could not load the comparison"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [picks, hydrated, attempt]);

  useEffect(() => {
    if (!hydrated || picks.length >= 2) return;
    let active = true;
    void Promise.all(EXAMPLES.map(async example => {
      const playersParam = example.players.map(player => `${player.id}:${DEFAULT_SEASON}`).join(",");
      try {
        const response = await fetch(`${BACKEND}${apiPath(`/compare?players=${encodeURIComponent(playersParam)}`)}`);
        const value = await response.json();
        return [example.key, value?.ok && Array.isArray(value.players) ? value.players : []] as const;
      } catch {
        return [example.key, []] as const;
      }
    })).then(entries => {
      if (!active) return;
      setExampleData(Object.fromEntries(entries) as Record<string, ComparePlayer[]>);
      setPreviewReady(true);
    });
    return () => { active = false; };
  }, [picks.length, hydrated]);

  const addPick = (player: ResolvePlayer) => {
    if (picks.some(pick => pick.id === player.id) || picks.length >= 4) return;
    setPicks([...picks, { id: player.id, name: player.full_name, season: DEFAULT_SEASON }]);
  };
  const resolvePlayer = async (name: string): Promise<ResolvePlayer | null> => {
    try {
      const response = await fetch(`${BACKEND}${apiPath(`/resolve?q=${encodeURIComponent(name)}`)}`);
      const value = await response.json();
      return (value?.rows?.players ?? [])[0] ?? null;
    } catch {
      return null;
    }
  };
  const [starterLoading, setStarterLoading] = useState<string | null>(null);
  const [starterError, setStarterError] = useState(false);
  const loadExample = async (key: string, names: string[]) => {
    if (starterLoading) return;
    setStarterLoading(key);
    setStarterError(false);
    const resolved = await Promise.all(names.map(resolvePlayer));
    const players = resolved.filter((player): player is ResolvePlayer => player != null);
    setStarterLoading(null);
    if (players.length !== names.length) { setStarterError(true); return; }
    setPicks(current => {
      const merged = [...current];
      for (const player of players) {
        if (!merged.some(pick => pick.id === player.id) && merged.length < 4) merged.push({ id: player.id, name: player.full_name, season: DEFAULT_SEASON });
      }
      return merged;
    });
  };
  const setSeason = (id: number, season: string) => setPicks(picks.map(pick => pick.id === id ? { ...pick, season } : pick));
  const removePick = (id: number) => setPicks(picks.filter(pick => pick.id !== id));

  const players = useMemo(() => data?.players ?? [], [data]);

  const metrics: MetricDef[] = [
    { key: "ppg", label: "PTS", group: "Volume", primary: true, fmt: v => v.toFixed(1) },
    { key: "rpg", label: "REB", group: "Volume", fmt: v => v.toFixed(1) },
    { key: "apg", label: "AST", group: "Volume", fmt: v => v.toFixed(1) },
    { key: "spg", label: "STL", group: "Volume", fmt: v => v.toFixed(1) },
    { key: "bpg", label: "BLK", group: "Volume", fmt: v => v.toFixed(1) },
    { key: "ts_pct", label: "TS%", group: "Shooting", primary: true, fmt: pct },
    { key: "fg_pct", label: "FG%", group: "Shooting", fmt: pct },
    { key: "fg3_pct", label: "3P%", group: "Shooting", fmt: pct },
    { key: "ft_pct", label: "FT%", group: "Shooting", fmt: pct },
    { key: "net_rating", label: "Net", group: "Impact", primary: true, fmt: v => `${v > 0 ? "+" : ""}${v.toFixed(1)}` },
    { key: "off_rating", label: "ORtg", group: "Impact", fmt: v => v.toFixed(1) },
    { key: "def_rating", label: "DRtg", group: "Impact", fmt: v => v.toFixed(1), direction: "lower" },
    { key: "usg_pct", label: "USG%", group: "Impact", fmt: pct },
    { key: "gp", label: "GP", group: "Availability", fmt: v => String(v) },
    { key: "mpg", label: "MPG", group: "Availability", fmt: v => v.toFixed(1) },
  ];

  const metricValue = (player: ComparePlayer, metric: { key: keyof SeasonLine; fmt: (v: number) => string }) => {
    const value = player.season_line.row?.[metric.key];
    return value == null ? "-" : metric.fmt(Number(value));
  };

  const featuredExample = EXAMPLES[0];
  const previewPlayers = exampleData[featuredExample.key] ?? [];
  const previewPlayersById = useMemo(() => new Map(previewPlayers.map(player => [player.player_id, player])), [previewPlayers]);
  const previewMetrics = PREVIEW_METRIC_KEYS.map(key => metrics.find(metric => metric.key === key)).filter((metric): metric is (typeof metrics)[number] => metric != null);
  const previewCite = previewPlayers.find(player => player.season_line.ok)?.season_line.provenance ?? previewPlayers[0]?.season_line.provenance;
  const previewValue = (id: number, metric: { key: keyof SeasonLine; fmt: (v: number) => string }) => {
    const value = previewPlayersById.get(id)?.season_line.row?.[metric.key];
    return value == null ? "-" : metric.fmt(Number(value));
  };

  const pinArtifact = (): DimeArtifact => ({
    kind: "table",
    title: `Player comparison · ${players.map(player => player.name).join(" vs ")}`,
    columns: [{ key: "metric", label: "metric" }, ...players.map(player => ({ key: `p${player.player_id}`, label: `${player.name} (${player.season})` }))],
    rows: [
      ...metrics.map(metric => [metric.label, ...players.map(player => metricValue(player, metric))]),
      ["raptor", ...players.map(player => player.impact.raptor_total != null ? player.impact.raptor_total.toFixed(1) : "-")],
      ["impact rank", ...players.map(player => player.impact.rank != null ? `${player.impact.rank}/${player.impact.of}` : "-")],
      ["war", ...players.map(player => player.impact.war_total != null ? player.impact.war_total.toFixed(1) : "-")],
      ["salary", ...players.map(player => player.contract.row ? money(player.contract.row.salary) : "-")],
      ["contract", ...players.map(player => player.contract.row ? contractLabel(player.contract.row.contract_type) : "-")],
    ],
    provenance: { origin: "warehouse", liveSources: [], capability: "product_compare" },
  });

  const buildReport = (): BoardReport => {
    const blocks: ReportBlock[] = [];
    const lineCite = players[0]?.season_line.provenance;
    blocks.push({
      heading: "Season line",
      meta: players.map(player => `${player.name} · ${player.season}`),
      table: {
        columns: ["Metric", ...players.map(player => player.name)],
        rows: metrics.map(metric => [metric.label, ...players.map(player => metricValue(player, metric))]),
      },
      lines: lineCite ? [`${provenanceLine(lineCite.table, lineCite.as_of)}`] : [],
    });
    for (const player of players) {
      const blocks_for_player: ReportBlock[] = [];
      if (player.impact.raptor_total != null) blocks_for_player.push({ heading: `${player.name} · impact`, meta: [player.season], lines: [`RAPTOR total: ${player.impact.raptor_total.toFixed(1)} · rank ${player.impact.rank}/${player.impact.of}`, `WAR: ${player.impact.war_total?.toFixed(1)}`, `${provenanceLine(player.impact.provenance?.table, player.impact.provenance?.as_of)}`] });
      if (player.zones.zones?.length) blocks_for_player.push({ heading: `${player.name} · shooting zones`, meta: [player.season], table: { columns: ["Zone", "Att", "Makes", "FG%", "League", "Delta"], rows: player.zones.zones.map(zone => [zone.zone, String(zone.att), String(zone.makes), `${zone.pct}%`, zone.league_pct != null ? `${zone.league_pct}%` : "-", zone.delta_pp != null ? `${zone.delta_pp > 0 ? "+" : ""}${zone.delta_pp}pp` : "-"]) }, lines: [`${provenanceLine(player.zones.provenance?.table, player.zones.provenance?.as_of)}`] });
      if (player.contract.row) blocks_for_player.push({ heading: `${player.name} · contract`, meta: [`cap sheet ${player.contract.season}`], lines: [`Salary: ${money(player.contract.row.salary)} (${contractLabel(player.contract.row.contract_type)})`, `Guaranteed: ${player.contract.row.guaranteed ? "yes" : "no"}`, `${provenanceLine(player.contract.provenance?.table, player.contract.provenance?.as_of)}`] });
      if (player.arc.rows?.length) blocks_for_player.push({ heading: `${player.name} · age curve`, lines: [...player.arc.rows.map(row => `${row.season}: age ${row.age ?? "-"} · ${row.pts} pts · ${pct(row.ts_pct)} TS`), `${provenanceLine(player.arc.provenance?.table, player.arc.provenance?.as_of)}`] });
      blocks.push(...blocks_for_player);
    }
    return { title: `Player comparison: ${players.map(player => player.name).join(" vs ")}`, subtitle: "Dime comparison view", generated: new Date().toISOString(), blocks };
  };

  const exportReport = (pdf: boolean) => {
    setExporting(true);
    try {
      const report = buildReport();
      const base = `compare-${players.map(player => player.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")).join("-vs-")}`;
      if (pdf) {
        const win = window.open("", "_blank");
        if (!win) { setError("Pop-up blocked. Allow pop-ups to export the PDF report."); return; }
        win.document.write(boardReportHtml(report));
        win.document.close();
        win.print();
      } else {
        const url = URL.createObjectURL(new Blob([boardReportMarkdown(report)], { type: "text/markdown;charset=utf-8;" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `${base}-report.md`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } finally { setExporting(false); }
  };

  const saveAsBoard = async () => {
    if (!players.length || savingBoard) return;
    setSavingBoard(true); setError(null);
    try {
      const title = `Player comparison · ${players.map(player => player.name).join(" vs ")}`.slice(0, 150);
      const minted = await createComparisonBoard(title, {
        entity_type: "player",
        season: DEFAULT_SEASON,
        entities: players.map(player => ({ id: newEntityId(), kind: "player" as const, player_id: player.player_id, label: player.name, season: player.season })),
      });
      const segment = comparisonBoardUrlSegment(minted.object_id);
      if (onOpenBoard) onOpenBoard(segment);
      else window.location.href = `/?tab=boards&board=${encodeURIComponent(segment)}`;
    } catch {
      setError("Could not save this comparison as a durable board");
    } finally {
      setSavingBoard(false);
    }
  };

  const askText = () => `Compare ${players.map(player => `${player.name} (${player.season})`).join(" vs ")}: season lines, impact and rank, shooting zones, contracts, and age curves.`;

  const ageLabels = useMemo(() => {
    const ages = new Set<number>();
    for (const player of players) for (const row of player.arc.rows ?? []) if (row.age != null) ages.add(row.age);
    return [...ages].sort((a, b) => a - b);
  }, [players]);

  const arcSeries = players.map(player => {
    const byAge = new Map((player.arc.rows ?? []).filter(row => row.age != null).map(row => [row.age as number, row.pts]));
    return { name: player.name, values: ageLabels.map(age => byAge.get(age) ?? null) };
  });

  const sharedZoneRows = useMemo(() => {
    const rows = new Map<string, { name: string; leaguePct: number | null; cells: (Zone | null)[] }>();
    const ordered: string[] = [];
    const allZones = canonicalZoneSort(players.flatMap(player => player.zones.zones ?? []));
    for (const zone of allZones) {
      const name = shotZoneName(zone);
      if (rows.has(name)) continue;
      ordered.push(name);
      rows.set(name, {
        name,
        leaguePct: typeof zone.league_pct === "number" ? zone.league_pct : null,
        cells: players.map(player => (player.zones.zones ?? []).find(candidate => shotZoneName(candidate) === name) ?? null),
      });
    }
    return ordered.map(name => rows.get(name)!);
  }, [players]);

  const sharedZoneLeague = useMemo(() => {
    const seasons = new Set(players.map(player => player.season));
    return seasons.size <= 1 && sharedZoneRows.some(row => row.leaguePct != null);
  }, [players, sharedZoneRows]);

  const lineCite = players.find(player => player.season_line.ok)?.season_line.provenance ?? players[0]?.season_line.provenance;
  const impactCite = players.find(player => player.impact.ok)?.impact.provenance ?? players[0]?.impact.provenance;
  const zonesCite = players.find(player => player.zones.ok)?.zones.provenance ?? players[0]?.zones.provenance;
  const contractCite = players.find(player => player.contract.ok)?.contract.provenance ?? players[0]?.contract.provenance;
  const arcCite = players.find(player => player.arc.ok)?.arc.provenance ?? players[0]?.arc.provenance;
  const matchupTitle = players.length ? players.map(player => shortPlayerName(player.name)).join(" vs ") : "Compare players";
  const metricOutcomes = metrics.map(metric => metricComparison(players.map(player => player.season_line.row?.[metric.key]), metric.direction));
  const comparableMetricCount = metricOutcomes.filter(Boolean).length;
  const metricLeadCounts = players.map((_, playerIndex) => metricOutcomes.filter(comparison => comparison != null && !comparison.tied && comparison.leaderIndex === playerIndex).length);
  const highestLeadCount = Math.max(0, ...metricLeadCounts);
  const leadWinners = metricLeadCounts.map((count, index) => ({ count, index })).filter(entry => entry.count === highestLeadCount);
  const verdictLeaderIndex = players.length > 1 && highestLeadCount > 0 && leadWinners.length === 1 ? leadWinners[0].index : null;
  const verdictLeader = verdictLeaderIndex != null ? players[verdictLeaderIndex] : null;
  const tiedMetricCount = metricOutcomes.filter(comparison => comparison?.tied).length;
  const showVerdict = players.length > 1 && highestLeadCount > 0 && comparableMetricCount > 0;
  const hasAnyImpact = players.some(player => player.impact.ok && player.impact.raptor_total != null);

  return (
    <div className="workspace-page">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="ds-page-title font-head">{matchupTitle}</h1>
                  </div>
        {data && (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {onAsk && <Button size="sm" variant="quiet" onClick={() => onAsk(askText(), { kind: "compare", summary: `compare ${players.map(p => p.name).join(" vs ")}`, entities: { players: players.map(p => ({ name: p.name, season: p.season })) } })}>Ask Dime to compare</Button>}
            <Button size="sm" variant="secondary" loading={savingBoard} onClick={() => void saveAsBoard()}>Save as board</Button>
            <Popover open={exportOpen} onOpenChange={setExportOpen}>
              <PopoverTrigger asChild><Button size="sm" variant="quiet" disabled={exporting}>Export<ChevronDown size={13} aria-hidden="true" /></Button></PopoverTrigger>
              <PopoverContent align="end" aria-label="Export comparison" className="w-44 rounded-2xl border-line-strong bg-surface p-1">
                <Button variant="quiet" className="w-full justify-start rounded-lg" disabled={exporting} onClick={() => { setExportOpen(false); exportReport(false); }}>Markdown</Button>
                <Button variant="quiet" className="w-full justify-start rounded-lg" disabled={exporting} onClick={() => { setExportOpen(false); exportReport(true); }}>PDF</Button>
              </PopoverContent>
            </Popover>
          </div>
        )}
      </div>

      {!data && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-y border-line py-2">
          {picks.map(pick => (
            <span key={pick.id} className="flex min-h-8 items-center gap-1 rounded-full border border-line bg-surface py-1 pl-3 pr-1 text-meta font-bold text-ink">
              {pick.name}
              <button type="button" aria-label={`Remove ${pick.name}`} className="flex size-6 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink" onClick={() => removePick(pick.id)}><X size={13} aria-hidden="true" /></button>
            </span>
          ))}
          <div className="w-56 min-w-[11rem] max-w-full">
            <PlayerSearch id="compare-player-search" onPick={addPick} disabled={picks.length >= 4} placeholder="Add player…" />
          </div>
        </div>
      )}

      {picks.length < 2 && (
        <div className="border-y border-line py-5">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-meta font-bold text-ink-3">Start with an example</h2>
            <span className="text-meta text-ink-3">2025-26 season</span>
          </div>
          <div className="mt-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-head text-body font-bold tracking-[-0.015em] text-ink">{featuredExample.label}</h2>
                <Button size="sm" variant="secondary" loading={starterLoading === featuredExample.key} onClick={() => void loadExample(featuredExample.key, featuredExample.names)}>Run comparison</Button>
              </div>
              <div className="mt-4 grid gap-4 border-y border-line py-4 sm:grid-cols-2">
                {featuredExample.players.map(examplePlayer => {
                  const player = previewPlayersById.get(examplePlayer.id);
                  const team = player?.season_line.row?.team ?? examplePlayer.team;
                  return (
                    <div key={examplePlayer.id} className="flex min-w-0 items-center gap-3">
                      <CompareHeadshot id={examplePlayer.id} name={examplePlayer.name} team={team} className="h-[52px] w-[72px]" />
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 truncate text-ui font-bold text-ink"><PlayerSlotDot index={featuredExample.players.indexOf(examplePlayer)} />{examplePlayer.name}</p>
                        <p className="mt-1 flex items-center gap-1.5 text-meta text-ink-3">
                          {team}{player?.season_line.row ? ` · age ${player.season_line.row.age}` : ""}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
              {!previewReady ? (
                <div className="mt-4 space-y-3" role="status" aria-label="Loading comparison preview">
                  {PREVIEW_METRIC_KEYS.map(key => <Skeleton key={key} className="h-5 w-full" />)}
                </div>
              ) : (
                <>
                  <div className="mt-4 min-w-0 text-meta">
                    <MetricCompareRows
                      metricDefs={previewMetrics}
                      playerNames={featuredExample.players.map(player => player.name)}
                      valuesFor={metric => featuredExample.players.map(player => previewPlayersById.get(player.id)?.season_line.row?.[metric.key])}
                      entriesFor={metric => featuredExample.players.map(player => ({
                        value: previewPlayersById.get(player.id)?.season_line.row?.[metric.key],
                        formatted: previewValue(player.id, metric),
                        team: previewPlayersById.get(player.id)?.season_line.row?.team ?? player.team,
                      }))}
                      showGroups={false}
                    />
                  </div>
                  {previewPlayers.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-x-8 gap-y-2 text-meta">
                      {featuredExample.players.map(examplePlayer => {
                        const player = previewPlayersById.get(examplePlayer.id);
                        const contract = player?.contract.row;
                        return (
                          <div key={examplePlayer.id} className="flex items-baseline gap-2">
                            <span className="text-ink-3">{examplePlayer.name.split(" ").at(-1)} salary</span>
                            <span className="tabular-nums font-bold text-ink">{contract ? money(contract.salary) : "-"}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {previewCite && <SourceLine table={previewCite.table} asOf={previewCite.as_of ? String(previewCite.as_of) : null} className="mt-4 border-t border-line/70" />}
                </>
              )}
          </div>
          <div className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
            {EXAMPLES.filter(example => example.key !== featuredExample.key).map(example => (
              <button
                key={example.key}
                type="button"
                aria-label={`Compare ${example.players.map(player => player.name).join(" vs ")}`}
                disabled={starterLoading != null}
                onClick={() => void loadExample(example.key, example.names)}
                className="group flex items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 text-left transition-colors duration-150 hover:border-line-strong hover:bg-hover/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink disabled:opacity-60"
              >
                <span className="relative h-9 w-[58px] shrink-0" aria-hidden="true">
                  {example.players.map((player, index) => (
                    <CompareHeadshot
                      key={player.id}
                      id={player.id}
                      name={player.name}
                      team={player.team}
                      className={`absolute top-0 h-9 w-12 rounded-md ${index === 0 ? "left-0" : "left-[22px]"}`}
                    />
                  ))}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-meta font-bold text-ink transition-colors duration-150 group-hover:text-accent-ink">{example.label}</span>
                  <span className="mt-0.5 block truncate text-meta tabular-nums text-ink-3">
                    {example.players.map((player, index) => {
                      const line = exampleData[example.key]?.find(candidate => candidate.player_id === player.id)?.season_line.row;
                      const team = line?.team ?? player.team;
                      return (
                        <span key={player.id}>
                          {index > 0 && " · "}
                          {team}{line ? ` ${line.ppg.toFixed(1)} PTS` : ""}
                        </span>
                      );
                    })}
                  </span>
                </span>
                {starterLoading === example.key ? (
                  <span className="shrink-0 text-meta text-ink-3">Loading…</span>
                ) : (
                  <ArrowRight size={13} aria-hidden="true" className="shrink-0 text-ink-3 opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
                )}
              </button>
            ))}
          </div>
          {starterError && <p role="alert" className="mt-3 text-meta text-red">Could not load those players right now. Try the search instead.</p>}

        </div>
      )}
      {loading && picks.length >= 2 && !data && (
        <div role="status" aria-label="Loading the comparison" className="space-y-4">
          <div className={`grid items-stretch gap-4 ${picks.length === 2 ? "sm:grid-cols-2" : picks.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-4"}`}>
            {picks.map(pick => <Skeleton key={pick.id} className="h-[128px] rounded-xl" />)}
          </div>
          <Skeleton className="h-[300px] rounded-xl" />
        </div>
      )}
      <div aria-live="polite" className="min-h-[18px] text-meta">
        {loading && data && <span role="status" className="text-ink-3">Updating the comparison…</span>}
        {error && data && !loading && <span role="alert" className="text-red">{error}. Showing the last completed comparison; no sample data is substituted. <button type="button" className="ml-2 font-bold underline" onClick={() => setAttempt(current => current + 1)}>Try again</button></span>}
      </div>
      {error && !loading && !data && <div role="alert" className="rounded-xl border border-line p-5"><p className="text-ui text-red">{error}. No sample data is substituted.</p><Button size="sm" variant="secondary" className="mt-3" onClick={() => setAttempt(current => current + 1)}>Try again</Button></div>}

      {data && (
        <div>
          <div className="mb-2 max-w-full overflow-x-auto border-y border-line/70">
            <div className="flex min-w-max items-stretch divide-x divide-line/40">
              {players.map((player, index) => {
                const seasons = (player.arc.rows ?? []).map(row => seasonLabel(row.season)).reverse();
                return (
                  <div key={player.player_id} className="group flex min-w-0 items-center gap-3 px-5 py-2">
                    <CompareHeadshot id={player.player_id} name={player.name} team={player.season_line.row?.team ?? ""} className="h-11 w-14 rounded-md" />
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 truncate text-ui font-bold leading-tight text-ink"><PlayerSlotDot index={index} />{player.name}</p>
                      <p className="mt-1 flex items-center whitespace-nowrap text-meta leading-none text-ink-3">
                        {player.season_line.row && <>{player.season_line.row.team} · age {player.season_line.row.age}</>}
                      </p>
                    </div>
                    <span className="relative flex shrink-0 items-center self-center">
                      <select aria-label={`${player.name} season`} value={player.season} onChange={event => setSeason(player.player_id, event.target.value)} className="cursor-pointer appearance-none bg-transparent py-1 pl-1 pr-4 text-meta leading-none text-ink-3 transition-colors duration-150 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink">
                        {!seasons.includes(player.season) && <option value={player.season}>{player.season}</option>}
                        {seasons.map(label => <option key={label} value={label}>{label}</option>)}
                      </select>
                      <ChevronDown aria-hidden="true" size={11} className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-ink-3" />
                    </span>
                    <span className="flex shrink-0 items-center">
                      <Button size="icon" variant="quiet" aria-label={`Remove ${player.name}`} title={`Remove ${player.name}`} className="size-7 shrink-0 text-ink-3 opacity-0 transition-opacity duration-150 hover:text-ink focus-visible:opacity-100 group-hover:opacity-100" onClick={() => removePick(player.player_id)}><X size={13} aria-hidden="true" /></Button>
                    </span>
                  </div>
                );
              })}
              <div className="flex w-52 shrink-0 items-center px-4">
                <PlayerSearch id="compare-player-search" onPick={addPick} disabled={picks.length >= 4} placeholder="Add player…" />
              </div>
            </div>
          </div>

          {showVerdict && (
            <div className="mb-4 border-b border-line pb-3">
              <h2 className="font-head text-body font-bold leading-tight tracking-[-0.015em] text-ink">
                {verdictLeader ? `${shortPlayerName(verdictLeader.name)} has the stronger season line` : "Season metrics are split"}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-meta text-ink-2">
                {players.map((player, index) => (
                  <span key={player.player_id} className="flex min-w-0 items-baseline gap-1.5">
                    <PlayerSlotDot index={index} className="self-center" />
                    <span className={`font-bold ${index === verdictLeaderIndex ? "text-ink" : "text-ink-2"}`}>{shortPlayerName(player.name)}</span>
                    <span className="whitespace-nowrap text-ink-3">
                      leads <span className={`font-bold tabular-nums ${index === verdictLeaderIndex ? "text-ink" : "text-ink-2"}`}>{metricLeadCounts[index]} of {comparableMetricCount}</span> {metricCountNoun(comparableMetricCount)}
                    </span>
                  </span>
                ))}
                {tiedMetricCount > 0 && <span className="text-ink-3">{tiedMetricCount} {metricCountNoun(tiedMetricCount)} even</span>}
              </div>
            </div>
          )}

          <div className="grid gap-x-10 gap-y-10 xl:grid-cols-2">
          <Section title="Season line" cite={lineCite} artifact={pinArtifact()} wide>
            <div className="min-w-0 text-meta">
              <MetricCompareRows
                metricDefs={metrics}
                playerNames={players.map(player => player.name)}
                valuesFor={metric => players.map(player => player.season_line.row?.[metric.key])}
                entriesFor={metric => players.map(player => ({
                  value: player.season_line.row?.[metric.key],
                  formatted: metricValue(player, metric),
                  team: player.season_line.row?.team,
                }))}
                showGroups
              />
            </div>
            {players.some(player => !player.season_line.ok) && <p className="mt-3 text-meta text-ink-3">{players.filter(player => !player.season_line.ok).map(player => `${player.name}: ${player.season_line.error}`).join(" · ")}</p>}
          </Section>

          {hasAnyImpact && (
            <Section title="Impact and rank" cite={impactCite}>
              <div>
                {players.map(player => (
                  <div key={player.player_id} className="grid gap-1 border-t border-line/70 py-3 text-meta first:border-t-0 first:pt-0 sm:grid-cols-[minmax(8rem,0.75fr)_minmax(0,1.25fr)] sm:gap-4">
                    <span className="flex min-w-0 items-center gap-1.5 font-bold text-ink"><PlayerSlotDot index={players.indexOf(player)} />{player.name}</span>
                    {player.impact.ok && player.impact.raptor_total != null
                      ? <span className="tabular-nums text-ink-2 sm:text-right">RAPTOR {Number(player.impact.raptor_total).toFixed(1)} · #{player.impact.rank} of {player.impact.of} · WAR {Number(player.impact.war_total).toFixed(1)}</span>
                      : <span className="text-ink-3 sm:text-right">{player.impact.error ?? "No impact rating"}</span>}
                  </div>
                ))}
              </div>
            </Section>
          )}

          <Section title="Contract" cite={contractCite} wide={!hasAnyImpact}>
            <div className={hasAnyImpact ? "" : "sm:grid sm:grid-cols-2 sm:gap-x-10"}>
              {players.map((player, playerIndex) => (
                <div key={player.player_id} className={`grid gap-1 border-t border-line/70 py-3 text-meta first:border-t-0 first:pt-0 sm:grid-cols-[minmax(8rem,0.75fr)_minmax(0,1.25fr)] sm:gap-4${!hasAnyImpact && playerIndex === 1 ? " sm:border-t-0" : ""}`}>
                  <span className="flex min-w-0 items-center gap-1.5 font-bold text-ink"><PlayerSlotDot index={players.indexOf(player)} />{player.name}</span>
                  {player.contract.ok && player.contract.row
                    ? <span className="tabular-nums text-ink-2 sm:text-right">{money(player.contract.row.salary)} · {contractLabel(player.contract.row.contract_type)}{player.contract.season ? ` · ${player.contract.season} sheet` : ""}</span>
                    : <span className="text-ink-3 sm:text-right">{player.contract.error}</span>}
                </div>
              ))}
            </div>
          </Section>

          <Section title="Shooting zones vs league" cite={zonesCite} wide>
            <div className={`grid gap-4 ${players.length === 2 ? "sm:grid-cols-2" : players.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-4"}`}>
              {players.map((player, playerIndex) => {
                const team = player.season_line.row?.team ?? "";
                const color = team ? teamColor(team) : null;
                return (
                <div key={player.player_id}>
                  <div className="flex items-center gap-2 border-b border-line/70 px-3 pb-2">
                    <CompareHeadshot id={player.player_id} name={player.name} team={team} className="h-8 w-11 rounded-md" />
                    <p className="flex min-w-0 items-center gap-1.5 truncate text-meta font-bold text-ink"><PlayerSlotDot index={playerIndex} />{player.name}</p>
                    {team && (
                      <p className="flex shrink-0 items-center gap-1 text-meta leading-none text-ink-3">
                        {color && <span aria-hidden="true" className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />}
                        {team}
                      </p>
                    )}
                  </div>
                  {player.zones.ok && player.zones.zones?.length
                    ? <ArtifactShotChart zones={canonicalZoneSort(player.zones.zones).map(zone => ({ ...zone, delta: zone.delta_pp ?? null }))} hideLegend hideTable />
                    : <p className="py-6 text-center text-meta text-ink-3">{player.zones.error ?? `No shot data for ${player.name}`}</p>}
                </div>
                );
              })}
            </div>
            {sharedZoneRows.length > 0 && (
              <div className="mt-4 px-3">
                <ShotChartLegend />
                <div className="mt-3 overflow-x-auto" role="region" aria-label="Paired shot zone data" tabIndex={0}>
                  <table className="w-full min-w-[540px] whitespace-nowrap text-meta">
                    <caption className="sr-only">Shot zone accuracy and volume compared across players</caption>
                    <thead>
                      <tr className="border-b border-line/70 text-left text-ink-3">
                        <th className="py-1.5 pr-3 font-bold">Zone</th>
                        {sharedZoneLeague && <th className="py-1.5 pr-4 text-right font-bold">League</th>}
                        {players.map((player, playerIndex) => (
                          <th key={player.player_id} colSpan={3} className="py-1.5 pr-3 text-right font-bold last:pr-0">
                            <span className="inline-flex items-center gap-1.5 text-ink"><PlayerSlotDot index={playerIndex} />{shortPlayerName(player.name)}</span>
                          </th>
                        ))}
                      </tr>
                      <tr className="border-b border-line/70 text-ink-3">
                        <th className="pb-1 pr-3 text-left text-meta font-normal">{" "}</th>
                        {sharedZoneLeague && <th className="pb-1 pr-4" />}
                        {players.map(player => (
                          <Fragment key={player.player_id}>
                            <th className="pb-1 pr-2 text-right font-normal">FG%</th>
                            <th className="pb-1 pr-2 text-right font-normal">vs lg</th>
                            <th className="pb-1 pr-6 text-right font-normal last:pr-0">Shots</th>
                          </Fragment>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sharedZoneRows.map(row => (
                        <tr key={row.name} className="border-b border-line/50 last:border-b-0">
                          <td className="py-1.5 pr-3 text-ink">{row.name}</td>
                          {sharedZoneLeague && <td className="py-1.5 pr-4 text-right tabular-nums text-ink-3">{row.leaguePct != null ? `${row.leaguePct.toFixed(1)}%` : "—"}</td>}
                          {row.cells.map((cell, cellIndex) => (
                            <Fragment key={players[cellIndex]?.player_id ?? cellIndex}>
                              <td className={`py-1.5 pr-2 text-right tabular-nums ${cell ? "font-bold text-ink" : "text-ink-3"}`}>{cell ? `${cell.pct.toFixed(1)}` : "—"}</td>
                              <td className={`py-1.5 pr-2 text-right tabular-nums ${cell && typeof cell.delta_pp === "number" && Math.abs(cell.delta_pp) >= 2 ? "font-bold text-ink" : "text-ink-2"}`}>{cell && typeof cell.delta_pp === "number" ? `${cell.delta_pp > 0 ? "+" : ""}${cell.delta_pp.toFixed(1)}` : ""}</td>
                              <td className="py-1.5 pr-6 text-right tabular-nums text-ink-2 last:pr-0">{cell ? (cell.makes !== undefined ? `${cell.makes}/${cell.att}` : cell.att) : ""}</td>
                            </Fragment>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Section>

          <Section title="Age curve: points per game" cite={arcCite} wide>
            {arcSeries.some(series => series.values.some(value => value != null)) ? (
              <div className="min-w-0">
                <span className="sr-only">Points per game by age</span>
                <div className="mb-2 flex flex-wrap gap-x-5 gap-y-1.5 text-meta">
                  {arcSeries.map((series, index) => (
                    <span key={series.name} className="flex min-w-0 items-center gap-1.5">
                      <span aria-hidden="true" className="inline-block h-[3px] w-4 shrink-0" style={{ backgroundColor: playerSlotColor(index) }} />
                      <span className="min-w-0 truncate font-bold text-ink">{series.name}</span>
                    </span>
                  ))}
                </div>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={ageLabels.map((age, ageIndex) => Object.fromEntries([["age", age], ...arcSeries.map((series, index) => [`p${index}`, series.values[ageIndex]])]))} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--line-soft)" />
                      <XAxis dataKey="age" tickLine={false} axisLine={false} tick={{ fill: "var(--ink-3)", fontSize: 12 }} tickMargin={6} />
                      <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--ink-3)", fontSize: 12 }} width={40} />
                      <Tooltip
                        cursor={{ stroke: "var(--line-strong)" }}
                        contentStyle={{ background: "var(--surface)", borderColor: "var(--line)", borderRadius: 8, fontSize: 12, color: "var(--ink)" }}
                        formatter={(value: unknown, name: unknown) => [`${typeof value === "number" ? value.toFixed(1) : value} pts`, arcSeries[Number(String(name).slice(1))]?.name ?? String(name)]}
                        labelFormatter={label => `Age ${label}`}
                      />
                      {arcSeries.map((series, index) => (
                        <Line key={series.name} type="linear" dataKey={`p${index}`} name={series.name} stroke={playerSlotColor(index)} strokeWidth={2} dot={{ r: 2.5, strokeWidth: 0, fill: playerSlotColor(index) }} activeDot={{ r: 3.5 }} connectNulls={false} isAnimationActive={false} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ) : <p className="py-6 text-center text-meta text-ink-3">No career data for these players.</p>}
          </Section>
          </div>
        </div>
      )}
    </div>
  );
}
