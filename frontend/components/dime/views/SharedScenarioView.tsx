import type { ReactNode } from "react";
import { humanDate } from "@/lib/provenance";
import { describeScenarioMove, deadMoneyBasisWords } from "@/lib/capsheet-fixture";
import type { MoveGroupsMap } from "@/lib/move-groups";
import { ReadOnlyMoveList } from "@/components/dime/ScenarioMoveList";
import type { SharedArtifactEvidence, SharedArtifactObject, SharedObject, SharedReportObject, SharedReportSection, SharedThreadObject, SharedTradeLeg, SharedTradeObject, TradeLegsEvaluation, TranscriptEntry } from "@/lib/shared";
import { captureDisclosureText } from "@/lib/shared";
import { ArtifactBody, ProvenancePanel } from "@/components/site/harness/ArtifactsView";
import { undeclaredProvenance } from "@/lib/stream/provenance";
import { toolLabelFor } from "@/lib/stream/labels";
import { RecordsTable } from "@/components/ds/RecordsTable";
import { Button } from "@/components/ds/Button";
import { ForkButton } from "@/components/dime/ForkButton";
import { ReportExportActions } from "@/components/dime/ReportExportActions";
import { asResolvedArtifacts } from "@/lib/stream/artifacts";
import type { ProjectionResponse } from "@/lib/planner";
import { exactnessLabel, restrictionStatusLabel } from "@/lib/contract-labels";

function money(value: number | null | undefined): string {
  if (value == null) return "-";
  const sign = value < 0 ? "−" : "";
  return `${sign}$${(Math.abs(value) / 1e6).toFixed(1)}M`;
}

function sharedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
}

export function SharedFrame({ children, label, fork, disclosure }: { children: ReactNode; label?: string; fork?: { readToken: string; kind: "cap_scenario" | "trade_scenario" | "report" | "ranked_board" | "artifact_ref"; payload: Record<string, unknown> }; disclosure?: ReactNode }) {
  return (
    <main className="share-frame mx-auto flex min-h-screen w-full max-w-[1060px] flex-col px-5 py-10 sm:px-8">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <a href="/" className="text-[15px] font-semibold tracking-tight text-ink">Dime</a>
        <span className="text-[11px] uppercase tracking-[0.08em] text-ink-3">{label ?? "shared cap scenario"}</span>
        <span className="rounded-full border border-line px-2 py-px font-mono text-[9.5px] uppercase tracking-wide text-ink-3">
          read-only
        </span>
        {disclosure}
      </header>
      <div>{children}</div>
      <section className="mt-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[10px] bg-surface px-5 py-4 shadow-hairline">
        {fork ? (
          <>
            <p className="max-w-[420px] text-[12.5px] leading-[1.55] text-ink-2">
              Copy this {fork.kind === "cap_scenario" ? "scenario" : fork.kind === "report" ? "report" : fork.kind === "ranked_board" ? "board" : fork.kind === "artifact_ref" ? "artifact" : "trade"} into your own workspace and take it from here. Your copy stays independent; nothing is sent back to the original analysis. <a href="/" className="underline decoration-line underline-offset-2 hover:text-ink">Or just explore the workbench</a>.
            </p>
            <ForkButton readToken={fork.readToken} kind={fork.kind} payload={fork.payload} />
          </>
        ) : (
          <>
            <p className="max-w-[420px] text-[12.5px] leading-[1.55] text-ink-2">
              Explore the full analysis in the workbench. Ask follow-up questions, adjust the moves, run the scenarios yourself.
            </p>
            <Button asChild variant="accent" size="sm">
              <a href="/">Open in Dime</a>
            </Button>
          </>
        )}
      </section>
      <footer className="mt-6 border-t border-line pt-4 text-[12px] leading-[1.6] text-ink-3">
        <p>dime is an AI analyst workbench for NBA data.</p>
      </footer>
    </main>
  );
}

const kindNoun: Record<string, string> = { cap_scenario: "scenario", trade_scenario: "trade construction", thread_grant: "analysis thread", board: "board", artifact_ref: "artifact" };

