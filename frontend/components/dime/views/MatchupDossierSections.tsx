import type { CSSProperties, ReactNode } from "react";
import { DataState } from "@/components/ds/DataState";
import { CompositionBar } from "@/components/ds/CompositionBar";
import { TeamDot } from "@/components/dime/TeamDot";
import { formatFactorValue } from "@/lib/four-factors";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import { humanDate, humanizeMachineIdentifier } from "@/lib/provenance";
import { surfaceTeamColorPair } from "@/lib/team-colors";
import type { FactorSnapshot, MatchupDossierData, MatchupDossierPayload, RotationPlayer, TeamMatchupSource } from "@/lib/matchup-dossier";
import { factorSnapshot, h2hZoneRows, lineupRows, playerName, playerNumber, recentForm, rotationPlayers, rotationSummary, shotProfile, zoneMatchups } from "@/lib/matchup-dossier";
import { structuredAvailabilityEntries } from "@/lib/matchup-availability";
import { AvailabilityEntryRow } from "./MatchupAvailability";

function pct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${(value * 100).toFixed(1)}%`;
}

function rawPct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${value.toFixed(1)}%`;
}

function num(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return value.toFixed(digits);
}

function signed(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return formatSignedNumber(value, 1);
}

function h2hZoneLabel(zone: string): string {
  const normalized = zone.replaceAll("-", "_").replaceAll(" ", "_");
  const labels: Record<string, string> = {
    rim: "Rim",
    short_mid: "Short mid-range",
    long_mid: "Long mid-range",
    midrange: "Mid-range",
    corner_3: "Corner 3",
    atb_3: "Above the break 3",
  };
  return labels[normalized] ?? normalized.replaceAll("_", " ");
}

function humanList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

function finiteEdgePoints(edge: number | null): number | null {
  return edge == null || !Number.isFinite(edge) ? null : edge * 100;
}

function edgeDomain(edges: readonly (number | null)[]): readonly [number, number] {
  const largest = edges.reduce<number>((extent, edge) => {
    const points = finiteEdgePoints(edge);
    return points == null ? extent : Math.max(extent, Math.abs(points));
  }, 0);
  const limit = Math.max(1.5, Math.ceil(largest * 1.15 * 2) / 2);
  return [-limit, limit] as const;
}

function shotCompositionSegments(rows: ReturnType<typeof shotProfile>) {
  const usable = rows
    .filter(row => row.share != null && Number.isFinite(row.share) && row.share > 0)
    .sort((a, b) => (b.share ?? 0) - (a.share ?? 0));
  const total = usable.reduce((sum, row) => sum + (row.share ?? 0), 0);
  if (!usable.length || total < 0.98 || total > 1.02) return [];
  return usable.map(row => ({
    key: row.zone,
    label: h2hZoneLabel(row.zone),
    value: row.share ?? 0,
  }));
}

function sourceCoverage(source: TeamMatchupSource): string | null {
  const rows = (source.scout?.provenance?.sources ?? []).slice(0, 6);
  const labels = [...new Set(rows.map(row => {
    if (!row.table) return "";
    const label = humanizeMachineIdentifier(row.table);
    return label === "scout" || label === "team scout" ? "team scouting data" : label;
  }).filter(Boolean))].sort();
  const stamps = rows.map(row => row.as_of).filter((value): value is string => !!value).sort();
  const asOf = stamps.length ? humanDate(stamps[stamps.length - 1]) : "";
  if (!labels.length) return source.scout?.provenance?.origin ? humanizeMachineIdentifier(source.scout.provenance.origin) : null;
  return `${humanList(labels)}${asOf ? ` as of ${asOf}` : ""}`;
}

function meaningfulErrorDetail(detail: string | null | undefined): string | undefined {
  const text = detail?.trim();
  if (!text || /^(?:scout )?unavailable[.!]?$/i.test(text)) return undefined;
  return text;
}

