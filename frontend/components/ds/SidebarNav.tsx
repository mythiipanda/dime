"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, LayoutGrid, PanelLeftClose, PanelLeftOpen, Pencil, Search, UserRound } from "lucide-react";
import { BasketballIcon } from "@/components/ds/BasketballIcon";
import { Tooltip } from "@/components/motion/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { railDate, railTime, railTitles, truncateAtWordBoundary } from "@/lib/thread-titles";

export interface SidebarItem { id: string; label: string; icon: ReactNode; href?: string; group?: string; prepare?: () => void }
export interface SidebarRecent { id: string; label: string; updated?: string }
export interface SidebarUtility { id: string; label: string; icon: ReactNode; onSelect: () => void }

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

function useWideViewport() {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia("(min-width: 1440px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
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
  const control = <button type="button" className="sidebar-row sidebar-create-row" aria-label={collapsed ? "New chat" : undefined} onClick={onNewChat}><Pencil width={17} height={17} strokeWidth={1.5} /><span className="sidebar-copy">New chat</span></button>;
  return collapsed ? <Tooltip side="right" align="center" sideOffset={10} content="New chat">{control}</Tooltip> : control;
}

function SidebarCommandAction({ collapsed, onCommand }: { collapsed: boolean; onCommand: () => void }) {
  const control = <button type="button" className="sidebar-row sidebar-command-row" aria-label={collapsed ? "Search" : undefined} onClick={onCommand}><Search width={17} height={17} strokeWidth={1.5} /><span className="sidebar-copy">Search</span></button>;
  return collapsed ? <Tooltip side="right" align="center" sideOffset={10} content="Search">{control}</Tooltip> : control;
}

function SidebarDockButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <Tooltip side="right" align="center" sideOffset={10} content={label}><button type="button" className="icon-button" aria-label={label} onClick={onClick}>{children}</button></Tooltip>;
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
  const activeItem = family.items.find(item => item.id === activeNav);
  const visibleItems = open ? family.items : activeItem ? [activeItem] : [];
  const id = familyId(family.title);
  return <div className="sidebar-tool-family">
    <button type="button" className="sidebar-row sidebar-family-toggle" aria-expanded={open} aria-controls={visibleItems.length > 0 ? id : undefined} data-active={activeItem != null || undefined} onClick={onToggle}>
      <span className="sidebar-family-label">{family.title}</span>
      <ChevronDown className="sidebar-tools-caret" width={14} height={14} />
    </button>
    {visibleItems.length > 0 && <div id={id} className="sidebar-tool-list" data-active-only={!open && activeItem != null ? true : undefined}>
      <ToolMenuItems items={visibleItems} activeNav={activeNav} onNavigate={onNavigate} />
    </div>}
  </div>;
}

