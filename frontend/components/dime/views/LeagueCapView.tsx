"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowsLeftRightIcon } from "@phosphor-icons/react";
import { Button } from "../../ds/Button";
import { ErrorSurface } from "../../shell/ErrorSurface";
import { DataState } from "../../ds/DataState";
import { EvidenceFootnote } from "../../ds/EvidenceFootnote";
import { QuietDetails } from "../../ds/QuietDetails";
import { Skeleton } from "../../ds/Skeleton";
import { initialTeamParam, navigateToView } from "../../../lib/open-in-view";
import { humanizeMachineIdentifier, humanizeProvenanceText } from "../../../lib/provenance";
import { ContinuationFade, useScrollContinuation } from "../scroll-continuation";
import {
  capStatusLabel,
  exceptionShortLabel,
  getLeagueCapExplorer,
  moneyCompact,
  moneyExact,
  moneySignedCompact,
  type LeagueCapExplorerResponse,
  type LeagueCapTeam,
} from "../../../lib/league-cap";

const SEASON = "2026-27";

function metric(label: string, value: string, tone = "text-ink") {
  return <div className="min-w-0">
    <div className="text-meta text-ink-3">{label}</div>
    <div className={`mt-1 truncate text-ui font-bold tabular-nums ${tone}`}>{value}</div>
  </div>;
}