function SectionShell({ title, subtitle, children, unavailable, detail }: { title: string; subtitle: string; children: ReactNode; unavailable?: boolean; detail?: string }) {
  return (
    <section className="border-t border-line pt-5 first:border-t-0 first:pt-0">
      <h2 className="text-body font-semibold tracking-tight text-ink">{title}</h2>
      <p className="mt-0.5 text-meta text-ink-3">{subtitle}</p>
      {unavailable ? <DataState tone="absent" label="Matchup evidence is unavailable." detail={meaningfulErrorDetail(detail)} /> : <div className="mt-3">{children}</div>}
    </section>
  );
}

function TeamColumns({ first, second }: { first: ReactNode; second: ReactNode }) {
  return (
    <div className="grid gap-y-5 xl:grid-cols-2 xl:gap-y-0">
      <div className="min-w-0 xl:pr-6">{first}</div>
      <div className="min-w-0 border-t border-line pt-5 xl:border-l xl:border-t-0 xl:pt-0 xl:pl-6">{second}</div>
    </div>
  );
}

const FACTORS = [
  ["efg_pct", "Effective field goal %"],
  ["tov_pct", "Turnover %"],
  ["oreb_pct", "Offensive rebound %"],
  ["ftr", "Free-throw rate"],
] as const;

function factorValue(factors: FactorSnapshot | null, side: "offense" | "defense", key: string): string {
  return formatFactorValue(factors?.[side]?.[key]);
}

