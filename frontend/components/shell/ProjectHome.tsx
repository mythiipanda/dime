"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowsLeftRightIcon, BankIcon, ChartBarIcon, ChartLineIcon, ChatCircleIcon, FileTextIcon,
  CaretDownIcon, CheckIcon, NotebookIcon, PaperclipIcon, PlusIcon, SquaresFourIcon, TableIcon, TargetIcon,
} from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Skeleton } from "@/components/ds/Skeleton";
import { recentItems, type RecentItem } from "@/lib/analyst-projects";
import { listChatDrafts, type ChatDraft } from "@/lib/chat-drafts";
import type { ThreadInfo } from "@/lib/api";
import { listSources, sourceLabels, type SourceSnapshot, type SourceSummary } from "@/lib/integrations";
import { SourceForm } from "@/components/sources/SourceForm";
import { openWorkLocation } from "@/lib/open-work";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ProjectMenu } from "./ProjectMenu";
import { BostonExample } from "./BostonExample";
import { desktopApp, openDesktopSettings } from "@/lib/desktop";
import type { ObjectMetadata } from "@/lib/objects-client";
import { listValidatedObjects } from "../object-listing";
import { useDraftNotebooks } from "../useNotebookEditor";
import type { ShellTab } from "@/lib/shell-navigation";
import type { ProjectIndex } from "./useProjects";

const starts = [
  { title: "Research", action: "Compare players", tab: "compare", icon: ChartLineIcon },
  { title: "Scouting", action: "Study a matchup", tab: "scout", icon: TargetIcon },
  { title: "Roster moves", action: "Test a trade", tab: "trades", icon: ArrowsLeftRightIcon },
] as const;

const kinds: Record<string, [string, typeof FileTextIcon]> = {
  thread: ["Conversation", ChatCircleIcon],
  notebook: ["Notebook", NotebookIcon],
  source: ["Source", PaperclipIcon],
  trade_scenario: ["Trade", ArrowsLeftRightIcon],
  cap_scenario: ["Cap scenario", BankIcon],
  artifact_ref: ["Evidence", ChartBarIcon],
  ranked_board: ["Draft board", TableIcon],
  board: ["Board", TableIcon],
  comparison_board: ["Comparison", TableIcon],
  matchup_dossier: ["Matchup", TargetIcon],
  report: ["Report", FileTextIcon],
  custom_workflow: ["Workflow", FileTextIcon],
  workflow_template: ["Template", FileTextIcon],
};

type Props = {
  index: ProjectIndex;
  thread?: string;
  threads: ThreadInfo[];
  composer: ReactNode;
  navigate: (tab: ShellTab) => void;
  open: (item: RecentItem) => Promise<void>;
};

function sourceEntry(item: SourceSummary): RecentItem {
  const rows = item.row_count.toLocaleString();
  const detail = [sourceLabels[item.kind], item.columns.length && !["note", "film", "pdf", "md", "txt"].includes(item.kind)
    ? `${rows} ${item.row_count === 1 ? "row" : "rows"}` : null, `Version ${item.revision}`].filter(Boolean).join(" · ");
  return { id: item.id, title: item.title, updated: item.updated_at, kind: "source", detail };
}

function startTrigger(index: number, action: string, onClick?: () => void) {
  const { title, icon: Icon } = starts[index];
  return <button key={title} type="button" aria-label={`${title} ${action}`} onClick={onClick}>
    <Icon size={20} aria-hidden="true" />
    <span><strong>{title}</strong>{" "}<span>{action}</span></span>
  </button>;
}

function openSource(source: SourceSnapshot) {
  openWorkLocation("sources", "source", source.id);
}

export function WarehouseSetup() {
  return desktopApp ?
    <button type="button" className="text-accent-ink hover:underline" onClick={openDesktopSettings}>Add an NBA warehouse</button> :
    <a className="text-accent-ink hover:underline" href="https://github.com/mythiipanda/dime#run-against-the-warehouse" target="_blank" rel="noreferrer">NBA warehouse setup</a>;
}

export function ImportStarts({ navigate }: Pick<Props, "navigate">) {
  return <nav className="project-starts" aria-label="Start an analysis">
    {startTrigger(0, "Rank and compare", () => navigate("compare"))}
    {startTrigger(1, "Review film notes", () => navigate("scout"))}
    {startTrigger(2, "Plan payroll", () => navigate("cap"))}
  </nav>;
}

function useRecentWork(index: ProjectIndex, threads: ThreadInfo[], currentThread?: string) {
  const project = index.current;
  const [work, setWork] = useState<{ id: string; entries: ObjectMetadata[]; sources: RecentItem[]; drafts: ChatDraft[]; error: boolean }>();
  useEffect(() => {
    if (!project) return;
    const controller = new AbortController();
    const request = async () => {
      const [objects, sources] = await Promise.all([
        listValidatedObjects(undefined, "Couldn’t load saved work.", false, controller.signal).catch(() => null),
        listSources(project.id, controller.signal).catch(() => null),
      ]);
      if (controller.signal.aborted) return;
      setWork({
        id: project.id, entries: objects ?? [],
        sources: (sources ?? []).map(sourceEntry),
        drafts: listChatDrafts(project.id).filter(draft => draft.id !== currentThread),
        error: !objects || !sources,
      });
    };
    void request();
    return () => controller.abort();
  }, [project, currentThread]);
  if (!project || work?.id !== project.id) return null;
  return { items: recentItems(project, index.projects, threads, work.entries, work.sources, work.drafts), error: work.error };
}

