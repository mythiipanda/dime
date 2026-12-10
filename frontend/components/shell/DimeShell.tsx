"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Award, BookOpen, ClipboardList, Columns3, Database, Home, Menu, MessageCircle, Moon, NotebookText, Search, Sun, Swords, Target, Landmark, History, ArrowLeftRight, Workflow, Table2, CalendarRange, Scale, ListOrdered } from "lucide-react";
import { SidebarNav } from "../ds/SidebarNav";
import { Skeleton } from "../ds/Skeleton";
import DimeCommandPalette, { type PaletteEntry } from "../site/DimeCommandPalette";
import { ChatView } from "./ChatView";
import { ViewErrorBoundary } from "./ViewErrorBoundary";
import { ThreadShareControl } from "./ThreadShareControl";
import { getThreads, type ThreadInfo } from "../../lib/api";
import { parseShellTab, shellNavigation, shellUrl, tabFromPath, validThread, type ShellTab } from "../../lib/shell-navigation";
import { WORKBENCH_EVENT, type CapScenarioSeed, type TradeConstructionSeed, type WorkbenchSeed } from "../../lib/workbench-navigation";
import { consumeTradeSeed } from "../../lib/fork-landing";
import { replayName } from "../../lib/replay";
import { createWorkflowDraft, saveWorkflowDraft } from "../../lib/workflow-drafts";

export { parseShellTab, shellNavigation } from "../../lib/shell-navigation";
const icons = { today: Home, chat: MessageCircle, workflows: Workflow, boards: Table2, notebooks: NotebookText, briefs: BookOpen, data: Database, trades: ArrowLeftRight, compare: Columns3, draft: ClipboardList, matchups: Swords, scout: Target, cap: Landmark, league: Scale, planner: CalendarRange, scenarios: ListOrdered, history: History, awards: Award };

function RouteLoading() {
  return <div className="workspace-page" role="status" aria-label="Loading view">
    <Skeleton className="h-8 w-56" />
    <div className="mt-8 grid gap-4 md:grid-cols-2">
      <Skeleton className="h-36" />
      <Skeleton className="h-36" />
      <Skeleton className="h-24 md:col-span-2" />
    </div>
  </div>;
}

function ToolRouteLoading() {
  return <div className="mx-auto w-full max-w-[1100px] px-4 py-4" role="status" aria-label="Loading view">
    <Skeleton className="h-6 w-48" />
    <div className="mt-4 grid gap-3 lg:grid-cols-2">
      <Skeleton className="h-28" />
      <Skeleton className="h-28" />
      <Skeleton className="h-48 lg:col-span-2" />
    </div>
  </div>;
}

const HomeView = dynamic(() => import("./WorkspaceViews").then(module => module.HomeView), { loading: RouteLoading });
const LibraryView = dynamic(() => import("./WorkspaceViews").then(module => module.LibraryView), { loading: RouteLoading });
const DataView = dynamic(() => import("./WorkspaceViews").then(module => module.DataView), { loading: RouteLoading });
const WorkflowsPanel = dynamic(() => import("../WorkflowsPanel"), { loading: RouteLoading });
const BoardsPanel = dynamic(() => import("../BoardsPanel").then(module => module.BoardsPanel), { loading: RouteLoading });
const NotebooksPanel = dynamic(() => import("../NotebooksPanel").then(module => module.NotebooksPanel), { loading: RouteLoading });
const TradesView = dynamic(() => import("../dime/views/TradesView"), { loading: ToolRouteLoading });
const CompareView = dynamic(() => import("../dime/views/CompareView"), { loading: ToolRouteLoading });
const DraftView = dynamic(() => import("../dime/views/DraftView"), { loading: ToolRouteLoading });
const MatchupsView = dynamic(() => import("../dime/views/MatchupsView"), { loading: ToolRouteLoading });
const ScoutView = dynamic(() => import("../dime/views/ScoutView"), { loading: ToolRouteLoading });
const CapSheetView = dynamic(() => import("../dime/views/CapSheetView"), { loading: ToolRouteLoading });
const LeagueCapView = dynamic(() => import("../dime/views/LeagueCapView"), { loading: ToolRouteLoading });
const PlannerView = dynamic(() => import("../dime/views/PlannerView"), { loading: ToolRouteLoading });
const ScenarioSimulatorView = dynamic(() => import("../dime/views/ScenarioSimulatorView"), { loading: ToolRouteLoading });
const HistoryView = dynamic(() => import("../dime/views/HistoryView"), { loading: ToolRouteLoading });
const AwardsView = dynamic(() => import("../dime/views/AwardsView"), { loading: ToolRouteLoading });

