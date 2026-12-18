"use client";

import { SourceLine } from "@/components/ds/SourceLine";
import { Select } from "@/components/ds/Select";
import { useEffect, useState } from "react";
import { apiPath } from "@/lib/api";
import { humanDate } from "@/lib/provenance";
import { BACKEND } from "@/lib/chat";
import { formatMoneyCompact } from "@/lib/money";
import type { DimeArtifact } from "@/lib/dime-stream";
import { nbaTeams } from "../../../lib/teams";
import PinButton from "../PinButton";
import { AskAction } from "../AskAction";
import { ErrorSurface } from "@/components/shell/ErrorSurface";

const money = formatMoneyCompact;
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const TEAM_KEY = "dime_morning_team_v1";

type Provenance = { table?: string; as_of?: string | null };
type Block<T> = { ok?: boolean; error?: string; provenance?: Provenance } & T;

type Morning = {
  ok: boolean;
  team: string;
  season: string;
  blocks: {
    last_result: Block<{ game: { date: string; home: string; away: string; home_pts: number; away_pts: number; result: string; opponent: string } | null }>;
    next_game: Block<{ game: { date: string; name: string; short_name: string; season_type: string; opponent: string } | null }>;
    opponent: Block<{ row: { team: string; wins: number; losses: number; win_pct: number; playoff_rank: number; l10: string; conference: string } | null; name: string }>;
    standings: Block<{ row: { team: string; wins: number; losses: number; win_pct: number; playoff_rank: number; l10: string; conference: string } | null; projection: { projected_wins: number; projected_losses: number; make_playoffs_pct: number; win_title_pct: number } | null; pace_wins: number | null }>;
    injuries: Block<{ rows: Record<string, unknown>[] }>;
    news: Block<{ rows: Record<string, unknown>[] }>;
    cap: Block<{ row: { team: string; payroll: number; room_under_apron2: number; over_tax: boolean } | null; meta?: Record<string, unknown> }>;
  };
};

const table = (title: string, rows: (string | number)[][], provenance?: Provenance): DimeArtifact => ({
  kind: "table",
  title,
  columns: [
    { key: "item", label: "item" },
    { key: "value", label: "value" },
  ],
  rows,
  provenance: { origin: "warehouse", liveSources: [], capability: "product_morning", asOf: provenance?.as_of ?? undefined },
});

function Card({ title, cite, artifact, children }: { title: string; cite?: Provenance; artifact: DimeArtifact; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col border-t border-line-soft pt-4">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h3 className="text-meta font-medium text-ink-3">{title}</h3>
        <PinButton artifact={artifact} />
      </div>
      <div className="min-h-12 min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
      <SourceLine table={cite?.table} asOf={cite?.as_of ? String(cite.as_of) : null} />
    </section>
  );
}

function BlockError({ block, empty }: { block: { ok?: boolean; error?: string }; empty: string }) {
  return <p className="py-2 text-meta text-ink-3">{block.error ?? empty}</p>;
}

function flattenInjuryRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.flatMap(row => {
    if (!Array.isArray(row.injuries)) return [row];
    return row.injuries.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry));
  });
}

function injuryPlayer(row: Record<string, unknown>): string {
  const athlete = row.athlete && typeof row.athlete === "object" && !Array.isArray(row.athlete) ? row.athlete as Record<string, unknown> : null;
  return String(athlete?.displayName ?? row.player ?? row.PLAYER ?? row.name ?? "player");
}

function injuryStatus(row: Record<string, unknown>): string {
  return String(row.status ?? row.STATUS ?? row.injury ?? row.detail ?? "listed");
}

function injuryDetail(row: Record<string, unknown>): string {
  return String(row.shortComment ?? row.longComment ?? row.detail ?? "");
}

function nextGameDateLabel(dateText: string): string {
  const raw = String(dateText);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  if (!/T\d{2}:\d{2}/.test(raw)) return humanDate(raw);
  const date = parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
  const time = parsed.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  return `${date} · ${time} ET`;
}

