"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { boardScope, listBoards, registerBrowserBoards } from "@/lib/boards";
import { startBoardSync } from "@/lib/board-objects";
import { boardMembership, comparisonBoardUrlSegment } from "@/lib/comparison-boards";
import { listValidatedObjects } from "@/lib/objects-client";
import { desktopApp, openDesktopSettings } from "@/lib/desktop";
import { listSources, sourceLabels, type SourceSummary } from "@/lib/integrations";
import { openSourceTool, openWorkLocation } from "@/lib/open-work";
import { NotePencilIcon, GearSixIcon, FoldersIcon, FileMagnifyingGlassIcon, PaperclipIcon, SquaresFourIcon, ChatDotsIcon, TrophyIcon, BookOpenIcon, ClipboardTextIcon, ColumnsIcon, DatabaseIcon, HouseIcon, ListIcon, ChatCircleIcon, MoonIcon, NotebookIcon, MagnifyingGlassIcon, SunIcon, SwordIcon, TargetIcon, BankIcon, ClockCounterClockwiseIcon, ArrowsLeftRightIcon, FlowArrowIcon, TableIcon, CalendarDotsIcon, ScalesIcon, ListNumbersIcon } from "@phosphor-icons/react";
import { Button } from "../motion/button/base";
import { SidebarNav } from "../ds/SidebarNav";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "../ui/dialog";
import DimeToaster from "../dime/DimeToaster";
import DimeCommandPalette, { type PaletteEntry } from "../site/DimeCommandPalette";
import { ShellContent } from "./ShellContent";
import { SelectionContext } from "./ToolAgent";
import { EvidenceProvider, PinSelection } from "../notebooks/SaveEvidence";
import type { ViewContext } from "@/lib/view-context";
import { ProjectMenu } from "./ProjectMenu";
import { useProjects, type ProjectIndex } from "./useProjects";
import { projectForItem, projectItems } from "@/lib/analyst-projects";
import { ThreadShareControl } from "./ThreadShareControl";
import { getThreads, renameThread, type ThreadInfo } from "../../lib/api";
import { archiveThreadWithUndo } from "./archive-thread";
import { useOpenThreadMeta } from "./open-thread-meta";
import { fileAnalysis, fileNavigation, viewLabel, parseShellTab, shellNavigation, shellUrl, tabFromPath, tabFromUrl, validThread, type ShellTab } from "../../lib/shell-navigation";
import { WORKBENCH_EVENT, type CapScenarioSeed, type TradeConstructionSeed, type WorkbenchSeed } from "../../lib/workbench-navigation";
import { consumeTradeSeed } from "../../lib/fork-landing";
import { replayName } from "../../lib/replay";
import { createWorkflowDraft, saveWorkflowDraft } from "../../lib/workflow-drafts";
import { listPendingThreads } from "../../lib/chat-persistence";
import { loadPinnedThreads, togglePinnedThread } from "../../lib/thread-pins";
import { encodeSearchJump, type SearchJump } from "../../lib/search-jump";
import { useMobileNavigation } from "./useMobileNavigation";

const icons = { project: FoldersIcon, dashboards: SquaresFourIcon, sources: PaperclipIcon, today: HouseIcon, chat: ChatCircleIcon, workflows: FlowArrowIcon, boards: TableIcon, notebooks: NotebookIcon, briefs: BookOpenIcon, data: DatabaseIcon, trades: ArrowsLeftRightIcon, compare: ColumnsIcon, draft: ClipboardTextIcon, matchups: SwordIcon, scout: TargetIcon, cap: BankIcon, league: ScalesIcon, planner: CalendarDotsIcon, scenarios: ListNumbersIcon, history: ClockCounterClockwiseIcon, awards: TrophyIcon };

const dataSurfaceTabs = new Set<ShellTab>(["dashboards", "sources", "data", "boards", "trades", "compare", "draft", "cap", "league", "planner", "scenarios", "history", "matchups", "scout", "awards"]);

