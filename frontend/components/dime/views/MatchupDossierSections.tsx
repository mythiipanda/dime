import { Fragment, type ReactNode } from "react";
import { DataState } from "@/components/ds/DataState";
import { formatFactorValue } from "@/lib/four-factors";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import { humanDate, humanizeMachineIdentifier } from "@/lib/provenance";
import type { FactorSnapshot, MatchupDossierData, MatchupDossierPayload, RotationPlayer, TeamMatchupSource } from "@/lib/matchup-dossier";
import { factorSnapshot, h2hZoneRows, injuryRows, lineupRows, playerName, playerNumber, recentForm, rotationPlayers, rotationSummary, shotProfile, zoneMatchups } from "@/lib/matchup-dossier";
import { surfaceTeamColorPair } from "@/lib/team-colors";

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

function humanList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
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

function DirectionalEdge({ edge, scale, attackColor, defenseColor }: { edge: number | null; scale: number; attackColor: string | null; defenseColor: string | null }) {
  if (edge == null) return <span className="text-ink-3">-</span>;
  const points = edge * 100;
  const magnitude = Math.abs(points);
  if (magnitude < 0.05) return <span className="text-ink-3">Even</span>;
  const attackLed = points > 0;
  const color = (attackLed ? attackColor : defenseColor) ?? "var(--ink)";
  const width = Math.min(24, (Math.abs(edge) / scale) * 24);
  return (
    <span className="flex items-center justify-end gap-2">
      <span className="whitespace-nowrap font-bold tabular-nums text-ink">
        {attackLed ? "Attack" : "Defense"} +{magnitude.toFixed(1)}
      </span>
      <span aria-hidden className="relative hidden h-4 w-14 shrink-0 sm:block">
        <span className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
        <span
          className={`absolute top-1/2 h-[3px] -translate-y-1/2 ${attackLed ? "left-1/2" : "right-1/2"}`}
          style={{ width, backgroundColor: color }}
        />
      </span>
    </span>
  );
}

