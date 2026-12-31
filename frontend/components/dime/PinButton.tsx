"use client";

import { useState, type ReactElement } from "react";
import { CheckIcon, PushPinIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { boardScope, boardsArePersistent, getBoard, listBoards, newBoard, pinArtifact, saveBoard, type Board } from "@/lib/boards";
import { openWorkLocation } from "@/lib/open-work";
import { shellUrl } from "@/lib/shell-navigation";
import type { DimeArtifact } from "@/lib/dime-stream";

export default function PinButton({ artifact, shareContext, label, children }: { artifact: DimeArtifact; shareContext?: { run_id: string; thread: string; index: number }; label?: string; children?: ReactElement }) {
  const [open, setOpen] = useState(false);
  const [boards, setBoards] = useState<Board[]>([]);
  const [title, setTitle] = useState("");
  const [pinned, setPinned] = useState<{ board: Board; url: string; persistent: boolean }>();
  const [failed, setFailed] = useState("");
  const [scope, setScope] = useState("");

  function pinTo(target: Board, create = false) {
    setPinned(undefined);
    const board = create ? target : getBoard(target.id);
    if (!board || scope !== boardScope()) {
      setFailed("This board is no longer available in the project.");
      return;
    }
    try {
      const next = pinArtifact(board, artifact, shareContext ? { run_id: shareContext.run_id, thread: shareContext.thread, artifact_index: shareContext.index } : undefined);
      if (next === board) {
        setFailed(`"${board.title}" is full. Remove a pin or choose a different board.`);
        return;
      }
      saveBoard(next);
      const url = shellUrl(window.location.href, "boards");
      url.searchParams.set("board", board.id);
      setPinned({ board, url: url.pathname + url.search, persistent: boardsArePersistent() });
      setFailed("");
      setTitle("");
      setBoards(listBoards());
    } catch {
      setFailed("Could not save this pin. Try again.");
    }
  }

  function createBoard() {
    const name = title.trim();
    if (!name) return;
    const board = { ...newBoard(), title: name };
    pinTo(board, true);
  }

  return <Popover open={open} onOpenChange={next => { setOpen(next); if (next) { setScope(boardScope()); setBoards(listBoards()); setPinned(undefined); setFailed(""); } }}>
    <PopoverTrigger asChild>
      {children ?? <Button size={label ? "sm" : "icon"} variant="quiet" className={label ? "w-full justify-start" : undefined}
        aria-label={label ?? `Pin ${artifact.title} to a board`} title={`Pin ${artifact.title} to a board`}>
        <PushPinIcon size={16} aria-hidden="true" />{label}
      </Button>}
    </PopoverTrigger>
    <PopoverContent align="end" aria-label="Pin artifact to a board" className="w-80">
      <PopoverTitle>Pin to board</PopoverTitle>
      <PopoverDescription>Choose a player board in this project or create one.</PopoverDescription>
      {pinned && <div role="status" className="text-meta">
        <p className="flex items-center gap-2 text-ink-2"><CheckIcon size={16} className="shrink-0" aria-hidden="true" />
          <span className="shrink-0">Pinned to</span> <a className="inline-flex min-w-0 items-center font-bold text-ink underline decoration-ink-3 underline-offset-2 hover:text-accent-ink any-pointer-coarse:min-h-11" href={pinned.url} title={pinned.board.title} onClick={event => {
            if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            event.preventDefault();
            setOpen(false);
            openWorkLocation("boards", "board", pinned.board.id);
          }}><span className="truncate">{pinned.board.title}</span></a>
        </p>
        {!pinned.persistent && <p className="mt-1 text-orange">Local storage is unavailable. This pin will last only until you reload.</p>}
      </div>}
      {failed && <p role="alert" className="mt-3 wrap-anywhere text-meta text-red">{failed}</p>}
      <div className="max-h-48 space-y-1 overflow-auto">
        {boards.length ? boards.map(board => <button key={board.id} type="button" onClick={() => pinTo(board)} className="min-h-11 w-full rounded-md px-2 py-2 text-left text-meta hover:bg-inset focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-ink">
          <span className="block truncate font-bold text-ink">{board.title}</span>
          <span className="block text-meta text-ink-3">{board.season}, {board.pins?.length ?? 0} pinned</span>
        </button>) : <p className="px-2 py-2 text-meta text-ink-3">No boards yet. Name one below to create it.</p>}
      </div>
      <div className="flex gap-2">
        <TextField aria-label="New board name" placeholder="New board name" className="min-w-0" value={title} maxLength={160} onChange={event => setTitle(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) createBoard(); }} />
        <Button size="sm" onClick={createBoard} disabled={!title.trim()}>Create</Button>
      </div>
    </PopoverContent>
  </Popover>;
}