function basisText(raw?: string) {
  const text = humanizeProvenanceText(raw || "cap-sheet ledger per team").replace(/[.\s]+$/, "");
  const prefix = "cap-sheet ledger per team; payroll uses";
  if (text.startsWith(prefix)) return `Payroll uses${text.slice(prefix.length)}`.replace("as cap sheet", "as each team's cap sheet");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function roomTone(value?: number) {
  if (value == null) return "text-ink";
  return value < 0 ? "text-ink font-medium" : "text-ink";
}

function statusTone(team: LeagueCapTeam) {
  if (team.over_apron2 || team.over_apron1) return "text-red";
  if (team.over_tax) return "text-orange";
  return "text-ink";
}

function exceptionTone(status?: string) {
  return status === "potentially_available" ? "text-ink-2" : "text-ink-3";
}

function setUrlTeam(team: string | null) {
  const url = new URL(window.location.href);
  if (team) url.searchParams.set("team", team);
  else url.searchParams.delete("team");
  window.history.replaceState({}, "", url);
}

function LeagueCapLoading() {
  return <div className="grid gap-4" role="status" aria-label="Loading league cap explorer">
    <Skeleton className="h-8 w-72" />
    <div className="grid gap-4 md:grid-cols-4"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
    <Skeleton className="h-96" />
  </div>;
}

function TeamDetail({ team }: { team: LeagueCapTeam | null }) {
  const expiringContinuation = useScrollContinuation();
  if (!team) {
    return <aside className="rounded-2xl border border-line bg-surface p-4">
      <h2 className="font-head text-lg font-semibold tracking-tight text-ink">Team detail</h2>
      <DataState tone="absent" label="Select a team" />
    </aside>;
  }
  if (!team.ok) {
    return <aside className="rounded-2xl border border-line bg-surface p-4">
      <h2 className="font-head text-lg font-semibold tracking-tight text-ink">{team.team_name}</h2>
      <DataState tone="error" label="Cap detail unavailable" detail={team.error} />
    </aside>;
  }
  const exceptions = team.exceptions?.mechanisms ?? {};
  const expiring = team.expiring_contracts;
  const incomplete = team.component_status?.incomplete_components ?? [];
  return <aside className="min-w-0 overflow-hidden break-words rounded-2xl border border-line bg-surface p-4">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 className="font-head text-xl font-semibold leading-[26px] tracking-tight text-ink">{team.team_name}</h2>
        <div className={`mt-1 text-ui font-bold ${statusTone(team)}`}>{capStatusLabel(team.cap_status)} · payroll rank {team.payroll_rank ?? "—"}</div>
      </div>
      <Button variant="accent" onClick={() => navigateToView({ tab: "trades", team: team.team })}>
        <ArrowsLeftRightIcon size={14} /> Open in Trade machine
      </Button>
    </div>
    <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 xl:grid-cols-2">
      {metric("Payroll", moneyExact(team.payroll))}
      {metric("Cap space", moneySignedCompact(team.cap_room), roomTone(team.cap_room))}
      {metric("Tax room", moneySignedCompact(team.tax_room), roomTone(team.tax_room))}
      {metric("Second apron room", moneySignedCompact(team.room_under_apron2), roomTone(team.room_under_apron2))}
    </div>
    <div className="mt-6 grid grid-cols-1 gap-6">
      {incomplete.length ? <section className="rounded-control bg-inset p-3">
        <h3 className="text-ui font-bold text-ink">Partial payroll composition</h3>
        <div className="mt-2 grid gap-1">
          {incomplete.map(key => <div key={key} className="text-meta text-ink-2">
            <span className="font-bold text-ink">{humanizeMachineIdentifier(key)}:</span> {team.component_status?.coverage?.[key]?.detail || "coverage incomplete"}
          </div>)}
        </div>
        <p className="mt-2 text-meta leading-relaxed text-ink-3">Approximate salary ledger, not exact Apron Team Salary. Missing exact inputs include {(team.salary_proxy?.missing_inputs ?? []).slice(0, 3).map(input => humanizeMachineIdentifier(input)).join(", ")}{(team.salary_proxy?.missing_inputs?.length ?? 0) > 3 ? " and other reconciliation inputs" : ""}.</p>
      </section> : null}
      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-ui font-bold text-ink">Exceptions</h3>
          <span className="text-meta text-ink-3">{team.exceptions?.operating_mode.replaceAll("_", " ") ?? "mode unavailable"}</span>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
          {Object.entries(exceptions).map(([key, item]) => <div key={key}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-ui font-bold text-ink">{exceptionShortLabel(key)}</span>
              <span className="text-ui font-bold tabular-nums text-ink">{moneyCompact(item.amount)}</span>
            </div>
            <div className={`mt-1 text-meta font-bold ${exceptionTone(item.status)}`}>{item.status.replaceAll("_", " ")}</div>
            <p className="mt-1 text-meta leading-relaxed text-ink-3">{item.detail}</p>
            {item.hard_cap ? <p className="mt-1 text-meta text-ink-3">Hard cap: {item.hard_cap}</p> : null}
          </div>)}
        </div>
        <p className="mt-3 text-meta leading-relaxed text-ink-3">{team.exceptions?.usage_detail}</p>
      </section>
      <section>
        <h3 className="text-ui font-bold text-ink">Active TPEs</h3>
        <DataState tone="absent" label="TPE inventory unavailable" detail={team.active_tpes.detail && team.active_tpes.detail !== "TPE inventory unavailable" ? team.active_tpes.detail : undefined} />
      </section>
      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-ui font-bold text-ink">Expiring contracts</h3>
          <span className="text-meta text-ink-3">{expiring.fa_year ?? "—"} class · {expiring.count} players</span>
        </div>
        {expiring.rows.length ? <div className="relative mt-3">
          <div ref={expiringContinuation.ref} className="overflow-x-auto rounded-control border border-line" tabIndex={0} aria-label={`Expiring contracts for ${team.team_name}`}>
          <table className="w-full min-w-[420px] border-collapse text-left">
            <thead className="bg-inset text-meta text-ink-3">
              <tr><th className="px-3 py-2 font-medium">Player</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 text-right font-medium">Prior salary</th><th className="px-3 py-2 text-right font-medium">Cap hold est.</th></tr>
            </thead>
            <tbody>
              {expiring.rows.map((row, rowIndex) => <tr key={`${rowIndex}-${row.player}-${row.fa_type}`} className="border-t border-line">
                <td className="max-w-[12rem] px-3 py-2 text-ui text-ink"><span className="line-clamp-2 leading-snug">{row.player}</span></td>
                <td className="px-3 py-2 text-ui text-ink-2">{row.fa_type || "—"}</td>
                <td className="px-3 py-2 text-right text-ui tabular-nums text-ink">{moneyExact(row.prior_salary)}</td>
                <td className="px-3 py-2 text-right text-ui tabular-nums text-ink">{moneyExact(row.cap_hold_estimate)}</td>
              </tr>)}
            </tbody>
          </table>
          </div>
          <ContinuationFade edge="right" visible={expiringContinuation.edges.right} tone="surface" />
        </div> : expiring.status === "available" ? <DataState tone="absent" label="No expiring contracts declared" detail={`${team.team} has no rows in the warehouse for the ${expiring.fa_year} free-agent class.`} /> : <DataState tone="absent" label="Expiring-contract coverage unavailable" detail={expiring.detail || "No free-agent inventory is available for this season."} />}
        {expiring.unknown_salary_count ? <p className="mt-2 text-meta text-ink-3">{expiring.unknown_salary_count} row(s) have missing prior-salary amounts.</p> : null}
      </section>
      <footer className="text-meta leading-relaxed text-ink-3">
        <EvidenceFootnote text={`Source: ${team.source || "warehouse cap-sheet composition"}.`} className="break-words text-meta leading-relaxed text-ink-3" />
        <p>Salary ledger as of {team.salary_date ? new Date(team.salary_date).toLocaleDateString("en-US", { timeZone: "UTC" }) : "unknown"} · units USD · exact apron-team-salary inputs are partial.</p>
      </footer>
    </div>
  </aside>;
}

export default function LeagueCapView() {
  const [data, setData] = useState<LeagueCapExplorerResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTeam, setSelectedTeam] = useState<string | null>(() => initialTeamParam());
  const detailRef = useRef<HTMLDivElement | null>(null);
  const tableContinuation = useScrollContinuation();
  async function load() {
    setLoading(true);
    setError(null);
    try {
      setData(await getLeagueCapExplorer(SEASON));
    } catch (err) {
      setError(err instanceof Error ? err.message : "league cap explorer unavailable");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);
  const rows = data?.rows ?? [];
  const selected = useMemo(() => rows.find(row => row.team === selectedTeam) ?? null, [rows, selectedTeam]);
  const choose = (team: string) => {
    setSelectedTeam(team);
    setUrlTeam(team);
    if (window.innerWidth < 1280) window.setTimeout(() => {
      const scroller = document.querySelector(".dime-content");
      if (!(scroller instanceof HTMLElement) || !detailRef.current) return;
      const top = detailRef.current.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 16;
      scroller.scrollTo({ top });
    });
  };
  if (loading) return <LeagueCapLoading />;
  if (error || !data) return <ErrorSurface
    compact
    level={2}
    title="The league cap explorer couldn't be loaded"
    detail="Dime couldn't reach the league-wide cap, apron and exception data right now. Retrying reloads the same screen."
    onRetry={() => void load()}
  />;
  return <div className="grid grid-cols-1 gap-5">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">
        <h1 className="font-head text-title font-bold tracking-tight text-ink">Cap, apron and exceptions</h1>
        <p className="mt-2 text-meta leading-relaxed text-ink-2">{data.season} league-wide screening. {basisText(data.meta.basis)}. TPE inventory and exception usage ledgers are missing, so those states are disclosed rather than inferred.</p>
      </div>
      <div className="text-right text-meta leading-relaxed text-ink-3">
        <div>{rows.length} teams · USD</div>
        <div>{data.lines?.projected ? "Projected" : "Warehouse"} lines · {data.lines?.exact ? "exact line source" : "approximated"}</div>
      </div>
    </header>
    {data.lines ? <div className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-4">
      {metric("Salary cap", moneyCompact(data.lines.cap))}
      {metric("Luxury tax", moneyCompact(data.lines.tax))}
      {metric("First apron", moneyCompact(data.lines.apron1))}
      {metric("Second apron", moneyCompact(data.lines.apron2))}
    </div> : null}
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(390px,0.85fr)]">
      <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-3">
          <div>
            <h2 className="font-head text-ui font-bold text-ink">League payroll order</h2>
            <p className="mt-1 text-meta text-ink-3">Select a team for detail. Negative room means the team is over that line.</p>
          </div>
          <span className="text-meta text-ink-3">{rows.length} teams</span>
        </div>
        <div className="relative">
        <div ref={tableContinuation.ref} className="overflow-x-auto" tabIndex={0} aria-label="League cap explorer table">
          <table className="w-full min-w-[680px] border-collapse text-left">
            <thead className="bg-inset text-meta text-ink-3">
              <tr>
                <th className="sticky left-0 z-20 border-r border-line bg-inset px-3 py-2 font-medium">Team</th>
                <th className="px-3 py-2 text-right font-medium">Payroll</th>
                <th className="px-3 py-2 text-right font-medium">Cap space</th>
                <th className="px-3 py-2 text-right font-medium">Tax room</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">MLE</th>
                <th className="px-3 py-2 font-medium">TPE</th>
                <th className="px-3 py-2 text-right font-medium">Expiring</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const active = row.team === selectedTeam;
                const mechanisms = row.exceptions?.mechanisms ?? {};
                const mleKey = ["tmle", "ntmle", "room_exception"].find(key => mechanisms[key]?.status === "potentially_available");
                const mle = mleKey ? exceptionShortLabel(mleKey) : "—";
                return <tr key={row.team} onClick={() => choose(row.team)} className={`cursor-pointer border-t border-line bg-surface hover:bg-hover focus-within:bg-hover ${active ? "bg-inset" : ""}`}>
                  <td className="sticky left-0 z-10 border-r border-line bg-inherit px-3 py-1">
                    <button type="button" onClick={event => { event.stopPropagation(); choose(row.team); }} className="min-h-11 font-bold md:min-h-8 text-ink underline decoration-transparent underline-offset-4 hover:decoration-accent focus-visible:decoration-accent">
                      {row.team}
                    </button>
                    <span className="ml-2 hidden text-meta text-ink-3 2xl:inline">{row.team_name}</span>
                  </td>
                  <td className="px-3 py-2 text-right text-ui tabular-nums text-ink">{moneyCompact(row.payroll)}</td>
                  <td className={`px-3 py-2 text-right text-ui tabular-nums ${roomTone(row.cap_room)}`}>{moneySignedCompact(row.cap_room)}</td>
                  <td className={`px-3 py-2 text-right text-ui tabular-nums ${roomTone(row.tax_room)}`}>{moneySignedCompact(row.tax_room)}</td>
                  <td className={`px-3 py-2 text-ui font-bold ${statusTone(row)}`}>{capStatusLabel(row.cap_status)}{row.component_status?.status === "partial" ? <span className="ml-1 font-normal text-ink-3">partial</span> : null}</td>
                  <td className="px-3 py-2 text-ui text-ink-2">{mle}</td>
                  <td className="px-3 py-2 text-ui text-ink-3">Missing</td>
                  <td className="px-3 py-2 text-right text-ui tabular-nums text-ink-2">{row.expiring_contracts.count}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        <ContinuationFade edge="right" visible={tableContinuation.edges.right} tone="surface" />
        </div>
      </section>
      <div ref={detailRef} className="min-w-0 scroll-mt-4"><TeamDetail team={selected} /></div>
    </div>
    <footer className="text-meta leading-relaxed text-ink-3">
      Cap lines from {humanizeProvenanceText(data.lines?.source || "an unavailable source")}. Expiring contracts from {humanizeProvenanceText(data.meta.expiring_source || "an unavailable source")}. This is a screening view; exact CBA legality requires reconciliation inputs not present in the warehouse.
      <QuietDetails label={<>Exact evidence references</>}>
        <dl className="grid grid-cols-[150px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5">
          <dt className="text-ink-3">Payroll basis</dt><dd className="break-all text-ink-2">{data.meta.basis || "Not recorded"}</dd>
          <dt className="text-ink-3">Cap lines source</dt><dd className="break-all text-ink-2">{data.lines?.source || "Not recorded"}</dd>
          <dt className="text-ink-3">Expiring source</dt><dd className="break-all text-ink-2">{data.meta.expiring_source || "Not recorded"}</dd>
        </dl>
      </QuietDetails>
    </footer>
  </div>;
}


