"use client";

import { useEffect, useRef, useState } from "react";
import { BoxArrowUpIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { excerptWidthForViewports, listArchivedThreads, searchThreads, setThreadArchived, type ThreadInfo } from "@/lib/api";
import { projectItems, type Project } from "@/lib/analyst-projects";
import { setNotebookArchived } from "@/lib/notebook-store";
import type { ObjectMetadata } from "@/lib/objects-client";
import { Button } from "../ds/Button";
import { listValidatedObjects } from "../object-listing";
import { cleanPreviewText } from "./library-items";

type Results = { threads: ThreadInfo[] | null; books: ObjectMetadata[] | null };
type Archived = {
  id: string;
  title: string;
  date: string;
  label: string;
} & ({ thread: ThreadInfo } | { book: ObjectMetadata });

function Excerpt({ thread }: { thread: ThreadInfo }) {
  const { excerpt, excerpt_start: start, excerpt_end: end } = thread.match ?? {};
  if (!excerpt) return cleanPreviewText(thread.preview);
  if (typeof start !== "number" || typeof end !== "number" || end <= start) return excerpt;
  return <>{excerpt.slice(0, start)}<mark className="sidebar-hit-mark">{excerpt.slice(start, end)}</mark>{excerpt.slice(end)}</>;
}

export function ArchivedWork({ project, projects, query, onThread, onChanged }: {
  project: Project;
  projects: Project[];
  query: string;
  onThread: (id: string) => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState<Results>();
  const [attempt, retry] = useState(0);
  const [busyId, setBusyId] = useState("");
  const [restored, setRestored] = useState<Set<string>>(new Set());
  const [matches, setMatches] = useState<{ query: string; rows: ThreadInfo[] }>();
  const list = useRef<HTMLDivElement>(null);
  const phrase = query.trim();
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      listArchivedThreads(),
      listValidatedObjects("notebook", "Couldn’t load archived notebooks.", true).catch(() => null),
    ]).then(([threads, books]) => {
      if (!cancelled) setData({ threads, books });
    });
    return () => { cancelled = true; };
  }, [attempt]);
  useEffect(() => {
    if (phrase.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const rows = await searchThreads(phrase, "only", excerptWidthForViewports());
      if (!cancelled && rows) setMatches({ query: phrase, rows });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [phrase, attempt]);

  if (!data) return <p role="status" className="py-12 text-center text-ui text-ink-2">Loading archived work…</p>;
  const inChats = projectItems(project, projects, "thread");
  const inBooks = projectItems(project, projects, "object");
  const find = (value: string) => value.toLowerCase().includes(phrase.toLowerCase());
  const visible: Archived[] = [];
  const results = matches?.query === phrase ? matches.rows : undefined;
  for (const thread of results ?? data.threads ?? []) {
    if (restored.has(thread.id) || !inChats(thread.id) || (!results && !find(thread.title || ""))) continue;
    visible.push({ thread, id: thread.id, title: thread.title || "Untitled conversation", date: thread.archived_at || thread.updated,
      label: "Chat · " + thread.turns + (thread.turns === 1 ? " turn" : " turns") });
  }
  for (const book of data.books ?? []) {
    const label = book.dashboard_cells ? "Notebook and dashboard" : "Notebook";
    if (restored.has(book.object_id) || !book.archived || !inBooks(book.object_id) || (!find(book.title) && !find(label))) continue;
    visible.push({ book, id: book.object_id, title: book.title, date: book.updated_at, label });
  }
  visible.sort((a, b) => b.date.localeCompare(a.date));
  const unavailable = !data.threads || !data.books;
  const restore = async (item: Archived) => {
    setBusyId(item.id);
    try {
      if ("book" in item) await setNotebookArchived(item.id, item.book.revision, false);
      else {
        const result = await setThreadArchived(item.id, false);
        if (!result.ok) throw new Error(result.error || "Couldn’t restore the conversation. Try again.");
        window.dispatchEvent(new window.Event("dime:threads-changed"));
      }
      // An outstanding full-text search may still return the archived copy.
      setRestored(ids => new Set(ids).add(item.id));
      onChanged();
      toast(`Restored “${item.title.slice(0, 60)}”`);
      list.current?.focus({ preventScroll: true });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Couldn’t restore archived work. Try again.");
    } finally {
      setBusyId("");
    }
  };
  return <div ref={list} role="region" aria-label="Archived work" tabIndex={-1}>
    {unavailable && <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 text-ui text-ink-2">
      <span>Couldn’t load archived {!data.threads && !data.books ? "work" : !data.threads ? "chats" : "notebooks"}.</span>
      <Button size="sm" onClick={() => retry(n => n + 1)}>Try again</Button>
    </div>}
    {visible.length ? <ul className="divide-y divide-line-soft border-y border-line-soft">
      {visible.map(item => <li key={item.id} className="flex items-center gap-3 py-3">
        <div className="min-w-0 flex-1 text-ui">
          {"thread" in item ? <button type="button" onClick={() => onThread(item.id)}
            className="block w-full text-left hover:underline">
            <span className="block truncate font-medium">{item.title}</span>
            <span className="block truncate text-meta text-ink-2"><Excerpt thread={item.thread} /></span>
          </button> : <span className="block font-medium [overflow-wrap:anywhere]">{item.title}</span>}
          <p className="mt-1 text-meta text-ink-2">{item.label} · {"thread" in item && item.thread.archived_at ? "Archived" : "Updated"} <time dateTime={item.date}>{new Date(item.date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time></p>
        </div>
        <Button variant="quiet" size="sm" aria-label={`Restore ${item.title}`} disabled={!!busyId} loading={busyId === item.id} onClick={() => restore(item)}>
          <BoxArrowUpIcon size={16} aria-hidden="true" />Restore
        </Button>
      </li>)}
    </ul> : !unavailable && <div role="status" className="py-12 text-center">
      <h2 className="text-body font-medium">{phrase ? "No matching archived work" : "Nothing archived"}</h2>
      <p className="mt-1 text-ui text-ink-2">{phrase ? "Try a different search." : "Archived chats and notebooks will appear here."}</p>
    </div>}
  </div>;
}
