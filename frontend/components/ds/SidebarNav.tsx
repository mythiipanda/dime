"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import { CaretDownIcon, CommandIcon, KeyboardIcon, ToolboxIcon, SquaresFourIcon, SidebarSimpleIcon, NotePencilIcon, PushPinIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { EASE_OUT } from "@/lib/ease";
import { Button } from "@/components/ds/Button";
import { Button as MotionButton } from "@/components/motion/button/base";
import { Tooltip } from "@/components/motion/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { collisionAwareTitles, railDate, railTime } from "@/lib/thread-titles";
import { excerptWidthForViewports, searchThreads } from "@/lib/api";
import { excerptWindow, fitExcerptToWidth, type ExcerptWindow } from "@/lib/search-excerpt";
import type { SearchJump } from "@/lib/search-jump";

export interface SidebarItem { id: string; label: string; icon: ReactNode; href?: string; group?: string; groupIcon?: ReactNode; shortcut?: boolean }
export interface SidebarRecent { id: string; label: string; updated?: string; excerpt?: string; excerptStart?: number; excerptEnd?: number; jump?: SearchJump }
export interface SidebarUtility { id: string; label: string; icon: ReactNode; onSelect: () => void }

const ROW_LEFT_PADDING = 12;
const WIDTH_SAFETY = 4;
const TITLE_META_GAP = 10;

function useRailMeasurer() {
  const [measurer, setMeasurer] = useState<((text: string, weight?: number) => number) | null>(null);
  useEffect(() => {
    let cancelled = false;
    const build = () => {
      if (cancelled) return;
      const context = document.createElement("canvas").getContext("2d");
      if (!context) return;
      const styles = window.getComputedStyle(document.documentElement);
      const size = styles.getPropertyValue("--type-ui");
      const family = styles.getPropertyValue("--font-ui");
      setMeasurer(() => (text: string, weight = 400) => {
        context.font = `${weight} ${size} ${family}`;
        return context.measureText(text).width;
      });
    };
    if (document.fonts?.ready) void document.fonts.ready.then(build); else build();
    return () => { cancelled = true; };
  }, []);
  return measurer;
}

function useRowWidth(visible: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => setWidth(node.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);
  return [ref, width] as const;
}

function SidebarDestination({ item, active, collapsed, onNavigate }: { item: SidebarItem; active: boolean; collapsed: boolean; onNavigate: (id: string) => void }) {
  const body = <>{item.icon}<span className="sidebar-copy">{item.label}</span></>;
  const control = item.href
    ? <a className="sidebar-row" href={item.href} aria-label={collapsed ? item.label : undefined} aria-current={active ? "page" : undefined}>{body}</a>
    : <MotionButton variant="ghost" className="sidebar-row" aria-label={collapsed ? item.label : undefined} aria-current={active ? "page" : undefined} onClick={() => onNavigate(item.id)}>{body}</MotionButton>;
  return collapsed ? <Tooltip side="right" align="center" sideOffset={10} content={item.label}>{control}</Tooltip> : control;
}

function SidebarDockButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <Tooltip side="right" align="center" sideOffset={10} content={label}><MotionButton size="icon" variant="ghost" className="icon-button" aria-label={label} onClick={onClick}>{children}</MotionButton></Tooltip>;
}

function ToolMenuItems({ items, activeNav, onNavigate }: { items: SidebarItem[]; activeNav: string; onNavigate: (id: string) => void }) {
  return <>{items.map(item => <SidebarDestination key={item.id} item={item} active={activeNav === item.id} collapsed={false} onNavigate={onNavigate} />)}</>;
}

function SidebarMenuSection({ title, items, activeNav, onNavigate }: { title: string; items: SidebarItem[]; activeNav: string; onNavigate: (id: string) => void }) {
  return (
    <div className="sidebar-menu-section">
      <p className="sidebar-menu-heading">{title}</p>
      <ToolMenuItems items={items} activeNav={activeNav} onNavigate={onNavigate} />
    </div>
  );
}


function toolFamilies(items: SidebarItem[]): { title: string; items: SidebarItem[] }[] {
  const groups: { title: string; items: SidebarItem[] }[] = [];
  for (const item of items) {
    const title = item.group ?? "Tools";
    const existing = groups.find((group) => group.title === title);
    if (existing) existing.items.push(item);
    else groups.push({ title, items: [item] });
  }
  return groups;
}

