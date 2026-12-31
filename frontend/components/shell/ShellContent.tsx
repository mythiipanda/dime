import dynamic from "next/dynamic";
import { useRef } from "react";
import { toast } from "sonner";
import type { SourceSnapshot } from "@/lib/integrations";
import type { ThreadInfo } from "@/lib/api";
import { openRecent, openWorkLocation } from "@/lib/open-work";
import { viewLabel } from "@/lib/shell-navigation";
import { Button } from "../ds/Button";
import { ProjectHome, ImportStarts, WarehouseSetup } from "./ProjectHome";
import type { ProjectIndex } from "./useProjects";
import { Skeleton } from "../ds/Skeleton";
import { ChatView } from "./ChatView";
import { ViewErrorBoundary } from "./ViewErrorBoundary";
import type { ShellTab } from "../../lib/shell-navigation";
import type { CapScenarioSeed, TradeConstructionSeed } from "../../lib/workbench-navigation";
import type { ViewContext } from "../../lib/view-context";

const needsWarehouse = new Set<ShellTab>(["compare", "scout", "trades", "cap", "league", "draft", "today", "planner", "scenarios", "history", "matchups", "awards", "data"]);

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

const SpreadsheetWorkspace = dynamic(() => import("../analysis/SpreadsheetWorkspace").then(module => module.SpreadsheetWorkspace), { loading: RouteLoading });
const FilmRoom = dynamic(() => import("../sources/FilmRoom").then(module => module.FilmRoom), { loading: RouteLoading });
const SourcesPanel = dynamic(() => import("../sources/SourcesPanel").then(module => module.SourcesPanel), { loading: RouteLoading });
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

type ShellContentProps = {
  index: ProjectIndex;
  selection?: ViewContext;
  threads: ThreadInfo[];
  agentOpen: boolean;
  closeAgent: () => void;
  tab: ShellTab;
  thread: string;
  locationKey: string;
  viewKey: string;
  newChat: () => void;
  replay: string | null;
  isFreshThread: (thread: string) => boolean;
  onRunDone: (question: string) => void;
  onRunStart: (question: string) => void;
  workflowRequest: { thread: string; text: string } | null;
  onWorkflowConsumed: () => void;
  runWorkflow: (text: string) => void;
  boardId: string | null;
  openBoard: (id: string | null) => void;
  askBoard: (text: string, context?: ViewContext) => void;
  notebookId: string | null;
  openNotebook: (id: string | null) => void;
  navigate: (nextTab: ShellTab) => void;
  pick: (id: string) => void;
  tradeSeed: TradeConstructionSeed | null;
  capSeed: CapScenarioSeed | null;
};

