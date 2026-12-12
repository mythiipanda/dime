import type { ReactNode } from "react";
import { DataState } from "@/components/ds/DataState";
import { CompositionBar } from "@/components/ds/CompositionBar";
import { TeamDot } from "@/components/dime/TeamDot";
import { formatFactorValue } from "@/lib/four-factors";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import { humanDate, humanizeMachineIdentifier } from "@/lib/provenance";
import { surfaceTeamColorPair } from "@/lib/team-colors";
import type { FactorSnapshot, MatchupDossierData, MatchupDossierPayload, RotationPlayer, TeamMatchupSource } from "@/lib/matchup-dossier";
import { factorSnapshot, h2hZoneRows, injuryRows, lineupRows, playerName, playerNumber, recentForm, rotationPlayers, rotationSummary, shotProfile, zoneMatchups } from "@/lib/matchup-dossier";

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

function text(value: unknown): string {
  return typeof value === "string" && value.trim() ? value : "-";
}

function h2hZoneLabel(zone: string): string {
  const labels: Record<string, string> = {
    rim: "Rim",
    short_mid: "Short mid-range",
    long_mid: "Long mid-range",
    midrange: "Mid-range",
    corner_3: "Corner 3",
    atb_3: "Above the break 3",
  };
  return labels[zone] ?? zone.replaceAll("_", " ");
}


function compositionZoneLabel(zone: string): string {
  const normalized = zone.replaceAll("-", "_").replaceAll(" ", "_");
  const labels: Record<string, string> = {
    rim: "Rim",
    short_mid: "Short mid",
    long_mid: "Long mid",
    midrange: "Mid-range",
    corner_3: "Corner 3",
    atb_3: "Above break 3",
  };
  return labels[normalized] ?? h2hZoneLabel(normalized);
}

function humanList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

function finiteEdgePoints(edge: number | null): number | null {
  return edge == null || !Number.isFinite(edge) ? null : edge * 100;
}

function edgeDomain(directions: readonly { attack: FactorSnapshot | null; defense: FactorSnapshot | null }[]): readonly [number, number] {
  const largest = directions.reduce((extent, direction) => FACTORS.reduce((current, [key]) => {
    const edge = finiteEdgePoints(factorEdge(direction.attack, direction.defense, key));
    return edge == null ? current : Math.max(current, Math.abs(edge));
  }, extent), 0);
  const limit = Math.max(2, Math.ceil(largest * 1.25 * 2) / 2);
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
    label: compositionZoneLabel(row.zone),
    value: row.share ?? 0,
  }));
}

function sourceCoverage(source: TeamMatchupSource): string | null {
  const rows = (source.scout?.provenance?.sources ?? []).slice(0, 6);
  const labels = [...new Set(rows.map(row => row.table ? humanizeMachineIdentifier(row.table).replace(/^team /, "") : "").filter(Boolean))].sort();
  const stamps = rows.map(row => row.as_of).filter((value): value is string => !!value).sort();
  const asOf = stamps.length ? humanDate(stamps[stamps.length - 1]) : "";
  if (!labels.length) return source.scout?.provenance?.origin ? humanizeMachineIdentifier(source.scout.provenance.origin) : null;
  return `${humanList(labels)}${asOf ? ` as of ${asOf}` : ""}`;
}