function factorNumber(factors: FactorSnapshot | null, side: "offense" | "defense", key: string): number | null {
  const value = factors?.[side]?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function factorEdge(attack: FactorSnapshot | null, defense: FactorSnapshot | null, key: string): number | null {
  const offense = factorNumber(attack, "offense", key);
  const resistance = factorNumber(defense, "defense", key);
  if (offense == null || resistance == null) return null;
  const rawGap = offense - resistance;
  return key === "tov_pct" ? -rawGap : rawGap;
}

function laneBar(edge: number | null, domain: readonly [number, number]) {
  const points = finiteEdgePoints(edge);
  if (points == null || Math.abs(points) < 0.05) return null;
  const [min, max] = domain;
  const span = max - min;
  const zero = ((0 - min) / span) * 100;
  const clamped = Math.min(max, Math.max(min, points));
  const end = ((clamped - min) / span) * 100;
  return { left: Math.min(zero, end), width: Math.abs(end - zero) };
}

function edgeOutcome(edge: number | null, attackAbbr: string, defenseAbbr: string): { side: string; value: string; neutral: boolean; winner: "attack" | "defense" | null } {
  const points = finiteEdgePoints(edge);
  if (points == null) return { side: "", value: "-", neutral: true, winner: null };
  if (Math.abs(points) < 0.05) return { side: "", value: "Even", neutral: true, winner: null };
  const attackWon = points > 0;
  return {
    side: attackWon ? `${attackAbbr} attack` : `${defenseAbbr} defense`,
    value: `+${Math.abs(points).toFixed(1)}`,
    neutral: false,
    winner: attackWon ? "attack" : "defense",
  };
}

function accessibleEdge(edge: number | null, attackAbbr: string, defenseAbbr: string): string {
  const points = finiteEdgePoints(edge);
  if (points == null) return "edge unavailable";
  if (Math.abs(points) < 0.05) return "edge even";
  const winner = points > 0 ? `${attackAbbr} attack` : `${defenseAbbr} defense`;
  return `${winner} leads by ${Math.abs(points).toFixed(1)} percentage points`;
}

function zeroPercent(domain: readonly [number, number]): number {
  const [min, max] = domain;
  return ((0 - min) / (max - min)) * 100;
}

function laneColorStyle(color: string | null, left?: number, width?: number): CSSProperties {
  return {
    "--lane-color": color ?? "var(--ink)",
    "--lane-color-dark": color ? `color-mix(in srgb, ${color} 58%, white)` : "var(--ink)",
    ...(left == null ? {} : { left: `${left}%` }),
    ...(width == null ? {} : { width: `${width}%` }),
  } as CSSProperties;
}

function LegendDot({ color }: { color: string | null }) {
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full bg-[var(--lane-color)] dark:bg-[var(--lane-color-dark)]" style={laneColorStyle(color)} />;
}

type FactorLane = {
  edge: number | null;
  attackColor: string | null;
  abbr: string;
  opponentAbbr: string;
  attack: string;
  defense: string;
};

const factorLaneGridClasses = "grid w-full grid-cols-[42px_minmax(64px,1fr)_132px] items-center gap-x-2 py-1.5 sm:grid-cols-[46px_minmax(88px,1fr)_150px]";

function TeamFactorLane({ lane, domain }: { lane: FactorLane; domain: readonly [number, number] }) {
  const bar = laneBar(lane.edge, domain);
  const outcome = edgeOutcome(lane.edge, lane.abbr, lane.opponentAbbr);
  const zero = zeroPercent(domain);
  return (
    <div className={factorLaneGridClasses}>
      <span className="flex shrink-0 items-center gap-1.5 self-start pt-1">
        <LegendDot color={lane.attackColor} />
        <span className="text-meta font-medium leading-none text-ink-3">{lane.abbr}</span>
      </span>
      <span className="relative h-11 min-w-0">
        <span aria-hidden className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-line" />
        <span aria-hidden className="absolute left-0 top-1/2 h-2.5 w-px -translate-y-1/2 bg-line-strong" />
        <span aria-hidden className="absolute right-0 top-1/2 h-2.5 w-px -translate-y-1/2 bg-line-strong" />
        <span aria-hidden className="absolute top-1/2 h-4 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink-3" style={{ left: `${zero}%` }} />
        {bar ? (
          <span
            className="absolute top-1/2 h-[5px] -translate-y-1/2 rounded-full bg-[var(--lane-color)] dark:bg-[var(--lane-color-dark)]"
            style={laneColorStyle(lane.attackColor, bar.left, bar.width)}
          />
        ) : null}
      </span>
      <span className="min-w-0 self-start text-right">
        <span className="flex items-baseline justify-end gap-x-1.5">
          {outcome.side ? <span className={`min-w-0 truncate text-meta leading-tight ${outcome.neutral ? "text-ink-3" : "text-ink-2"}`}>{outcome.side}</span> : null}
          <span className={`whitespace-nowrap font-head text-body font-bold leading-tight tabular-nums ${outcome.neutral ? "text-ink-3" : "text-ink"}`}>{outcome.value}</span>
        </span>
        <span className="mt-1 whitespace-nowrap text-meta leading-tight tabular-nums text-ink-3">
          <span className="font-medium text-ink-2">{lane.attack}</span><span aria-hidden> · </span><span>{lane.defense}</span>
        </span>
      </span>
    </div>
  );
}

function FactorEdgeLanes({ lanes, domain }: { lanes: FactorLane[]; domain: readonly [number, number] }) {
  return (
    <div aria-hidden className="w-full max-w-[520px]">
      <div className={`${factorLaneGridClasses} pb-0.5`}>
        <span />
        <span />
        <span className="text-right text-meta leading-none text-ink-3">attack · defense</span>
      </div>
      {lanes.map(lane => <TeamFactorLane key={lane.abbr} lane={lane} domain={domain} />)}
    </div>
  );
}

type RankedEdge = {
  key: string;
  label: string;
  side: string;
  magnitude: number;
};

function rankedFactorEdges(a: FactorSnapshot | null, b: FactorSnapshot | null, teamA: string, teamB: string): RankedEdge[] {
  const ranked: RankedEdge[] = [];
  for (const [key, label] of FACTORS) {
    const exchanges = [
      { edge: factorEdge(a, b, key), attackAbbr: teamA, defenseAbbr: teamB },
      { edge: factorEdge(b, a, key), attackAbbr: teamB, defenseAbbr: teamA },
    ];
    const decisive = exchanges.reduce<(typeof exchanges)[number] | null>((largest, exchange) => {
      const points = finiteEdgePoints(exchange.edge);
      if (points == null) return largest;
      if (!largest) return exchange;
      const largestPoints = finiteEdgePoints(largest.edge);
      return largestPoints != null && Math.abs(points) > Math.abs(largestPoints) ? exchange : largest;
    }, null);
    const points = finiteEdgePoints(decisive?.edge ?? null);
    if (!decisive || points == null || Math.abs(points) < 0.05) continue;
    ranked.push({ key, label, side: edgeOutcome(decisive.edge, decisive.attackAbbr, decisive.defenseAbbr).side, magnitude: Math.abs(points) });
  }
  return ranked.sort((first, second) => second.magnitude - first.magnitude).slice(0, 3);
}

function DecisiveEdgeStrip({ edges }: { edges: RankedEdge[] }) {
  if (!edges.length) return null;
  const columns = edges.length === 1 ? "sm:grid-cols-1" : edges.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3";
  return (
    <dl className={`mb-5 grid gap-x-6 gap-y-3 border-y border-line py-3 ${columns}`}>
      {edges.map(edge => (
        <div key={edge.key} className="min-w-0">
          <dt className="text-meta leading-snug text-ink-3">{edge.label}</dt>
          <dd className="mt-0.5 text-body font-semibold leading-snug tabular-nums text-ink">{edge.side} +{edge.magnitude.toFixed(1)}</dd>
        </div>
      ))}
    </dl>
  );
}

function scaleLimitLabel(domain: readonly [number, number]) {
  return String(domain[1]).replace(/\.0$/, "");
}

function FourFactors({ data, payload }: { data: MatchupDossierData; payload: MatchupDossierPayload }) {
  const a = factorSnapshot(data.teamA);
  const b = factorSnapshot(data.teamB);
  const edges = FACTORS.flatMap(([key]) => [factorEdge(a, b, key), factorEdge(b, a, key)]);
  const unavailable = !a || !b || edges.every(edge => finiteEdgePoints(edge) == null);
  const colors = surfaceTeamColorPair(payload.team_a, payload.team_b);
  const domain = edgeDomain(edges);
  return (
    <SectionShell title="Four factors" subtitle={unavailable ? "Season attack-defense edges" : `Season edges on a shared ±${scaleLimitLabel(domain)} pp scale`} unavailable={unavailable} detail={data.teamA.scoutError ?? data.teamB.scoutError ?? undefined}>
      {!unavailable && (
        <>
          <DecisiveEdgeStrip edges={rankedFactorEdges(a, b, payload.team_a, payload.team_b)} />
          <div role="list" aria-label={`Four factors comparison for ${payload.team_a} and ${payload.team_b}`} className="grid gap-x-8 gap-y-5 xl:grid-cols-2">
          {FACTORS.map(([key, label]) => {
            const edgeA = factorEdge(a, b, key);
            const edgeB = factorEdge(b, a, key);
            const attackA = factorValue(a, "offense", key);
            const defenseA = factorValue(b, "defense", key);
            const attackB = factorValue(b, "offense", key);
            const defenseB = factorValue(a, "defense", key);
            const lanes = [
              { edge: edgeA, attackColor: colors.away, abbr: payload.team_a, opponentAbbr: payload.team_b, attack: attackA, defense: defenseA },
              { edge: edgeB, attackColor: colors.home, abbr: payload.team_b, opponentAbbr: payload.team_a, attack: attackB, defense: defenseB },
            ];
            return (
              <div key={key} role="listitem" className="min-w-0 border-t border-line pt-3">
                <h3 className="text-body font-medium leading-snug text-ink-2">{label}{key === "tov_pct" ? <span className="block text-meta font-normal text-ink-3 sm:inline"><span aria-hidden className="max-sm:hidden"> · </span>lower is better for the attack</span> : null}</h3>
                <div className="mt-1.5">
                  <FactorEdgeLanes lanes={lanes} domain={domain} />
                </div>
                <span className="sr-only">
                  {payload.team_a} attack {attackA} versus {payload.team_b} defense {defenseA}: {accessibleEdge(edgeA, payload.team_a, payload.team_b)}. {payload.team_b} attack {attackB} versus {payload.team_a} defense {defenseB}: {accessibleEdge(edgeB, payload.team_b, payload.team_a)}.
                </span>
              </div>
            );
          })}
          </div>
        </>
      )}
    </SectionShell>
  );
}

function PlayerStat({ value, unit }: { value: string; unit: string }) {
  return (
    <span className="whitespace-nowrap">
      <span className="font-medium text-ink">{value}</span>
      <span className="ml-1 text-ink-3">{unit}</span>
    </span>
  );
}

function KeyPlayer({ player }: { player: RotationPlayer }) {
  const mpg = playerNumber(player, ["MPG", "mpg", "minutes_per_game"]);
  const ppg = playerNumber(player, ["PPG", "ppg", "points_per_game"]);
  const gp = playerNumber(player, ["GP", "gp"]);
  const diff = playerNumber(player, ["DIFF", "diff", "on_off_diff"]);
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line py-2 last:border-b-0">
      <span className="min-w-0 text-body font-medium text-ink">{playerName(player)}</span>
      <span className="flex shrink-0 flex-wrap items-baseline justify-end gap-x-3 text-body tabular-nums">
        <PlayerStat value={num(ppg)} unit="pts" />
        <PlayerStat value={num(mpg)} unit="mpg" />
        <PlayerStat value={gp == null ? "-" : num(gp, 0)} unit="gp" />
        <PlayerStat value={signed(diff)} unit="on/off" />
      </span>
    </li>
  );
}