const viewLoaders: Partial<Record<ShellTab, () => Promise<unknown>>> = {
  today: () => import("./WorkspaceViews"),
  briefs: () => import("./WorkspaceViews"),
  data: () => import("./WorkspaceViews"),
  workflows: () => import("../WorkflowsPanel"),
  boards: () => import("../BoardsPanel"),
  notebooks: () => import("../NotebooksPanel"),
  trades: () => import("../dime/views/TradesView"),
  compare: () => import("../dime/views/CompareView"),
  draft: () => import("../dime/views/DraftView"),
  matchups: () => import("../dime/views/MatchupsView"),
  scout: () => import("../dime/views/ScoutView"),
  cap: () => import("../dime/views/CapSheetView"),
  league: () => import("../dime/views/LeagueCapView"),
  planner: () => import("../dime/views/PlannerView"),
  scenarios: () => import("../dime/views/ScenarioSimulatorView"),
  history: () => import("../dime/views/HistoryView"),
  awards: () => import("../dime/views/AwardsView"),
};

function prefetchView(tab: ShellTab) {
  void viewLoaders[tab]?.().catch(() => undefined);
}

const navigation = shellNavigation.map(item => { const Icon = icons[item.id]; return { ...item, icon: <Icon size={17} strokeWidth={1.5} />, prepare: () => prefetchView(item.id) }; });

