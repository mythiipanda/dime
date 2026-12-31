"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { rowsCsv } from "@/lib/csv";
import { getClientId } from "@/lib/api";
import { useDraftSave } from "./useDraftSave";
import { downloadText } from "@/lib/download";
import { desktopApp } from "@/lib/desktop";
import { loadRankedBoard, syncRankedBoard, mintRankedBoard, moveEntry, POPULATION_LABELS, type RankedBoardPayload, type RankedBoardEntry } from "@/lib/ranked-board-client";
import { pinShare, shareLink, readTokenFor, fetchOwnedObject } from "@/lib/objects-client";
import { copyToClipboard } from "@/components/dime/MintedLink";
import { Button } from "@/components/ds/Button";
import { CaretUpIcon, CaretDownIcon, XIcon, PlusIcon } from "@phosphor-icons/react";

type LoadState =
  | { phase: "loading" }
  | { phase: "create" }
  | { phase: "ready"; objectId: string; title: string; payload: RankedBoardPayload }
  | { phase: "error"; reason: string };

export function BoardClient() {
  const params = useSearchParams();
  const objectId = params.get("id") ?? "";
  return <BoardEditor key={objectId} objectId={objectId} />;
}

function BoardEditor({ objectId }: { objectId: string }) {
  const [state, setState] = useState<LoadState>({ phase: objectId ? "loading" : "create" });
  const { queue, flush, status, onNavigate } = useDraftSave(state.phase === "ready" ? state.objectId : objectId);
  const [share, setShare] = useState<{ phase: "idle" } | { phase: "minting" } | { phase: "minted"; link: string; copied: boolean } | { phase: "error" }>({ phase: "idle" });
  const shareAttempt = useRef(0);
  const ownerAtLoad = useRef("");

  useEffect(() => {
    let cancelled = false;
    ownerAtLoad.current = getClientId();
    if (objectId) loadRankedBoard(objectId).then((loaded) => {
      if (cancelled) return;
      if (!loaded) {
        setState({ phase: "error", reason: "This board could not be loaded. It may belong to another browser, or the link is incomplete." });
        return;
      }
      setState({ phase: "ready", objectId, ...loaded });
    });
    return () => { cancelled = true; ownerAtLoad.current = ""; shareAttempt.current++; };
  }, [objectId]);

  function commit(payload: RankedBoardPayload, title?: string) {
    if (state.phase !== "ready") return;
    const next = { ...state, payload, title: title ?? state.title };
    const owner = ownerAtLoad.current;
    queue(async () => owner === getClientId() && syncRankedBoard(next.objectId, payload, next.title.trim() || "Untitled board"));
    shareAttempt.current++;
    setShare({ phase: "idle" });
    setState(next);
  }

  async function shareBoard() {
    if (state.phase !== "ready" || share.phase === "minting") return;
    const attempt = ++shareAttempt.current;
    setShare({ phase: "minting" });
    const synced = await flush();
    if (attempt !== shareAttempt.current) return;
    const pinned = synced && await pinShare(state.objectId);
    if (attempt !== shareAttempt.current) return;
    if (!pinned) { setShare({ phase: "error" }); return; }
    let token = readTokenFor(state.objectId);
    if (!token) {
      const owned = await fetchOwnedObject(state.objectId);
      if (attempt !== shareAttempt.current) return;
      token = owned?.read_token ?? null;
    }
    if (!token) { setShare({ phase: "error" }); return; }
    setShare({ phase: "minted", link: shareLink(token), copied: false });
  }

  if (state.phase === "loading")
    return <main className="mx-auto max-w-[760px] px-4 py-12 text-ui text-ink-3">Loading the board…</main>;
  if (state.phase === "error")
    return (
      <main className="mx-auto max-w-[760px] px-4 py-12">
        <h1 className="text-body font-bold text-ink">This board can&apos;t be edited here</h1>
        <p className="mt-2 text-ui leading-[1.6] text-ink-2">{state.reason}</p>
        <a href="/" className="mt-4 inline-block text-ui text-ink-3 underline decoration-line underline-offset-2 hover:text-ink">Back to the workbench</a>
      </main>
    );
  if (state.phase === "create")
    return <CreateBoard onCreated={(id, boardTitle, payload) => {
      if (!ownerAtLoad.current) return;
      if (ownerAtLoad.current !== getClientId()) {
        setState({ phase: "error", reason: "The active owner changed. Reopen the board from the workbench." });
        return;
      }
      setState({ phase: "ready", objectId: id, title: boardTitle, payload });
      window.history.replaceState(null, "", `/board?id=${encodeURIComponent(id)}`);
    }} />;

  const { payload, title } = state;
  const tierLabels = payload.tiers ?? [];

  function exportBoard() {
    const rows = payload.entries.map((entry, index) => [
      index + 1, entry.name, entry.tier, tierLabels[entry.tier - 1]?.label, entry.note,
      POPULATION_LABELS[payload.population], payload.season,
    ]);
    const csv = rowsCsv(["Rank", "Player", "Tier", "Tier name", "Note", "Population", "Season"], rows);
    downloadText((title.trim() || "Ranked board") + ".csv", csv, "text/csv");
  }

  function updateEntry(index: number, patch: Partial<RankedBoardEntry>) {
    commit({ ...payload, entries: payload.entries.map((entry, i) => i === index ? { ...entry, ...patch } : entry) });
  }

  return (
    <main className="mx-auto max-w-[760px] px-4 py-8">
      <header className="mb-6 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <a href="/" onClick={onNavigate} className="text-body font-bold tracking-tight text-ink">dime</a>
        <span className="text-meta tracking-[0.08em] text-ink-3">ranked board</span>
      </header>
      <div className="flex items-baseline justify-between gap-4">
        <div className="min-w-0">
          <p className="text-meta tracking-wide text-ink-3">{POPULATION_LABELS[payload.population]}, {payload.season}</p>
          <input
            value={title}
            onChange={(event) => commit(payload, event.target.value)}
            onBlur={() => {
              const trimmed = title.trim() || "Untitled board";
              if (title !== trimmed) setState({ ...state, title: trimmed });
            }}
            className="mt-1 w-full bg-transparent font-head text-[19px] font-semibold tracking-[-0.015em] text-ink outline-none"
            aria-label="Board title"
          />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {desktopApp ? (
            <Button size="sm" variant="secondary" onClick={exportBoard} disabled={!payload.entries.length}>Export CSV</Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => void shareBoard()} disabled={share.phase === "minting"}>
              {share.phase === "minting" ? "Sharing…" : "Share board"}
            </Button>
          )}
        </div>
      </div>
      {status === "save-failed" && <p role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-meta text-red">
        Couldn’t save your changes. Keep this board open until they save.
        <Button size="sm" variant="secondary" onClick={() => void flush()}>Retry save</Button>
      </p>}
      {share.phase === "minted" ? (
        <div className="mt-3 flex items-center gap-2 rounded-control bg-surface px-4 py-3 shadow-hairline">
          <span className="min-w-0 flex-1 truncate text-ui text-ink-2">{share.link}</span>
          <button
            className="shrink-0 text-meta text-ink-3 transition-colors hover:text-ink"
            onClick={() => copyToClipboard(share.link, () => setShare((current) => current.phase === "minted" ? { ...current, copied: true } : current))}
          >{share.copied ? "Copied" : "Copy link"}</button>
        </div>
      ) : null}
      {share.phase === "error" ? <p className="mt-3 text-meta text-red">The share link could not be created. Try again.</p> : null}

      <ol className="mt-6 space-y-2">
        {payload.entries.map((entry, index) => (
          <li key={index} className="flex flex-wrap items-center gap-3 rounded-control bg-surface px-3 py-2 shadow-hairline">
            <span className="w-7 shrink-0 text-right text-ui font-bold tabular-nums text-ink-3">{index + 1}</span>
            <input
              value={entry.name}
              onChange={(event) => updateEntry(index, { name: event.target.value })}
              className="min-w-[8rem] flex-1 basis-44 bg-transparent text-ui font-bold text-ink outline-none"
              aria-label={`Player at rank ${index + 1}`}
            />
            <input
              value={entry.note ?? ""}
              placeholder="note"
              onChange={(event) => updateEntry(index, { note: event.target.value || undefined })}
              className="w-24 shrink-0 bg-transparent text-meta text-ink-2 outline-none placeholder:text-ink-3 sm:w-40"
              aria-label={`Note for rank ${index + 1}`}
            />
            <select
              value={entry.tier}
              onChange={(event) => updateEntry(index, { tier: Number(event.target.value) })}
              className="shrink-0 rounded-md bg-transparent px-1 py-0 text-meta text-ink-3 outline-none transition-colors hover:text-ink"
              aria-label={`Tier for rank ${index + 1}`}
            >
              {Array.from({ length: 12 }, (_, t) => t + 1).map((tier) => (
                <option key={tier} value={tier}>T{tier}{tierLabels[tier - 1]?.label ? `, ${tierLabels[tier - 1].label}` : ""}</option>
              ))}
            </select>
            <div className="flex shrink-0 flex-col">
              <button aria-label={`Move rank ${index + 1} up`} disabled={index === 0} onClick={() => commit({ ...payload, entries: moveEntry(payload.entries, index, -1) })} className="px-1 py-0 text-ink-3 transition-colors hover:text-ink disabled:opacity-30">
                <CaretUpIcon width={14} height={14} />
              </button>
              <button aria-label={`Move rank ${index + 1} down`} disabled={index === payload.entries.length - 1} onClick={() => commit({ ...payload, entries: moveEntry(payload.entries, index, 1) })} className="px-1 py-0 text-ink-3 transition-colors hover:text-ink disabled:opacity-30">
                <CaretDownIcon width={14} height={14} />
              </button>
            </div>
            <button aria-label={`Remove rank ${index + 1}`} disabled={payload.entries.length <= 1} title={payload.entries.length <= 1 ? "A board needs at least one entry" : undefined} onClick={() => commit({ ...payload, entries: payload.entries.filter((_, i) => i !== index) })} className="shrink-0 p-1 text-ink-3 transition-colors hover:text-ink disabled:opacity-30 disabled:hover:text-ink-3">
              <XIcon width={14} height={14} />
            </button>
          </li>
        ))}
      </ol>
      <AddEntry onAdd={(name) => commit({ ...payload, entries: [...payload.entries, { name, tier: 1 }] })} />

      {tierLabels.length > 0 ? (
        <section className="mt-8">
          <h2 className="text-meta tracking-wide text-ink-3">Tier labels</h2>
          <ol className="mt-2 space-y-1">
            {tierLabels.map((tier, index) => (
              <li key={index} className="flex items-center gap-2 text-ui text-ink-2">
                <span className="w-8 text-ink-3">T{index + 1}</span>
                <input
                  value={tier.label}
                  onChange={(event) => commit({ ...payload, tiers: tierLabels.map((t, i) => i === index ? { label: event.target.value } : t) })}
                  className="bg-transparent text-ink-2 outline-none"
                  aria-label={`Tier ${index + 1} label`}
                />
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </main>
  );
}

function AddEntry({ onAdd }: { onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <form
      className="mt-3 flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) return;
        onAdd(trimmed);
        setName("");
      }}
    >
      <PlusIcon width={14} height={14} className="shrink-0 text-ink-3" aria-hidden="true" />
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Add a player to the board"
        className="min-w-0 flex-1 bg-transparent text-ui text-ink outline-none placeholder:text-ink-3"
        aria-label="Add a player to the board"
      />
    </form>
  );
}

function CreateBoard({ onCreated }: { onCreated: (objectId: string, title: string, payload: RankedBoardPayload) => void }) {
  const [population, setPopulation] = useState<RankedBoardPayload["population"]>("draft");
  const [season, setSeason] = useState("2026");
  const [boardTitle, setBoardTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    if (busy) return;
    setBusy(true);
    const finalTitle = boardTitle.trim() || `${POPULATION_LABELS[population]} ${season}`;
    const payload: RankedBoardPayload = {
      population,
      season: season.trim() || "2026",
      entries: [{ name: "First entry, rename me", tier: 1 }],
      tiers: [{ label: "franchise" }, { label: "starter" }, { label: "rotation" }],
    };
    const minted = await mintRankedBoard(finalTitle, payload);
    if (!minted) {
      setError("The board could not be created. Try again.");
      setBusy(false);
      return;
    }
    onCreated(minted.object_id, finalTitle, payload);
  }

  return (
    <main className="mx-auto max-w-[560px] px-4 py-12">
      <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">New board</h1>
      <div className="mt-6 space-y-4">
        <label className="block text-ui text-ink-2">
          Population
          <select value={population} onChange={(event) => setPopulation(event.target.value as RankedBoardPayload["population"])} className="mt-1 block w-full rounded-control bg-surface px-3 py-2 text-ui text-ink shadow-hairline">
            <option value="draft">Draft big board</option>
            <option value="free_agency">Free-agency target list</option>
          </select>
        </label>
        <label className="block text-ui text-ink-2">
          Season
          <input value={season} onChange={(event) => setSeason(event.target.value)} className="mt-1 block w-full rounded-control bg-surface px-3 py-2 text-ui text-ink shadow-hairline outline-none" />
        </label>
        <label className="block text-ui text-ink-2">
          Title <span className="text-ink-3">(optional)</span>
          <input value={boardTitle} onChange={(event) => setBoardTitle(event.target.value)} placeholder={`${POPULATION_LABELS[population]} ${season}`} className="mt-1 block w-full rounded-control bg-surface px-3 py-2 text-ui text-ink shadow-hairline outline-none placeholder:text-ink-3" />
        </label>
        {error ? <p className="text-meta text-red">{error}</p> : null}
        <Button variant="accent" onClick={() => void create()} disabled={busy}>{busy ? "Creating…" : "Create the board"}</Button>
      </div>
    </main>
  );
}
