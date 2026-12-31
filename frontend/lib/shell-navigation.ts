export const shellNavigation = [
  { id: "project", label: "Project" },
  { id: "chat", label: "Ask" },
  { id: "notebooks", label: "Notebooks" },
  { id: "dashboards", label: "Dashboards" },
  { id: "sources", label: "Sources" },
  { id: "compare", label: "Compare", group: "Tools", shortcut: true },
  { id: "scout", label: "Scout", group: "Tools", shortcut: true },
  { id: "trades", label: "Trades", group: "Tools", shortcut: true },
  { id: "cap", label: "Cap", group: "Tools", shortcut: true },
  { id: "league", label: "League cap", group: "Tools" },
  { id: "planner", label: "Planner", group: "Tools" },
  { id: "scenarios", label: "Scenarios", group: "Tools" },
  { id: "draft", label: "Draft", group: "Tools" },
  { id: "matchups", label: "Matchups", group: "Tools" },
  { id: "history", label: "History", group: "Tools" },
  { id: "awards", label: "Awards", group: "Tools" },
  { id: "workflows", label: "Workflows", group: "Tools" },
  { id: "boards", label: "Boards", group: "Tools" },
  { id: "data", label: "Data", group: "Tools" },
  { id: "today", label: "Home", group: "Tools" },
  { id: "briefs", label: "Library" },
] as const;
export type ShellTab = typeof shellNavigation[number]["id"];

export const fileAnalysis = [
  { id: "compare", label: "Research", group: "Analysis", keywords: "spreadsheet csv excel rank compare players" },
  { id: "scout", label: "Film notes", group: "Analysis", keywords: "video clips timecode scouting" },
  { id: "cap", label: "Payroll", group: "Analysis", keywords: "spreadsheet csv excel salaries contracts budget" },
] as const;

export const fileNavigation = [...shellNavigation.filter(item => !("group" in item)), ...fileAnalysis];

export function viewLabel(tab: ShellTab, files: boolean) {
  return (files ? fileNavigation.find(item => item.id === tab)?.label : undefined)
    ?? shellNavigation.find(item => item.id === tab)?.label ?? "Dime";
}

const teamContextTabs = new Set<ShellTab>(["trades", "draft", "cap", "league", "planner", "scenarios", "matchups", "scout"]);
export function parseShellTab(value: string | null): ShellTab {
  return shellNavigation.some(item => item.id === value) ? value as ShellTab : "chat";
}
const pathTabMap: Record<string, ShellTab> = {
  "/project": "project",
  "/dashboards": "dashboards",
  "/sources": "sources",
  "/ask": "chat",
  "/boards": "boards",
  "/notebooks": "notebooks",
  "/trades": "trades",
  "/cap": "cap",
  "/draft": "draft",
  "/scout": "scout",
  "/compare": "compare",
  "/workflows": "workflows",
  "/league": "league",
  "/planner": "planner",
  "/scenarios": "scenarios",
  "/matchups": "matchups",
  "/history": "history",
  "/awards": "awards",
  "/data": "data",
  "/library": "briefs",
  "/today": "today",
};
const tabPathMap: Partial<Record<ShellTab, string>> = Object.fromEntries(Object.entries(pathTabMap).map(([path, tab]) => [tab, path]));
export function tabFromPath(pathname: string): ShellTab | null {
  return pathTabMap[pathname] ?? null;
}
export function tabFromUrl(url: URL): ShellTab {
  if (url.pathname === "/" && !["tab", "thread", "replay", "fixture"].some(key => url.searchParams.has(key))) return "project";
  return tabFromPath(url.pathname) ?? parseShellTab(url.searchParams.get("tab"));
}
function pathForTab(tab: ShellTab): string | null {
  return tabPathMap[tab] ?? null;
}
export function validThread(value: string | null): value is string {
  return !!value && /^[A-Za-z0-9_-]{1,80}$/.test(value);
}
export function shellUrl(href: string, tab: ShellTab, thread?: string): URL {
  const url = new URL(href);
  const path = pathForTab(tab);
  if (path) {
    url.pathname = path;
    url.searchParams.delete("tab");
  } else {
    url.pathname = "/";
    url.searchParams.set("tab", tab);
  }
  if (thread) url.searchParams.set("thread", thread);
  url.searchParams.delete("replay");
  url.searchParams.delete("files");
  url.searchParams.delete("analysis");
  if (!teamContextTabs.has(tab)) url.searchParams.delete("team");
  if (tab !== "scout") url.searchParams.delete("opponent");
  if (tab !== "history") {
    url.searchParams.delete("player");
    url.searchParams.delete("season");
    url.searchParams.delete("pin_player");
    url.searchParams.delete("pin_season");
    url.searchParams.delete("window");
  }
  if (tab !== "compare") url.searchParams.delete("players");
  if (tab !== "scenarios") url.searchParams.delete("object");
  if (tab !== "boards") url.searchParams.delete("board");
  if (tab !== "matchups") url.searchParams.delete("md");
  if (tab !== "notebooks" && tab !== "dashboards") url.searchParams.delete("nb");
  if (tab !== "sources") {
    url.searchParams.delete("source");
    url.searchParams.delete("sourceRevision");
  }
  if (tab !== "briefs") url.searchParams.delete("artifact");
  return url;
}