export function SidebarNav({ workspace, items, activeNav, recents, activeThread, mobileOpen, defaultCollapsed = false, utilities = [], onNavigate, onNewChat, onPick, onCommand, onCloseMobile }: {
  workspace: string; items: SidebarItem[]; activeNav: string; recents: SidebarRecent[]; activeThread?: string | null;
  mobileOpen?: boolean;
  defaultCollapsed?: boolean;
  utilities?: SidebarUtility[];
  onNavigate: (id: string) => void; onNewChat: () => void; onPick: (id: string) => void;
  onCommand?: () => void;
  onCloseMobile?: () => void;
}) {
  const [preference, setPreference] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const stored = window.localStorage.getItem("dime-sidebar-collapsed");
    if (stored !== null) setPreference(stored === "1");
  }, []);
  const wideViewport = useWideViewport();
  const recentsSurface = activeNav === "chat" || activeNav === "boards" ? activeNav : null;
  const railHasRecents = recentsSurface !== null && recents.length > 0;
  const collapsed = (preference ?? (defaultCollapsed && (!wideViewport || !railHasRecents))) && !mobileOpen;
  function toggleCollapsed(next: boolean) {
    setPreference(next);
    window.localStorage.setItem("dime-sidebar-collapsed", next ? "1" : "0");
  }
  const [search, setSearch] = useState("");
  const measure = useRailMeasurer();
  const [listRef, listWidth] = useRowWidth();
  const searchEnabled = recents.length >= 4;
  const filtered = useMemo(() => {
    if (!searchEnabled) return recents;
    const needle = search.toLowerCase();
    return recents.filter((r) => r.label.toLowerCase().includes(needle));
  }, [recents, search, searchEnabled]);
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
        const active = activeThread === recent.id;
        const weight = active ? 650 : 400;
        const dateWidth = date ? measure(date, 400) + ROW_GAP : 0;
        const available = listWidth - ROW_HORIZONTAL_PADDING - dateWidth - WIDTH_SAFETY;
        text = truncateAtWordBoundary((value) => measure(value, weight), text, available);
      }
      return { recent, text, date };
    });
  }, [filtered, measure, listWidth, activeThread, activeNav]);
  const recentsCopy = recentsSurface === "boards"
    ? { search: "Search boards", noMatch: "No matching boards.", region: "Recent boards", heading: "Recent boards" }
    : { search: "Search chats", noMatch: "No matching chats.", region: "Recent conversations", heading: "Recent chats" };
  const primaryItems = useMemo(() => items.filter(item => !item.group), [items]);
  const toolItems = useMemo(() => items.filter(item => item.group), [items]);
  const activeItem = items.find(item => item.id === activeNav);
  const families = useMemo(() => toolFamilies(toolItems), [toolItems]);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [familyOverrides, setFamilyOverrides] = useState<Record<string, boolean>>({});
  const familyOpen = (family: { title: string; items: SidebarItem[] }) =>
    familyOverrides[family.title] ?? family.items.some(item => item.id === activeNav);
  const collapseLabel = mobileOpen ? "Close navigation" : collapsed ? "Expand sidebar" : "Collapse sidebar";
  const dockUtilities: SidebarUtility[] = [...utilities, {
    id: "collapse",
    label: collapseLabel,
    icon: mobileOpen || !collapsed ? <PanelLeftClose width={15} height={15} strokeWidth={1.5} /> : <PanelLeftOpen width={15} height={15} strokeWidth={1.5} />,
    onSelect: () => { if (mobileOpen) onCloseMobile?.(); else toggleCollapsed(!collapsed); },
  }];
  return <aside className={`dime-sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-mobile-open" : ""}`} aria-label="Workspace navigation">
    <div className="sidebar-brand-row">
      <div className="flex min-w-0 items-center gap-2 text-ui font-bold"><BasketballIcon size={17} /><span className="sidebar-copy">{workspace}</span></div>
    </div>
    <div className="sidebar-primary-actions">
      <SidebarCreateAction collapsed={collapsed} onNewChat={onNewChat} />
      {onCommand && <SidebarCommandAction collapsed={collapsed} onCommand={onCommand} />}
    </div>
    <nav style={{ scrollbarWidth: "thin", scrollbarColor: "var(--line-strong) transparent" }} className="sidebar-nav-scroll" aria-label="Main navigation">
      <div className="flex flex-col gap-1">
        {collapsed ? <>
          {activeItem && <SidebarDestination item={activeItem} active collapsed onNavigate={onNavigate} />}
          <Popover open={viewsOpen} onOpenChange={setViewsOpen}>
            <Tooltip side="right" align="center" sideOffset={10} content="All views"><PopoverTrigger asChild><button type="button" className="sidebar-row sidebar-views-toggle" aria-label="All views" aria-expanded={viewsOpen}><LayoutGrid width={17} height={17} strokeWidth={1.5} /></button></PopoverTrigger></Tooltip>
            <PopoverContent side="right" align="start" sideOffset={10} className="sidebar-tools-popover" aria-label="All views">
              <SidebarMenuSection title="Workspace" items={primaryItems} activeNav={activeNav} onNavigate={(id) => { setViewsOpen(false); onNavigate(id); }} />
              {families.map((family) => <SidebarMenuSection key={family.title} title={family.title} items={family.items} activeNav={activeNav} onNavigate={(id) => { setViewsOpen(false); onNavigate(id); }} />)}
            </PopoverContent>
          </Popover>
        </> : <>
          {primaryItems.map(item => <SidebarDestination key={item.id} item={item} active={activeNav === item.id} collapsed={false} onNavigate={onNavigate} />)}
          {families.map((family) => <SidebarToolFamily key={family.title} family={family} activeNav={activeNav} open={familyOpen(family)} onToggle={() => setFamilyOverrides(current => ({ ...current, [family.title]: !familyOpen(family) }))} onNavigate={onNavigate} />)}
        </>}
      </div>
    </nav>
    {recentsSurface && recents.length > 0 && <div className="sidebar-recents sidebar-copy">
      <p className="sidebar-recents-heading">{recentsCopy.heading}</p>
      {searchEnabled && <label className="sidebar-search">
        <Search width={13} height={13} aria-hidden="true" />
        <input aria-label={recentsCopy.search} placeholder={recentsCopy.search} value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>}
      <div ref={listRef} className="sidebar-recents-list" role="region" aria-label={recentsCopy.region} tabIndex={0}>
        {rows.map(({ recent, text, date }) => <button key={recent.id} type="button" className="sidebar-row" title={recent.label} aria-current={activeThread === recent.id ? "page" : undefined} onClick={() => onPick(recent.id)}>
          <span className="min-w-0 flex-1 truncate text-meta">{text}</span>
          {date && <span className="shrink-0 text-meta tabular-nums text-ink-3">{date}</span>}
        </button>)}
        {searchEnabled && !filtered.length && <p className="px-2 py-2 text-meta text-ink-3">{recentsCopy.noMatch}</p>}
      </div>
    </div>}
    <div className="sidebar-utility">
      <div className="sidebar-dock">
        <span className="sidebar-account-mark" aria-hidden="true"><UserRound width={14} height={14} strokeWidth={1.5} /></span>
        <span className="sidebar-dock-label">Local workspace</span>
        {dockUtilities.map(utility => <SidebarDockButton key={utility.id} label={utility.label} onClick={utility.onSelect}>{utility.icon}</SidebarDockButton>)}
      </div>
    </div>
  </aside>;
}