function withIcon(item: { id: ShellTab; label: string; group?: string; shortcut?: boolean; keywords?: string }) {
  const Icon = icons[item.id];
  return { ...item, icon: <Icon size={20} aria-hidden="true" /> };
}
const nbaViews = shellNavigation.map(withIcon);
const fileViews = fileNavigation.map(withIcon);
const fileTools = fileAnalysis.map(item => ({
  ...withIcon(item), id: `files-${item.id}`, file: item.id, group: "Analyze files",
  groupIcon: <FileMagnifyingGlassIcon size={20} aria-hidden="true" />,
}));
const allViews = [...nbaViews.map(item => item.group ? { ...item, group: "NBA tools" } : item), ...fileTools];

const viewKeywords: Record<string, string> = {
  today: "home schedule league snapshot",
  data: "warehouse evidence tables",
  cap: "salary cap sheet roster",
  history: "player career leaders",
};

function openEntityDestination(kind: "player" | "team", hit: { id: number; name: string; abbreviation?: string }, thread: string) {
  const url = shellUrl(window.location.href, kind === "player" ? "history" : "cap", thread);
  if (kind === "player") {
    url.searchParams.set("player", hit.name);
    url.searchParams.delete("season");
    url.searchParams.delete("pin_player");
    url.searchParams.delete("pin_season");
    url.searchParams.delete("window");
    url.searchParams.delete("team");
  } else {
    url.searchParams.set("team", hit.abbreviation || hit.name);
  }
  window.history.pushState({}, "", url);
  window.dispatchEvent(new PopStateEvent("popstate"));
}


function useNarrowShell() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}

const selfTitledTabs = new Set<ShellTab>(["project", "sources", "notebooks", "dashboards", "briefs", "compare", "scout", "boards", "data", "draft", "trades", "cap", "planner"]);

type ShellHeaderProps = {
  index: ProjectIndex;
  label: string;
  selection?: ViewContext;
  agentOpen: boolean;
  toggleAgent: () => void;
  tab: ShellTab;
  thread: string;
  threads: ThreadInfo[];
  replay: string | null;
  onOpenNavigation: () => void;
  onCommand: () => void;
};

