"use client";

import { useEffect, useState } from "react";
import { deleteBoard, listBoards, type Board } from "../lib/boards";
import { Button } from "./ds/Button";

export function SavedBoards({ onOpen }: { onOpen: (id: string) => void }) {
  const [boards, setBoards] = useState<Board[]>([]);
  useEffect(() => {
    const update = () => setBoards(listBoards());
    update(); window.addEventListener("dime:boards", update); window.addEventListener("storage", update);
    return () => { window.removeEventListener("dime:boards", update); window.removeEventListener("storage", update); };
  }, []);
  return <section aria-labelledby="saved-boards-heading" className="mt-10 border-t border-line-soft pt-5">
    <div className="mb-1 flex items-baseline justify-between gap-4"><h2 id="saved-boards-heading" className="text-[10px] font-semibold uppercase tracking-[0.07em] text-ink-3">Saved boards</h2><span className="text-meta tabular-nums text-ink-3">{boards.length}</span></div>
    {boards.length ? <div className="mt-3 border-t border-line-soft">{boards.map(board => <div key={board.id} className="grid gap-3 border-b border-line-soft px-1 py-2.5 transition-colors duration-150 hover:bg-hover sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <button type="button" className="min-w-0 text-left" onClick={() => onOpen(board.id)}>
        <span className="block truncate text-[13.5px] font-medium text-ink">{board.title}</span>
        <span className="mt-0.5 block text-[11.5px] tabular-nums text-ink-3">{board.season} · {board.rows.length} players · {board.columns.length} metrics</span>
      </button>
      <div className="flex gap-2"><Button size="sm" variant="quiet" onClick={() => onOpen(board.id)}>Open<span className="sr-only"> {board.title}</span></Button><Button size="sm" variant="quiet" className="text-red hover:bg-red-tint" onClick={() => { if (window.confirm("Delete this board? This cannot be undone.")) deleteBoard(board.id); }}>Delete<span className="sr-only"> {board.title}</span></Button></div>
    </div>)}</div> : <div className="mt-3 flex items-center gap-3 rounded-[var(--radius-card)] border border-line-soft bg-surface px-4 py-3"><p className="text-meta leading-5 text-ink-3"><span className="font-bold text-ink-2">No saved boards yet.</span> Boards you create appear here — they stay in this browser and sync as you edit.</p></div>}
  </section>;
}
