"use client";

import { useState } from "react";
import { PushPinIcon, ArrowsClockwiseIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "./ds/Button";
import { Surface } from "./ds/Panel";
import { ArtifactBody } from "./site/harness/ArtifactsView";
import { rerunSql } from "../lib/api";
import { desktopApp } from "../lib/desktop";
import { pinnedCapScenario } from "../lib/board-scenarios";
import { describeScenarioMove } from "../lib/capsheet-fixture";
import { navigateToCap, writeCapHandoff } from "../lib/cap-handoff";
import { exactMoney } from "../lib/money";
import { applyPinRerun, cardRequeries, unpinArtifact, updatePin, type Board, type BoardPin, type PinRequery } from "../lib/boards";

function requeriesFor(artifact: BoardPin["artifact"]): PinRequery[] {
  return cardRequeries(artifact);
}

function PinCard({ pin, local, onChange, onRemove }: { pin: BoardPin; local: boolean; onChange: (pin: BoardPin) => void; onRemove: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const queries = requeriesFor(pin.artifact);
  const kindLabel = pin.artifact.kind.replace(/_/g, " ");
  const cap = pinnedCapScenario(pin);

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const rows = new Map<PinRequery["key"], Record<string, unknown> | undefined>();
      for (const query of queries) {
        const result = await rerunSql(query.sql);
        rows.set(query.key, result.rows[query.row]);
      }
      const refreshed = applyPinRerun(pin.artifact, rows);
      onChange({ ...pin, artifact: refreshed });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Re-run failed. Pinned values unchanged.");
    } finally {
      setBusy(false);
    }
  }

  return <Surface className="min-w-0 overflow-hidden">
    <div className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-32">
        <p className="break-words text-ui font-bold text-ink">{pin.artifact.title}</p>
        <p className="mt-1 break-words text-meta text-ink-3">
          {local && <span className="font-medium text-ink-2">Local only · </span>}
          {kindLabel}, pinned {new Date(pin.pinned_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
          {pin.refreshed_at ? `, refreshed ${new Date(pin.refreshed_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-1">
        {queries.length > 0 && <Button size="sm" variant="quiet" loading={busy} onClick={refresh}><ArrowsClockwiseIcon size={16} />Re-run</Button>}
        <Button size="icon" variant="quiet" aria-label={`Remove pin ${pin.artifact.title}`} title="Remove pin" onClick={onRemove}><XIcon size={16} aria-hidden="true" /></Button>
      </div>
    </div>
    {cap ? <div className="space-y-2 px-4 pb-4 text-ui">
      <p className="tabular-nums text-ink-2">
        {cap.season}{Number.isFinite(cap.pay_after) && ` · Payroll after ${exactMoney(cap.pay_after)}`}
      </p>
      <ol className="list-decimal space-y-1 pl-4 wrap-anywhere">
        {cap.moves.map((move, index) => <li key={index}>{describeScenarioMove(move)}</li>)}
      </ol>
      {cap.includes_illegal_moves && <p className="text-meta text-red">Payroll includes illegal moves.</p>}
      {cap.includes_unvalidated_moves && <p className="text-meta text-orange">Some moves could not be checked for legality.</p>}
      {Object.entries(cap.groups ?? {}).map(([id, group]) => group.verdict === false && (
        <p key={id} className="text-meta text-red">Trade{group.partner && ` with ${group.partner}`} was illegal when imported.</p>
      ))}
      <Button size="sm" variant="secondary" onClick={() => {
        if (writeCapHandoff({ ...cap, source: "board" })) navigateToCap();
        else setError("Could not open this scenario. Check storage access and try again.");
      }}>Open a copy in Cap</Button>
    </div> : <ArtifactBody artifact={pin.artifact} />}
    {error && <p role="alert" className="px-4 pb-3 text-meta text-red">{error}</p>}
  </Surface>;
}

export default function BoardPins({ board, onCommit }: { board: Board; onCommit: (board: Board) => void }) {
  const pins = board.pins ?? [];
  if (!pins.length) return null;
  // boardPayload saves original chat references for the first 20 pins, never refreshed values.
  const local = pins.map((pin, index) => desktopApp && (!pin.ref || !!pin.refreshed_at || index >= 20));
  const allLocal = local.every(Boolean);
  return <section className="mt-8">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h2 className="flex items-center gap-2 text-body font-bold"><PushPinIcon size={16} className="text-ink-3" aria-hidden="true" />Pinned artifacts</h2>
      <span className="text-meta text-ink-3">{pins.length} pinned</span>
      {local.some(Boolean) && <p className="w-full text-meta text-ink-2">
        {allLocal ? "These pinned values" : "Values marked “Local only”"} won’t transfer with the board. {pins.length <= 40
          ? <>To save a snapshot before exporting, choose <strong>Board actions (…) → Compile report</strong>.</>
          : <>For boards with over 40 pins, save a separate copy with <strong>Board actions (…) → Report (.html)</strong>.</>}
      </p>}
    </div>
    <div className="grid items-start gap-4 xl:grid-cols-2">
      {pins.map((pin, index) => <PinCard key={pin.id} pin={pin} local={!allLocal && local[index]}
        onChange={next => onCommit(updatePin(board, pin.id, next.artifact))}
        onRemove={() => onCommit(unpinArtifact(board, pin.id))} />)}
    </div>
    <p className="mt-4 text-meta leading-relaxed text-ink-3">Pinned values keep the provenance they were saved with. Re-run replays the saved source query against the current warehouse; unavailable sources keep their pinned values.</p>
  </section>;
}