function ShellHeader({ index, label, selection, agentOpen, toggleAgent, tab, thread, threads, replay, onOpenNavigation, onCommand }: ShellHeaderProps) {
  const activeThread = useOpenThreadMeta(replay ? "" : thread, threads);
  const canShareThread = tab === "chat" && !replay && !!activeThread && activeThread.turns > 0;
  const emptyChat = tab === "chat" && !activeThread && !replay;
  const surfaceOwnsTitle = selfTitledTabs.has(tab);
  const title = tab !== "chat" ? label : replay ? "Sample conversation" : activeThread?.title || "New chat";
  return (
    <header className={`dime-header${tab === "project" || (!index.projects.length && (surfaceOwnsTitle || emptyChat)) ? " dime-header-actions" : ""}`}>
      <div className="flex min-w-0 items-center gap-2">
        <DialogTrigger asChild>
          <Button variant="ghost" size="icon" className="icon-button mobile-menu-button" aria-label="Open navigation" onClick={onOpenNavigation}>
            <ListIcon size={20} aria-hidden="true" />
          </Button>
        </DialogTrigger>
        {tab !== "project" && <ProjectMenu index={index} />}
        {surfaceOwnsTitle || (index.current && emptyChat) ? <span className="sr-only">{label}</span> : (
          <div className="dime-top-tab">
            <span className="truncate" title={tab === "chat" ? activeThread?.title : undefined}>
              {title}
            </span>
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {index.current && selection && tab !== "chat" && tab !== "project" && <PinSelection selection={selection} label={label} />}
        {index.current && tab !== "project" && tab !== "chat" && <Button
          id="dime-agent-toggle" aria-label="Ask Dime" title="Ask Dime" variant="ghost" size="sm" aria-expanded={agentOpen} className="gap-2 px-3" onClick={toggleAgent}>
          <ChatDotsIcon size={16} aria-hidden="true" /><span className="agent-label">Ask Dime</span>
        </Button>}
        {canShareThread && <ThreadShareControl key={thread} thread={thread} title={activeThread.title || "Shared analysis thread"} turns={activeThread.turns} />}
        <Button variant="ghost" size="icon" className="icon-button mobile-utility-button" aria-label="Open command palette" onClick={onCommand}>
          <MagnifyingGlassIcon size={20} aria-hidden="true" />
        </Button>
        <span className="artifact-header-slot" />
      </div>
    </header>
  );
}

function focusNavigation(event: Event) {
  if (!(event.currentTarget instanceof HTMLElement)) return;
  event.preventDefault();
  event.currentTarget.focus();
}

function useConversations(loadThreads: boolean) {
  const [threads, setThreads] = useState<ThreadInfo[]>([]);
  const [pinned, setPinned] = useState<string[]>([]);
  const [working, setWorking] = useState<string[]>([]);
  const threadsRef = useRef<ThreadInfo[]>([]);
  threadsRef.current = threads;
  useEffect(() => { setPinned(loadPinnedThreads()); }, []);
  const reload = useCallback(() => {
    void getThreads({ archived: "exclude" }).then(items => setThreads(items.sort((a, b) => b.updated.localeCompare(a.updated))));
    setWorking(listPendingThreads());
  }, []);
  useEffect(() => { if (loadThreads) reload(); }, [loadThreads, reload]);
  useEffect(() => {
    const refresh = () => reload();
    window.addEventListener("dime:threads-changed", refresh);
    return () => window.removeEventListener("dime:threads-changed", refresh);
  }, [reload]);
  useEffect(() => {
    const timer = window.setInterval(() => setWorking(listPendingThreads()), 20000);
    return () => window.clearInterval(timer);
  }, []);
  const togglePin = useCallback((id: string) => setPinned(togglePinnedThread(id)), []);
  const renameConversation = useCallback(async (id: string, title: string) => {
    const renamed = await renameThread(id, title);
    setThreads(current => current.map(item => item.id === id ? { ...item, ...renamed, title: renamed.title, updated: item.updated, turns: renamed.turns || item.turns } : item));
  }, []);
  const archiveThread = useCallback((id: string) => {
    archiveThreadWithUndo(id, threadsRef.current.find(item => item.id === id)?.title || "Conversation", reload);
  }, [reload]);
  return { threads, setThreads, pinned, working, setWorking, reload, togglePin, renameConversation, archiveThread };
}

function useShellTheme() {
  const [dark, setDark] = useState(true);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  const toggleTheme = () => {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next); setDark(next);
    try { window.localStorage.setItem("bui-theme", next ? "dark" : "light"); } catch {  }
  };
  return { dark, toggleTheme };
}

function usePaletteItems(palette: boolean, index: ProjectIndex) {
  const [paletteSources, setPaletteSources] = useState<SourceSummary[]>([]);
  const projectId = index.current?.id;
  useEffect(() => {
    if (!palette || !projectId) return;
    const controller = new AbortController();
    void listSources(projectId, controller.signal).then(items => {
      if (!controller.signal.aborted) setPaletteSources(items);
    }).catch(() => { if (!controller.signal.aborted) setPaletteSources([]); });
    return () => controller.abort();
  }, [palette, projectId]);
  const [paletteBoards, setPaletteBoards] = useState<{ scope: string; items: { id: string; title: string; updated_at?: string }[] }>();
  useEffect(() => {
    const current = index.current;
    if (!palette || !current || index.importsOnly) return;
    const scope = boardScope(current.id);
    const belongs = boardMembership(current, index.projects);
    const local = listBoards(scope).map(({ id, title, updated_at }) => ({ id, title, updated_at }));
    setPaletteBoards({ scope, items: local });
    let active = true;
    void listValidatedObjects("comparison_board", "Could not load comparisons.").then(objects => {
      if (!active || boardScope() !== scope) return;
      const comparisons = objects.filter(item => !item.archived && belongs(item.object_id))
        .map(({ object_id, title, updated_at }) => ({ id: comparisonBoardUrlSegment(object_id), title, updated_at }));
      setPaletteBoards({ scope, items: [...local, ...comparisons] });
    }).catch(() => {});
    return () => { active = false; };
  }, [palette, index.current, index.projects, index.importsOnly]);
  const [paletteNotebooks, setPaletteNotebooks] = useState<{ id: string; title: string; updated_at?: string }[]>([]);
  useEffect(() => {
    if (!palette) return;
    const controller = new AbortController();
    const { signal } = controller;
    void import("../../lib/notebook-store")
      .then(mod => mod.listStoredNotebooks({ limit: 3, signal }))
      .then(list => {
        if (!signal.aborted) setPaletteNotebooks(list.map(nb => ({ id: nb.object_id, title: nb.title, updated_at: nb.updated_at })));
      }).catch(() => { if (!signal.aborted) setPaletteNotebooks([]); });
    return () => controller.abort();
  }, [palette]);

  const boards = palette && projectId && paletteBoards?.scope === boardScope(projectId) && !index.importsOnly
    ? paletteBoards.items : [];
  return { projectId, paletteSources, paletteNotebooks, boards };
}

function useShellDestinations({ index, thread, navigate, freshThreads, setBoardId, setNotebookId }: {
  index: ProjectIndex;
  thread: string;
  navigate: (tab: ShellTab, thread?: string, projectId?: string) => void;
  freshThreads: RefObject<Set<string>>;
  setBoardId: (id: string | null) => void;
  setNotebookId: (id: string | null) => void;
}) {
  const [workflowRequest, setWorkflowRequest] = useState<{ thread: string; text: string } | null>(null);
  const workflowStarting = useRef(false);

  const newChat = () => {
    const id = crypto.randomUUID();
    freshThreads.current.add(id);
    navigate("chat", id);
  };

  const openBoard = (id: string | null) => {
    navigate("boards");
    setBoardId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("board", id); else url.searchParams.delete("board");
    window.history.replaceState({}, "", url);
  };

  const openNotebook = (id: string | null, target: "notebooks" | "dashboards" = "notebooks") => {
    const destination = id ? projectForItem(index.projects, index.current, "object", id) : index.current;
    const nextThread = destination?.id !== index.current?.id ? crypto.randomUUID() : thread;
    if (nextThread !== thread) freshThreads.current.add(nextThread);
    navigate(target, nextThread, destination?.id);
    setNotebookId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("nb", id); else url.searchParams.delete("nb");
    window.history.replaceState({}, "", url);
  };

  const askBoard = (text: string, context?: ViewContext) => {
    const id = crypto.randomUUID();
    freshThreads.current.add(id);
    saveWorkflowDraft({ ...createWorkflowDraft(id, text, context), edited: true });
    setWorkflowRequest(null);
    navigate("chat", id);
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

  const pick = (id: string, jump?: SearchJump) => {
    if (!validThread(id)) return;
    const destination = projectForItem(index.projects, index.current, "thread", id);
    navigate("chat", id, destination?.id);
    const url = new URL(window.location.href);
    url.searchParams.delete("sq");
    const validJump = jump && jump.thread === id && jump.turn >= 1 ? jump : null;
    if (validJump) url.searchParams.set("jump", encodeSearchJump(validJump));
    else url.searchParams.delete("jump");
    window.history.replaceState({}, "", url);
    if (validJump) window.dispatchEvent(new Event("dime:search-jump"));
  };

  function onWorkflowConsumed() {
    workflowStarting.current = false;
    setWorkflowRequest(null);
  }

  return {
    openBoard, openNotebook, pick, newChat, askBoard, runWorkflow, onWorkflowConsumed,
    workflowRequest: workflowRequest?.thread === thread ? workflowRequest : null,
  };
}

export function DimeShell() {
  const [tab, setTab] = useState<ShellTab>("project");
  const [thread, setThread] = useState("");
  const [boardId, setBoardId] = useState<string | null>(null);
  const [notebookId, setNotebookId] = useState<string | null>(null);
  const [replay, setReplay] = useState<string | null>(null);
  const { threads, setThreads, pinned, working, setWorking, reload, togglePin, renameConversation, archiveThread } = useConversations(!!thread && !replay);
  const [palette, setPalette] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const narrowShell = useNarrowShell();
  const mainRef = useRef<HTMLElement | null>(null);
  const { leaveForDestination, drawerCloseAutoFocus } = useMobileNavigation({ narrowShell, mobileNav, setMobileNav, mainRef });
  const navigateRef = useRef<(id: string) => void>(() => {});
  const openNotebookRef = useRef<(id: string | null, tab?: "notebooks" | "dashboards") => void>(() => {});
  const [locationKey, setLocationKey] = useState("");
  const [selection, setSelection] = useState<ViewContext>();
  const [agentOpen, setAgentOpen] = useState(false);
  const index = useProjects(!!thread && !replay, locationKey);
  useLayoutEffect(() => { registerBrowserBoards(index.projects); }, [index.projects]);
  useEffect(() => index.current && !index.importsOnly ? startBoardSync() : undefined, [index.current, index.importsOnly]);
  const refreshProject = index.reload;
  const hasBoth = index.current && !index.importsOnly && !index.checkingData && !index.error;
  const navigation = index.importsOnly ? fileViews : hasBoth ? allViews : nbaViews;
  const fileView = hasBoth && new URLSearchParams(locationKey).get("files") === "1"
    ? fileTools.find(item => item.file === tab) : undefined;
  const activeView = fileView?.id ?? tab;
  const label = viewLabel(tab, index.importsOnly || !!fileView);
  useEffect(() => { document.title = `${label} · Dime`; }, [label]);
  const cycleViews = useEffectEvent((step: number) => {
    const current = navigation.findIndex(item => item.id === activeView);
    const next = navigation[(current + step + navigation.length) % navigation.length];
    navigateRef.current(next.id);
    requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }));
  });
  useEffect(() => {
    if (tab === "project") refreshProject();
    if (tab === "project" || tab === "chat") setAgentOpen(false);
  }, [tab, refreshProject]);
  const { dark, toggleTheme } = useShellTheme();
  const [tradeSeed, setTradeSeed] = useState<TradeConstructionSeed | null>(null);
  const [capSeed, setCapSeed] = useState<CapScenarioSeed | null>(null);
  const freshThreads = useRef(new Set<string>());
  useEffect(() => {
    const read = () => {
      const url = new URL(window.location.href);
      const pathTab = tabFromPath(url.pathname);
      const nextTab = tabFromUrl(url);
      const candidate = url.searchParams.get("thread");
      const hasThread = validThread(candidate);
      const selected = hasThread ? candidate : crypto.randomUUID();
      if (!hasThread) freshThreads.current.add(selected);
      setTradeSeed(null);
      setCapSeed(null);
      setTab(nextTab); setThread(selected); setReplay(replayName(url.search));
      setBoardId(nextTab === "boards" && validThread(url.searchParams.get("board")) ? url.searchParams.get("board") : null);
      setNotebookId((nextTab === "notebooks" || nextTab === "dashboards") && validThread(url.searchParams.get("nb")) ? url.searchParams.get("nb") : null);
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
    read();
    window.addEventListener("popstate", read);
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette(current => !current);
        return;
      }
      if (event.key === "Escape") {
        if (!event.defaultPrevented) setMobileNav(false);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.altKey && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
        event.preventDefault();
        cycleViews(event.key === "ArrowRight" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", key);
    const external = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: string; nb?: string }>).detail;
      if (detail?.nb) { openNotebookRef.current(detail.nb, detail.tab === "dashboards" ? "dashboards" : "notebooks"); return; }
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
  const openView = (id: string) => {
    const tool = fileTools.find(item => item.id === id);
    if (tool) openSourceTool(tool.file);
    else navigate(parseShellTab(id));
  };
  navigateRef.current = openView;
  const navigate = (nextTab: ShellTab, nextThread = thread, projectId?: string) => {
    if (nextTab === "project") {
      nextThread = crypto.randomUUID();
      freshThreads.current.add(nextThread);
    }
    setTab(nextTab); setThread(nextThread); setReplay(null);
    if (nextTab !== "trades") setTradeSeed(null);
    if (nextTab !== "cap") setCapSeed(null);
    if (nextTab !== "boards") setBoardId(null);
    if (nextTab !== "notebooks" && nextTab !== "dashboards") setNotebookId(null);
    const url = shellUrl(window.location.href, nextTab, nextThread);
    if (projectId) url.searchParams.set("project", projectId);
    window.history.pushState({}, "", url);
    setLocationKey(url.search);
  };
  const { openBoard, openNotebook, pick, newChat, askBoard, runWorkflow, workflowRequest, onWorkflowConsumed } =
    useShellDestinations({ index, thread, navigate, freshThreads, setBoardId, setNotebookId });
  openNotebookRef.current = openNotebook;
  const desktopCommand = useEffectEvent((event: Event) => {
    const command = (event as CustomEvent<string>).detail;
    if (command === "palette") return setPalette(current => !current);
    const destination = navigation.find(item => item.id === command);
    if (!destination && command !== "new") return;
    setPalette(false);
    leaveForDestination(destination ? () => openView(destination.id) : newChat);
  });
  useEffect(() => {
    if (!desktopApp) return;
    const run = (event: Event) => desktopCommand(event);
    window.addEventListener("dime:command", run);
    return () => window.removeEventListener("dime:command", run);
  }, []);
  useEffect(() => {
    if (!desktopApp || !working.length) return;
    const protect = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [working.length]);
  const { projectId, paletteSources, paletteNotebooks, boards } = usePaletteItems(palette, index);
  const sidebarUtilities = [
    ...(desktopApp ? [{ id: "settings", label: "Settings", icon: <GearSixIcon size={16} />, onSelect: openDesktopSettings }] : []),
    { id: "theme", label: dark ? "Switch to light theme" : "Switch to dark theme", icon: dark ? <SunIcon size={16} /> : <MoonIcon size={16} />, onSelect: toggleTheme },
  ];
  const onRunDone = useCallback((question: string) => {
    freshThreads.current.delete(thread);
    window.dispatchEvent(new Event("dime:work-changed"));
    refreshProject();
    setThreads(current => [{ id: thread, title: current.find(item => item.id === thread)?.title || question.slice(0, 80), turns: (current.find(item => item.id === thread)?.turns ?? 0) + 2, updated: new Date().toISOString() }, ...current.filter(item => item.id !== thread)]);
    reload();
  }, [thread, reload, refreshProject]);
  const onRunStart = useCallback((question: string) => {
    if (tab === "project") {
      setTab("chat");
      window.history.replaceState({}, "", shellUrl(window.location.href, "chat", thread));
    }
    setThreads(current => current.some(item => item.id === thread) ? current : [{ id: thread, title: question.slice(0, 80), turns: 0, updated: new Date().toISOString() }, ...current]);
    setWorking(current => current.includes(thread) ? current : [...current, thread]);
  }, [thread, tab]);
  const otherProject = (kind: "thread" | "object", id: string) => {
    const project = projectForItem(index.projects, index.current, kind, id);
    return project?.id === projectId ? undefined : project?.name;
  };
  const entries: PaletteEntry[] = palette ? [
    ...navigation.map(item => ({ id: item.id, label: item.label, icon: item.icon, kind: "view" as const, group: "Views", keywords: [item.id, item.keywords ?? viewKeywords[item.id] ?? item.label], run: () => leaveForDestination(() => openView(item.id)) })),
    ...threads.filter(item => !item.archived).map(item => ({ id: `thread-${item.id}`, label: item.title || "Untitled conversation", kind: "view" as const, group: "Conversations", icon: <ChatCircleIcon size={20} aria-hidden="true" />, detail: otherProject("thread", item.id), run: () => leaveForDestination(() => pick(item.id)) })),
    ...index.projects.filter(item => item.id !== projectId).map(item => ({
      id: "project-" + item.id, label: item.name, kind: "view" as const, group: "Projects",
      icon: <FoldersIcon size={20} aria-hidden="true" />, run: () => leaveForDestination(() => index.choose(item)),
    })),
    ...paletteSources.filter(item => item.project_id === projectId).map(item => ({
      id: "source-" + item.id, label: item.title, kind: "view" as const, group: "Sources", icon: <PaperclipIcon size={20} aria-hidden="true" />,
      detail: sourceLabels[item.kind] + " · v" + item.revision, keywords: item.columns,
      run: () => leaveForDestination(() => openWorkLocation("sources", "source", item.id)),
    })),
    ...(desktopApp ? [{ id: "settings", label: "Settings", icon: <GearSixIcon size={20} aria-hidden="true" />, kind: "action" as const, detail: "Model and NBA data", keywords: ["API key warehouse provider"], run: () => leaveForDestination(openDesktopSettings) }] : []),
    { id: "new", label: "New chat", kind: "action", icon: <NotePencilIcon size={20} aria-hidden="true" />, keywords: ["ask question compose"], run: () => leaveForDestination(newChat) },
    { id: "theme", label: dark ? "Switch to light mode" : "Switch to dark mode", kind: "action", icon: dark ? <SunIcon size={20} aria-hidden="true" /> : <MoonIcon size={20} aria-hidden="true" />, keywords: ["dark light mode appearance toggle theme"], run: toggleTheme },
  ] : [];
  const viewKey = `${tab}:${locationKey}`;
  const belongs = index.current && projectItems(index.current, index.projects, "thread");
  const visibleThreads = threads.filter(item => !item.archived && (!belongs || belongs(item.id) || item.id === thread));
  const sidebar = <SidebarNav workspace="Dime" expandTools={index.importsOnly} items={navigation} activeNav={activeView} recents={visibleThreads.map(item => ({ id: item.id, label: item.title || "Untitled conversation", updated: item.updated }))} activeThread={thread || null} mobileOpen={mobileNav} utilities={sidebarUtilities} pinned={pinned} working={working} onTogglePin={togglePin} onRename={renameConversation} onArchive={archiveThread} onNavigate={id => leaveForDestination(() => openView(id))} onNewChat={() => leaveForDestination(newChat)} onPick={(id, jump) => leaveForDestination(() => pick(id, jump))} onCommand={() => setPalette(true)} onCloseMobile={() => setMobileNav(false)} />;
  return <Dialog open={narrowShell && mobileNav} onOpenChange={next => setMobileNav(next)}>
    <div className="dime-shell">
    <a href="#dime-main-content" className="skip-to-content">Skip to content</a>
    {!narrowShell && mobileNav && <div className="sidebar-backdrop" aria-hidden="true" onClick={() => setMobileNav(false)} />}
    {narrowShell
      ? <DialogContent
          className="nav-drawer data-[state=open]:slide-in-from-left data-[state=closed]:slide-out-to-left data-[state=open]:zoom-in-100 data-[state=closed]:zoom-out-100"
          onOpenAutoFocus={focusNavigation}
          onCloseAutoFocus={drawerCloseAutoFocus}
        >
          <DialogTitle className="sr-only">Navigation</DialogTitle>
          <DialogDescription className="sr-only">Navigate between workspaces and recent conversations.</DialogDescription>
          {sidebar}
          <DimeToaster />
        </DialogContent>
      : sidebar}
    <main ref={mainRef} className="dime-main" id="dime-main-content" tabIndex={-1} data-surface={dataSurfaceTabs.has(tab) ? "wide" : "standard"}>
      <EvidenceProvider index={index}>
      <ShellHeader label={label} selection={selection} index={index} agentOpen={agentOpen} toggleAgent={() => setAgentOpen(value => !value)} tab={tab} thread={thread} threads={threads} replay={replay} onOpenNavigation={() => setMobileNav(true)} onCommand={() => setPalette(true)} />
      <SelectionContext.Provider value={setSelection}>
      <ShellContent selection={selection} index={index} threads={threads} agentOpen={agentOpen} closeAgent={() => setAgentOpen(false)} tab={tab} thread={thread} locationKey={locationKey} viewKey={viewKey} newChat={newChat} replay={replay} isFreshThread={(value) => freshThreads.current.has(value)} onRunDone={onRunDone} onRunStart={onRunStart} workflowRequest={workflowRequest} onWorkflowConsumed={onWorkflowConsumed} runWorkflow={runWorkflow} boardId={boardId} openBoard={openBoard} askBoard={askBoard} notebookId={notebookId} openNotebook={(id) => openNotebookRef.current(id)} navigate={(nextTab) => navigate(nextTab)} pick={pick} tradeSeed={tradeSeed} capSeed={capSeed} />
      </SelectionContext.Provider>
      </EvidenceProvider>
    </main>
    {!(narrowShell && mobileNav) && <DimeToaster />}
    <DimeCommandPalette open={palette} entries={entries} onClose={() => setPalette(false)} onEntity={index.importsOnly || index.checkingData ? undefined : (kind, hit) => leaveForDestination(() => openEntityDestination(kind, hit, thread))} boards={boards} onOpenBoard={id => leaveForDestination(() => openBoard(id))} notebooks={paletteNotebooks} notebookProject={id => otherProject("object", id)} onOpenNotebook={id => leaveForDestination(() => openNotebookRef.current(id))} />
  </div>
  </Dialog>;
}