function recentDate(raw: string) {
  const value = new Date(raw);
  if (!Number.isFinite(value.getTime())) return "";
  const today = new Date();
  return value.toDateString() === today.toDateString()
    ? value.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : value.toLocaleDateString(undefined, { month: "short", day: "numeric", year: today.getFullYear() !== value.getFullYear() ? "numeric" : undefined });
}

function RecentWork({ items, open }: { items: RecentItem[]; open: Props["open"] }) {
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState("");
  const [menu, setMenu] = useState(false);
  const [failed, setFailed] = useState("");
  const options = [...new Set(items.map(item => item.kind))];
  const active = options.includes(filter) ? filter : "";
  const drafts = useDraftNotebooks();
  const displayed = active ? items.filter(item => item.kind === active) : items;
  const hasDraft = (item: RecentItem) => !!item.draft || drafts.has(item.id);
  const matches = [...displayed].sort((a, b) => Number(hasDraft(b)) - Number(hasDraft(a)));
  return <>
    <div className="project-section-title">
      <h2>Recent work</h2>
      {options.length > 1 && <Popover open={menu} onOpenChange={setMenu}>
        <PopoverTrigger asChild>
          <Button variant="quiet" size="sm" className="text-ink-2" aria-label={`Filter recent work, ${kinds[active]?.[0] ?? "All types"}`}>
            {kinds[active]?.[0] ?? "All types"}<CaretDownIcon size={16} aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="project-menu w-48" aria-label="Filter by type">
          {["", ...options].map(kind => <Button key={kind} variant="quiet" aria-pressed={active === kind} onClick={() => {
            setFilter(kind);
            setExpanded(false);
            setMenu(false);
          }}>
            {kind ? kinds[kind]?.[0] ?? kind : "All types"}
            {active === kind && <CheckIcon className="ml-auto" size={16} aria-hidden="true" />}
          </Button>)}
        </PopoverContent>
      </Popover>}
    </div>
    {failed && <p className="py-2 text-ui text-red" role="alert">{failed}</p>}
    {matches.slice(0, expanded ? undefined : 6).map(item => {
      const [label, Icon] = kinds[item.kind] ?? ["Document", FileTextIcon];
      const dashboard = item.kind === "notebook" && !!item.pins;
      const detail = dashboard ? `Notebook · ${item.pins} pinned ${item.pins === 1 ? "result" : "results"}` : item.detail || label;
      return <div className="project-entry" key={item.kind + item.id}>
        <button type="button" className="project-recent" onClick={() => {
          setFailed("");
          void open(item).catch(() => setFailed(`Couldn’t open “${item.title}”. Reload the project and try again.`));
        }}>
          <Icon size={20} aria-hidden="true" />
          <span><strong title={item.title}>{item.title}</strong><span>
            {hasDraft(item) && <span className="font-medium text-orange">{item.draft ? "Unsent" : "Unsaved"} draft · </span>}{detail}<time className="compact-time" dateTime={item.updated}> · {recentDate(item.updated)}</time>
          </span></span>
        </button>
        {dashboard && <Button variant="quiet" size="sm" className="project-dashboard" aria-label={`Open dashboard for ${item.title}`}
          onClick={() => openWorkLocation("dashboards", "nb", item.id)}>
          <SquaresFourIcon size={16} aria-hidden="true" /><span>Dashboard</span>
        </Button>}
        <time className="entry-time" dateTime={item.updated}>{recentDate(item.updated)}</time>
      </div>;
    })}
    {matches.length > 6 && <Button size="sm" className="mt-3" variant="quiet" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
      {expanded ? "Show less" : `View all (${matches.length})`}
    </Button>}
  </>;
}

export function ProjectHome({ index, thread, threads, navigate, open, composer }: Props) {
  const work = useRecentWork(index, threads, thread);
  const project = index.current;
  return <div className="project-home">
    <div className="project-heading">
      <h1 aria-label={project?.name ?? "Your workspace"}><ProjectMenu index={index} heading /></h1>
      {project && <SourceForm projectId={project.id} onSaved={openSource} trigger={
        <Button size="sm" variant="quiet" className="project-add"><PlusIcon size={16} aria-hidden="true" />Add source</Button>
      } />}
    </div>
    <div className="project-launch">
      {composer}
      {index.checkingData || (!project && !index.error) ? <div className="project-starts" role="status" aria-label="Loading analysis tools">
        {starts.map(item => <Skeleton key={item.tab} className="h-12" />)}
      </div> : index.error && !project ? null : index.importsOnly ? <ImportStarts navigate={navigate} /> : <nav className="project-starts" aria-label="Start an analysis">
        {starts.map(({ action, tab }, i) => startTrigger(i, action, () => navigate(tab)))}
      </nav>}
    </div>
    <section aria-label="Recent work">
      {project && work && !work.items.length && !work.error && !index.error
        ? <BostonExample key={project.id} projectId={project.id} />
        : <RecentWork key={project?.id} items={work?.items ?? []} open={open} />}
      {(index.error || work?.error) && <div className="project-notice" role="alert">
        <span>{index.error || "Couldn’t load all your recent work."}</span>
        <Button size="sm" onClick={index.reload}>Retry</Button>
      </div>}
      {!work && !index.error && <div role="status" aria-label="Loading recent work" className="mt-6 grid gap-3">
        <Skeleton className="h-5 w-48" /><Skeleton className="h-5 w-64 max-w-full" />
      </div>}
    </section>
    {index.importsOnly && <p className="project-data">Using imported sources. <WarehouseSetup /></p>}
  </div>;
}