function FourFactors({ data, payload }: { data: MatchupDossierData; payload: MatchupDossierPayload }) {
  const a = factorSnapshot(data.teamA);
  const b = factorSnapshot(data.teamB);
  const unavailable = !a && !b;
  const colors = surfaceTeamColorPair(payload.team_a, payload.team_b);
  const directions = [
    { id: "a", attackTeam: payload.team_a, defenseTeam: payload.team_b, attack: a, defense: b, attackColor: colors.away, defenseColor: colors.home },
    { id: "b", attackTeam: payload.team_b, defenseTeam: payload.team_a, attack: b, defense: a, attackColor: colors.home, defenseColor: colors.away },
  ];
  const edgeScale = Math.max(0.04, ...directions.flatMap(direction => FACTORS.map(([key]) => Math.abs(factorEdge(direction.attack, direction.defense, key) ?? 0))));
  return (
    <SectionShell title="Who controls the possession battle?" subtitle="Season rates, attack against opposing defense · edges in percentage points" unavailable={unavailable} detail={data.teamA.scoutError ?? data.teamB.scoutError ?? undefined}>
      {!unavailable && (
        <div className="overflow-x-auto" role="region" aria-label="Four-factors matchup table" tabIndex={0}>
          <table className="w-full table-fixed border-collapse text-meta">
            <caption className="sr-only">Four-factors comparison for {payload.team_a} and {payload.team_b}</caption>
            <colgroup>
              <col className="w-[37%]" />
              <col className="w-[17%]" />
              <col className="w-[17%]" />
              <col className="w-[29%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-line text-left text-ink-3">
                <th scope="col" className="py-2.5 pl-2 pr-2 font-medium sm:pr-3">Factor</th>
                <th scope="col" className="py-2.5 px-2 text-right font-medium sm:px-3">Attack</th>
                <th scope="col" className="py-2.5 px-2 text-right font-medium sm:px-3">Defense</th>
                <th scope="col" className="py-2.5 pl-2 pr-2 text-right font-medium sm:pl-3">Edge</th>
              </tr>
            </thead>
            <tbody>
              {directions.map((direction, directionIndex) => (
                <Fragment key={direction.id}>
                  <tr className={directionIndex === 0 ? "" : "border-t border-line-strong"}>
                    <th scope="rowgroup" colSpan={4} className="py-2.5 pl-2 pr-2 text-left font-bold text-ink">
                      {direction.attackTeam} attack <span className="font-normal text-ink-3">against {direction.defenseTeam} defense</span>
                    </th>
                  </tr>
                  {FACTORS.map(([key, label]) => {
                    const edge = factorEdge(direction.attack, direction.defense, key);
                    return (
                      <tr key={`${direction.id}-${key}`} className="border-t border-line">
                        <th scope="row" className="py-3 pl-2 pr-2 text-left font-medium text-ink-2 sm:pr-3">{label}</th>
                        <td className="py-3 px-2 text-right tabular-nums text-ink sm:px-3">{factorValue(direction.attack, "offense", key)}</td>
                        <td className="py-3 px-2 text-right tabular-nums text-ink sm:px-3">{factorValue(direction.defense, "defense", key)}</td>
                        <td className="py-3 pl-2 pr-2 text-right tabular-nums sm:pl-3"><DirectionalEdge edge={edge} scale={edgeScale} attackColor={direction.attackColor} defenseColor={direction.defenseColor} /></td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionShell>
  );
}

function PlayerStat({ value, unit }: { value: string; unit: string }) {
  return (
    <span className="whitespace-nowrap">
      <span className="font-medium text-ink">{value}</span>
      <span className="ml-0.5 text-ink-3">{unit}</span>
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
      <span className="min-w-0 text-meta font-medium text-ink">{playerName(player)}</span>
      <span className="flex shrink-0 flex-wrap items-baseline justify-end gap-x-3 text-meta tabular-nums">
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
    <article className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-meta font-bold text-ink-2">{source.team}</h3>
        {form?.last10_record ? <span className="text-meta text-ink-3">last 10 {form.last10_record}</span> : null}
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
          <ul className="mt-1.5 space-y-1 text-meta leading-[1.45] text-ink-3">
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
    <SectionShell title="Who tilts the matchup?" subtitle="Roles, production, and availability">
      <div className="grid gap-x-8 gap-y-5 xl:grid-cols-2">
        <TeamScoutingCard source={data.teamA} />
        <TeamScoutingCard source={data.teamB} />
      </div>
    </SectionShell>
  );
}

function RotationPanel({ source }: { source: TeamMatchupSource }) {
  const summary = rotationSummary(source);
  const lineups = lineupRows(source).slice(0, 3);
  return (
    <article className="min-w-0">
      <h3 className="text-meta font-bold text-ink-2">{source.team}</h3>
      {summary ? (
        <dl className="mt-3 grid grid-cols-3 gap-2 text-meta">
          <div>
            <dt className="text-ink-3">Starter minutes</dt>
            <dd className="mt-0.5 tabular-nums text-ink">{pct(summary.starter_bench_split?.starter_min_share)}</dd>
          </div>
          <div>
            <dt className="text-ink-3">Starter diff</dt>
            <dd className="mt-0.5 tabular-nums text-ink">{signed(summary.starter_bench_split?.starter_avg_diff)}</dd>
          </div>
          <div>
            <dt className="text-ink-3">Bench diff</dt>
            <dd className="mt-0.5 tabular-nums text-ink">{signed(summary.starter_bench_split?.bench_avg_diff)}</dd>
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
              <li key={`${lineup.group ?? "lineup"}-${index}`} className="text-meta leading-[1.45]">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 text-ink-2">{lineup.group ?? "Unnamed lineup"}</span>
                  <span className="shrink-0 tabular-nums text-ink-3">{num(lineup.min, 0)} min</span>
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
    <SectionShell title="Which rotation holds up over 48 minutes?" subtitle="Rotation shape and most-used lineups">
      <div className="grid gap-x-8 gap-y-5 xl:grid-cols-2">
        <RotationPanel source={data.teamA} />
        <RotationPanel source={data.teamB} />
      </div>
    </SectionShell>
  );
}

function ShotZones({ data, payload }: { data: MatchupDossierData; payload: MatchupDossierPayload }) {
  const rows = zoneMatchups(shotProfile(data.teamA), shotProfile(data.teamB)).slice(0, 8);
  const aH2h = h2hZoneRows(data.teamA).slice(0, 5);
  const bH2h = h2hZoneRows(data.teamB).slice(0, 5);
  const unavailable = rows.length === 0;
  return (
    <SectionShell title="Where are the cleanest looks?" subtitle="Season zone shares and direct head-to-head accuracy" unavailable={unavailable} detail={data.teamA.scoutError ?? data.teamB.scoutError ?? undefined}>
      {!unavailable && (
        <div className="space-y-6">
          <div className="overflow-x-auto" role="region" aria-label="Season shot-zone comparison" tabIndex={0}>
            <table className="w-full min-w-[560px] border-collapse text-meta">
              <caption className="sr-only">Shot-zone comparison for {payload.team_a} and {payload.team_b}</caption>
              <thead>
                <tr className="border-b border-line text-left text-ink-3">
                  <th scope="col" className="w-full py-2 pl-2 pr-3 font-medium">Zone</th>
                  <th scope="col" className="whitespace-nowrap py-2 pl-4 pr-3 text-right font-medium">{payload.team_a} share</th>
                  <th scope="col" className="whitespace-nowrap py-2 pl-4 pr-3 text-right font-medium">{payload.team_a} FG%</th>
                  <th scope="col" className="whitespace-nowrap py-2 pl-4 pr-3 text-right font-medium">{payload.team_b} share</th>
                  <th scope="col" className="whitespace-nowrap py-2 pl-4 pr-2 text-right font-medium">{payload.team_b} FG%</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.zone} className="odd:bg-inset">
                    <th scope="row" className="py-2.5 pl-2 pr-3 text-left font-medium capitalize text-ink-2">{row.zone.replaceAll("-", " ")}</th>
                    <td className="py-2.5 pl-4 pr-3 text-right tabular-nums text-ink">{pct(row.a?.share)}</td>
                    <td className="py-2.5 pl-4 pr-3 text-right tabular-nums text-ink">{pct(row.a?.fg_pct)}</td>
                    <td className="py-2.5 pl-4 pr-3 text-right tabular-nums text-ink">{pct(row.b?.share)}</td>
                    <td className="py-2.5 pl-4 pr-2 text-right tabular-nums text-ink">{pct(row.b?.fg_pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-x-8 gap-y-5 xl:grid-cols-2">
            {[{ source: data.teamA, rows: aH2h }, { source: data.teamB, rows: bH2h }].map(({ source, rows: zoneRows }) => (
              <article key={source.team}>
                <h3 className="text-meta font-bold text-ink-2">{source.team} direct head-to-head zones</h3>
                {zoneRows.length ? (
                  <ul className="mt-2 space-y-1.5 text-meta tabular-nums">
                    {zoneRows.map(row => (
                      <li key={row.zone} className="flex items-baseline justify-between gap-3">
                        <span className="text-ink-2">{h2hZoneLabel(row.zone)}</span>
                        <span className="text-ink-3">{row.att} att · {rawPct(row.pct)}</span>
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