export function SharedScenarioNotice({ tone, kind }: { tone: "archived" | "not_found" | "invalid" | "unsupported" | "unavailable"; kind?: string }) {
  const noun = kindNoun[kind ?? ""] ?? "item";
  const copy: Record<typeof tone, { title: string; body: string }> = {
    archived: {
      title: `This ${noun} was taken down`,
      body: `The owner archived this shared ${noun}. The link still resolves so you know what happened to it, but the contents are no longer shared.`,
    },
    not_found: {
      title: `This shared ${noun} no longer exists`,
      body: `The link may have been rotated by its owner (rotating a share link retires the old one), or the ${noun} was never shared at this address.`,
    },
    invalid: {
      title: "This link is invalid",
      body: "The link is incomplete or malformed. Copy the full link and try again.",
    },
    unsupported: {
      title: "This shared item can't be opened yet",
      body: "The link resolves, but this kind of shared item is not supported by this version of Dime.",
    },
    unavailable: {
      title: `This ${noun} can't be loaded right now`,
      body: "Dime is unreachable. This is usually temporary. Try again in a moment.",
    },
  };
  const { title, body } = copy[tone];
  return (
    <SharedFrame label={`shared ${noun}`}>
      <section className="mx-auto mt-[18vh] max-w-[560px] rounded-[10px] bg-surface p-8 shadow-hairline">
        <h1 className="text-[17px] font-semibold text-ink">{title}</h1>
        <p className="mt-2 text-[13px] leading-[1.6] text-ink-2">{body}</p>
      </section>
    </SharedFrame>
  );
}

function captureDisclosure(object: { pinned?: boolean; pinned_at?: string; newer_exists?: boolean; warehouse_moved?: boolean; updated_at: string }) {
  const text = captureDisclosureText(object);
  if (!text) return null;
  return (
    <span className="w-full text-[11px] leading-[1.5] text-ink-3">
      {text}
    </span>
  );
}

