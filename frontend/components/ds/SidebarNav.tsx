"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { PanelLeftClose, PanelLeftOpen, Pencil, Search } from "lucide-react";
import { BasketballIcon } from "@/components/ds/BasketballIcon";

export interface SidebarItem { id: string; label: string; icon: ReactNode; href?: string; group?: string; prepare?: () => void }
export interface SidebarRecent { id: string; label: string }

export function SidebarNav({ workspace, items, activeNav, recents, activeThread, mobileOpen, onNavigate, onNewChat, onPick }: {
  workspace: string; items: SidebarItem[]; activeNav: string; recents: SidebarRecent[]; activeThread?: string | null;
  mobileOpen?: boolean;
  onNavigate: (id: string) => void; onNewChat: () => void; onPick: (id: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    if (window.localStorage.getItem("dime-sidebar-collapsed") === "1") setCollapsed(true);
  }, []);
  function toggleCollapsed(next: boolean) {
    setCollapsed(next);
    window.localStorage.setItem("dime-sidebar-collapsed", next ? "1" : "0");
  }
  const [search, setSearch] = useState("");
  return <aside className={`dime-sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-mobile-open" : ""}`} aria-label="Workspace navigation">
    <div className="flex h-9 items-center justify-between px-2">
      <div className="flex items-center gap-2 text-ui font-bold"><BasketballIcon size={17} /><span className="sidebar-copy">{workspace}</span></div>
      <button className="icon-button sidebar-copy" aria-label="Collapse sidebar" onClick={() => toggleCollapsed(true)}><PanelLeftClose width={16} height={16} /></button>
    </div>
    {collapsed && <button className="icon-button mx-auto mb-2" aria-label="Expand sidebar" onClick={() => toggleCollapsed(false)}><PanelLeftOpen width={16} height={16} /></button>}
    <button className="sidebar-row mt-2 mb-3" onClick={onNewChat} title="New chat"><Pencil width={17} height={17} /><span className="sidebar-copy">New chat</span></button>
    <nav style={{ scrollbarWidth: "thin", scrollbarColor: "var(--line-strong) transparent" }} className="mt-1 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1" aria-label="Main navigation">
      <div className="flex flex-col gap-0.5">
        {items.map((item, index) => <Fragment key={item.id}>
          {item.group && item.group !== items[index - 1]?.group && <p className="sidebar-copy mt-5 mb-1 px-2 text-meta text-ink-3">{item.group}</p>}
          {item.href ? <a className="sidebar-row" href={item.href} title={item.label} onPointerEnter={item.prepare} onFocus={item.prepare}>{item.icon}<span className="sidebar-copy">{item.label}</span></a> : <button className="sidebar-row" title={item.label} aria-current={activeNav === item.id ? "page" : undefined} onPointerEnter={item.prepare} onFocus={item.prepare} onClick={() => onNavigate(item.id)}>{item.icon}<span className="sidebar-copy">{item.label}</span></button>}
        </Fragment>)}
      </div>
    </nav>
    <div className="sidebar-copy mt-4 flex max-h-[min(14rem,38vh)] min-h-28 shrink-0 flex-col border-t border-line pt-3">
      <p className="mb-2 px-2 text-meta font-semibold text-ink-3">Chats</p>
      <label className="sidebar-search mb-2 shrink-0">
        <Search width={13} height={13} aria-hidden="true" />
        <input aria-label="Search chats" placeholder="Search chats" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" role="region" aria-label="Recent conversations" tabIndex={0}>
        {recents.filter((r) => r.label.toLowerCase().includes(search.toLowerCase())).map((r) => <button key={r.id} className="sidebar-row" aria-current={activeThread === r.id && activeNav === "chat" ? "page" : undefined} onClick={() => onPick(r.id)}><span className="truncate text-meta">{r.label}</span></button>)}
        {!recents.length && <p className="px-2 py-2 text-meta text-ink-3">No conversations yet.</p>}
        {!!recents.length && !recents.some((r) => r.label.toLowerCase().includes(search.toLowerCase())) && <p className="px-2 py-2 text-meta text-ink-3">No matching chats.</p>}
      </div>
    </div>
  </aside>;
}