function TeamScoutingCard({ source }: { source: TeamMatchupSource }) {
  const players = rotationPlayers(source).slice(0, 5);
  const form = recentForm(source);
  const injuryReport = source.scout?.sections?.injuries?.rows;
  const injuries = structuredAvailabilityEntries(Array.isArray(injuryReport) ? injuryReport : null).slice(0, 3);
  return (
    <article>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-head text-body font-bold text-ink">{source.team}</h3>
        {form?.last10_record ? <span className="text-body font-medium tabular-nums text-ink-2">last 10 {form.last10_record}</span> : null}
      </div>
      {players.length ? (
        <ul className="mt-3">
          {players.map((player, index) => <KeyPlayer key={`${playerName(player)}-${index}`} player={player} />)}
        </ul>
      ) : (
        <DataState tone="absent" label={`No key-player information is available for ${source.team}.`} detail={meaningfulErrorDetail(source.scoutError)} />
      )}
      <div className="mt-3 border-t border-line pt-3">
        <h4 className="text-meta font-medium text-ink-2">Availability</h4>
        {injuries.length ? (
          <ul className="mt-1.5">
            {injuries.map(entry => <AvailabilityEntryRow key={entry.index} entry={entry} />)}
          </ul>
        ) : (
          <p className="mt-1.5 text-meta text-ink-3">{Array.isArray(injuryReport) ? "No players are listed for this team." : "Availability report unavailable."}</p>
        )}
      </div>
    </article>
  );
}

