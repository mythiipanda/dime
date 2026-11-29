"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { loadRankedBoard, syncRankedBoard, mintRankedBoard, moveEntry, POPULATION_LABELS, type RankedBoardPayload, type RankedBoardEntry } from "@/lib/ranked-board-client";
import { pinShare, shareLink, readTokenFor, fetchOwnedObject } from "@/lib/objects-client";
import { copyToClipboard } from "@/components/dime/MintedLink";
import { Button } from "@/components/ds/Button";
import { ChevronUp, ChevronDown, X, Plus } from "lucide-react";

type LoadState =
  | { phase: "loading" }
  | { phase: "create" }
  | { phase: "ready"; objectId: string; title: string; payload: RankedBoardPayload }
  | { phase: "error"; reason: string };

export function BoardClient() {
  const params = useSearchParams();
  const objectId = params.get("id") ?? "";
  const [state, setState] = useState<LoadState>({ phase: objectId ? "loading" : "create" });
  const [title, setTitle] = useState("");
  const [share, setShare] = useState<{ phase: "idle" } | { phase: "minting" } | { phase: "minted"; link: string; copied: boolean } | { phase: "error" }>({ phase: "idle" });
  const [syncNote, setSyncNote] = useState("");
  const dirty = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (!objectId) return;
    setState({ phase: "loading" });
    loadRankedBoard(objectId).then((loaded) => {
      if (!loaded) {
        setState({ phase: "error", reason: "This board could not be loaded. It may belong to another browser, or the link is incomplete." });
        return;
      }
      setTitle(loaded.title);
      setState({ phase: "ready", objectId, title: loaded.title, payload: loaded.payload });
    });
  }, [objectId]);

  useEffect(() => {
    if (state.phase !== "ready" || !dirty.current) return;
    const handle = setTimeout(() => {
      const current = stateRef.current;
      if (current.phase !== "ready") return;
      void syncRankedBoard(current.objectId, current.payload).then((ok) => {
        setSyncNote(ok ? "" : "sync failed. Your edits are in this browser but did not reach the server");
        if (ok) dirty.current = false;
      });
    }, 600);
    return () => clearTimeout(handle);
  }, [state]);

  function commit(next: RankedBoardPayload) {
    if (state.phase !== "ready") return;
    dirty.current = true;
    setShare((current) => current.phase === "minted" ? { phase: "idle" } : current);
    setState({ ...state, payload: next });
  }

  async function shareBoard() {
    if (state.phase !== "ready" || share.phase === "minting") return;
    setShare({ phase: "minting" });
    const synced = await syncRankedBoard(state.objectId, state.payload);
    if (!synced) { setShare({ phase: "error" }); return; }
    const pinned = await pinShare(state.objectId);
    if (!pinned) { setShare({ phase: "error" }); return; }
    let token = readTokenFor(state.objectId);
    if (!token) {
      const owned = await fetchOwnedObject(state.objectId);
      token = owned?.read_token ?? null;
    }
    if (!token) { setShare({ phase: "error" }); return; }
    setShare({ phase: "minted", link: shareLink(token), copied: false });
  }

  if (state.phase === "loading")
    return <main className="mx-auto max-w-[760px] px-5 py-10 text-[13px] text-ink-3">Loading the board…</main>;
  if (state.phase === "error")
    return (
      <main className="mx-auto max-w-[760px] px-5 py-10">
        <h1 className="text-[17px] font-semibold text-ink">This board can&apos;t be edited here</h1>
        <p className="mt-2 text-[13px] leading-[1.6] text-ink-2">{state.reason}</p>
        <a href="/" className="mt-4 inline-block text-[12.5px] text-ink-3 underline decoration-line underline-offset-2 hover:text-ink">Back to the workbench</a>
      </main>
    );
  if (state.phase === "create")
    return <CreateBoard onCreated={(id, boardTitle, payload) => {
      setTitle(boardTitle);
      setState({ phase: "ready", objectId: id, title: boardTitle, payload });
      window.history.replaceState(null, "", `/board?id=${encodeURIComponent(id)}`);
    }} />;

  const { payload } = state;
  const tierLabels = payload.tiers ?? [];

  function updateEntry(index: number, patch: Partial<RankedBoardEntry>) {
    commit({ ...payload, entries: payload.entries.map((entry, i) => i === index ? { ...entry, ...patch } : entry) });
  }

  return (
    <main className="mx-auto max-w-[760px] px-5 py-8">
      <header className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <a href="/" className="text-[15px] font-semibold tracking-tight text-ink">dime</a>
        <span className="text-[11px] uppercase tracking-[0.08em] text-ink-3">ranked board</span>
      </header>
      <div className="flex items-baseline justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide text-ink-3">{POPULATION_LABELS[payload.population]} · {payload.season}</p>
          <input
            value={title}
            onChange={(event) => { setTitle(event.target.value); dirty.current = true; }}
            className="mt-1 w-full bg-transparent text-[19px] font-semibold text-ink outline-none"
            aria-label="Board title"
          />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {syncNote ? <span className="text-[11.5px] text-red">{syncNote}</span> : null}
          <Button size="sm" variant="secondary" onClick={() => void shareBoard()} disabled={share.phase === "minting"}>
            {share.phase === "minting" ? "Sharing…" : "Share board"}
          </Button>
        </div>
      </div>
      {share.phase === "minted" ? (
        <div className="mt-3 flex items-center gap-2 rounded-[10px] bg-surface px-4 py-3 shadow-hairline">
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2">{share.link}</span>
          <button
            className="shrink-0 text-[12px] text-ink-3 transition-colors hover:text-ink"
            onClick={() => copyToClipboard(share.link, () => setShare((current) => current.phase === "minted" ? { ...current, copied: true } : current))}
          >{share.copied ? "Copied" : "Copy link"}</button>
        </div>
      ) : null}
      {share.phase === "error" ? <p className="mt-3 text-[12px] text-red">The share link could not be created. Try again.</p> : null}

      <ol className="mt-6 space-y-1.5">
        {payload.entries.map((entry, index) => (
          <li key={index} className="flex flex-wrap items-center gap-2.5 rounded-[10px] bg-surface px-3 py-2 shadow-hairline">
            <span className="w-7 shrink-0 text-right text-[13px] font-medium tabular-nums text-ink-3">{index + 1}</span>
            <input
              value={entry.name}
              onChange={(event) => updateEntry(index, { name: event.target.value })}
              className="min-w-0 flex-1 bg-transparent text-[13.5px] font-medium text-ink outline-none"
              aria-label={`Player at rank ${index + 1}`}
            />
            <input
              value={entry.note ?? ""}
              placeholder="note"
              onChange={(event) => updateEntry(index, { note: event.target.value || undefined })}
              className="w-24 shrink-0 bg-transparent text-[12px] text-ink-2 outline-none placeholder:text-ink-3 sm:w-40"
              aria-label={`Note for rank ${index + 1}`}
            />
            <select
              value={entry.tier}
              onChange={(event) => updateEntry(index, { tier: Number(event.target.value) })}
              className="shrink-0 rounded-[6px] bg-transparent px-1 py-0.5 text-[11px] text-ink-3 outline-none transition-colors hover:text-ink"
              aria-label={`Tier for rank ${index + 1}`}
            >
              {Array.from({ length: 12 }, (_, t) => t + 1).map((tier) => (
                <option key={tier} value={tier}>T{tier}{tierLabels[tier - 1]?.label ? ` · ${tierLabels[tier - 1].label}` : ""}</option>
              ))}
            </select>
            <div className="flex shrink-0 flex-col">
              <button aria-label={`Move rank ${index + 1} up`} disabled={index === 0} onClick={() => commit({ ...payload, entries: moveEntry(payload.entries, index, -1) })} className="px-1 py-0.5 text-ink-3 transition-colors hover:text-ink disabled:opacity-30">
                <ChevronUp width={13} height={13} />
              </button>
              <button aria-label={`Move rank ${index + 1} down`} disabled={index === payload.entries.length - 1} onClick={() => commit({ ...payload, entries: moveEntry(payload.entries, index, 1) })} className="px-1 py-0.5 text-ink-3 transition-colors hover:text-ink disabled:opacity-30">
                <ChevronDown width={13} height={13} />
              </button>
            </div>
            <button aria-label={`Remove rank ${index + 1}`} disabled={payload.entries.length <= 1} title={payload.entries.length <= 1 ? "A board needs at least one entry" : undefined} onClick={() => commit({ ...payload, entries: payload.entries.filter((_, i) => i !== index) })} className="shrink-0 p-1 text-ink-3 transition-colors hover:text-ink disabled:opacity-30 disabled:hover:text-ink-3">
              <X width={13} height={13} />
            </button>
          </li>
        ))}
      </ol>
      <AddEntry onAdd={(name) => commit({ ...payload, entries: [...payload.entries, { name, tier: 1 }] })} />

      {tierLabels.length > 0 ? (
        <section className="mt-8">
          <h2 className="text-[11px] uppercase tracking-wide text-ink-3">Tier labels</h2>
          <ol className="mt-2 space-y-1">
            {tierLabels.map((tier, index) => (
              <li key={index} className="flex items-center gap-2 text-[12.5px] text-ink-2">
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
      <Plus width={13} height={13} className="shrink-0 text-ink-3" aria-hidden="true" />
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Add a player to the board"
        className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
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
    <main className="mx-auto max-w-[560px] px-5 py-10">
      <h1 className="text-[19px] font-semibold text-ink">New board</h1>
      <p className="mt-2 text-[13px] leading-[1.6] text-ink-2">A ranked board is yours: order is rank, tiers carry your labels, notes carry the why. It versions itself as you edit and shares as a pinned capture.</p>
      <div className="mt-6 space-y-4">
        <label className="block text-[12.5px] text-ink-2">
          Population
          <select value={population} onChange={(event) => setPopulation(event.target.value as RankedBoardPayload["population"])} className="mt-1 block w-full rounded-[8px] bg-surface px-3 py-2 text-[13px] text-ink shadow-hairline">
            <option value="draft">Draft big board</option>
            <option value="free_agency">Free-agency target list</option>
          </select>
        </label>
        <label className="block text-[12.5px] text-ink-2">
          Season
          <input value={season} onChange={(event) => setSeason(event.target.value)} className="mt-1 block w-full rounded-[8px] bg-surface px-3 py-2 text-[13px] text-ink shadow-hairline outline-none" />
        </label>
        <label className="block text-[12.5px] text-ink-2">
          Title <span className="text-ink-3">(optional)</span>
          <input value={boardTitle} onChange={(event) => setBoardTitle(event.target.value)} placeholder={`${POPULATION_LABELS[population]} ${season}`} className="mt-1 block w-full rounded-[8px] bg-surface px-3 py-2 text-[13px] text-ink shadow-hairline outline-none placeholder:text-ink-3" />
        </label>
        {error ? <p className="text-[12px] text-red">{error}</p> : null}
        <Button onClick={() => void create()} disabled={busy}>{busy ? "Creating…" : "Create the board"}</Button>
      </div>
    </main>
  );
}