function staleness(dateText: string | undefined): string | null {
  if (!dateText) return null;
  const when = new Date(String(dateText).slice(0, 10) + "T12:00:00Z").getTime();
  if (Number.isNaN(when)) return null;
  const days = Math.floor((Date.now() - when) / 86400000);
  if (days <= 5) return null;
  return `warehouse snapshot; the latest result in the data is ${days} days behind today; this is a historical read, not this morning's`;
}

export default function MorningPage({ onAsk }: { onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void }) {
  const [team, setTeam] = useState("NYK");
  const [data, setData] = useState<Morning | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(TEAM_KEY);
      if (saved && nbaTeams.some(item => item.abbr === saved)) setTeam(saved);
    } catch {}
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`${BACKEND}${apiPath(`/morning?team=${encodeURIComponent(team)}`)}`)
      .then(response => response.json())
      .then(value => {
        if (!active) return;
        if (!value.ok || !value.blocks) {
          setError(value.error ?? "Could not load the morning page");
          setData(null);
        } else {
          setData(value);
        }
      })
      .catch(() => { if (active) setError("Could not load the morning page"); })
      .finally(() => { if (active) setLoading(false); });
    try { window.localStorage.setItem(TEAM_KEY, team); } catch {}
    return () => { active = false; };
  }, [team, attempt]);

  const blocks = data?.blocks;

  const lastRows = (): (string | number)[][] => {
    const game = blocks?.last_result.game;
    if (!game) return [["status", "no completed game found"]];
    return [
      ["result", `${game.result} ${game.away_pts}-${game.home_pts}`],
      ["line", `${game.away} @ ${game.home}`],
      ["date", humanDate(String(game.date))],
    ];
  };
  const nextRows = (): (string | number)[][] => {
    const game = blocks?.next_game.game;
    const opp = blocks?.opponent.row;
    const rows: (string | number)[][] = game ? [["game", game.name], ["date", humanDate(String(game.date))], ["type", game.season_type]] : [["status", "no scheduled game found"]];
    if (opp) rows.push(["opponent form", `${opp.wins}-${opp.losses} · ${opp.conference} ${opp.playoff_rank} · L10 ${opp.l10}`]);
    return rows;
  };
  const injuries = flattenInjuryRows(blocks?.injuries.rows ?? []);
  const injuryRows = (): (string | number)[][] => {
    if (!injuries.length) return [["status", "no listed injury rows at source vintage"]];
    return injuries.slice(0, 8).map(row => [injuryPlayer(row), injuryStatus(row)]);
  };
  const newsRows = (): (string | number)[][] => {
    const rows = blocks?.news.rows ?? [];
    if (!rows.length) return [["status", "no news items matched"]];
    return rows.slice(0, 6).map(row => [String(row.title ?? row.headline ?? "item"), String(row.source ?? row.published ?? row.date ?? "")]);
  };
  const standingsRows = (): (string | number)[][] => {
    const row = blocks?.standings.row;
    const proj = blocks?.standings.projection;
    const pace = blocks?.standings.pace_wins;
    if (!row) return [["status", "no standings row"]];
    const rows: (string | number)[][] = [
      ["record", `${row.wins}-${row.losses} (${pct(row.win_pct)})`],
      ["conference", `${row.conference} · seed ${row.playoff_rank}`],
      ["last 10", row.l10],
    ];
    if (pace != null && proj) rows.push(["pace vs projection", `${pace} wins pace vs ${proj.projected_wins} projected`]);
    return rows;
  };
  const capRows = (): (string | number)[][] => {
    const row = blocks?.cap.row;
    const meta = blocks?.cap.meta ?? {};
    if (!row) return [["status", "cap ledger unavailable"]];
    const rows: (string | number)[][] = [
      ["payroll", money(row.payroll)],
      ["room under apron 2", money(row.room_under_apron2)],
      ["over tax", row.over_tax ? "yes" : "no"],
    ];
    if (meta.apron1) rows.push(["apron 1", money(Number(meta.apron1))]);
    if (meta.apron2) rows.push(["apron 2", money(Number(meta.apron2))]);
    return rows;
  };

  return (
    <section className="mb-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-meta font-medium text-ink-3">Morning page</h2>
          <p className="mt-0.5 text-meta text-ink-3">One team's overnight read: last result, next opponent, health, standings and the cap sheet.{data?.season ? ` · ${data.season}` : ""}</p>
          {staleness(blocks?.last_result.game?.date) && (
            <p className="mt-0.5 text-meta text-orange">{staleness(blocks?.last_result.game?.date)}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {onAsk && data && (
          <AskAction
            onAsk={onAsk}
            label="Ask Dime what matters most"
            text={`Walk me through ${team}'s morning read: what matters most from the last result, the next opponent, the health picture, and where the team stands?`}
            context={{
              kind: "morning_briefing",
              summary: `${team} morning page${data.season ? ` · ${data.season}` : ""}`,
              entities: {
                team,
                season: data.season,
                last_result: blocks?.last_result.game ?? null,
                next_game: blocks?.next_game.game ?? null,
                opponent_form: blocks?.opponent.row ?? null,
                standings: { row: blocks?.standings.row ?? null, projection: blocks?.standings.projection ?? null },
                injuries: injuries.slice(0, 8).map(row => ({ player: injuryPlayer(row), status: injuryStatus(row), detail: injuryDetail(row) })),
                cap: blocks?.cap.row ?? null,
              },
            }}
          />
        )}
        <Select
          aria-label="Morning page team"
          value={team}
          onValueChange={setTeam}
          options={nbaTeams.map(item => ({ value: item.abbr, label: `${item.abbr} · ${item.name}` }))}
          className="h-8 min-h-11 w-auto min-w-40 max-w-full gap-2 rounded-control px-2.5 text-meta sm:min-h-8"
        />
        </div>
      </div>
      {loading && <p role="status" className="py-8 text-ui text-ink-3">Loading the morning page…</p>}
      {error && !loading && (
        <ErrorSurface
          compact
          level={2}
          title="The morning page couldn't be loaded"
          detail={`Dime couldn't pull ${team}'s results, schedule and standing right now. Retrying reloads the same page, and you can switch teams above.`}
          onRetry={() => setAttempt(current => current + 1)}
        />
      )}
      {!loading && !error && blocks && (
        <div className="grid items-stretch gap-x-8 gap-y-7 sm:grid-cols-2 xl:grid-cols-3">
          <Card title="Last result" cite={blocks.last_result.provenance} artifact={table(`${team} last result`, lastRows(), blocks.last_result.provenance)}>
            {blocks.last_result.game
              ? <><p className="font-head text-body font-semibold tracking-[-0.01em] text-ink"><span className={blocks.last_result.game.result === "W" ? "font-bold text-ink" : "text-ink-3"}>{blocks.last_result.game.result}</span> {blocks.last_result.game.away} {blocks.last_result.game.away_pts} @ {blocks.last_result.game.home} {blocks.last_result.game.home_pts}</p><p className="mt-1 text-meta text-ink-3">{humanDate(String(blocks.last_result.game.date))}</p></>
              : <BlockError block={blocks.last_result} empty="No completed game found for this team." />}
          </Card>
          <Card title="Next opponent" cite={blocks.next_game.provenance} artifact={table(`${team} next opponent`, nextRows(), blocks.next_game.provenance)}>
            {blocks.next_game.game
              ? <><p className="font-head text-body font-semibold leading-snug tracking-[-0.01em] text-ink">{blocks.next_game.game.name}</p><p className="mt-1 text-meta text-ink-3">{nextGameDateLabel(String(blocks.next_game.game.date))}{blocks.next_game.game.season_type ? ` · ${blocks.next_game.game.season_type}` : ""}</p>
                  {blocks.opponent.row && <p className="mt-2 text-meta text-ink-2">{blocks.opponent.name || blocks.next_game.game.opponent}: {blocks.opponent.row.wins}-{blocks.opponent.row.losses}, {blocks.opponent.row.conference} #{blocks.opponent.row.playoff_rank}, last 10 {blocks.opponent.row.l10}</p>}
                  {blocks.opponent.error && <p className="mt-2 text-meta text-ink-3">Opponent form unavailable: {blocks.opponent.error}</p>}</>
              : <BlockError block={blocks.next_game} empty="No scheduled game found after the last result." />}
          </Card>
          <Card title="Injuries" cite={blocks.injuries.provenance} artifact={table(`${team} injuries`, injuryRows(), blocks.injuries.provenance)}>
            {blocks.injuries.error
              ? <BlockError block={blocks.injuries} empty="" />
              : injuries.length
                ? <><ul className="space-y-1.5">{injuries.slice(0, 6).map((row, index) => <li key={index} className="text-meta" title={injuryDetail(row)}><span className="text-ink">{injuryPlayer(row)}</span><span className="ml-2 text-ink-3">{injuryStatus(row)}</span></li>)}</ul>
                    {injuries.length > 6 && <p className="mt-2 text-meta text-ink-3">+{injuries.length - 6} more listed at source</p>}</>
                : <p className="py-2 text-meta text-ink-3">No listed injury rows at source vintage; availability unknown.</p>}
          </Card>
          <Card title="News" cite={blocks.news.provenance} artifact={table(`${team} news`, newsRows(), blocks.news.provenance)}>
            {blocks.news.error
              ? <BlockError block={blocks.news} empty="" />
              : blocks.news.rows.length
                ? <><ul className="space-y-2">{blocks.news.rows.slice(0, 5).map((row, index) => <li key={index} className="text-meta leading-snug"><span className="text-ink-2">{String(row.title ?? row.headline ?? "item")}</span>{Boolean(row.source || row.date) && <span className="mt-0.5 block text-meta text-ink-3">{String(row.source ?? row.date)}</span>}</li>)}</ul>
                    {blocks.news.rows.length > 5 && <p className="mt-2 text-meta text-ink-3">+{blocks.news.rows.length - 5} more at source</p>}</>
                : <p className="py-2 text-meta text-ink-3">No news items matched this team.</p>}
          </Card>
          <Card title="Standings vs expectation" cite={blocks.standings.provenance} artifact={table(`${team} standings`, standingsRows(), blocks.standings.provenance)}>
            {blocks.standings.row
              ? <><p className="font-head text-body font-semibold tracking-[-0.01em] text-ink">{blocks.standings.row.wins}-{blocks.standings.row.losses} <span className="text-meta font-normal text-ink-3">{blocks.standings.row.conference} #{blocks.standings.row.playoff_rank} · L10 {blocks.standings.row.l10}</span></p>
                  {blocks.standings.pace_wins != null && blocks.standings.projection
                    ? <p className="mt-1.5 text-meta text-ink-2">{blocks.standings.pace_wins} wins pace vs {blocks.standings.projection.projected_wins} projected{blocks.standings.projection.make_playoffs_pct != null ? ` · ${pct(blocks.standings.projection.make_playoffs_pct)} playoff odds` : ""}</p>
                    : <p className="mt-1.5 text-meta text-ink-3">No preseason projection seeded for a pace-vs-expectation read.</p>}</>
              : <BlockError block={blocks.standings} empty="No standings row for this team." />}
          </Card>
          <Card title="Cap sheet" cite={blocks.cap.provenance} artifact={table(`${team} cap sheet`, capRows(), blocks.cap.provenance)}>
            {blocks.cap.row
              ? <><p className="font-head text-body font-semibold tracking-[-0.01em] text-ink">{money(blocks.cap.row.payroll)} <span className="text-meta font-normal text-ink-3">payroll</span></p>
                  <p className="mt-1.5 text-meta text-ink-2">{money(blocks.cap.row.room_under_apron2)} under apron 2{blocks.cap.row.over_tax ? " · over the tax line" : ""}</p></>
              : <BlockError block={blocks.cap} empty="Cap ledger unavailable." />}
          </Card>
        </div>
      )}
    </section>
  );
}
