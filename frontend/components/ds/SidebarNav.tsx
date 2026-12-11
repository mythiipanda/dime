"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Pencil, Search, Wrench } from "lucide-react";
import { BasketballIcon } from "@/components/ds/BasketballIcon";
import { Tooltip } from "@/components/motion/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { railDate, railTime, railTitles, truncateAtWordBoundary } from "@/lib/thread-titles";

export interface SidebarItem { id: string; label: string; icon: ReactNode; href?: string; group?: string; prepare?: () => void }
export interface SidebarRecent { id: string; label: string; updated?: string }

const RAIL_FONT = (weight: number) => `${weight} 12px "Inter Variable", "Inter", sans-serif`;
const ROW_HORIZONTAL_PADDING = 20;
const ROW_GAP = 10;
const WIDTH_SAFETY = 4;

function useRailMeasurer() {
  const [measurer, setMeasurer] = useState<((text: string, weight?: number) => number) | null>(null);
  useEffect(() => {
    let cancelled = false;
    const build = () => {
      if (cancelled) return;
      const context = document.createElement("canvas").getContext("2d");
      if (!context) return;
      setMeasurer(() => (text: string, weight = 400) => {
        context.font = RAIL_FONT(weight);
        return context.measureText(text).width;
      });
    };
    if (document.fonts?.ready) void document.fonts.ready.then(build); else build();
    return () => { cancelled = true; };
  }, []);
  return measurer;
}

function useRowWidth() {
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
  }, []);
  return [ref, width] as const;
}

function SidebarDestination({ item, active, collapsed, onNavigate }: { item: SidebarItem; active: boolean; collapsed: boolean; onNavigate: (id: string) => void }) {
  const body = <>{item.icon}<span className="sidebar-copy">{item.label}</span></>;
  const control = item.href
    ? <a className="sidebar-row" href={item.href} aria-label={collapsed ? item.label : undefined} aria-current={active ? "page" : undefined} onPointerEnter={item.prepare} onFocus={item.prepare}>{body}</a>
    : <button type="button" className="sidebar-row" aria-label={collapsed ? item.label : undefined} aria-current={active ? "page" : undefined} onPointerEnter={item.prepare} onFocus={item.prepare} onClick={() => onNavigate(item.id)}>{body}</button>;
  return collapsed ? <Tooltip side="right" align="center" sideOffset={10} content={item.label}>{control}</Tooltip> : control;
}

function SidebarCreateAction({ collapsed, onNewChat }: { collapsed: boolean; onNewChat: () => void }) {
  const control = <button type="button" className="sidebar-row sidebar-create-row" aria-label={collapsed ? "New chat" : undefined} onClick={onNewChat}><Pencil width={17} height={17} /><span className="sidebar-copy">New chat</span></button>;
  return collapsed ? <Tooltip side="right" align="center" sideOffset={10} content="New chat">{control}</Tooltip> : control;
}

function ToolMenuItems({ items, activeNav, onNavigate }: { items: SidebarItem[]; activeNav: string; onNavigate: (id: string) => void }) {
  return <>{items.map(item => <SidebarDestination key={item.id} item={item} active={activeNav === item.id} collapsed={false} onNavigate={onNavigate} />)}</>;
}

