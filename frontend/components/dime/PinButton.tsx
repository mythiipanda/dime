"use client";

import { useState } from "react";
import { CheckIcon, PushPinIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { listBoards, newBoard, pinArtifact, saveBoard, type Board } from "@/lib/boards";
import type { DimeArtifact } from "@/lib/dime-stream";

export default function PinButton({ artifact, shareContext, label }: { artifact: DimeArtifact; shareContext?: { run_id: string; thread: string; index: number }; label?: string }) {
  const [open, setOpen] = useState(false);
  const [boards, setBoards] = useState<Board[]>([]);
  const [title, setTitle] = useState("");
  const [pinned, setPinned] = useState("");
  const [pinnedId, setPinnedId] = useState("");
  const [failed, setFailed] = useState(false);

  function pinTo(board: Board) {
    try {
      saveBoard(pinArtifact(board, artifact, shareContext ? { run_id: shareContext.run_id, thread: shareContext.thread, artifact_index: shareContext.index } : undefined));
      setPinned(board.title);
      setPinnedId(board.id);
      setFailed(false);
      setBoards(listBoards());
    } catch {
      setFailed(true);
    }
  }

  function createBoard() {
    const name = title.trim();
    if (!name) return;
    const board = { ...newBoard(), title: name };
    pinTo(board);
    setTitle("");
  }

  return <Popover open={open} onOpenChange={next => { setOpen(next); if (next) { setBoards(listBoards()); setPinned(""); setFailed(false); } }}>
    <PopoverTrigger asChild>
      <Button size={label ? "sm" : "icon"} variant="quiet" className={label ? "w-full justify-start" : undefined}
        aria-label={label ?? `Pin ${artifact.title} to a board`} title={`Pin ${artifact.title} to a board`}>
        <PushPinIcon size={16} aria-hidden="true" />{label}
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" aria-label="Pin artifact to a board" className="w-72 bg-surface text-ink">
      <PopoverTitle>Pin to board</PopoverTitle>
      <PopoverDescription>The artifact is stored with its provenance on a local board.</PopoverDescription>
      {pinned ? <p role="status" className="mt-3 flex items-center gap-2 text-meta text-ink-2"><CheckIcon size={16} aria-hidden="true" />Pinned to <a className="font-bold text-ink underline decoration-ink-3 underline-offset-2 hover:text-accent-ink" href={`/?tab=boards&board=${encodeURIComponent(pinnedId)}`}>{pinned}</a>.</p> : null}
      {failed ? <p role="alert" className="mt-3 text-meta text-red">This board is full or could not be saved.</p> : null}
      <div className="mt-3 max-h-48 space-y-1 overflow-auto">
        {boards.length ? boards.map(board => <button key={board.id} type="button" onClick={() => pinTo(board)} className="w-full rounded-md px-2 py-2 text-left text-meta hover:bg-inset">
          <span className="block truncate font-bold text-ink">{board.title}</span>
          <span className="block text-meta text-ink-3">{board.season}, {board.pins?.length ?? 0} pinned</span>
        </button>) : <p className="px-2 py-2 text-meta text-ink-3">No boards yet. Name one below to create it.</p>}
      </div>
      <div className="mt-3 flex gap-2 pt-3">
        <TextField aria-label="New board name" placeholder="New board name" value={title} maxLength={160} onChange={event => setTitle(event.target.value)} onKeyDown={event => { if (event.key === "Enter") createBoard(); }} />
        <Button size="sm" onClick={createBoard} disabled={!title.trim()}>Create</Button>
      </div>
    </PopoverContent>
  </Popover>;
}