export function ShellContent(props: ShellContentProps) {
  const { tab, thread, locationKey, viewKey, newChat, replay, isFreshThread, onRunDone, onRunStart, workflowRequest, onWorkflowConsumed, runWorkflow, boardId, openBoard, askBoard, notebookId, openNotebook, navigate, pick, tradeSeed, capSeed } = props;
  const { index, threads, agentOpen, closeAgent } = props;
  const opening = useRef(false);
  const sourceNotebook = async (source: SourceSnapshot) => {
    if (opening.current) return;
    opening.current = true;
    try {
      const { createStoredNotebook } = await import("@/lib/notebook-store");
      const book = await createStoredNotebook(source.title.slice(0, 160), [{
        kind: "sql", id: crypto.randomUUID(), source: `SELECT * FROM src_${source.id}_v${source.revision}`,
        dashboard: { display: "table", title: source.title.slice(0, 120) }
      }]);
      openNotebook(book.id);
    } catch {
      toast.error("Couldn’t open a notebook for this source. Try again.");
    } finally {
      opening.current = false;
    }
  };
  const selection = props.selection;
  const showingChat = tab === "chat" || tab === "project";
  const project = index.current;
  const params = new URLSearchParams(locationKey);
  const tool = !params.has("fixture") && !replay && needsWarehouse.has(tab);
  const localData = tool && (index.importsOnly || params.get("files") === "1");
  const needsProject = localData || (tool && tab === "scenarios");
  const label = viewLabel(tab, localData);
  const sourceId = params.get("source");
  const revision = params.get("sourceRevision");
  const analysis = (tab === "cap" || tab === "compare") && params.has("analysis")
    ? { book: params.get("nb") ?? "", group: params.get("analysis") ?? "" } : undefined;
  const chat = thread && (showingChat || agentOpen) ? <ChatView
            key={`${thread}-${replay ?? "live"}`}
            thread={replay ? `replay:${replay}:${thread}` : thread}
            replay={replay}
            skipHistory={!!replay || isFreshThread(thread)}
            onRunDone={onRunDone}
            onRunStart={replay ? undefined : onRunStart}
            workflowRequest={workflowRequest?.thread === thread ? workflowRequest : null}
            onWorkflowConsumed={onWorkflowConsumed}
            projectIndex={index}
            besideTool={showingChat ? undefined : { onClose: closeAgent, onExpand: () => navigate("chat") }}
            selection={showingChat ? undefined : selection}
            renderStart={tab === "project" ? composer =>
              <ProjectHome index={index} thread={thread} threads={threads} composer={composer} navigate={navigate} open={openRecent} />
              : undefined}
          /> : null;
  return (
    <div className="workspace-split">
      <div className="dime-content" key={showingChat ? "conversation" : "tool"}>
      <ViewErrorBoundary resetKey={`${tab}:${thread}:${locationKey}`} onHome={newChat}>
        {needsProject && !project && index.error ? <div className="workspace-page flex flex-wrap items-center gap-3" role="alert">
          <p className="text-ui text-ink-2">{index.error}</p><Button size="sm" onClick={index.reload}>Retry</Button>
        </div> : (tool && index.checkingData) || (needsProject && !project) ? <ToolRouteLoading /> :
        localData && project && tab === "scout" ? <FilmRoom projectId={project.id} projects={index.projects} sourceId={sourceId} sourceRevision={revision} /> :
        localData && project && (tab === "compare" || tab === "cap") ? <SpreadsheetWorkspace
          key={`${tab}:${project.id}:${sourceId}:${revision}:${analysis?.book}:${analysis?.group}`} tab={tab} projectId={project.id}
          sourceId={sourceId} revision={revision} analysis={analysis}
        /> : localData ? <div className="project-home">
          <h1>{label}</h1>
          <p className="text-body text-ink-2">This view needs an NBA warehouse. You can use these tools with your own files.</p>
          <ImportStarts navigate={navigate} />
          <WarehouseSetup />
        </div> : <>
        {showingChat && chat}
        {tab === "sources" && (project ? <SourcesPanel
          projectId={project.id} sourceId={sourceId} sourceRevision={revision}
          onOpen={id => openWorkLocation("sources", "source", id)}
          onNotebook={sourceNotebook} onChange={index.reload}
        /> : index.error ? <p role="alert" className="workspace-page">{index.error}</p> : <RouteLoading />)}
        {tab === "workflows" && <WorkflowsPanel onRun={runWorkflow} />}
        {tab === "boards" && (project || replay || (index.error && boardId?.startsWith("board-")) ? <BoardsPanel key={project?.id} project={project} projects={index.projects} boardId={boardId} onOpen={openBoard} onAsk={askBoard} />
          : index.error ? <p className="workspace-page" role="alert">{index.error}</p> : <RouteLoading />)}
        {(tab === "notebooks" || tab === "dashboards") && <NotebooksPanel
          importsOnly={index.importsOnly} projectId={project?.id} projects={index.projects} notebookId={notebookId} dashboard={tab === "dashboards"}
          onOpen={id => openWorkLocation(tab, "nb", id)} onSwitch={id => openWorkLocation(tab === "notebooks" ? "dashboards" : "notebooks", "nb", id)}
        />}
        {tab === "today" && <HomeView onAsk={() => navigate("workflows")} onMorningAsk={askBoard} />}
        {tab === "briefs" && <LibraryView index={index} onThread={pick} onBoard={openBoard} onAsk={newChat} />}
        {tab === "data" && <DataView />}
        {tab === "trades" && <div className="tools-view"><TradesView key={`${viewKey}-${project?.id ?? "loading"}`} projectId={project?.id ?? null} seed={tradeSeed} /></div>}
        {tab === "compare" && <div className="tools-view"><CompareView key={`${viewKey}-${project?.id ?? "loading"}`} projectId={project?.id ?? null} onOpenBoard={openBoard} /></div>}
        {tab === "draft" && <div className="tools-view"><DraftView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "matchups" && <div className="tools-view"><MatchupsView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "scout" && <div className="tools-view"><ScoutView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "cap" && <div className="tools-view"><CapSheetView key={`${viewKey}-${project?.id ?? "loading"}`} projectId={project?.id ?? null} seed={capSeed} /></div>}
        {tab === "league" && <div className="tools-view"><LeagueCapView key={viewKey} /></div>}
        {tab === "planner" && <div className="tools-view"><PlannerView /></div>}
        {tab === "scenarios" && <div className="tools-view"><ScenarioSimulatorView key={`${viewKey}-${project?.id}`} project={project} projects={index.projects} /></div>}
        {tab === "history" && <div className="tools-view"><HistoryView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "awards" && <div className="tools-view"><AwardsView onAsk={askBoard} /></div>}
        </>}
      </ViewErrorBoundary>
      </div>
      {!showingChat && agentOpen && <ViewErrorBoundary resetKey={thread} onHome={closeAgent}>{chat}</ViewErrorBoundary>}
    </div>
  );
}
