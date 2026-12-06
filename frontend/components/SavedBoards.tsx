"use client";

import { useEffect, useState } from "react";
import { deleteBoard, listBoards, type Board } from "../lib/boards";
import { playerHeadshotUrl } from "../lib/team-colors";
import { Button } from "./ds/Button";

function HeadshotStrip({ board }: { board: Board }) {
  const shown = board.rows.slice(0, 5);
  if (!shown.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
      {shown.map((row) => {
        const shot = playerHeadshotUrl(row.player_id);
        if (!shot) return null;
        return (
          <img
            key={row.player_id}
            src={shot}
            alt=""
            loading="lazy"
            width={26}
            height={19}
            className="h-[19px] w-[26px] rounded-[4px] object-cover object-top"
            onError={(event) => { (event.target as HTMLImageElement).style.display = "none"; }}
          />
        );
      })}
    </span>
  );
}

export function SavedBoards({ onOpen }: { onOpen: (id: string) => void }) {
  const [boards, setBoards] = useState<Board[]>([]);
  useEffect(() => {
    const update = () => setBoards(listBoards());
    update(); window.addEventListener("dime:boards", update); window.addEventListener("storage", update);
    return () => { window.removeEventListener("dime:boards", update); window.removeEventListener("storage", update); };
  }, []);
  if (!boards.length) return null;
  return <section aria-labelledby="saved-boards-heading" className="mt-10 border-t border-line-soft pt-5">
    <div className="mb-1 flex items-baseline justify-between gap-4"><h2 id="saved-boards-heading" className="text-[10px] font-semibold uppercase tracking-[0.07em] text-ink-3">Saved boards</h2><span className="text-meta tabular-nums text-ink-3">{boards.length}</span></div>
    <div className="mt-3 border-t border-line-soft">{boards.map(board => <div key={board.id} className="grid gap-3 border-b border-line-soft px-1 py-2.5 transition-colors duration-150 hover:bg-hover sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <button type="button" className="flex min-w-0 items-center gap-3 text-left" onClick={() => onOpen(board.id)}>
        <HeadshotStrip board={board} />
        <span className="min-w-0">
          <span className="block truncate text-[13.5px] font-medium text-ink">{board.title}</span>
          <span className="mt-0.5 block text-[11.5px] tabular-nums text-ink-3">{board.season} · {board.rows.length} players · {board.columns.length} metrics</span>
        </span>
      </button>
      <div className="flex gap-2"><Button size="sm" variant="quiet" onClick={() => onOpen(board.id)}>Open<span className="sr-only"> {board.title}</span></Button><Button size="sm" variant="quiet" className="text-red hover:bg-red-tint" onClick={() => { if (window.confirm("Delete this board? This cannot be undone.")) deleteBoard(board.id); }}>Delete<span className="sr-only"> {board.title}</span></Button></div>
    </div>)}</div>
  </section>;
}
