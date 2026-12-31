"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { NotebookIcon, SquaresFourIcon, StarIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { SearchableList } from "@/components/shell/SearchableList";
import { useDraftNotebooks } from "@/components/useNotebookEditor";
import { recentDate } from "@/lib/analyst-projects";
import { setNotebookStarred, type StoredNotebookRef } from "@/lib/notebook-store";
import { ObjectRevisionConflict } from "@/lib/objects-client";

type Props = {
  entries: StoredNotebookRef[];
  dashboard: boolean;
  open: (id: string) => void;
  refresh: () => Promise<void>;
};

export function SavedNotebooks({ entries, dashboard, open, refresh }: Props) {
  const drafts = useDraftNotebooks();
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const keepVisible = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const button = keepVisible.current;
    keepVisible.current = null;
    if (button?.isConnected) button.scrollIntoView({ block: "nearest" });
  }, [entries]);

  const ordered = [...entries].sort((a, b) => Number(drafts.has(b.object_id)) - Number(drafts.has(a.object_id)) ||
    (b.pinned ?? 0) - (a.pinned ?? 0));

  async function toggleStar(book: StoredNotebookRef, button: HTMLButtonElement) {
    if (saving) return;
    const focus = document.activeElement;
    setSaving(book.object_id);
    setError("");
    try {
      await setNotebookStarred(book, !book.pinned);
      if (document.activeElement === focus) keepVisible.current = button;
      await refresh();
    } catch (cause) {
      if (cause instanceof ObjectRevisionConflict) {
        setError("That notebook changed. Check the updated list and try again.");
        await refresh();
      } else setError(cause instanceof Error ? cause.message : "Couldn’t update your stars. Try again.");
    } finally {
      setSaving("");
    }
  }

  function rows(books: StoredNotebookRef[]) {
    if (!books.length) return null;
    return <ul className="divide-y divide-line border-y border-line">
      {books.map(book => {
        const { object_id: id, title, updated_at: updated, dashboard_cells: cells = 0 } = book;
        const Icon = dashboard && cells ? SquaresFourIcon : NotebookIcon;
        const star = book.pinned === 1;
        const action = star ? "Unstar" : "Star";
        const detail = cells ? `${cells} ${cells === 1 ? "tile" : "tiles"}` : book.revision ? `Version ${book.revision}` : "";
        return <li key={id} className="flex min-w-0 items-center gap-2 px-1 transition-colors duration-150 hover:bg-hover motion-reduce:transition-none sm:px-2">
          <button type="button" onClick={() => open(id)} className="flex min-w-0 grow items-center gap-3 py-3 text-left">
            <Icon size={20} className="shrink-0 text-ink-2" aria-hidden="true" />
            <span className="min-w-0 grow">
              <span className="line-clamp-2 text-ui font-medium [overflow-wrap:anywhere] sm:line-clamp-1" title={title}>{title}</span>
              <span className="block text-meta text-ink-2">
                {drafts.has(id) && <span className="font-medium text-orange">Unsaved draft · </span>}{detail}
                <span className="whitespace-nowrap sm:hidden">{detail && " · "}<time dateTime={updated}>{recentDate(updated)}</time></span>
              </span>
            </span>
            <time dateTime={updated} title={new Date(updated).toLocaleString()}
              className="hidden shrink-0 text-meta tabular-nums text-ink-2 sm:block">{recentDate(updated)}</time>
          </button>
          <Button variant="quiet" size="icon" className={star ? "text-accent-ink" : "text-ink-3"}
            aria-label={`${action} ${title}`} title={action} disabled={!!saving && saving !== id} loading={saving === id}
            onClick={event => void toggleStar(book, event.currentTarget)}>
            <StarIcon size={16} weight={star ? "fill" : "regular"} aria-hidden="true" />
          </Button>
        </li>;
      })}
    </ul>;
  }

  return <>
    {error && <p role="alert" className="mb-3 text-ui text-red">{error}</p>}
    <SearchableList items={ordered} label={dashboard ? "Search dashboards" : "Search notebooks"} searchText={item => item.title}>
      {matches => {
        if (!dashboard) return rows(matches);
        const available = matches.filter(item => !item.dashboard_cells);
        return <>
          {rows(matches.filter(item => item.dashboard_cells))}
          {available.length > 0 && <div className="pt-4">
            <h2 className="mb-3 text-ui font-medium">Start from a notebook</h2>
            {rows(available)}
          </div>}
        </>;
      }}
    </SearchableList>
  </>;
}