function familyId(title: string) {
  return `sidebar-family-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

function SidebarToolFamily({ family, activeNav, open, onToggle, onNavigate }: { family: { title: string; items: SidebarItem[] }; activeNav: string; open: boolean; onToggle: () => void; onNavigate: (id: string) => void }) {
  const reduce = useReducedMotion();
  const activeItem = family.items.find(item => item.id === activeNav);
  const shortcuts = family.items.filter(item => item.shortcut);
  const more = family.items.filter(item => !item.shortcut);
  const id = familyId(family.title);
  return <div className="sidebar-tool-family">
    <MotionButton variant="ghost" className="sidebar-row sidebar-family-toggle" aria-expanded={open} aria-controls={open ? id : undefined} data-active={activeItem != null || undefined} onClick={onToggle}>
      {family.items[0]?.groupIcon ?? <ToolboxIcon size={20} aria-hidden="true" />}
      <span className="sidebar-family-label flex-1">{family.title}</span>
      <CaretDownIcon className="sidebar-tools-caret" width={14} height={14} />
    </MotionButton>
    <AnimatePresence initial={false}>
      {open && <motion.div key={id} id={id}
        initial={reduce ? false : { height: 0, opacity: 0 }}
        animate={{ height: "auto", opacity: 1 }}
        exit={{ height: 0, opacity: 0, pointerEvents: "none" }}
        transition={{ duration: reduce ? 0 : 0.18, ease: EASE_OUT }}
        className="overflow-hidden"
      >
        <div className="sidebar-tool-list">
          {shortcuts.length > 0 && <div className="sidebar-shortcuts">
            <ToolMenuItems items={shortcuts} activeNav={activeNav} onNavigate={onNavigate} />
          </div>}
          <ToolMenuItems items={more} activeNav={activeNav} onNavigate={onNavigate} />
        </div>
      </motion.div>}
    </AnimatePresence>
    {!open && activeItem && <SidebarDestination item={activeItem} active collapsed={false} onNavigate={onNavigate} />}
  </div>;
}

const RECENTS_CAP = 10;

type MeasuredRecent = { recent: SidebarRecent; text: string; chip: string | null; time: string | null; dayKey: string | null; stamp: string | null; hideMeta: boolean; excerpt?: ExcerptWindow };

function dayKeyOf(iso?: string): string | null {
  if (!iso) return null;
  const stamp = new Date(iso);
  if (Number.isNaN(stamp.getTime())) return null;
  return `${stamp.getFullYear()}-${stamp.getMonth()}-${stamp.getDate()}`;
}

function fullTimestamp(iso?: string): string | null {
  if (!iso) return null;
  const stamp = new Date(iso);
  if (Number.isNaN(stamp.getTime())) return null;
  return stamp.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function dayHeading(iso?: string): string | null {
  if (!iso) return null;
  const stamp = new Date(iso);
  if (Number.isNaN(stamp.getTime())) return null;
  const startOf = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const diffDays = Math.round((startOf(new Date()) - startOf(stamp)) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (stamp.getFullYear() === new Date().getFullYear()) return stamp.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return stamp.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

type ChatDayGroup = { key: string; label: string | null; rows: { row: MeasuredRecent; meta: string | null }[] };

function groupChatsByDay(rows: MeasuredRecent[]): ChatDayGroup[] {
  const groups: ChatDayGroup[] = [];
  for (const row of rows) {
    const key = row.dayKey ?? "undated";
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label: row.dayKey ? dayHeading(row.recent.updated) : null, rows: [] };
      groups.push(group);
    }
    const previous = group.rows[group.rows.length - 1];
    const repeated = previous != null && previous.row.time !== null && previous.row.time === row.time;
    group.rows.push({ row, meta: row.time && !repeated ? row.time : null });
  }
  return groups;
}

function measureRecentRows(list: SidebarRecent[], measure: ((text: string, weight?: number) => number) | null, listWidth: number, activeThread: string | null | undefined, actionsReserve = 60): MeasuredRecent[] {
  const fallbackMeasure = (value: string) => Array.from(value).length * 7.8;
  const measureText = measure ?? fallbackMeasure;
  const copyWidth = listWidth > 0 ? listWidth - ROW_LEFT_PADDING - WIDTH_SAFETY - actionsReserve : 0;
  const weights = list.map(recent => recent.id === activeThread ? 500 : 450);
  const titles = collisionAwareTitles(list.map(recent => recent.label), copyWidth, measure, weights);
  return list.map((recent, index) => {
    const text = titles[index];
    const chip = recent.excerpt ? null : railDate(recent.updated);
    const time = railTime(recent.updated);
    const available = copyWidth - Math.max(measureText(chip ?? ""), measureText(time ?? "")) - TITLE_META_GAP;
    const hideMeta = copyWidth > 0 && measureText(text, weights[index]) > available;
    let excerpt: ExcerptWindow | undefined;
    if (recent.excerpt) {
      const raw = excerptWindow(recent.excerpt, recent.excerptStart ?? -1, recent.excerptEnd ?? -1);
      const available = copyWidth > 0 ? copyWidth : 148;
      excerpt = fitExcerptToWidth(raw.text, raw.matchStart, raw.matchEnd, Math.max(72, available), measureText);
    }
    return { recent, text, chip, time, dayKey: dayKeyOf(recent.updated), stamp: fullTimestamp(recent.updated), hideMeta, excerpt };
  });
}

function useTouchLayout() {
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(hover: none), (max-width: 760px)");
    const update = () => setTouch(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return touch;
}

function excerptIndexes(excerpt: string, start: number | undefined, end: number | undefined, phrase: string): { start?: number; end?: number } {
  const needle = phrase.trim().replace(/\s+/g, " ").toLowerCase();
  if (typeof start === "number" && typeof end === "number" && excerpt.slice(start, end).toLowerCase() === needle) return { start, end };
  const at = excerpt.toLowerCase().indexOf(needle);
  return at >= 0 ? { start: at, end: at + needle.length } : { start, end };
}

function SidebarExcerpt({ excerpt }: { excerpt: ExcerptWindow }) {
  if (excerpt.matchEnd <= excerpt.matchStart) return <>{excerpt.text}</>;
  return <>{excerpt.text.slice(0, excerpt.matchStart)}<mark className="sidebar-hit-mark">{excerpt.text.slice(excerpt.matchStart, excerpt.matchEnd)}</mark>{excerpt.text.slice(excerpt.matchEnd)}</>;
}

type RenameEdit = { id: string; value: string; error: string; saving: boolean };

function SidebarConversationRow({ row, meta, active, streaming, pinned, rename, onPick, onTogglePin, onStartRename, onArchive, onRenameDraft, onCancelRename, onSaveRename }: {
  row: MeasuredRecent; meta: string | null; active: boolean; streaming: boolean; pinned: boolean; rename: RenameEdit | null;
  onPick: (id: string, jump?: SearchJump) => void; onTogglePin?: (id: string) => void;
  onStartRename?: (recent: SidebarRecent) => void; onArchive?: (id: string) => void; onRenameDraft?: (value: string) => void;
  onCancelRename?: () => void; onSaveRename?: () => void;
}) {
  const { recent, text, chip, stamp, excerpt } = row;
  const editing = rename?.id === recent.id;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);
  useEffect(() => {
    if (editing && rename?.saving === false && document.activeElement !== inputRef.current) inputRef.current?.focus();
  }, [editing, rename?.saving, rename?.error]);
  useEffect(() => {
    if (wasEditing.current && !editing) rowRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  const pickRow = () => onPick(recent.id, recent.jump);
  const safeId = recent.id.replace(/[^a-zA-Z0-9_-]/g, "-");
  const errorId = `sidebar-rename-error-${safeId}`;
  const excerptId = `sidebar-excerpt-${safeId}`;
  const stampId = `sidebar-stamp-${safeId}`;
  const stampNode = stamp ? <span id={stampId} className="sr-only">{stamp}</span> : null;
  const threadDescription = stamp ? stampId : undefined;
  const hitDescription = [excerptId, stamp ? stampId : null].filter(Boolean).join(" ");
  return <div className="sidebar-recent-row" data-editing={editing || undefined}>
    {editing && rename ? <div className="sidebar-rename-editor">
      <input ref={inputRef} className="sidebar-rename-input" aria-label={`Rename ${recent.label}`} value={rename.value} maxLength={120} disabled={rename.saving} aria-invalid={rename.error ? true : undefined} aria-describedby={rename.error ? errorId : undefined} onChange={(event) => onRenameDraft?.(event.target.value)} onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onSaveRename?.();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onCancelRename?.();
        }
      }} />
      <div className="sidebar-rename-actions">
        <button type="button" className="sidebar-rename-action" data-variant="save" disabled={rename.saving} onClick={() => onSaveRename?.()}>Save</button>
        <button type="button" className="sidebar-rename-action" disabled={rename.saving} onClick={() => onCancelRename?.()}>Cancel</button>
      </div>
      {rename.error && <p id={errorId} className="sidebar-rename-error">{rename.error}</p>}
    </div> : <>
      {excerpt ? <button ref={rowRef} type="button" className="sidebar-row sidebar-row-hit" title={recent.label} aria-label={recent.label} aria-describedby={hitDescription} aria-current={active ? "page" : undefined} onClick={pickRow}>
        {streaming && <span aria-hidden="true" className="tool-chip-pulse animate-pulse motion-reduce:animate-none sidebar-working-dot" />}
        <span className="sidebar-hit-copy">
          <span className="sidebar-hit-title">
            <span className="min-w-0 flex-1 truncate text-ui">{text}</span>
            {chip && <span className="shrink-0 text-meta tabular-nums text-ink-3">{chip}</span>}
          </span>
          <span id={excerptId} className="sidebar-hit-excerpt"><SidebarExcerpt excerpt={excerpt} /></span>
        </span>
        {stampNode}
      </button> : <button ref={rowRef} type="button" className="sidebar-row sidebar-row-thread" title={recent.label} aria-label={recent.label} aria-describedby={threadDescription} aria-current={active ? "page" : undefined} onClick={pickRow}>
        {streaming && <span aria-hidden="true" className="tool-chip-pulse animate-pulse motion-reduce:animate-none sidebar-working-dot" />}
        <span className="sidebar-thread-copy">
          <span className="sidebar-thread-title">{text}</span>
          {meta && <span className="sidebar-thread-date tabular-nums">{meta}</span>}
        </span>
        {stampNode}
      </button>}
      {onTogglePin && <button type="button" className="sidebar-pin-toggle" aria-label={pinned ? `Unpin conversation` : `Pin conversation`} aria-pressed={pinned} data-pinned={pinned || undefined} onClick={() => onTogglePin(recent.id)}><PushPinIcon size={16} weight={pinned ? "fill" : "regular"} aria-hidden="true" /></button>}
      {(onStartRename || onArchive) && <div className="sidebar-row-menu"><OverflowMenu label={`Actions for ${recent.label}`} align="end" size="icon" contentClassName="z-[70]">
        {onStartRename && <OverflowMenuItem onSelect={() => onStartRename(recent)}>Rename</OverflowMenuItem>}
        {onArchive && <OverflowMenuItem onSelect={() => onArchive(recent.id)}>Archive</OverflowMenuItem>}
      </OverflowMenu></div>}
    </>}
  </div>;
}

type ServerSearch = { query: string; rows: SidebarRecent[] | null; status: "pending" | "success" | "error"; pendingVisible: boolean };

function useSidebarServerSearch(search: string): [ServerSearch | null, Dispatch<SetStateAction<ServerSearch | null>>, () => void] {
  const [serverResult, setServerResult] = useState<ServerSearch | null>(null);
  const [searchEpoch, setSearchEpoch] = useState(0);
  const sequence = useRef(0);
  useEffect(() => {
    const bump = () => setSearchEpoch(value => value + 1);
    window.addEventListener("dime:threads-changed", bump);
    return () => window.removeEventListener("dime:threads-changed", bump);
  }, []);
  useEffect(() => {
    const phrase = search.trim();
    const generation = ++sequence.current;
    if (phrase.length < 2) { setServerResult(null); return; }
    let cancelled = false;
    let slowTimer = 0;
    const timer = window.setTimeout(async () => {
      setServerResult(current => current?.query === phrase ? { ...current, status: "pending", pendingVisible: false } : { query: phrase, rows: null, status: "pending", pendingVisible: false });
      slowTimer = window.setTimeout(() => {
        if (cancelled || generation !== sequence.current) return;
        setServerResult(current => current?.query === phrase && current.status === "pending" ? { ...current, pendingVisible: true } : current);
      }, 250);
      const rows = await searchThreads(phrase, "exclude", excerptWidthForViewports());
      window.clearTimeout(slowTimer);
      if (cancelled || generation !== sequence.current) return;
      setServerResult({
        query: phrase,
        status: rows ? "success" : "error",
        pendingVisible: false,
        rows: rows ? rows.map((row) => {
          const match = row.match;
          const jump = match && (match.role === "human" || match.role === "ai") && match.turn >= 1
            ? { thread: row.id, turn: match.turn, role: match.role, query: phrase, occurrence: match.occurrence ?? 0, offset: match.offset ?? 0 }
            : undefined;
          const indexes = match?.excerpt ? excerptIndexes(match.excerpt, match.excerpt_start, match.excerpt_end, phrase) : {};
          return {
            id: row.id,
            label: row.title || "Untitled conversation",
            updated: row.updated,
            excerpt: match?.excerpt,
            excerptStart: indexes.start,
            excerptEnd: indexes.end,
            jump,
          };
        }) : null,
      });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); window.clearTimeout(slowTimer); };
  }, [search, searchEpoch]);
  const retry = () => {
    const phrase = search.trim();
    if (phrase.length < 2) return;
    setServerResult({ query: phrase, rows: null, status: "pending", pendingVisible: false });
    setSearchEpoch(value => value + 1);
  };
  return [serverResult, setServerResult, retry];
}

function SidebarSearch({ value, onChange, inputRef }: { value: string; onChange: (value: string) => void; inputRef: RefObject<HTMLInputElement | null> }) {
  return <div className="sidebar-search">
    <label htmlFor="sidebar-search"><MagnifyingGlassIcon size={20} aria-hidden="true" /><span className="sr-only">Search chats</span></label>
    <input id="sidebar-search" ref={inputRef} type="text" inputMode="search" aria-label="Search chats" placeholder="Search chats" value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={event => {
        if (event.key !== "Escape" || !value) return;
        event.stopPropagation();
        event.preventDefault();
        onChange("");
      }} />
    {value && <button type="button" aria-label="Clear search" className="sidebar-clear-search" onClick={() => {
      onChange("");
      inputRef.current?.focus();
    }}><XIcon size={16} aria-hidden="true" /></button>}
  </div>;
}

function useResetScrollOnSearch(listRef: { readonly current: HTMLDivElement | null }, search: string) {
  useLayoutEffect(() => {
    if (!search.trim()) return;
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = 0;
    const outer = list.closest(".sidebar-nav-scroll");
    if (outer instanceof HTMLElement) outer.scrollTop = 0;
  }, [search, listRef]);
}

function SidebarConversations({ recents, activeThread, working, pinned, mobileOpen, search, onSearchChange, searchInputRef, onPick, onTogglePin, onRename, onArchive }: {
  recents: SidebarRecent[]; activeThread?: string | null; working: string[]; pinned: string[];
  mobileOpen?: boolean;
  search: string; onSearchChange: Dispatch<SetStateAction<string>>; searchInputRef: RefObject<HTMLInputElement | null>;
  onPick: (id: string, jump?: SearchJump) => void; onTogglePin?: (id: string) => void;
  onRename?: (id: string, title: string) => Promise<void>; onArchive?: (id: string) => void;
}) {
  const [rename, setRename] = useState<RenameEdit | null>(null);
  const setSearch = onSearchChange;
  const [showAll, setShowAll] = useState(false);
  const [serverResult, setServerResult, retryServerSearch] = useSidebarServerSearch(search);
  const searchUrlReady = useRef(false);
  const measure = useRailMeasurer();
  const searching = search.trim().length > 0;
  const [listRef, listWidth] = useRowWidth(recents.length > 0 || searching);
  useResetScrollOnSearch(listRef, search);
  const pinnedListRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const syncFromUrl = () => {
      const value = (new URL(window.location.href).searchParams.get("sq") ?? "").slice(0, 120);
      setSearch(current => current === value ? current : value);
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);
  useEffect(() => {
    if (!searchUrlReady.current) {
      searchUrlReady.current = true;
      return;
    }
    const url = new URL(window.location.href);
    const value = search.trim();
    if ((url.searchParams.get("sq") ?? "") === value) return;
    if (value) url.searchParams.set("sq", value);
    else url.searchParams.delete("sq");
    window.history.replaceState({}, "", url);
  }, [search]);
  const currentPhrase = search.trim();
  const serverCurrent = serverResult && serverResult.query === currentPhrase ? serverResult : null;
  const serverPending = searching && currentPhrase.length >= 2 && (!serverCurrent || serverCurrent.status === "pending");
  const serverError = serverCurrent?.status === "error";
  const serverPendingVisible = serverCurrent?.status === "pending" && serverCurrent.pendingVisible;
  const filtered = useMemo(() => {
    if (!searching) return recents;
    if (serverCurrent?.rows) return serverCurrent.rows;
    const needle = search.trim().toLowerCase();
    return recents.filter((r) => r.label.toLowerCase().includes(needle));
  }, [recents, search, searching, serverCurrent]);
  const pinnedSet = useMemo(() => new Set(pinned), [pinned]);
  const workingSet = useMemo(() => new Set(working), [working]);
  const pinnedList = useMemo(() => searching ? [] : filtered.filter((r) => pinnedSet.has(r.id)), [filtered, pinnedSet, searching]);
  const recentList = useMemo(() => searching ? filtered : filtered.filter((r) => !pinnedSet.has(r.id)), [filtered, pinnedSet, searching]);
  const capped = !searching && !showAll && recentList.length > RECENTS_CAP;
  const capSlice = capped ? recentList.slice(0, RECENTS_CAP) : recentList;
  const activeBeyondCap = capped && activeThread && !capSlice.some((r) => r.id === activeThread) ? recentList.find((r) => r.id === activeThread) : null;
  const visibleRecents = activeBeyondCap ? [...capSlice, activeBeyondCap] : capSlice;
  const touchLayout = useTouchLayout();
  const actionsReserve = touchLayout ? 96 : 60;
  const rowData = measureRecentRows([...pinnedList, ...visibleRecents], measure, listWidth, activeThread, actionsReserve);
  const pinnedRowData = rowData.slice(0, pinnedList.length);
  const recentRowData = rowData.slice(pinnedList.length);
  useLayoutEffect(() => {
    if (searching || !activeThread) return;
    const row = pinnedListRef.current?.querySelector('[aria-current="page"]') ?? listRef.current?.querySelector('[aria-current="page"]');
    if (!(row instanceof HTMLElement)) return;
    if (typeof row.scrollIntoView !== "function") return;
    row.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  }, [activeThread, searching, showAll, mobileOpen, measure, pinnedRowData.length, recentRowData.length, listRef]);
  const startRename = (recent: SidebarRecent) => setRename({ id: recent.id, value: recent.label, error: "", saving: false });
  const saveRename = () => {
    const current = rename;
    if (!current || !onRename || current.saving) return;
    const title = current.value.trim().replace(/\s+/g, " ");
    if (!title) {
      setRename(active => active?.id === current.id ? { ...active, error: "Enter a chat title.", saving: false } : active);
      return;
    }
    const original = recents.find(item => item.id === current.id)?.label;
    if (title === original) {
      setRename(null);
      return;
    }
    setRename(active => active?.id === current.id ? { ...active, error: "", saving: true } : active);
    void onRename(current.id, title).then(() => {
      setServerResult(active => {
        if (!active?.rows) return active;
        const needle = active.query.toLowerCase();
        let changed = false;
        const rows = active.rows.flatMap(row => {
          if (row.id !== current.id) return [row];
          changed = true;
          if (row.excerpt) return [{ ...row, label: title }];
          return title.toLowerCase().includes(needle) ? [{ ...row, label: title }] : [];
        });
        return changed ? { ...active, rows } : active;
      });
      setRename(active => active?.id === current.id ? null : active);
    }).catch(() => {
      setRename(active => active?.id === current.id ? { ...active, error: "The title could not be saved. Try again.", saving: false } : active);
    });
  };
  const renderRow = (row: MeasuredRecent, meta: string | null) => <SidebarConversationRow key={row.recent.id} row={row} meta={row.hideMeta ? null : meta} active={activeThread === row.recent.id} streaming={workingSet.has(row.recent.id)} pinned={pinnedSet.has(row.recent.id)} rename={rename} onPick={onPick} onTogglePin={onTogglePin} onStartRename={onRename ? startRename : undefined} onArchive={onArchive} onRenameDraft={(value) => setRename(active => active?.id === row.recent.id ? { ...active, value, error: "" } : active)} onCancelRename={() => setRename(null)} onSaveRename={saveRename} />;
  const chatGroups = searching ? [] : groupChatsByDay(recentRowData);
  return <>
    {pinnedRowData.length > 0 && <div className="sidebar-recents sidebar-copy">
      <p className="sidebar-recents-heading">Pinned</p>
      <div ref={pinnedListRef} className="sidebar-recents-list" role="region" aria-label="Pinned conversations">
        {pinnedRowData.map((row) => renderRow(row, row.chip))}
      </div>
    </div>}
    {(recentRowData.length > 0 || searching) && <div className="sidebar-recents sidebar-copy">
      <p className="sidebar-recents-heading">{searching ? "Search results" : "Recent chats"}</p>
      <div ref={listRef} className="sidebar-recents-list" role="region" aria-label="Recent conversations" tabIndex={0}>
        {serverPendingVisible && <p role="status" className="sidebar-search-state">Searching messages...</p>}
        {serverError && <div role="alert" className="sidebar-search-state sidebar-search-state-error">
          <span>Couldn't search messages</span>
          <Button variant="quiet" size="xs" className="text-accent-ink" onClick={() => { retryServerSearch(); searchInputRef.current?.focus(); }}>Retry</Button>
        </div>}
        {searching ? recentRowData.map((row) => renderRow(row, row.chip)) : chatGroups.map((group, groupIndex) => <div key={`${group.key}-${groupIndex}`} className="sidebar-day-group" role="group" aria-label={group.label ?? undefined}>
          {group.label && <p className={chatGroups.length > 1 ? "sidebar-day-heading" : "sr-only"}>{group.label}</p>}
          {group.rows.map(({ row, meta }) => renderRow(row, meta))}
        </div>)}
        {capped && <button type="button" className="sidebar-row sidebar-show-all" onClick={() => setShowAll(true)}>Show all</button>}
        {searching && !filtered.length && !serverPending && !serverError && (currentPhrase.length < 2 || serverCurrent?.status === "success") && <p className="px-2 py-2 text-meta text-ink-3">No matching chats.</p>}
      </div>
    </div>}
  </>;
}

export function SidebarNav({ workspace, items, activeNav, recents, activeThread, mobileOpen, defaultCollapsed = false, expandTools = false, utilities = [], pinned = [], working = [], onNavigate, onNewChat, onPick, onTogglePin, onRename, onArchive, onCommand, onCloseMobile }: {
  workspace: string; items: SidebarItem[]; activeNav: string; recents: SidebarRecent[]; activeThread?: string | null;
  pinned?: string[]; working?: string[];
  mobileOpen?: boolean;
  defaultCollapsed?: boolean;
  expandTools?: boolean;
  utilities?: SidebarUtility[];
  onNavigate: (id: string) => void; onNewChat: () => void; onPick: (id: string, jump?: SearchJump) => void;
  onTogglePin?: (id: string) => void;
  onRename?: (id: string, title: string) => Promise<void>;
  onArchive?: (id: string) => void;
  onCommand?: () => void;
  onCloseMobile?: () => void;
}) {
  const reduce = useReducedMotion();
  const [transitioning, setTransitioning] = useState(false);
  const [preference, setPreference] = useState<boolean | null>(null);
  const [chatSearch, setChatSearch] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    const stored = window.localStorage.getItem("dime-sidebar-collapsed");
    if (stored !== null) setPreference(stored === "1");
  }, []);
  const collapsed = (preference ?? defaultCollapsed) && !mobileOpen;
  function toggleCollapsed(next: boolean) {
    setTransitioning(!reduce);
    setPreference(next);
    window.localStorage.setItem("dime-sidebar-collapsed", next ? "1" : "0");
  }
  const primaryItems = useMemo(() => items.filter(item => !item.group), [items]);
  const toolItems = useMemo(() => items.filter(item => item.group), [items]);
  const activeItem = items.find(item => item.id === activeNav);
  const families = toolFamilies(toolItems);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  const [familyOverrides, setFamilyOverrides] = useState<Record<string, boolean>>({});
  const collapseLabel = mobileOpen ? "Close navigation" : collapsed ? "Expand sidebar" : "Collapse sidebar";
  const toggleSidebar = () => {
    if (mobileOpen) onCloseMobile?.();
    else toggleCollapsed(!collapsed);
  };
  return <aside data-transitioning={transitioning || undefined} onTransitionEnd={event => {
    if (event.target === event.currentTarget) setTransitioning(false);
  }} className={`dime-sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-mobile-open" : ""}`} aria-label="Workspace navigation">
    <div className="sidebar-brand-row">
      <div className="sidebar-wordmark">
        <span className="sr-only">{workspace}</span>
      </div>
      <div className="flex">
        {collapsed && <SidebarDockButton label="New chat" onClick={onNewChat}><NotePencilIcon size={16} /></SidebarDockButton>}
        <SidebarDockButton label={collapseLabel} onClick={toggleSidebar}>
          {mobileOpen ? <XIcon size={20} /> : <SidebarSimpleIcon size={20} />}
        </SidebarDockButton>
      </div>
    </div>
    <nav className="sidebar-nav-shell" aria-label="Main navigation">
      {!collapsed && <div className="sidebar-fixed-actions">
        <MotionButton variant="ghost" className="sidebar-row" onClick={onNewChat}>
          <NotePencilIcon size={20} aria-hidden="true" />New chat
        </MotionButton>
        <SidebarSearch value={chatSearch} onChange={setChatSearch} inputRef={searchInputRef} />
      </div>}
      <div className="sidebar-nav-scroll">
        <div className="sidebar-links">
          {collapsed ? <>
            {activeItem && <SidebarDestination item={activeItem} active collapsed onNavigate={onNavigate} />}
            <Popover open={viewsOpen} onOpenChange={setViewsOpen}>
              <Tooltip side="right" align="center" sideOffset={10} content="All views"><PopoverTrigger asChild><MotionButton variant="ghost" className="sidebar-row sidebar-views-toggle" aria-label="All views" aria-expanded={viewsOpen}><SquaresFourIcon width={20} height={20} /></MotionButton></PopoverTrigger></Tooltip>
              <PopoverContent side="right" align="start" sideOffset={10} className="sidebar-tools-popover" aria-label="All views">
                <SidebarMenuSection title="Workspace" items={primaryItems} activeNav={activeNav} onNavigate={(id) => { setViewsOpen(false); onNavigate(id); }} />
                {families.map((family) => <SidebarMenuSection key={family.title} title={family.title} items={family.items} activeNav={activeNav} onNavigate={(id) => { setViewsOpen(false); onNavigate(id); }} />)}
              </PopoverContent>
            </Popover>
          </> : <>
            {!chatSearch.trim() && <>
              <ToolMenuItems items={primaryItems} activeNav={activeNav === "chat" && recents.some(item => item.id === activeThread) ? "" : activeNav} onNavigate={onNavigate} />
              {families.map(family => (
                <SidebarToolFamily key={family.title} family={family} activeNav={activeNav}
                  open={familyOverrides[family.title] ?? expandTools}
                  onToggle={() => setFamilyOverrides(current => ({ ...current, [family.title]: !(current[family.title] ?? expandTools) }))}
                  onNavigate={id => {
                    if (!expandTools) setFamilyOverrides(current => ({ ...current, [family.title]: false }));
                    onNavigate(id);
                  }} />
              ))}
            </>}
            <SidebarConversations recents={recents} activeThread={activeNav === "chat" ? activeThread : null} working={working} pinned={pinned} mobileOpen={mobileOpen} search={chatSearch} onSearchChange={setChatSearch} searchInputRef={searchInputRef} onPick={onPick} onTogglePin={onTogglePin} onRename={onRename} onArchive={onArchive} />
          </>}
        </div>
      </div>
    </nav>
    <div className="sidebar-utility">
      <div className="sidebar-dock">
        {onCommand && (collapsed
          ? <SidebarDockButton label="Open command menu" onClick={onCommand}><CommandIcon size={20} /></SidebarDockButton>
          : <MotionButton variant="ghost" className="sidebar-row sidebar-command" aria-label="Open command menu" aria-keyshortcuts="Control+K Meta+K" onClick={onCommand}>
              <KeyboardIcon size={20} aria-hidden="true" />
              <span className="truncate">Command menu</span>
              <kbd aria-hidden="true" data-keys={mac ? "⌘ K" : "Ctrl K"} />
            </MotionButton>)}
        {utilities.map(utility => <SidebarDockButton key={utility.id} label={utility.label} onClick={utility.onSelect}>{utility.icon}</SidebarDockButton>)}
      </div>
    </div>
  </aside>;
}