export function SharedScenarioView({
  object,
  evaluation,
  token,
}: {
  object: SharedObject;
  evaluation: ProjectionResponse | null;
  token: string;
}) {
  const moves = object.payload.moves;
  const groupsMeta = (object.payload as { groups?: MoveGroupsMap }).groups ?? {};
  const errors = (evaluation?.errors ?? []).filter(Boolean);
  const evaluationFailed = evaluation !== null && (evaluation.ok === false || errors.length > 0);
  const seasons = evaluation?.seasons ?? [];
  const baseSeason = seasons[0];

  return (
    <SharedFrame fork={{ readToken: token, kind: "cap_scenario", payload: object.payload as unknown as Record<string, unknown> }} disclosure={captureDisclosure(object)}>
      <div className="mt-6">
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">{object.title}</h1>
        <p className="mt-1 text-[12.5px] text-ink-3">
          {object.payload.team} · {object.payload.season} · shared {sharedDate(object.updated_at)}
        </p>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-4">
          <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
            <h2 className="text-[13px] font-semibold text-ink">Moves</h2>
            <div className="mt-2 space-y-1.5">
              <ReadOnlyMoveList moves={moves} groups={groupsMeta} />
            </div>
            {evaluation === null && (
              <p className="mt-3 border-t border-line pt-2 text-[12px] leading-[1.55] text-ink-3">
                This scenario could not be evaluated live. The stored moves are shown as shared, without computed cap impact.
              </p>
            )}
            {evaluationFailed && (
              <div className="mt-3 border-t border-line pt-2">
                <p className="text-[12px] font-medium text-ink-2">The stored moves no longer evaluate cleanly:</p>
                {errors.map((err, i) => (
                  <p key={i} className="mt-1 text-[11.5px] leading-[1.5] text-red">
                    {typeof err === "string" ? err : `Move ${err.move ?? i}: ${err.error ?? "Move unavailable"}`}
                  </p>
                ))}
              </div>
            )}
          </section>

          {seasons.map((season) => (
            <section key={season.season} className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-[13px] font-semibold text-ink">{season.season}</h2>
                <span className="font-mono text-[12px] tabular-nums text-ink">
                  payroll {money(season.pay_after)}
                </span>
              </div>
              <div className="mt-2 space-y-1 font-mono text-[11px] tabular-nums text-ink-3">
                {season.lines === null || season.lines === undefined ? (
                  <>
                    <div className="flex justify-between"><span>cap room</span><span>-</span></div>
                    <div className="flex justify-between"><span>cap</span><span>-</span></div>
                    <div className="flex justify-between"><span>tax line</span><span>-</span></div>
                    <div className="flex justify-between"><span>first apron</span><span>-</span></div>
                    <div className="flex justify-between"><span>second apron</span><span>-</span></div>
                    {season.coverage_disclosure ? (
                      <p className="pt-1 font-sans text-[11px] leading-[1.5] text-ink-3">{season.coverage_disclosure}</p>
                    ) : null}
                  </>
                ) : (
                  <>
                <div className="flex justify-between"><span>cap room</span><span className={(season.cap_room ?? 0) < 0 ? "text-red" : ""}>{money(season.cap_room ?? 0)}</span></div>
                <div className="flex justify-between"><span>cap</span><span>{money(season.lines.cap)}</span></div>
                <div className="flex justify-between"><span>tax line</span><span>{money(season.lines.tax)}</span></div>
                <div className="flex justify-between"><span>first apron</span><span>{money(season.lines.apron1)}</span></div>
                <div className="flex justify-between"><span>second apron</span><span>{money(season.lines.apron2)}</span></div>
                  </>
                )}
                {(season.cap_holds ?? 0) > 0 && (
                  <div className="flex justify-between">
                    <span>cap holds{season.cap_holds_exactness ? ` (${season.cap_holds_exactness})` : ""}</span>
                    <span>{money(season.cap_holds)}</span>
                  </div>
                )}
                {((season.dead_money ?? 0) > 0 || (season.dead_money_players ?? []).some((d) => d.amount_unknown)) && (
                  <div className="flex justify-between">
                    <span title={(season.dead_money_players ?? []).map((d) => d.amount_unknown ? `${d.player}: amount unknown, ${deadMoneyBasisWords(d.basis)}` : `${d.player} ${money(d.salary)}`).join(" · ")}>
                      dead money{(season.dead_money_players ?? []).length > 0 ? ` (${(season.dead_money_players ?? []).map((d) => d.player.split(" ").slice(-1)[0]).join(", ")})` : ""}
                    </span>
                    <span title={(season.dead_money_players ?? []).some((d) => d.amount_unknown) ? "excludes obligations of unknown amount; this figure is a floor, not an exact total" : undefined}>
                      {money(season.dead_money)}{(season.dead_money_players ?? []).some((d) => d.amount_unknown) ? "+" : ""}
                    </span>
                  </div>
                )}
              </div>
              {season.effects.length > 0 && (
                <ol className="mt-2 space-y-1 border-t border-line pt-2">
                  {season.effects.map((effect, i) => (
                    <li key={i} className="flex items-baseline justify-between gap-3 text-[12px]">
                      <span className="min-w-0 text-ink-2">
                        {effect.detail}
                        {effect.exactness !== "exact" && (
                          <span className="ml-1.5 rounded-full border border-line px-1.5 py-px font-mono text-[9px] uppercase tracking-wide text-ink-3">{exactnessLabel(effect.exactness)}</span>
                        )}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-3">
                        {effect.delta > 0 ? "+" : ""}{money(effect.delta)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {(season.exceptions ?? []).length > 0 && (
                <div className="mt-2 space-y-1 border-t border-line pt-2">
                  {(season.exceptions ?? []).map((ex) => (
                    <div key={ex.exception} className="flex items-baseline justify-between gap-3 text-[11.5px]">
                      <span className="text-ink-2">
                        {ex.exception.toUpperCase()}
                        {ex.hard_caps && <span className="ml-1.5 rounded-full border border-red px-1.5 py-px font-mono text-[9px] uppercase tracking-wide text-red">hard-caps</span>}
                        {ex.unavailable && <span className="ml-1.5 font-mono text-[9.5px] uppercase tracking-wide text-ink-3">unavailable</span>}
                      </span>
                      <span className="font-mono text-[10.5px] tabular-nums text-ink-3">
                        {ex.used > 0 ? `${money(ex.used)} used · ` : ""}{money(ex.remaining)} left
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {((season as { trade_exceptions?: { amount: number; kind: string; exactness: string; status: string; note: string }[] }).trade_exceptions ?? []).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5 border-t border-line pt-2">
                  {((season as { trade_exceptions?: { amount: number; kind: string; exactness: string; status: string; note: string }[] }).trade_exceptions ?? []).map((tpe, i) => (
                    <span
                      key={i}
                      title={tpe.note}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${tpe.status === "active" ? "bg-field text-ink-2" : "bg-field/50 text-ink-3 line-through"}`}
                    >
                      TPE {money(tpe.amount)} · {exactnessLabel(tpe.exactness)}
                    </span>
                  ))}
                </div>
              )}
              {season.roster_issues.length > 0 && (
                <div className="mt-2 border-t border-line pt-2">
                  {season.roster_issues.map((issue, i) => (
                    <p key={i} className="text-[11.5px] leading-[1.5] text-ink-3">{issue}</p>
                  ))}
                </div>
              )}
              {season.ordering_notes.length > 0 && (
                <div className="mt-2 border-t border-line pt-2">
                  {season.ordering_notes.map((note, i) => (
                    <p key={i} className="text-[11.5px] leading-[1.5] text-ink-3">{note}</p>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          {baseSeason && !evaluationFailed && (
            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <h2 className="text-[13px] font-semibold text-ink">Apron state after moves</h2>
              <div className="mt-2 space-y-1.5 text-[12px]">
                {([
                  ["tax", baseSeason.lines != null && baseSeason.pay_after > baseSeason.lines.tax],
                  ["first apron", baseSeason.lines != null && baseSeason.pay_after > baseSeason.lines.apron1],
                  ["second apron", baseSeason.lines != null && baseSeason.pay_after > baseSeason.lines.apron2],
                ] as const).map(([label, over]) => (
                  <div key={label} className="flex items-baseline justify-between">
                    <span className="text-ink-2">{label}</span>
                    <span className={`font-mono text-[10.5px] lowercase ${over ? "text-red" : "text-ink-3"}`}>
                      {over ? "over" : "under"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
          {(evaluation?.disclosures?.length ?? 0) > 0 && (
            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <h2 className="text-[13px] font-semibold text-ink">Method disclosures</h2>
              <ul className="mt-2 space-y-2.5">
                {(evaluation?.disclosures ?? []).map((disclosure, i) => (
                  <li key={i} className="relative pl-3.5 text-[11.5px] leading-[1.6] text-ink-3">
                    <span aria-hidden="true" className="absolute left-0 top-[7px] h-px w-2 bg-line-strong" />
                    {disclosure}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
            <h2 className="text-[13px] font-semibold text-ink">About this link</h2>
            <p className="mt-2 text-[12px] leading-[1.6] text-ink-3">
              Evaluated live against the current warehouse snapshot when you opened it. Numbers recompute at open time and can move as the data moves. This is a read-only view; the scenario can't be edited here.
            </p>
          </section>
        </aside>
      </div>
    </SharedFrame>
  );
}
function legPlayers(players: string | string[] | undefined): string {
  if (players == null) return "";
  return Array.isArray(players) ? players.join(", ") : players;
}

function legPick(pick: Record<string, unknown>): string {
  const year = typeof pick.year === "number" || typeof pick.year === "string" ? String(pick.year) : "";
  const round = typeof pick.round === "number" || typeof pick.round === "string" ? `R${pick.round}` : "";
  return [year, round].filter(Boolean).join(" ") || "pick";
}

function describeLeg(leg: SharedTradeLeg): string {
  const players = legPlayers(leg.players);
  const picks = (leg.picks ?? []).map(legPick);
  const parts = [players, ...picks].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "no assets";
}

export function SharedTradeView({
  object,
  evaluation,
  token,
}: {
  object: SharedTradeObject;
  evaluation: TradeLegsEvaluation | null;
  token: string;
}) {
  const legs = object.payload.legs;
  const rows = evaluation?.rows ?? [];
  const legal = rows.length > 0 && rows.every((row) => row.matching_ok !== false);
  const issues = rows.flatMap((row) => (row.issues ?? []).map((issue) => ({ team: row.team, issue })));
  const evaluationFailed = evaluation !== null && (evaluation.ok === false || typeof evaluation.error === "string");

  return (
    <SharedFrame label="shared trade construction" fork={{ readToken: token, kind: "trade_scenario", payload: object.payload as unknown as Record<string, unknown> }} disclosure={captureDisclosure(object)}>
      <div className="mt-6">
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">{object.title}</h1>
        <p className="mt-1 text-[12.5px] text-ink-3">
          {legs.map((leg) => leg.from).join(" · ")} · {object.payload.season} · shared {sharedDate(object.updated_at)}
        </p>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-4">
          <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
            <h2 className="text-[13px] font-semibold text-ink">Trade legs</h2>
            <ol className="mt-2 space-y-2">
              {legs.map((leg, i) => (
                <li key={i} className="text-[12.5px]">
                  <span className="mr-1.5 font-mono text-[10.5px] text-ink-3">{i + 1}.</span>
                  <span className="text-ink-2">
                    <span className="font-medium text-ink">{leg.from}</span>
                    <span className="text-ink-3"> sends </span>
                    {describeLeg(leg)}
                    <span className="text-ink-3"> to </span>
                    <span className="font-medium text-ink">{leg.to}</span>
                  </span>
                </li>
              ))}
            </ol>
            {evaluation === null && (
              <p className="mt-3 border-t border-line pt-2 text-[12px] leading-[1.55] text-ink-3">
                This construction could not be evaluated live. The stored legs are shown as shared, without a legality verdict.
              </p>
            )}
            {evaluation !== null && !evaluationFailed && rows.length > 0 && (
              <p className="mt-3 border-t border-line pt-2 text-[12.5px] font-medium text-ink">
                {legal ? "Legal under current salary-matching rules" : "Not legal as constructed"}
                <span className="ml-2 font-sans text-[11px] font-normal text-ink-3">evaluated live in {object.payload.season}</span>
              </p>
            )}
            {evaluationFailed && (
              <p className="mt-3 border-t border-line pt-2 text-[12px] leading-[1.5] text-red">
                {evaluation?.error ?? "The stored legs no longer evaluate cleanly against the current roster state."}
              </p>
            )}
          </section>

          {rows.length > 0 && (
            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <h2 className="text-[13px] font-semibold text-ink">Salary matching by team</h2>
              <div className="mt-2 space-y-3">
                {rows.map((row) => (
                  <div key={row.team} className="border-t border-line pt-2 first:border-t-0 first:pt-0">
                    <div className="flex items-baseline justify-between">
                      <span className="text-[12.5px] font-medium text-ink">{row.team}</span>
                      <span className={`font-mono text-[10.5px] uppercase tracking-wide ${row.matching_ok === false ? "text-red" : "text-ink-3"}`}>
                        {row.matching_ok === false ? "fails" : "matches"}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-[11.5px] tabular-nums text-ink-2">
                      <span>out {money(row.outgoing)}</span>
                      <span>in {money(row.incoming)}</span>
                      {row.allowed_incoming != null && <span className="text-ink-3">max in {money(row.allowed_incoming)}</span>}
                    </div>
                    {row.match_rule && (
                      <p className="mt-0.5 text-[11px] leading-[1.45] text-ink-3">{row.match_rule}</p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {issues.length > 0 && (
            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <h2 className="text-[13px] font-semibold text-ink">Legality issues</h2>
              <div className="mt-2 space-y-1">
                {issues.map((entry, i) => (
                  <p key={i} className="text-[12px] leading-[1.55] text-ink-2">
                    <span className="font-medium">{entry.team}:</span> {entry.issue}
                  </p>
                ))}
              </div>
            </section>
          )}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          {rows.length > 0 && (
            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <h2 className="text-[13px] font-semibold text-ink">Apron state</h2>
              <div className="mt-2 space-y-2">
                {rows.map((row) => (
                  <div key={row.team}>
                    <span className="text-[11.5px] font-medium text-ink-2">{row.team}</span>
                    <div className="mt-0.5 space-y-0.5 text-[11px]">
                      {([
                        ["first apron", row.over_apron1],
                        ["second apron", row.over_apron2],
                      ] as const).map(([label, over]) => (
                        <div key={label} className="flex items-baseline justify-between">
                          <span className="text-ink-3">{label}</span>
                          <span className={`font-mono text-[10px] lowercase ${over ? "text-red" : "text-ink-3"}`}>
                            {over ? "over" : "under"}
                          </span>
                        </div>
                      ))}
                      {row.hard_cap && (
                        <div className="flex items-baseline justify-between">
                          <span className="text-ink-3">hard cap</span>
                          <span className="font-mono text-[10px] lowercase text-red">{row.hard_cap}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          {evaluation?.meta?.disclaimer && (
            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <p className="text-[11.5px] leading-[1.6] text-ink-3">{evaluation.meta.disclaimer}</p>
            </section>
          )}
          <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
            <h2 className="text-[13px] font-semibold text-ink">About this link</h2>
            <p className="mt-2 text-[12px] leading-[1.6] text-ink-3">
              Evaluated live against the current warehouse snapshot when you opened it. The verdict recomputes at open time and can move as rosters move. This is a read-only view; the construction can't be edited here.
            </p>
          </section>
        </aside>
      </div>
    </SharedFrame>
  );
}
function evidenceLine(table: TranscriptEntry["tables"][number]): string {
  const meta = table.meta ?? {};
  const parts = [
    table.tool ?? "source",
    meta.source ? `source ${meta.source}` : "",
    meta.season ? `season ${meta.season}` : "",
    meta.fetched_at ? `fetched ${humanDate(String(meta.fetched_at))}` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

export function SharedThreadView({
  object,
  transcript,
}: {
  object: SharedThreadObject;
  transcript: TranscriptEntry[];
}) {
  const ordered = [...transcript].reverse();
  return (
    <SharedFrame label="shared analysis thread">
      <div className="mt-6">
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">{object.title}</h1>
        <p className="mt-1 text-[12.5px] text-ink-3">
          {ordered.length} {ordered.length === 1 ? "analysis" : "analyses"} · shared {sharedDate(object.updated_at)}
        </p>
      </div>

      <div className="mt-6 space-y-4">
        {ordered.length === 0 && (
          <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
            <p className="text-[12.5px] leading-[1.6] text-ink-2">
              This thread had no analyses to show at the time it was shared.
            </p>
          </section>
        )}
        {ordered.map((entry, i) => (
          <section key={i} className="rounded-[10px] bg-surface p-4 shadow-hairline">
            <h2 className="text-[13.5px] font-semibold leading-[1.45] text-ink">{entry.question}</h2>
            <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-[1.65] text-ink-2">{entry.answer}</p>
            {entry.tables.length > 0 && (
              <div className="mt-3 border-t border-line pt-2">
                {entry.tables.map((table, j) => (
                  <p key={j} className="font-mono text-[10.5px] leading-[1.6] text-ink-3">{evidenceLine(table)}</p>
                ))}
              </div>
            )}
          </section>
        ))}

        <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
          <h2 className="text-[13px] font-semibold text-ink">About this link</h2>
          <p className="mt-2 text-[12px] leading-[1.6] text-ink-3">
            This is a snapshot of the thread as it existed when the owner shared it; anything added to the conversation afterwards is not visible here. This is a read-only view; the thread can't be continued or edited here.
          </p>
        </section>
      </div>
    </SharedFrame>
  );
}
function evidenceMetaLine(ev: SharedArtifactEvidence): string {
  const meta = ev.meta ?? {};
  const tool = ev.tool ? toolLabelFor(ev.tool, "ok") : "Evidence source";
  const parts = [
    tool === "Ran a tool" ? "Evidence source" : tool,
    typeof meta.season === "string" ? `season ${meta.season}` : "",
    typeof meta.fetched_at === "string" ? `fetched ${humanDate(meta.fetched_at)}` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

export function SharedArtifactView({
  object,
  artifact,
  evidence,
  capturedAt,
  unavailable,
  token,
}: {
  object: SharedArtifactObject;
  artifact: Record<string, unknown> | null;
  evidence: SharedArtifactEvidence[];
  capturedAt: string | null;
  unavailable: boolean;
  token: string;
}) {
  const resolved = artifact ? asResolvedArtifacts([artifact]) : [];
  const resolvedArtifact = resolved.length > 0 ? resolved[0] : null;
  return (
    <SharedFrame label="shared artifact" fork={{ readToken: token, kind: "artifact_ref", payload: {} }}>
      <div className="mt-6">
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">{object.title}</h1>
        <p className="mt-1 text-[12.5px] text-ink-3">
          {capturedAt ? `captured ${sharedDate(capturedAt)}` : `shared ${sharedDate(object.updated_at)}`}
        </p>
      </div>

      <div className="mt-6 space-y-4">
        {unavailable || !artifact || !resolvedArtifact ? (
          <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
            <h2 className="text-[13px] font-semibold text-ink">This artifact can&apos;t be resolved</h2>
            <p className="mt-2 text-[12px] leading-[1.6] text-ink-3">
              The link itself is valid, but the captured artifact payload is unavailable or is not renderable by this version of the workbench. Nothing is substituted or recomputed in its place.
            </p>
          </section>
        ) : (
          <>
            <section className="rounded-[10px] bg-surface shadow-hairline">
              <ArtifactBody artifact={resolvedArtifact} />
            </section>

            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <h2 className="text-[13px] font-semibold text-ink">Provenance</h2>
              <ProvenancePanel provenance={resolvedArtifact.provenance ?? undeclaredProvenance()} />
            </section>

            {evidence.length > 0 && (
              <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
                <h2 className="text-[13px] font-semibold text-ink">Pinned evidence</h2>
                <div className="mt-2 space-y-2">
                  {evidence.map((ev, i) => {
                    const rows = Array.isArray(ev.rows) ? ev.rows : [];
                    const line = ev.missing ? `Evidence source ${i + 1} · no longer resolvable` : evidenceMetaLine(ev);
                    if (ev.missing || rows.length === 0) {
                      return (
                        <p key={i} className="font-mono text-[10.5px] leading-[1.6] text-ink-3">{line}</p>
                      );
                    }
                    return (
                      <details key={i} className="group">
                        <summary className="cursor-pointer font-mono text-[10.5px] leading-[1.6] text-ink-3 underline decoration-line underline-offset-2 hover:text-ink-2">
                          {line} · {rows.length} {rows.length === 1 ? "row" : "rows"}
                        </summary>
                        <div className="mt-2">
                          <RecordsTable rows={rows} title={`Pinned evidence ${i + 1}`} />
                        </div>
                      </details>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}

        <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
          <h2 className="text-[13px] font-semibold text-ink">About this link</h2>
          <p className="mt-2 text-[12px] leading-[1.6] text-ink-3">
            This artifact preserves the payload available when the share link was created. {evidence.length > 0 ? "The pinned evidence above shows the source rows preserved with it." : "No source rows were preserved with it, so the provenance panel is the complete available lineage."} Where the warehouse has been refreshed since, the numbers still reflect this capture-time snapshot; they are not recomputed here. This is a read-only view.
          </p>
        </section>
      </div>
    </SharedFrame>
  );
}

function reportPinSummary(captured: { kind: string; title: string; payload: Record<string, unknown> }): string {
  if (captured.kind === "cap_scenario") {
    const moves = Array.isArray(captured.payload.moves) ? captured.payload.moves.length : 0;
    return `${captured.payload.team ?? ""} cap scenario · ${captured.payload.season ?? ""} · ${moves} move${moves === 1 ? "" : "s"}`;
  }
  if (captured.kind === "trade_scenario") {
    const legs = Array.isArray(captured.payload.legs) ? captured.payload.legs : [];
    return `trade construction · ${legs.map((leg) => (leg as { from?: string }).from ?? "").filter(Boolean).join(" · ")} · ${captured.payload.season ?? ""}`;
  }
  if (captured.kind === "board")
    return "player board";
  if (captured.kind === "artifact_ref")
    return "analysis artifact";
  return captured.kind;
}

function ReportPinSection({ section }: { section: Extract<SharedReportSection, { kind: "pin" }> }) {
  if (section.status === "missing" || (!section.captured && section.status !== "archived")) {
    return (
      <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
        <p className="text-[12.5px] leading-[1.6] text-ink-3">This section referenced material that no longer exists. The rest of the document is unaffected.</p>
      </section>
    );
  }
  if (section.status === "archived") {
    return (
      <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
        <p className="text-[12.5px] leading-[1.6] text-ink-3">This section&apos;s source material was archived by its owner after the report was composed.</p>
      </section>
    );
  }
  const captured = section.captured!;
  const moves = captured.kind === "cap_scenario" && Array.isArray(captured.payload.moves) ? captured.payload.moves as { kind: string }[] : [];
  const legs = captured.kind === "trade_scenario" && Array.isArray(captured.payload.legs) ? captured.payload.legs as SharedTradeLeg[] : [];
  return (
    <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[13px] font-semibold text-ink">{captured.title}</h2>
        <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">{reportPinSummary(captured)}</span>
      </div>
      {section.note && <p className="mt-1.5 text-[12.5px] leading-[1.6] text-ink-2">{section.note}</p>}
      {moves.length > 0 && (
        <ul className="mt-2 space-y-1">
          {moves.map((move, i) => (
            <li key={i} className="text-[12.5px] leading-[1.55] text-ink-2">{describeScenarioMove(move as never)}</li>
          ))}
        </ul>
      )}
      {legs.length > 0 && (
        <ol className="mt-2 space-y-1.5">
          {legs.map((leg, i) => (
            <li key={i} className="text-[12.5px] leading-[1.55]">
              <span className="mr-1.5 font-mono text-[10.5px] text-ink-3">{i + 1}.</span>
              <span className="text-ink-2">
                <span className="font-medium text-ink">{leg.from}</span>
                <span className="text-ink-3"> sends </span>
                {describeLeg(leg)}
                <span className="text-ink-3"> to </span>
                <span className="font-medium text-ink">{leg.to}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-2.5 font-mono text-[10px] leading-[1.5] text-ink-3">Captured {sharedDate(captured.captured_at)}</p>
    </section>
  );
}

export function SharedReportView({
  object,
  token,
}: {
  object: SharedReportObject;
  token: string;
}) {
  const sections = object.payload.sections;
  return (
    <SharedFrame label="shared report" fork={{ readToken: token, kind: "report", payload: object.payload as unknown as Record<string, unknown> }} disclosure={captureDisclosure(object)}>
      <div className="mt-6">
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">{object.title}</h1>
        <p className="mt-1 text-[12.5px] text-ink-3">
          {object.payload.season ? `${object.payload.season} · ` : ""}shared {sharedDate(object.updated_at)}
        </p>
        <div className="mt-2">
          <ReportExportActions object={object} />
        </div>
        {object.payload.intro && (
          <p className="mt-4 max-w-[640px] text-[13.5px] leading-[1.65] text-ink-2">{object.payload.intro}</p>
        )}
      </div>
      <div className="mt-6 space-y-4">
        {sections.map((section, i) => section.kind === "text" ? (
          <section key={i} className="rounded-[10px] bg-surface p-4 shadow-hairline">
            {section.heading && <h2 className="text-[13px] font-semibold text-ink">{section.heading}</h2>}
            <p className="mt-1.5 whitespace-pre-line text-[13px] leading-[1.65] text-ink-2">{section.body}</p>
            {section.authored === "agent" && (
              <p className="mt-2 text-[11px] leading-[1.5] text-ink-3">Drafted by the analyst.</p>
            )}
          </section>
        ) : (
          <ReportPinSection key={i} section={section} />
        ))}
      </div>
    </SharedFrame>
  );
}