function KeyPlayers({ data }: { data: MatchupDossierData }) {
  return (
    <SectionShell title="Key players" subtitle="Roles, production, and availability">
      <TeamColumns first={<TeamScoutingCard source={data.teamA} />} second={<TeamScoutingCard source={data.teamB} />} />
    </SectionShell>
  );
}

function RotationShapeRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-ink-3">{label}</dt>
      <dd className="text-right tabular-nums text-ink">{children}</dd>
    </div>
  );
}

function lineupSampleLabel(sample: string | null | undefined) {
  if (sample === "thin") return "Small sample";
  return sample ?? "";
}

function RotationPanel({ source }: { source: TeamMatchupSource }) {
  const summary = rotationSummary(source);
  const lineups = lineupRows(source).slice(0, 3);
  return (
    <article>
      <h3 className="font-head text-body font-bold text-ink">{source.team}</h3>
      {lineups.length ? (
        <ul className="mt-3 space-y-2">
          {lineups.map((lineup, index) => (
            <li key={`${lineup.group ?? "lineup"}-${index}`} className="text-ui leading-[1.45]">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 font-medium text-ink">{lineup.group ?? "Unnamed lineup"}</span>
                <span className="shrink-0 tabular-nums text-ink-2">{num(lineup.min, 0)} min</span>
              </div>
              <div className="mt-0.5 flex justify-between gap-3 tabular-nums text-ink-3">
                <span>{lineupSampleLabel(lineup.sample)}</span>
                <span>{signed(lineup.plus_minus)} plus/minus</span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-meta text-ink-3">No lineup information is available.</p>
      )}
      {lineups.some(lineup => !lineup.sample) ? <p className="mt-2 text-meta text-ink-3">Sample size is not declared for these lineups.</p> : null}
      {summary ? (
        <dl className="mt-3 space-y-1 border-t border-line pt-3 text-ui">
          <RotationShapeRow label="Starter minutes">{pct(summary.starter_bench_split?.starter_min_share)}</RotationShapeRow>
          <RotationShapeRow label="Net on/off per 100 poss">starters {signed(summary.starter_bench_split?.starter_avg_diff)} · bench {signed(summary.starter_bench_split?.bench_avg_diff)}</RotationShapeRow>
        </dl>
      ) : (
        <DataState tone="absent" label={`Rotation shape is unavailable for ${source.team}.`} detail={meaningfulErrorDetail(source.scoutError)} />
      )}
      {summary?.thin_flags?.length ? <p className="mt-2 text-meta leading-[1.45] text-ink-3">Thin rotation: {summary.thin_flags.join(" · ")}</p> : null}
    </article>
  );
}

function RotationMatchups({ data }: { data: MatchupDossierData }) {
  return (
    <SectionShell title="Rotations and lineups" subtitle="Starter and bench shape, most-used units">
      <TeamColumns first={<RotationPanel source={data.teamA} />} second={<RotationPanel source={data.teamB} />} />
    </SectionShell>
  );
}

function ShotZones({ data, payload }: { data: MatchupDossierData; payload: MatchupDossierPayload }) {
  const aProfile = shotProfile(data.teamA);
  const bProfile = shotProfile(data.teamB);
  const rows = zoneMatchups(aProfile, bProfile)
    .sort((a, b) => Math.max(b.b?.share ?? 0, b.a?.share ?? 0) - Math.max(a.b?.share ?? 0, a.a?.share ?? 0))
    .slice(0, 8);
  const aH2h = h2hZoneRows(data.teamA).slice(0, 5);
  const bH2h = h2hZoneRows(data.teamB).slice(0, 5);
  const unavailable = rows.length === 0;
  const colors = surfaceTeamColorPair(payload.team_a, payload.team_b);
  const compositions = [
    { team: payload.team_a, segments: shotCompositionSegments(aProfile), color: colors.away },
    { team: payload.team_b, segments: shotCompositionSegments(bProfile), color: colors.home },
  ];
  return (
    <SectionShell title="Shot zones" subtitle="Season zone shares and direct head-to-head accuracy" unavailable={unavailable} detail={data.teamA.scoutError ?? data.teamB.scoutError ?? undefined}>
      {!unavailable && (
        <div className="space-y-6">
          {compositions.some(entry => entry.segments.length > 0) ? (
            <div className="grid gap-x-8 gap-y-5 xl:grid-cols-2">
              {compositions.map(entry => entry.segments.length ? (
                <article key={entry.team}>
                  <div className="mb-3 flex items-baseline justify-between gap-3">
                    <h3 className="inline-flex items-center gap-1.5 font-head text-body font-bold text-ink"><TeamDot team={entry.team} />{entry.team} shot composition</h3>
                    <span className="text-meta text-ink-3">share of attempts</span>
                  </div>
                  <CompositionBar segments={entry.segments} color={entry.color} label={`${entry.team} season shot-zone composition`} inlineLabelClassName="hidden" />
                </article>
              ) : null)}
            </div>
          ) : null}
          <div className="grid gap-4 xl:grid-cols-[max-content_minmax(280px,1fr)] xl:items-start">
            <div className="overflow-x-auto" role="region" aria-label="Season shot-zone comparison" tabIndex={0}>
            <table className="w-auto border-collapse">
              <caption className="sr-only">Shot-zone comparison for {payload.team_a} and {payload.team_b}</caption>
              <thead>
                <tr className="border-b border-line text-left text-body text-ink-2">
                  <th scope="col" className="py-2 pl-2 pr-2 font-medium sm:pr-3">Zone</th>
                  <th scope="col" className="py-2 pl-1.5 pr-1.5 text-right font-medium sm:pl-4 sm:pr-3"><span className="block leading-tight">{payload.team_a}</span><span className="mt-0.5 block text-meta font-normal leading-none text-ink-3">share</span></th>
                  <th scope="col" className="py-2 pl-1.5 pr-1.5 text-right font-medium sm:pl-4 sm:pr-3"><span className="block leading-tight">{payload.team_a}</span><span className="mt-0.5 block text-meta font-normal leading-none text-ink-3">FG%</span></th>
                  <th scope="col" className="py-2 pl-1.5 pr-1.5 text-right font-medium sm:pl-4 sm:pr-3"><span className="block leading-tight">{payload.team_b}</span><span className="mt-0.5 block text-meta font-normal leading-none text-ink-3">share</span></th>
                  <th scope="col" className="py-2 pl-1.5 pr-1.5 text-right font-medium sm:pl-4"><span className="block leading-tight">{payload.team_b}</span><span className="mt-0.5 block text-meta font-normal leading-none text-ink-3">FG%</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.zone} className="border-b border-line last:border-b-0">
                    <th scope="row" className="max-w-[84px] whitespace-normal py-2.5 pl-2 pr-2 text-left text-body font-medium leading-tight text-ink-2 sm:max-w-none sm:whitespace-nowrap sm:pr-3">{h2hZoneLabel(row.zone.replaceAll("-", "_").replaceAll(" ", "_"))}</th>
                    <td className="py-2.5 pl-1.5 pr-1.5 text-right text-body font-semibold tabular-nums text-ink sm:pl-4 sm:pr-3">{pct(row.a?.share)}</td>
                    <td className="py-2.5 pl-1.5 pr-1.5 text-right text-body tabular-nums text-ink sm:pl-4 sm:pr-3">{pct(row.a?.fg_pct)}</td>
                    <td className="py-2.5 pl-1.5 pr-1.5 text-right text-body font-semibold tabular-nums text-ink sm:pl-4 sm:pr-3">{pct(row.b?.share)}</td>
                    <td className="py-2.5 pl-1.5 pr-1.5 text-right text-body tabular-nums text-ink sm:pl-4">{pct(row.b?.fg_pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <div className="grid gap-4">
            {[{ source: data.teamA, rows: aH2h }, { source: data.teamB, rows: bH2h }].map(({ source, rows: zoneRows }) => (
              <article key={source.team} className="border-t border-line pt-4 first:border-t-0 first:pt-0">
                <h3 className="flex items-baseline gap-1.5 font-head text-body font-bold text-ink"><span>{source.team}</span><span className="font-medium text-ink-2">accuracy</span></h3>
                {zoneRows.length ? (
                  <ul className="mt-2 space-y-1.5 text-ui tabular-nums">
                    {zoneRows.map(row => (
                      <li key={row.zone} className="flex items-baseline justify-between gap-3">
                        <span className="font-medium text-ink">{h2hZoneLabel(row.zone)}</span>
                        <span className="text-ink-2">{row.att} att · {rawPct(row.pct)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-meta leading-[1.45] text-ink-3">{source.shotError ?? source.shots?.note ?? "No shot-zone evidence is available for this direct matchup."}</p>
                )}
              </article>
            ))}
            </div>
          </div>
        </div>
      )}
    </SectionShell>
  );
}

export function MatchupDossierSections({ payload, data }: { payload: MatchupDossierPayload; data: MatchupDossierData }) {
  const coverage = [data.teamA, data.teamB].map(source => ({ team: source.team, summary: sourceCoverage(source) }));
  const sharedCoverage = coverage.length === 2 && coverage[0].summary === coverage[1].summary ? coverage[0].summary : null;
  const sourceSentence = sharedCoverage
    ? `Evidence for both teams comes from ${sharedCoverage}`
    : coverage.some(source => source.summary)
      ? coverage.map(source => source.summary ? `${source.team} evidence comes from ${source.summary}` : `${source.team} evidence sources are unavailable`).join("; ")
      : "Evidence sources are unavailable for this matchup";
  return (
    <div>
      <div className="min-w-0 space-y-5">
        <FourFactors data={data} payload={payload} />
        <RotationMatchups data={data} />
        <ShotZones data={data} payload={payload} />
        <KeyPlayers data={data} />
      </div>
      <footer className="mt-5 border-t border-line pt-3 text-meta leading-[1.5] text-ink-3">
        <p>{sourceSentence}. A dash means the source did not declare a value.</p>
      </footer>
    </div>
  );
}
