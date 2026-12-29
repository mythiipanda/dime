import dynamic from "next/dynamic";
import { Skeleton } from "../ds/Skeleton";
import { ChatView } from "./ChatView";
import { ViewErrorBoundary } from "./ViewErrorBoundary";
import type { ShellTab } from "../../lib/shell-navigation";
import type { CapScenarioSeed, TradeConstructionSeed } from "../../lib/workbench-navigation";
import type { ViewContext } from "../../lib/view-context";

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

type ShellContentProps = {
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
  return (
    <div className="dime-content">
      <ViewErrorBoundary resetKey={`${tab}:${thread}:${locationKey}`} onHome={newChat}>
        {tab === "chat" && thread && (
          <ChatView
            key={`${thread}-${replay ?? "live"}`}
            thread={replay ? `replay:${replay}:${thread}` : thread}
            replay={replay}
            skipHistory={!!replay || isFreshThread(thread)}
            onRunDone={onRunDone}
            onRunStart={replay ? undefined : onRunStart}
            workflowRequest={workflowRequest?.thread === thread ? workflowRequest : null}
            onWorkflowConsumed={onWorkflowConsumed}
          />
        )}
        {tab === "workflows" && <WorkflowsPanel onRun={runWorkflow} />}
        {tab === "boards" && <BoardsPanel boardId={boardId} onOpen={openBoard} onAsk={askBoard} />}
        {tab === "notebooks" && <NotebooksPanel notebookId={notebookId} onOpen={(id) => openNotebook(id)} />}
        {tab === "today" && <HomeView onAsk={() => navigate("workflows")} onMorningAsk={askBoard} />}
        {tab === "briefs" && <LibraryView onThread={pick} onBoard={openBoard} onAsk={newChat} />}
        {tab === "data" && <DataView />}
        {tab === "trades" && <div className="tools-view"><TradesView key={viewKey} seed={tradeSeed} /></div>}
        {tab === "compare" && <div className="tools-view"><CompareView key={viewKey} onOpenBoard={openBoard} /></div>}
        {tab === "draft" && <div className="tools-view"><DraftView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "matchups" && <div className="tools-view"><MatchupsView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "scout" && <div className="tools-view"><ScoutView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "cap" && <div className="tools-view"><CapSheetView key={viewKey} seed={capSeed} /></div>}
        {tab === "league" && <div className="tools-view"><LeagueCapView key={viewKey} /></div>}
        {tab === "planner" && <div className="tools-view"><PlannerView /></div>}
        {tab === "scenarios" && <div className="tools-view"><ScenarioSimulatorView key={viewKey} /></div>}
        {tab === "history" && <div className="tools-view"><HistoryView key={viewKey} onAsk={askBoard} /></div>}
        {tab === "awards" && <div className="tools-view"><AwardsView onAsk={askBoard} /></div>}
      </ViewErrorBoundary>
    </div>
  );
}
