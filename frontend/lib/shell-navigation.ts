export const shellNavigation = [
  { id: "today", label: "Home" },
  { id: "chat", label: "Ask" },
  { id: "workflows", label: "Workflows" },
  { id: "boards", label: "Boards" },
  { id: "notebooks", label: "Notebooks" },
  { id: "briefs", label: "Library" },
  { id: "data", label: "Data" },
  { id: "compare", label: "Compare", group: "Analyze" },
  { id: "history", label: "History", group: "Analyze" },
  { id: "matchups", label: "Matchups", group: "Analyze" },
  { id: "scout", label: "Scout", group: "Analyze" },
  { id: "awards", label: "Awards", group: "Analyze" },
  { id: "trades", label: "Trades", group: "Cap & roster" },
  { id: "draft", label: "Draft", group: "Cap & roster" },
  { id: "cap", label: "Cap", group: "Cap & roster" },
  { id: "league", label: "League cap", group: "Cap & roster" },
  { id: "planner", label: "Planner", group: "Cap & roster" },
  { id: "scenarios", label: "Scenarios", group: "Cap & roster" },
] as const;
export type ShellTab = typeof shellNavigation[number]["id"];
const teamContextTabs = new Set<ShellTab>(["trades", "draft", "cap", "league", "planner", "scenarios", "matchups", "scout"]);
export function parseShellTab(value: string | null): ShellTab {
  return shellNavigation.some(item => item.id === value) ? value as ShellTab : "chat";
}
const pathTabMap: Record<string, ShellTab> = {
  "/ask": "chat",
  "/boards": "boards",
  "/notebooks": "notebooks",
  "/trades": "trades",
  "/cap": "cap",
  "/draft": "draft",
  "/scout": "scout",
  "/compare": "compare",
};
const tabPathMap: Partial<Record<ShellTab, string>> = Object.fromEntries(Object.entries(pathTabMap).map(([path, tab]) => [tab, path]));
export function tabFromPath(pathname: string): ShellTab | null {
  return pathTabMap[pathname] ?? null;
}
function pathForTab(tab: ShellTab): string | null {
  return tabPathMap[tab] ?? null;
}
export function validThread(value: string | null): value is string {
  return !!value && /^[A-Za-z0-9_-]{1,80}$/.test(value);
}
export function shellUrl(href: string, tab: ShellTab, thread: string): URL {
  const url = new URL(href);
  const path = pathForTab(tab);
  if (path) {
    url.pathname = path;
    url.searchParams.delete("tab");
  } else {
    url.pathname = "/";
    url.searchParams.set("tab", tab);
  }
  url.searchParams.set("thread", thread);
  url.searchParams.delete("replay");
  if (!teamContextTabs.has(tab)) url.searchParams.delete("team");
  if (tab !== "history") {
    url.searchParams.delete("player");
    url.searchParams.delete("season");
    url.searchParams.delete("pin_player");
    url.searchParams.delete("pin_season");
    url.searchParams.delete("window");
  }
  if (tab !== "scenarios") url.searchParams.delete("object");
  if (tab !== "boards") url.searchParams.delete("board");
  if (tab !== "matchups") url.searchParams.delete("md");
  if (tab !== "notebooks") url.searchParams.delete("nb");
  if (tab !== "briefs") url.searchParams.delete("artifact");
  return url;
}
