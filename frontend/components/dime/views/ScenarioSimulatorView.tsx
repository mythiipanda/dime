"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ds/Button";
import { PageHeader, Panel } from "@/components/ds/Panel";
import { TextField } from "@/components/ds/TextField";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { mintObject, pinShare, shareLink, updateObject, fetchOwnedObject, readTokenFor } from "@/lib/objects-client";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { mintGroupId, pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { formatMoney, type ProjectionSeason } from "@/lib/planner";
import { initialTeamParam } from "@/lib/open-in-view";
import { scenarioUnitCount, simulateScenario, splitNames, thresholdDelta, validScenarioPayload, type ScenarioSimulation, type SimulationStep } from "@/lib/scenario-simulator";

const TEAMS = ["ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW", "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK", "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS"];
const BASE_SEASON = "2026-27";
const EXCEPTIONS = ["cap_room", "ntmle", "tmle", "bae", "room_exception", "minimum", "bird"] as const;

type MoveType = "trade" | "signing" | "extension" | "waive";
type SaveState = "idle" | "saving" | "saved" | "error";
type ShareState = { phase: "idle" } | { phase: "working" } | { phase: "ready"; link: string; copied: boolean } | { phase: "error" };

function describeMove(move: ScenarioMove): string {
  if (move.kind === "extend") return `extend ${move.player ?? "player"} · ${move.years ?? 1}yr from ${formatMoney(move.first_year_amount ?? 0)}`;
  if (move.kind === "signing") return `sign ${move.player ?? "free agent"} · ${formatMoney(move.amount ?? 0)} · ${String(move.exception ?? "cap room").replace(/_/g, " ")}`;
  if (move.kind === "trade_out") return `send ${move.player ?? "player"}`;
  if (move.kind === "trade_in") return `receive ${move.player ?? "player"}`;
  if (move.kind === "waive") return `waive ${move.player ?? "player"}${move.stretch ? " · stretch provision" : ""}`;
  return `${move.kind} ${move.player ?? move.label ?? ""}`.trim();
}

function errorText(error: string | { move: string; error: string }): string {
  return typeof error === "string" ? error : `${error.move}: ${error.error}`;
}

function deltaText(value: number | null): string {
  if (value == null) return "unavailable";
  return value >= 0 ? `${formatMoney(value)} below` : `${formatMoney(Math.abs(value))} over`;
}

function SeasonLedger({ season }: { season: ProjectionSeason }) {
  const lines = season.lines;
  return <div className="rounded-[10px] bg-inset p-3 shadow-hairline">
    <div className="flex items-baseline justify-between gap-2">
      <p className="text-meta font-bold text-ink">{season.season}</p>
      <p className="text-meta text-ink-3">{season.lines_projected ? "projected lines" : "official lines"}</p>
    </div>
    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-meta">
      <dt className="text-ink-3">Payroll</dt><dd className="text-right font-bold text-ink">{formatMoney(season.pay_after)}</dd>
      <dt className="text-ink-3">Cap room</dt><dd className={`text-right font-bold ${(season.cap_room ?? 0) < 0 ? "text-red" : "text-ink"}`}>{season.cap_room == null ? "unavailable" : season.cap_room < 0 ? `${formatMoney(Math.abs(season.cap_room))} over` : formatMoney(season.cap_room)}</dd>
      <dt className="text-ink-3">Luxury tax line</dt><dd className={`text-right font-bold ${thresholdDelta(season.pay_after, lines?.tax) != null && thresholdDelta(season.pay_after, lines?.tax)! < 0 ? "text-red" : "text-ink"}`}>{deltaText(thresholdDelta(season.pay_after, lines?.tax))}</dd>
      <dt className="text-ink-3">First apron</dt><dd className={`text-right font-bold ${thresholdDelta(season.pay_after, lines?.apron1) != null && thresholdDelta(season.pay_after, lines?.apron1)! < 0 ? "text-red" : "text-ink"}`}>{deltaText(thresholdDelta(season.pay_after, lines?.apron1))}</dd>
      <dt className="text-ink-3">Second apron</dt><dd className={`text-right font-bold ${thresholdDelta(season.pay_after, lines?.apron2) != null && thresholdDelta(season.pay_after, lines?.apron2)! < 0 ? "text-red" : "text-ink"}`}>{deltaText(thresholdDelta(season.pay_after, lines?.apron2))}</dd>
      <dt className="text-ink-3">Roster slots</dt><dd className="text-right font-bold text-ink">{season.roster_after}</dd>
    </dl>
    {season.hard_cap && <p className="mt-2 text-meta font-bold text-orange">Hard-capped at the {season.hard_cap.replace(/_/g, " ")}</p>}
    {season.hard_cap_violation && <p className="mt-1 text-meta leading-[1.45] text-red">{season.hard_cap_violation}</p>}
    {season.roster_issues.map(issue => <p key={issue} className="mt-1 text-meta leading-[1.45] text-red">{issue}</p>)}
  </div>;
}

function StepResult({ step }: { step: SimulationStep }) {
  const validationErrors = step.validation?.errors?.map(errorText) ?? [];
  const projectionErrors = step.projection?.errors?.map(error => `${error.move}: ${error.error}`) ?? [];
  const errors = [...validationErrors, ...projectionErrors];
  const illegal = Boolean(step.validation?.includes_illegal_moves || step.validation?.hard_cap_triggers?.some(trigger => trigger.status === "prohibited"));
  return <article className="rounded-[12px] border border-line bg-surface p-3 shadow-hairline">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <p className="text-meta text-ink-3">Move {step.index + 1} · {step.kind}</p>
        <h3 className="mt-0.5 text-body font-bold text-ink">{step.label}</h3>
      </div>
      <span className={`rounded px-2 py-1 text-meta font-bold ${illegal || errors.length ? "bg-red/10 text-red" : "bg-green-tint text-green"}`}>{illegal || errors.length ? "needs attention" : "evaluated"}</span>
    </div>
    {step.notes.map(note => <p key={note} className="mt-2 text-meta leading-[1.45] text-ink-3">{note}</p>)}
    {errors.map(error => <p key={error} role="alert" className="mt-2 rounded-[8px] bg-red/10 px-2 py-1.5 text-meta leading-[1.45] text-red">{error}</p>)}
    {step.validation?.restrictions?.filter(restriction => restriction.status !== "not triggered").map(restriction => <p key={`${restriction.threshold}-${restriction.rule}`} className="mt-2 text-meta leading-[1.45] text-orange">{restriction.threshold}: {restriction.rule}</p>)}
    {step.trade_legality && <div className="mt-3 rounded-[8px] bg-inset p-2">
      <p className="text-meta font-bold text-ink-2">Two-team trade legality</p>
      {step.trade_legality.error && <p className="mt-1 text-meta text-red">{step.trade_legality.error}</p>}
      <div className="mt-1 space-y-1">
        {(step.trade_legality.rows ?? []).map(row => <p key={row.team} className="text-meta text-ink-2">{row.team}: {row.matching_ok ? "salary matching passes" : "salary matching fails"}{row.hard_cap ? ` · hard-capped at ${row.hard_cap}` : ""}{(row.issues ?? []).length ? ` · ${row.issues?.join("; ")}` : ""}</p>)}
      </div>
    </div>}
    {step.projection ? <div className="mt-3 grid gap-2 lg:grid-cols-3">{step.projection.seasons.map(season => <SeasonLedger key={season.season} season={season} />)}</div> : <p className="mt-3 text-meta text-red">Multi-year projection unavailable for this step.</p>}
    {step.projection?.warnings?.map(warning => <p key={warning} className="mt-2 text-meta leading-[1.45] text-orange">{warning}</p>)}
  </article>;
}

export default function ScenarioSimulatorView() {
  const [team, setTeam] = useState(() => initialTeamParam() ?? "BOS");
  const [moves, setMoves] = useState<ScenarioMove[]>([]);
  const [groups, setGroups] = useState<MoveGroupsMap>({});
  const [hydrated, setHydrated] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [simulation, setSimulation] = useState<ScenarioSimulation | null>(null);
  const [simulationState, setSimulationState] = useState<"idle" | "loading" | "error">("idle");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [share, setShare] = useState<ShareState>({ phase: "idle" });
  const [objectId, setObjectId] = useState<string | null>(null);
  const [moveType, setMoveType] = useState<MoveType>("trade");
  const [formError, setFormError] = useState<string | null>(null);
  const [partner, setPartner] = useState(() => team === "DEN" ? "ATL" : "DEN");
  const [outgoing, setOutgoing] = useState("");
  const [incoming, setIncoming] = useState("");
  const [player, setPlayer] = useState("");
  const [amount, setAmount] = useState("");
  const [years, setYears] = useState("1");
  const [exception, setException] = useState<string>("cap_room");
  const [service, setService] = useState("4");
  const [stretch, setStretch] = useState(false);
  const objectRef = useRef<{ objectId: string; readToken: string | null } | null>(null);
  const simulationSeq = useRef(0);
  const unitCount = useMemo(() => scenarioUnitCount(moves), [moves]);

  useEffect(() => {
    let cancelled = false;
    const objectParam = new URL(window.location.href).searchParams.get("object");
    if (!objectParam || !/^obj-[A-Za-z0-9_-]+$/.test(objectParam)) {
      setHydrated(true);
      return;
    }
    void fetchOwnedObject(objectParam).then(object => {
      if (cancelled) return;
      if (!object || object.kind !== "cap_scenario" || !validScenarioPayload(object.payload)) {
        setLoadError("This scenario object is not editable from this browser. Open it from the browser that created or forked it.");
        setHydrated(true);
        return;
      }
      objectRef.current = { objectId: object.object_id, readToken: object.read_token ?? readTokenFor(object.object_id) };
      setObjectId(object.object_id);
      setTeam(object.payload.team);
      setMoves(object.payload.moves);
      setGroups(object.payload.groups ?? {});
      setHydrated(true);
    });
    return () => { cancelled = true; };
  }, []);

  const applyMoves = useCallback((nextMoves: ScenarioMove[], nextGroups?: MoveGroupsMap) => {
    const liveGroups = pruneGroups(nextMoves, nextGroups ?? groups);
    setMoves(nextMoves);
    setGroups(liveGroups);
    setShare({ phase: "idle" });
  }, [groups]);

  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      if (!moves.length) {
        if (objectRef.current) {
          const stale = objectRef.current.objectId;
          objectRef.current = null;
          setObjectId(null);
          void updateObject(stale, { archived: true });
          const url = new URL(window.location.href);
          url.searchParams.delete("object");
          window.history.replaceState(null, "", url);
        }
        setSaveState("idle");
        return;
      }
      setSaveState("saving");
      const payload = { team, season: BASE_SEASON, moves, groups, surface: "scenario_simulator" as const };
      const write = async () => {
        if (objectRef.current) {
          const ok = await updateObject(objectRef.current.objectId, { payload });
          if (!ok) throw new Error("save failed");
          return objectRef.current;
        }
        const created = await mintObject("cap_scenario", `${team} multi-move scenario · ${BASE_SEASON}`, payload);
        return { objectId: created.object_id, readToken: created.read_token };
      };
      void write().then(saved => {
        objectRef.current = saved;
        setObjectId(saved.objectId);
        setSaveState("saved");
        const url = new URL(window.location.href);
        if (url.searchParams.get("object") !== saved.objectId) {
          url.searchParams.set("object", saved.objectId);
          window.history.replaceState(null, "", url);
        }
      }).catch(() => setSaveState("error"));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [hydrated, moves, groups, team]);

  useEffect(() => {
    if (!hydrated) return;
    if (!moves.length) {
      setSimulation(null);
      setSimulationState("idle");
      return;
    }
    const seq = ++simulationSeq.current;
    setSimulationState("loading");
    const timer = window.setTimeout(() => {
      void simulateScenario({ team, season: BASE_SEASON, moves, groups, surface: "scenario_simulator" }).then(result => {
        if (seq !== simulationSeq.current) return;
        setSimulation(result);
        setSimulationState(result ? "idle" : "error");
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [hydrated, team, moves, groups]);

  function changeTeam(nextTeam: string) {
    setTeam(nextTeam);
    setPartner(current => current === nextTeam ? TEAMS.find(code => code !== nextTeam)! : current);
  }

  function addMove() {
    setFormError(null);
    if (unitCount >= 3) {
      setFormError("This beta simulator evaluates at most three sequential transactions. Remove or reorder an existing move first.");
      return;
    }
    if (moveType === "trade") {
      const out = splitNames(outgoing);
      const inn = splitNames(incoming);
      if (!out.length || !inn.length) {
        setFormError("A trade needs at least one outgoing and one incoming player so the existing legality tools can evaluate both sides.");
        return;
      }
      if (partner === team) {
        setFormError("Choose a different partner team.");
        return;
      }
      const group = mintGroupId();
      const tradeMoves: ScenarioMove[] = [
        ...out.map(name => ({ kind: "trade_out" as const, player: name, group })),
        ...inn.map(name => ({ kind: "trade_in" as const, player: name, group })),
      ];
      const nextGroups = { ...groups, [group]: { partner } };
      applyMoves([...moves, ...tradeMoves], nextGroups);
      setOutgoing("");
      setIncoming("");
      return;
    }
    const name = player.trim();
    if (!name) {
      setFormError("Enter the player name exactly as it appears in Dime's warehouse.");
      return;
    }
    if (moveType === "waive") {
      applyMoves([...moves, { kind: "waive", player: name, stretch }]);
      setPlayer("");
      return;
    }
    const dollars = Number(amount) * 1_000_000;
    const contractYears = Number(years);
    if (!Number.isFinite(dollars) || dollars <= 0 || !Number.isInteger(contractYears) || contractYears < 1 || contractYears > 5) {
      setFormError("Enter a positive salary in millions and a whole contract length from one to five years.");
      return;
    }
    if (moveType === "signing") applyMoves([...moves, { kind: "signing", player: name, amount: dollars, years: contractYears, exception: exception as ScenarioMove["exception"], years_of_service: Number(service) }]);
    else applyMoves([...moves, { kind: "extend", player: name, first_year_amount: dollars, years: contractYears, extension_type: "veteran" }]);
    setPlayer("");
    setAmount("");
  }

  function makeShare() {
    const current = objectRef.current;
    if (!current?.objectId || !current.readToken || share.phase === "working") return;
    setShare({ phase: "working" });
    void pinShare(current.objectId).then(ok => {
      if (!ok) throw new Error("pin failed");
      setShare({ phase: "ready", link: shareLink(current.readToken!), copied: false });
    }).catch(() => setShare({ phase: "error" }));
  }

  const canAdd = unitCount < 3;
  return <div className="mx-auto w-full max-w-[1180px] px-4 py-5">
    <PageHeader eyebrow="Front office" title="Multi-move scenario simulator" description="Chain a trade, signing, extension, or waiver and inspect the roster, cap, luxury-tax line, and apron position after every ordered step." actions={<div className="flex items-center gap-2"><span className="text-meta text-ink-3">{saveState === "saving" ? "Saving workspace…" : saveState === "saved" ? "Workspace saved" : saveState === "error" ? "Save failed" : objectId ? "Workspace ready" : "Workspace appears after the first move"}</span><Button variant="accent" size="sm" onClick={makeShare} disabled={!objectId || saveState === "saving" || share.phase === "working"}>{share.phase === "working" ? "Pinning…" : "Share"}</Button></div>} />
    {loadError && <p role="alert" className="mb-3 rounded-[8px] bg-red/10 px-3 py-2 text-meta text-red">{loadError}</p>}
    {share.phase === "ready" && <div className="mb-3"><MintedLink link={share.link} copied={share.copied} onCopy={link => copyToClipboard(link, () => setShare(current => current.phase === "ready" ? { ...current, copied: true } : current))} note="Pinned share links preserve this exact scenario snapshot. Recipients can fork it into their own editable workspace." /></div>}
    {share.phase === "error" && <p role="alert" className="mb-3 rounded-[8px] bg-red/10 px-3 py-2 text-meta text-red">The share pin did not complete. The workspace object is unchanged; try again.</p>}
    <div className="grid gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <Panel title="Build the sequence" description="At most three transactions. Grouped trade legs remain atomic when reordered or removed.">
          <div className="space-y-3">
            <label className="block text-meta font-bold text-ink-2">Team<select className="ds-field mt-1 w-full" value={team} onChange={event => changeTeam(event.target.value)}>{TEAMS.map(code => <option key={code} value={code}>{code}</option>)}</select></label>
            <label className="block text-meta font-bold text-ink-2">Move type<select className="ds-field mt-1 w-full" value={moveType} onChange={event => setMoveType(event.target.value as MoveType)}><option value="trade">Trade</option><option value="signing">Free-agent signing</option><option value="extension">Extension</option><option value="waive">Waive</option></select></label>
            {moveType === "trade" && <div className="space-y-3">
              <label className="block text-meta font-bold text-ink-2">Partner<select className="ds-field mt-1 w-full" value={partner} onChange={event => setPartner(event.target.value)}>{TEAMS.filter(code => code !== team).map(code => <option key={code} value={code}>{code}</option>)}</select></label>
              <label className="block text-meta font-bold text-ink-2">Players {team} sends<TextField className="mt-1 w-full" value={outgoing} onChange={event => setOutgoing(event.target.value)} placeholder="Names separated by commas" /></label>
              <label className="block text-meta font-bold text-ink-2">Players {team} receives<TextField className="mt-1 w-full" value={incoming} onChange={event => setIncoming(event.target.value)} placeholder="Names separated by commas" /></label>
            </div>}
            {moveType !== "trade" && <div className="space-y-3">
              <label className="block text-meta font-bold text-ink-2">Player<TextField className="mt-1 w-full" value={player} onChange={event => setPlayer(event.target.value)} placeholder="Exact player name" /></label>
              {moveType !== "waive" && <div className="grid grid-cols-2 gap-2">
                <label className="block text-meta font-bold text-ink-2">{moveType === "signing" ? "Year-one salary ($M)" : "Extension year-one salary ($M)"}<TextField className="mt-1 w-full" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="30.0" /></label>
                <label className="block text-meta font-bold text-ink-2">Years<select className="ds-field mt-1 w-full" value={years} onChange={event => setYears(event.target.value)}>{[1, 2, 3, 4, 5].map(year => <option key={year} value={year}>{year}</option>)}</select></label>
              </div>}
              {moveType === "signing" && <label className="block text-meta font-bold text-ink-2">Mechanism<select className="ds-field mt-1 w-full" value={exception} onChange={event => setException(event.target.value)}>{EXCEPTIONS.map(value => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}</select></label>}
              {moveType === "signing" && <label className="block text-meta font-bold text-ink-2">Years of service<TextField className="mt-1 w-full" inputMode="numeric" value={service} onChange={event => setService(event.target.value)} /></label>}
              {moveType === "waive" && <label className="flex items-center gap-2 text-meta font-bold text-ink-2"><input type="checkbox" checked={stretch} onChange={event => setStretch(event.target.checked)} />Use stretch provision when eligible</label>}
            </div>}
            {formError && <p role="alert" className="rounded-[8px] bg-red/10 px-2 py-1.5 text-meta leading-[1.45] text-red">{formError}</p>}
            <Button variant="accent" className="w-full disabled:opacity-45" onClick={addMove} disabled={!canAdd}>{canAdd ? `Add move ${unitCount + 1} of 3` : "Sequence full - 3 of 3"}</Button>
          </div>
        </Panel>
        <Panel title="Ordered moves" description={moves.length ? `${unitCount} transaction${unitCount === 1 ? "" : "s"}; evaluation uses this exact order.` : "No moves yet."}>
          {moves.length ? <div className="space-y-2"><ScenarioMoveList moves={moves} groups={groups} labels={{ describe: describeMove }} onChange={next => applyMoves(next)} reorderable numbered /></div> : <p className="text-meta leading-[1.5] text-ink-3">Add a move to create the durable workspace and start live evaluation.</p>}
        </Panel>
      </div>
      <div className="min-w-0 space-y-3">
        {simulationState === "loading" && <p role="status" className="rounded-[8px] bg-surface px-3 py-2 text-meta text-ink-2 shadow-hairline">Recalculating every ordered prefix through the league tools…</p>}
        {simulationState === "error" && <p role="alert" className="rounded-[8px] bg-red/10 px-3 py-2 text-meta text-red">The scenario service did not answer. The workspace is still saved locally on the object service when saving succeeds.</p>}
        {simulation?.ok === false && <p role="alert" className="rounded-[8px] bg-red/10 px-3 py-2 text-meta text-red">{simulation.error ?? "Scenario simulation failed."}</p>}
        {!moves.length && <Panel title="Live evaluation" description="Honest results appear here after each transaction."><p className="text-meta leading-[1.5] text-ink-3">Invalid sequences, hard-cap and apron restrictions, roster overflow, unavailable salary lines, and incomplete trade constructions are shown instead of hidden.</p></Panel>}
        {simulation?.steps.map(step => <StepResult key={`${step.index}-${step.move_indices.join(".")}`} step={step} />)}
        {simulation?.disclosures?.length ? <details className="rounded-[10px] bg-surface px-3 py-2 text-meta text-ink-3 shadow-hairline"><summary className="cursor-pointer font-bold text-ink-2">Evaluation basis and disclosures</summary><ul className="mt-2 list-disc space-y-1 pl-4">{simulation.disclosures.map(disclosure => <li key={disclosure}>{disclosure}</li>)}</ul></details> : null}
      </div>
    </div>
  </div>;
}
