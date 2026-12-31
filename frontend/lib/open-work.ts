import type { RecentItem } from "./analyst-projects";
import type { SourceSummary } from "./integrations";
import { fetchOwnedObject } from "./objects-client";
import { shellUrl, type ShellTab } from "./shell-navigation";
import { openCapScenarioInWorkbench, openTradeInWorkbench, type CapScenarioSeed, type TradeConstructionSeed } from "./workbench-navigation";

export function openWorkLocation(tab: ShellTab, key: string, id: string | null) {
  const url = shellUrl(window.location.href, tab);
  if (key === "source") url.searchParams.delete("sourceRevision");
  if (id) url.searchParams.set(key, id);
  else url.searchParams.delete(key);
  window.history.pushState({}, "", url);
  window.dispatchEvent(new window.PopStateEvent("popstate"));
}

export function openSourceTool(tab: "sources" | "compare" | "cap" | "scout", source?: SourceSummary) {
  const url = shellUrl(window.location.href, tab);
  if (tab !== "sources") url.searchParams.set("files", "1");
  if (source) {
    url.searchParams.set("project", source.project_id);
    url.searchParams.set("source", source.id);
    url.searchParams.set("sourceRevision", String(source.revision));
  }
  window.history.pushState({}, "", url);
  window.dispatchEvent(new window.PopStateEvent("popstate"));
}

export async function openRecent(item: RecentItem) {
  const { kind, id } = item;
  switch (kind) {
    case "thread": return openWorkLocation("chat", "thread", id);
    case "source": return openWorkLocation("sources", "source", id);
    case "notebook": return openWorkLocation("notebooks", "nb", id);
    case "artifact_ref": return openWorkLocation("briefs", "artifact", id);
    case "matchup_dossier": return openWorkLocation("matchups", "md", id);
    case "comparison_board": return openWorkLocation("boards", "board", "cmp-" + id.replace(/^obj-/, ""));
    case "ranked_board": return window.location.assign("/board?id=" + encodeURIComponent(id));
    case "report": return window.location.assign("/compose?id=" + encodeURIComponent(id));
    case "board": {
      const [{ listBoards }, { boardObjectMapping }] = await Promise.all([import("./boards"), import("./board-objects")]);
      const board = listBoards().find(board => boardObjectMapping(board.id) === id);
      if (board) return openWorkLocation("boards", "board", board.id);
      break;
    }
  }
  const saved = await fetchOwnedObject(id);
  if (!saved || saved.archived) throw new Error("Work unavailable");
  if (saved.kind === "trade_scenario") {
    const trade = saved.payload as TradeConstructionSeed;
    const { adoptTradeDraft } = await import("./trade-draft");
    adoptTradeDraft(trade.legs, trade.season, id);
    return openTradeInWorkbench(trade);
  }
  if (saved.kind === "cap_scenario") {
    const cap = saved.payload as CapScenarioSeed & { surface?: string };
    if (cap.surface === "scenario_simulator") return openWorkLocation("scenarios", "object", id);
    const { adoptCapDraft } = await import("./cap-draft");
    adoptCapDraft(cap.team, cap.season, id);
    return openCapScenarioInWorkbench(cap);
  }
  window.location.assign("/s/" + encodeURIComponent(saved.read_token));
}