function SectionShell({ title, subtitle, children, unavailable, detail }: { title: string; subtitle: string; children: ReactNode; unavailable?: boolean; detail?: string }) {
  return (
    <section className="border-t border-line pt-5 first:border-t-0 first:pt-0">
      <h2 className="text-body font-semibold tracking-tight text-ink">{title}</h2>
      <p className="mt-0.5 text-meta text-ink-3">{subtitle}</p>
      {unavailable ? <DataState tone="absent" label="No usable evidence was returned for this matchup." detail={detail ?? "The data source did not return usable rows. No substitute values are shown."} /> : <div className="mt-3">{children}</div>}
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

function DirectionHeader({ abbr, role }: { abbr: string; role: string }) {
  return (
    <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
      <TeamDot team={abbr} />
      {abbr} <span className="font-normal text-ink-3">{role}</span>
    </span>
  );
}

function laneBar(edge: number | null, attackTeam: string, defenseTeam: string, domain: readonly [number, number]) {
  const points = finiteEdgePoints(edge);
  if (points == null || Math.abs(points) < 0.05) return null;
  const [min, max] = domain;
  const span = max - min;
  const zero = ((0 - min) / span) * 100;
  const clamped = Math.min(max, Math.max(min, points));
  const end = ((clamped - min) / span) * 100;
  return { left: Math.min(zero, end), width: Math.abs(end - zero), winner: points >= 0 ? attackTeam : defenseTeam };
}

function EdgeValue({ edge, attackTeam, defenseTeam, colorFor }: { edge: number | null; attackTeam: string; defenseTeam: string; colorFor: (abbr: string) => string | null }) {
  const direction = <span className="sr-only"> ({attackTeam} attacking)</span>;
  if (edge == null) return <span className="text-ink-3">-{direction}</span>;
  const magnitude = Math.abs(edge * 100);
  if (magnitude < 0.05) return <span className="text-ink-3">even{direction}</span>;
  const winner = edge > 0 ? attackTeam : defenseTeam;
  const color = colorFor(winner);
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium tabular-nums text-ink">
      {color ? <span aria-hidden className="inline-block size-[6px] shrink-0 rounded-full" style={{ backgroundColor: color }} /> : null}
      {winner} +{magnitude.toFixed(1)}
      <span className="sr-only"> ({attackTeam} attacking)</span>
    </span>
  );
}

function DivergingEdgeLane({ edgeA, edgeB, teamA, teamB, domain, colorFor }: { edgeA: number | null; edgeB: number | null; teamA: string; teamB: string; domain: readonly [number, number]; colorFor: (abbr: string) => string | null }) {
  const [min, max] = domain;
  const zero = ((0 - min) / (max - min)) * 100;
  const lanes = [
    { key: "upper", bar: laneBar(edgeA, teamA, teamB, domain), position: "top-[2px]" },
    { key: "lower", bar: laneBar(edgeB, teamB, teamA, domain), position: "bottom-[2px]" },
  ];
  return (
    <div className="flex items-center gap-3">
      <div aria-hidden className="relative h-[15px] min-w-[72px] flex-1 rounded-full bg-material-inset">
        <span aria-hidden className="absolute inset-y-[-1px] w-[2px] -translate-x-1/2 rounded-full bg-ink-3" style={{ left: `${zero}%` }} />
        {lanes.map(({ key, bar, position }) => bar ? (
          <span
            key={key}
            aria-hidden
            className={`absolute ${position} h-[4.5px] rounded-full ${colorFor(bar.winner) ? "" : "bg-ink"}`}
            style={{ left: `${bar.left}%`, width: `${bar.width}%`, ...(colorFor(bar.winner) ? { backgroundColor: colorFor(bar.winner)! } : {}) }}
          />
        ) : null)}
      </div>
      <div className="flex shrink-0 flex-col justify-center gap-[3px] text-meta leading-none">
        <EdgeValue edge={edgeA} attackTeam={teamA} defenseTeam={teamB} colorFor={colorFor} />
        <EdgeValue edge={edgeB} attackTeam={teamB} defenseTeam={teamA} colorFor={colorFor} />
      </div>
    </div>
  );
}

function FourFactors({ data, payload }: { data: MatchupDossierData; payload: MatchupDossierPayload }) {
  const a = factorSnapshot(data.teamA);
  const b = factorSnapshot(data.teamB);
  const unavailable = !a && !b;
  const directions = [
    { attack: a, defense: b },
    { attack: b, defense: a },
  ];
  const domain = edgeDomain(directions);
  const edgeLimit = String(Number(domain[1].toFixed(1)));
  const colors = surfaceTeamColorPair(payload.team_a, payload.team_b);
  const colorFor = (abbr: string) => abbr === payload.team_a ? colors.away : colors.home;
  return (
    <SectionShell title="Four factors" subtitle="Season rates, attack against opposing defense · edges in percentage points" unavailable={unavailable} detail={data.teamA.scoutError ?? data.teamB.scoutError ?? undefined}>
      {!unavailable && (
        <>
          <p className="mb-2.5 text-meta leading-snug text-ink-3">
            Upper bar {payload.team_a} attacking · lower bar {payload.team_b} attacking · right of center favors the attacking team · lanes span −{edgeLimit} to +{edgeLimit} pp
          </p>
          <div className="overflow-x-auto" role="region" aria-label={`Four factors comparison for ${payload.team_a} and ${payload.team_b}`} tabIndex={0}>
            <table className="w-full min-w-[660px] border-collapse">
              <caption className="sr-only">Four factors for {payload.team_a} and {payload.team_b}, each attack measured against the opposing defense. In each edge lane the upper bar is {payload.team_a} attacking and the lower bar {payload.team_b} attacking; bars right of center favor the attacking team.</caption>
              <thead>
                <tr className="border-b border-line text-ui text-ink-2">
                  <th scope="col" className="py-2 pr-3 text-left font-medium">Factor</th>
                  <th scope="col" className="w-[1%] whitespace-nowrap py-2 pl-3 text-right font-medium"><DirectionHeader abbr={payload.team_a} role="attack" /></th>
                  <th scope="col" className="w-[1%] whitespace-nowrap py-2 pl-3 text-right font-medium"><DirectionHeader abbr={payload.team_b} role="defense" /></th>
                  <th scope="col" className="w-[1%] whitespace-nowrap py-2 pl-3 text-right font-medium"><DirectionHeader abbr={payload.team_b} role="attack" /></th>
                  <th scope="col" className="w-[1%] whitespace-nowrap py-2 pl-3 text-right font-medium"><DirectionHeader abbr={payload.team_a} role="defense" /></th>
                  <th scope="col" className="w-[34%] py-2 pl-5 text-left font-medium">Edge</th>
                </tr>
              </thead>
              <tbody>
                {FACTORS.map(([key, label]) => (
                  <tr key={key} className="border-b border-line last:border-b-0">
                    <th scope="row" className="py-2.5 pr-3 text-left align-top text-body font-medium leading-snug text-ink-2">{label}</th>
                    <td className="py-2.5 pl-3 text-right align-top text-body font-medium tabular-nums leading-snug text-ink">{factorValue(a, "offense", key)}</td>
                    <td className="py-2.5 pl-3 text-right align-top text-body font-medium tabular-nums leading-snug text-ink">{factorValue(b, "defense", key)}</td>
                    <td className="py-2.5 pl-3 text-right align-top text-body font-medium tabular-nums leading-snug text-ink">{factorValue(b, "offense", key)}</td>
                    <td className="py-2.5 pl-3 text-right align-top text-body font-medium tabular-nums leading-snug text-ink">{factorValue(a, "defense", key)}</td>
                    <td className="py-2.5 pl-5">
                      <DivergingEdgeLane edgeA={factorEdge(a, b, key)} edgeB={factorEdge(b, a, key)} teamA={payload.team_a} teamB={payload.team_b} domain={domain} colorFor={colorFor} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
        <PlayerStat value={signed(diff)} unit="diff" />
      </span>
    </li>
  );
}

function TeamScoutingCard({ source }: { source: TeamMatchupSource }) {
  const players = rotationPlayers(source).slice(0, 5);
  const form = recentForm(source);
  const injuries = injuryRows(source).slice(0, 3);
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
        <DataState tone="absent" label={`No rotation rows are available for ${source.team}.`} detail={source.scoutError ?? "The rotation section did not return usable player rows."} />
      )}
      <div className="mt-3 border-t border-line pt-3">
        <h4 className="text-meta font-medium text-ink-2">Availability</h4>
        {injuries.length ? (
          <ul className="mt-1.5 space-y-1 text-ui leading-[1.45] text-ink-2">
            {injuries.map((row, index) => <li key={index}>{text(row.player ?? row.PLAYER ?? row.name)} · {text(row.status ?? row.STATUS ?? row.note ?? row.injury)}</li>)}
          </ul>
        ) : (
          <p className="mt-1.5 text-meta text-ink-3">No injury rows returned for this team.</p>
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

function RotationPanel({ source }: { source: TeamMatchupSource }) {
  const summary = rotationSummary(source);
  const lineups = lineupRows(source).slice(0, 3);
  return (
    <article>
      <h3 className="font-head text-body font-bold text-ink">{source.team}</h3>
      {summary ? (
        <dl className="mt-3 grid grid-cols-3 gap-2">
          <div>
            <dt className="text-meta text-ink-3">Starter minutes</dt>
            <dd className="mt-0.5 text-body font-medium tabular-nums text-ink">{pct(summary.starter_bench_split?.starter_min_share)}</dd>
          </div>
          <div>
            <dt className="text-meta text-ink-3">Starter diff</dt>
            <dd className="mt-0.5 text-body font-medium tabular-nums text-ink">{signed(summary.starter_bench_split?.starter_avg_diff)}</dd>
          </div>
          <div>
            <dt className="text-meta text-ink-3">Bench diff</dt>
            <dd className="mt-0.5 text-body font-medium tabular-nums text-ink">{signed(summary.starter_bench_split?.bench_avg_diff)}</dd>
          </div>
        </dl>
      ) : (
        <DataState tone="absent" label={`Rotation shape is unavailable for ${source.team}.`} detail={source.scoutError ?? "No starter/bench split was returned."} />
      )}
      {summary?.thin_flags?.length ? <p className="mt-2 text-meta leading-[1.45] text-ink-3">Thin rotation: {summary.thin_flags.join(" · ")}</p> : null}
      <div className="mt-3 border-t border-line pt-3">
        <h4 className="text-meta font-medium text-ink-2">Most-used lineups</h4>
        {lineups.length ? (
          <ul className="mt-2 space-y-2">
            {lineups.map((lineup, index) => (
              <li key={`${lineup.group ?? "lineup"}-${index}`} className="text-ui leading-[1.45]">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 font-medium text-ink">{lineup.group ?? "Unnamed lineup"}</span>
                  <span className="shrink-0 tabular-nums text-ink-2">{num(lineup.min, 0)} min</span>
                </div>
                <div className="mt-0.5 flex justify-between gap-3 tabular-nums text-ink-3">
                  <span>{lineup.sample ?? ""}</span>
                  <span>{signed(lineup.plus_minus)} plus/minus</span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-meta text-ink-3">No lineup rows met the sample floor.</p>
        )}
        {lineups.some(lineup => !lineup.sample) ? <p className="mt-2 text-meta text-ink-3">Sample sufficiency is not declared for these lineups.</p> : null}
      </div>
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
                  <CompositionBar segments={entry.segments} color={entry.color} label={`${entry.team} season shot-zone composition`} />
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
                  <th scope="col" className="py-2 pl-2 pr-3 font-medium">Zone</th>
                  <th scope="col" className="whitespace-nowrap py-2 pl-4 pr-3 text-right font-medium">{payload.team_a} share</th>
                  <th scope="col" className="whitespace-nowrap py-2 pl-4 pr-3 text-right font-medium">{payload.team_a} FG%</th>
                  <th scope="col" className="whitespace-nowrap py-2 pl-4 pr-3 text-right font-medium">{payload.team_b} share</th>
                  <th scope="col" className="whitespace-nowrap py-2 pl-4 pr-2 text-right font-medium">{payload.team_b} FG%</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.zone} className="border-b border-line last:border-b-0">
                    <th scope="row" className="whitespace-nowrap py-2.5 pl-2 pr-3 text-left text-body font-medium text-ink-2">{h2hZoneLabel(row.zone.replaceAll("-", "_").replaceAll(" ", "_"))}</th>
                    <td className="py-2.5 pl-4 pr-3 text-right text-body font-semibold tabular-nums text-ink">{pct(row.a?.share)}</td>
                    <td className="py-2.5 pl-4 pr-3 text-right text-body tabular-nums text-ink">{pct(row.a?.fg_pct)}</td>
                    <td className="py-2.5 pl-4 pr-3 text-right text-body font-semibold tabular-nums text-ink">{pct(row.b?.share)}</td>
                    <td className="py-2.5 pl-4 pr-2 text-right text-body tabular-nums text-ink">{pct(row.b?.fg_pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <div className="grid gap-4">
            {[{ source: data.teamA, rows: aH2h }, { source: data.teamB, rows: bH2h }].map(({ source, rows: zoneRows }) => (
              <article key={source.team} className="border-t border-line pt-4 first:border-t-0 first:pt-0">
                <h3 className="font-head text-body font-bold text-ink">{`${source.team} direct head-to-head zones`}</h3>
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
                  <p className="mt-2 text-meta leading-[1.45] text-ink-3">{source.shotError ?? source.shots?.note ?? "No shot rows matched this direct team matchup."}</p>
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
    ? `Both teams draw on ${sharedCoverage}`
    : coverage.some(source => source.summary)
      ? coverage.map(source => source.summary ? `${source.team} draws on ${source.summary}` : `${source.team} source coverage is unavailable`).join("; ")
      : "Source coverage is unavailable for this matchup";
  return (
    <div>
      <div className="min-w-0 space-y-5">
        <FourFactors data={data} payload={payload} />
        <RotationMatchups data={data} />
        <ShotZones data={data} payload={payload} />
        <KeyPlayers data={data} />
      </div>
      <footer className="mt-5 border-t border-line pt-3 text-meta leading-[1.5] text-ink-3">
        <p>{sourceSentence}. A dash means the source did not declare a value; empty sections stay empty rather than zero-filled.</p>
      </footer>
    </div>
  );
}