export function SidebarNav({ workspace, items, activeNav, recents, activeThread, mobileOpen, defaultCollapsed = false, onNavigate, onNewChat, onPick }: {
  workspace: string; items: SidebarItem[]; activeNav: string; recents: SidebarRecent[]; activeThread?: string | null;
  mobileOpen?: boolean;
  defaultCollapsed?: boolean;
  onNavigate: (id: string) => void; onNewChat: () => void; onPick: (id: string) => void;
}) {
  const [preference, setPreference] = useState<boolean | null>(null);
  useEffect(() => {
    const stored = window.localStorage.getItem("dime-sidebar-collapsed");
    if (stored !== null) setPreference(stored === "1");
  }, []);
  const collapsed = (preference ?? defaultCollapsed) && !mobileOpen;
  function toggleCollapsed(next: boolean) {
    setPreference(next);
    window.localStorage.setItem("dime-sidebar-collapsed", next ? "1" : "0");
  }
  const [search, setSearch] = useState("");
  const measure = useRailMeasurer();
  const [listRef, listWidth] = useRowWidth();
  const filtered = useMemo(() => {
    const needle = search.toLowerCase();
    return recents.filter((r) => r.label.toLowerCase().includes(needle));
  }, [recents, search]);
  const rows = useMemo(() => {
    const titles = railTitles(filtered.map((r) => r.label));
    const stamps = filtered.map((recent) => railDate(recent.updated));
    const uniform = stamps.length > 1 && stamps.every((stamp) => stamp !== null && stamp === stamps[0]);
    const times = uniform ? filtered.map((entry) => railTime(entry.updated)) : [];
    const timesUniform = times.length > 0 && times.every((time) => time !== null && time === times[0]);
    return filtered.map((recent, index) => {
      const title = titles[index];
      let date = stamps[index];
      if (uniform) date = timesUniform ? null : times[index];
      let text = title.text;
      if (measure && listWidth > 0) {
        const active = activeThread === recent.id && activeNav === "chat";
        const weight = active ? 650 : 400;
        const dateWidth = date ? measure(date, 400) + ROW_GAP : 0;
        const available = listWidth - ROW_HORIZONTAL_PADDING - dateWidth - WIDTH_SAFETY;
        text = truncateAtWordBoundary((value) => measure(value, weight), text, available);
      }
      return { recent, text, date };
    });
  }, [filtered, measure, listWidth, activeThread, activeNav]);
  const primaryItems = items.filter(item => !item.group);
  const toolItems = items.filter(item => item.group);
  const activeToolItem = toolItems.find(item => item.id === activeNav);
  const activeTool = activeToolItem != null;
  const [toolsOpen, setToolsOpen] = useState(false);
  useEffect(() => {
    if (activeTool && !collapsed) setToolsOpen(true);
  }, [activeTool, collapsed]);
  return <aside className={`dime-sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-mobile-open" : ""}`} aria-label="Workspace navigation">
    <div className="sidebar-brand-row">
      {collapsed ? <Tooltip side="right" align="center" sideOffset={10} content="Expand sidebar"><button type="button" className="icon-button" aria-label="Expand sidebar" onClick={() => toggleCollapsed(false)}><PanelLeftOpen width={16} height={16} /></button></Tooltip> : <>
        <div className="flex min-w-0 items-center gap-2 text-ui font-bold"><BasketballIcon size={17} /><span className="sidebar-copy">{workspace}</span></div>
        <button type="button" className="icon-button sidebar-copy" aria-label="Collapse sidebar" onClick={() => toggleCollapsed(true)}><PanelLeftClose width={16} height={16} /></button>
      </>}
    </div>
    <SidebarCreateAction collapsed={collapsed} onNewChat={onNewChat} />
    <nav style={{ scrollbarWidth: "thin", scrollbarColor: "var(--line-strong) transparent" }} className="sidebar-nav-scroll" aria-label="Main navigation">
      <div className="flex flex-col gap-1">
        {primaryItems.map(item => <SidebarDestination key={item.id} item={item} active={activeNav === item.id} collapsed={collapsed} onNavigate={onNavigate} />)}
        {!!toolItems.length && (collapsed ? <>
          {activeToolItem && <SidebarDestination item={activeToolItem} active collapsed onNavigate={onNavigate} />}
          <div className="sidebar-group-divider" aria-hidden="true" />
          <Popover open={toolsOpen} onOpenChange={setToolsOpen}>
            <Tooltip side="right" align="center" sideOffset={10} content="Tools"><PopoverTrigger asChild><button type="button" className="sidebar-row sidebar-tools-toggle" aria-label="Tools"><Wrench width={17} height={17} /></button></PopoverTrigger></Tooltip>
            <PopoverContent side="right" align="start" sideOffset={10} className="sidebar-tools-popover" aria-label="Tools">
              <ToolMenuItems items={toolItems} activeNav={activeNav} onNavigate={(id) => { setToolsOpen(false); onNavigate(id); }} />
            </PopoverContent>
          </Popover>
        </> : <div className="sidebar-tools-inline">
          <button type="button" className="sidebar-row sidebar-tools-toggle" aria-expanded={toolsOpen} aria-controls="sidebar-tool-list" data-active={activeTool || undefined} onClick={() => setToolsOpen(open => !open)}><Wrench width={17} height={17} /><span className="sidebar-copy">Tools</span><ChevronDown className="sidebar-tools-caret" width={14} height={14} /></button>
          {toolsOpen && <div id="sidebar-tool-list" className="sidebar-tool-list"><ToolMenuItems items={toolItems} activeNav={activeNav} onNavigate={onNavigate} /></div>}
        </div>)}
      </div>
    </nav>
    {activeNav === "chat" && <div className="sidebar-copy mt-4 flex max-h-[min(14rem,38vh)] min-h-28 shrink-0 flex-col border-t border-line pt-3">
      <p className="mb-2 px-2 text-meta font-semibold text-ink-3">Chats</p>
      <label className="sidebar-search mb-2 shrink-0">
        <Search width={13} height={13} aria-hidden="true" />
        <input aria-label="Search chats" placeholder="Search chats" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" role="region" aria-label="Recent conversations" tabIndex={0}>
        {rows.map(({ recent, text, date }) => <button key={recent.id} type="button" className="sidebar-row" title={recent.label} aria-current={activeThread === recent.id && activeNav === "chat" ? "page" : undefined} onClick={() => onPick(recent.id)}>
          <span className="min-w-0 flex-1 truncate text-meta">{text}</span>
          {date && <span className="shrink-0 text-meta tabular-nums text-ink-3">{date}</span>}
        </button>)}
        {!recents.length && <p className="px-2 py-2 text-meta text-ink-3">No conversations yet.</p>}
        {!!recents.length && !filtered.length && <p className="px-2 py-2 text-meta text-ink-3">No matching chats.</p>}
      </div>
    </div>}
  </aside>;
}