export function DimeShell() {
  const [tab, setTab] = useState<ShellTab>("chat");
  const [thread, setThread] = useState("");
  const [boardId, setBoardId] = useState<string | null>(null);
  const [notebookId, setNotebookId] = useState<string | null>(null);
  const [threads, setThreads] = useState<ThreadInfo[]>([]);
  const [replay, setReplay] = useState<string | null>(null);
  const [palette, setPalette] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const navigateRef = useRef<(nextTab: ShellTab) => void>(() => {});
  const openNotebookRef = useRef<(id: string | null) => void>(() => {});
  const mainRef = useRef<HTMLElement | null>(null);
  const [locationKey, setLocationKey] = useState("");
  const [dark, setDark] = useState(true);
  const [workflowRequest, setWorkflowRequest] = useState<{ thread: string; text: string } | null>(null);
  const [tradeSeed, setTradeSeed] = useState<TradeConstructionSeed | null>(null);
  const [capSeed, setCapSeed] = useState<CapScenarioSeed | null>(null);
  const workflowStarting = useRef(false);
  const freshThreads = useRef(new Set<string>());
  useEffect(() => {
    const read = () => {
      const url = new URL(window.location.href);
      const pathTab = tabFromPath(url.pathname);
      const nextTab = pathTab ?? parseShellTab(url.searchParams.get("tab"));
      const candidate = url.searchParams.get("thread");
      const hasThread = validThread(candidate);
      const selected = hasThread ? candidate : crypto.randomUUID();
      if (!hasThread) freshThreads.current.add(selected);
      setTab(nextTab); setThread(selected); setReplay(replayName(url.search));
      setBoardId(nextTab === "boards" && validThread(url.searchParams.get("board")) ? url.searchParams.get("board") : null);
      setNotebookId(nextTab === "notebooks" && validThread(url.searchParams.get("nb")) ? url.searchParams.get("nb") : null);
      setLocationKey(url.search);
      if (pathTab) {
        url.searchParams.delete("tab");
      } else {
        url.pathname = "/";
        url.searchParams.set("tab", nextTab);
      }
      url.searchParams.set("thread", selected);
      window.history.replaceState({}, "", url);
    };
    read(); setDark(document.documentElement.classList.contains("dark"));
    window.addEventListener("popstate", read);
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette(current => !current);
        return;
      }
      if (event.key === "Escape") {
        setMobileNav(false);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.altKey && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
        event.preventDefault();
        const current = shellNavigation.findIndex(item => item.id === parseShellTab(new URL(window.location.href).searchParams.get("tab")));
        const step = event.key === "ArrowRight" ? 1 : -1;
        const next = shellNavigation[(current + step + shellNavigation.length) % shellNavigation.length];
        navigateRef.current(next.id);
        requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }));
      }
    };
    window.addEventListener("keydown", key);
    const external = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: string; nb?: string }>).detail;
      if (detail?.nb) { openNotebookRef.current(detail.nb); return; }
      if (detail?.tab) navigateRef.current(parseShellTab(detail.tab));
    };
    const workbench = (event: Event) => {
      const detail = (event as CustomEvent<WorkbenchSeed>).detail;
      if (detail?.kind === "trade" && detail.construction?.legs?.length) {
        setTradeSeed(detail.construction);
        navigateRef.current("trades");
      }
      if (detail?.kind === "cap_scenario" && detail.construction?.team) {
        setCapSeed(detail.construction);
        navigateRef.current("cap");
      }
    };
    const seeded = consumeTradeSeed();
    if (seeded) {
      setTradeSeed(seeded as never);
      navigateRef.current("trades");
    }
    window.addEventListener("dime:navigate", external);
    window.addEventListener(WORKBENCH_EVENT, workbench);
    return () => { window.removeEventListener("popstate", read); window.removeEventListener("keydown", key); window.removeEventListener("dime:navigate", external); window.removeEventListener(WORKBENCH_EVENT, workbench); };
  }, []);
  const reload = useCallback(() => { void getThreads().then(items => setThreads(items.sort((a, b) => b.updated.localeCompare(a.updated)))); }, []);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    let cancelled = false;
    let index = 0;
    const pump = () => {
      if (cancelled || index >= shellNavigation.length) return;
      prefetchView(shellNavigation[index].id);
      index += 1;
      if (index < shellNavigation.length) {
        if ("requestIdleCallback" in window) window.requestIdleCallback(pump, { timeout: 1400 });
        else globalThis.setTimeout(pump, 180);
      }
    };
    if ("requestIdleCallback" in window) window.requestIdleCallback(pump, { timeout: 1400 });
    else globalThis.setTimeout(pump, 500);
    return () => { cancelled = true; };
  }, []);
  navigateRef.current = (nextTab: ShellTab) => navigate(nextTab);
  const navigate = (nextTab: ShellTab, nextThread = thread) => {
    setTab(nextTab); setThread(nextThread); setReplay(null);
    if (nextTab !== "boards") setBoardId(null);
    if (nextTab !== "notebooks") setNotebookId(null);
    window.history.pushState({}, "", shellUrl(window.location.href, nextTab, nextThread));
  };
  const newChat = () => {
    const id = crypto.randomUUID();
    freshThreads.current.add(id);
    navigate("chat", id);
  };
  const [paletteBoards, setPaletteBoards] = useState<{ id: string; title: string; updated_at?: string }[]>([]);
  const [paletteNotebooks, setPaletteNotebooks] = useState<{ id: string; title: string; updated_at?: string }[]>([]);
  useEffect(() => {
    if (!palette) return;
    import("../../lib/boards").then(mod => setPaletteBoards(mod.listBoards().map(board => ({ id: board.id, title: board.title, updated_at: board.updated_at }))));
    let cancelled = false;
    import("../../lib/notebook-store").then(mod => mod.listStoredNotebooks().then(list => { if (!cancelled) setPaletteNotebooks(list.map(nb => ({ id: nb.object_id, title: nb.title ?? "Untitled notebook", updated_at: nb.updated_at }))); }).catch(() => { if (!cancelled) setPaletteNotebooks([]); }));
    return () => { cancelled = true; };
  }, [palette]);
  const openBoard = (id: string | null) => {
    navigate("boards"); setBoardId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("board", id); else url.searchParams.delete("board");
    window.history.replaceState({}, "", url);
  };
  openNotebookRef.current = (id: string | null) => {
    navigate("notebooks"); setNotebookId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("nb", id); else url.searchParams.delete("nb");
    window.history.replaceState({}, "", url);
  };
  const askBoard = (text: string, context?: import("../../lib/view-context").ViewContext) => {
    const id = crypto.randomUUID();
    freshThreads.current.add(id);
    saveWorkflowDraft({ ...createWorkflowDraft(id, text, context), edited: true });
    setWorkflowRequest(null); navigate("chat", id);
  };
  const runWorkflow = (text: string) => {
    if (workflowStarting.current) return;
    workflowStarting.current = true;
    const nextThread = crypto.randomUUID();
    freshThreads.current.add(nextThread);
    createWorkflowDraft(nextThread, text);
    setWorkflowRequest({ thread: nextThread, text });
    navigate("chat", nextThread);
    queueMicrotask(() => { workflowStarting.current = false; });
  };
  const pick = (id: string) => { if (validThread(id)) navigate("chat", id); };
  const toggleTheme = () => {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next); setDark(next);
    try { window.localStorage.setItem("bui-theme", next ? "dark" : "light"); } catch {  }
  };
  const onRunDone = useCallback((question: string) => {
    freshThreads.current.delete(thread);
    setThreads(current => [{ id: thread, title: current.find(item => item.id === thread)?.title || question.slice(0, 80), turns: (current.find(item => item.id === thread)?.turns ?? 0) + 2, updated: new Date().toISOString() }, ...current.filter(item => item.id !== thread)]);
    reload();
  }, [thread, reload]);
  const onRunStart = useCallback((question: string) => {
    setThreads(current => current.some(item => item.id === thread) ? current : [{ id: thread, title: question.slice(0, 80), turns: 0, updated: new Date().toISOString() }, ...current]);
  }, [thread]);
  const entries: PaletteEntry[] = [
    ...shellNavigation.map(item => ({ id: item.id, label: item.label, kind: "view" as const, group: "Views", keywords: [item.id, item.id === "today" ? "home schedule league snapshot" : item.id === "data" ? "warehouse evidence tables" : item.id === "cap" ? "salary cap sheet roster" : item.id === "history" ? "player career leaders" : item.label], run: () => navigate(item.id) })),
    ...threads.map(item => ({ id: `thread-${item.id}`, label: item.title || "Untitled conversation", kind: "view" as const, group: "Conversations", detail: "Saved chat", run: () => pick(item.id) })),
    { id: "new", label: "New chat", kind: "action", detail: "Start an empty conversation", keywords: ["ask question compose"], run: newChat },
    { id: "theme", label: "Toggle theme", kind: "action", detail: dark ? "Switch to light" : "Switch to dark", keywords: ["dark light mode appearance"], run: toggleTheme },
  ];
  const label = shellNavigation.find(item => item.id === tab)?.label;
  const viewKey = `${tab}:${locationKey}`;
  const openEntity = (kind: "player" | "team", hit: { id: number; name: string; abbreviation?: string }) => {
    const url = new URL(window.location.href);
    if (kind === "player") {
      url.searchParams.set("tab", "history");
      url.searchParams.set("player", hit.name);
      url.searchParams.delete("season");
      url.searchParams.delete("pin_player");
      url.searchParams.delete("pin_season");
      url.searchParams.delete("window");
      url.searchParams.delete("team");
    } else {
      url.searchParams.set("tab", "cap");
      url.searchParams.set("team", hit.abbreviation || hit.name);
      url.searchParams.delete("player");
      url.searchParams.delete("season");
      url.searchParams.delete("pin_player");
      url.searchParams.delete("pin_season");
      url.searchParams.delete("window");
    }
    window.history.pushState({}, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
  const activeThread = threads.find(item => item.id === thread);
  const canShareThread = tab === "chat" && !replay && !!activeThread && activeThread.turns > 0;
  return <div className="dime-shell">
    <a href="#dime-main-content" className="skip-to-content">Skip to content</a>
    {mobileNav && <div className="sidebar-backdrop" aria-hidden="true" onClick={() => setMobileNav(false)} />}
    <SidebarNav workspace="Dime" items={navigation} activeNav={tab} recents={threads.map(item => ({ id: item.id, label: item.title || "Untitled conversation" }))} activeThread={tab === "chat" ? thread : null} mobileOpen={mobileNav} onNavigate={id => { setMobileNav(false); navigate(parseShellTab(id)); }} onNewChat={() => { setMobileNav(false); newChat(); }} onPick={id => { setMobileNav(false); pick(id); }} />
    <main ref={mainRef} className="dime-main" id="dime-main-content" tabIndex={-1}>
      <header className="dime-header"><div className="flex min-w-0 items-center gap-2"><button className="icon-button mobile-menu-button" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={15} /></button><div className="dime-top-tab"><span>{label}</span>{tab === "chat" && <span className="min-w-0 max-w-24 truncate text-ink-3 sm:max-w-64 xl:max-w-96">{activeThread?.title || "New conversation"}</span>}</div></div><div className="flex items-center gap-1">{canShareThread && <ThreadShareControl key={thread} thread={thread} title={activeThread.title || "Shared analysis thread"} turns={activeThread.turns} />}<button className="icon-button" aria-label="Open command palette" onClick={() => setPalette(true)}><Search size={15} /></button><button className="icon-button" aria-label="Toggle theme" onClick={toggleTheme}>{dark ? <Sun size={15} /> : <Moon size={15} />}</button></div></header>
      <div className="dime-content">
        <ViewErrorBoundary resetKey={`${tab}:${thread}:${locationKey}`} onHome={newChat}>
        {tab === "chat" && thread && <ChatView key={`${thread}-${replay ?? "live"}`} thread={thread} replay={replay} skipHistory={freshThreads.current.has(thread)} onRunDone={onRunDone} onRunStart={onRunStart} workflowRequest={workflowRequest?.thread === thread ? workflowRequest : null} onWorkflowConsumed={() => { workflowStarting.current = false; setWorkflowRequest(null); }} />}
        {tab === "workflows" && <WorkflowsPanel onRun={runWorkflow} />}
        {tab === "boards" && <BoardsPanel boardId={boardId} onOpen={openBoard} onAsk={askBoard} />}
        {tab === "notebooks" && <NotebooksPanel notebookId={notebookId} onOpen={(id) => openNotebookRef.current(id)} />}
        {tab === "today" && <HomeView onAsk={() => navigate("workflows")} onMorningAsk={askBoard} />}
        {tab === "briefs" && <LibraryView onThread={pick} onBoard={openBoard} onAsk={newChat} />}
        {tab === "data" && <DataView />}
        {tab === "trades" && <div className="tools-view"><TradesView key={viewKey} onAsk={askBoard} seed={tradeSeed} /></div>}
        {tab === "compare" && <div className="tools-view"><CompareView onAsk={askBoard} onOpenBoard={openBoard} /></div>}
        {tab === "draft" && <div className="tools-view"><DraftView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "matchups" && <div className="tools-view"><MatchupsView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "scout" && <div className="tools-view"><ScoutView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "cap" && <div className="tools-view"><CapSheetView key={viewKey} onAsk={askBoard}  seed={capSeed} /></div>}
        {tab === "league" && <div className="tools-view"><LeagueCapView key={viewKey} /></div>}
        {tab === "planner" && <div className="tools-view"><PlannerView /></div>}
        {tab === "scenarios" && <div className="tools-view"><ScenarioSimulatorView key={viewKey} /></div>}
        {tab === "history" && <div className="tools-view"><HistoryView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "awards" && <div className="tools-view"><AwardsView onAsk={askBoard} /></div>}
        </ViewErrorBoundary>
      </div>
    </main>
    <DimeCommandPalette open={palette} entries={entries} onClose={() => setPalette(false)} onEntity={openEntity} boards={paletteBoards} onOpenBoard={id => { openBoard(id); }} notebooks={paletteNotebooks} onOpenNotebook={id => { openNotebookRef.current(id); }} />
  </div>;
}
