import type { DimeProvenance } from "./provenance-types";

export interface ChartSeriesPayload {
  name: string;
  values: Array<number | null>;
  valueLabels?: Array<string | number | null>;
  tone?: ChartTone;
  unit?: string;
  rollingAverageWindow?: number;
}

export type ChartTone = "ink" | "muted" | "accent" | "good" | "warn";

export interface ChartMark {
  value: number;
  label: string;
}

export interface ChartAnnotation {
  index: number;
  text: string;
}

export interface HistogramBinPayload {
  start: number;
  end: number;
  count: number | null;
}

export interface TimelineEventPayload {
  date: string;
  label: string;
  value?: number;
  valueLabel?: string;
  detail?: string;
  highlight?: boolean;
}

export interface PlayerCardSectionPayload {
  label: string;
  sourceRef: string;
  sourceRow: number;
  metrics?: Array<{ column: string; label: string; value: number | null; unit?: string }>;
  fields?: Array<{ column: string; label: string; value: string | null }>;
  provenance?: DimeProvenance;
}

export interface MemoSectionPayload {
  heading: string;
  body: string;
  anchors?: Array<MemoAnchor>;
}

export interface MemoAnchor {
  ref: string;
  row: number;
  columns: Array<string>;
}

export interface TradeVerdictTeamPayload {
  team: string;
  playersOut: Array<string>;
  playersIn: Array<string>;
  playersOutDetail?: Array<TradeVerdictPlayerSalaryPayload>;
  playersInDetail?: Array<TradeVerdictPlayerSalaryPayload>;
  outgoing?: number;
  outgoingMatching?: number;
  incoming?: number;
  payrollBefore?: number;
  payrollAfter?: number | null;
  payrollAfterKnown?: number | null;
  payrollAfterUpperBound?: number | null;
  allowedIncoming?: number;
  matchingMargin?: number | null;
  capRoomAfter?: number | null;
  capRoomAfterUpperBound?: number | null;
  taxRoomAfter?: number | null;
  taxRoomAfterUpperBound?: number | null;
  apron1Room?: number | null;
  apron1RoomUpperBound?: number | null;
  apron2Room?: number | null;
  apron2RoomUpperBound?: number | null;
  hardCapLines?: Array<TradeVerdictHardCapLinePayload>;
  matchRule?: string;
  hardCap?: string;
  overApron1?: boolean;
  overApron2?: boolean;
  matchingFailed?: boolean | null;
  aggregates?: boolean;
  tpeCreation?: { amount: number; condition?: string };
  picksOut?: Array<{ year: number; round: number; swap?: boolean; protection?: string }>;
  picksIn?: Array<{ year: number; round: number; swap?: boolean; protection?: string }>;
}

export interface TradeVerdictPlayerSalaryPayload {
  player: string;
  salary: number;
  baseSalary?: number;
  tradeKickerAmount?: number;
}

export interface TradeVerdictHardCapLinePayload {
  apron: string;
  amount: number;
  room: number | null;
  room_upper_bound?: number;
  violated: boolean | null;
  causes?: Array<string>;
}

export interface TradeVerdictCapLinesPayload {
  cap: number;
  tax: number;
  apron1: number;
  apron2: number;
  source?: string;
  projected?: boolean;
  season?: string;
}

export interface TradeVerdictDecisiveMarginPayload {
  team: string;
  rule: string;
  margin: number;
  incoming?: number;
  allowedIncoming?: number;
  payrollAfter?: number;
  line?: number;
  causes?: Array<string>;
}

export interface TableArtifactPayload {
  kind: "table";
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  columns: Array<{ key: string; label: string; numeric?: boolean; sparkline?: boolean }>;
  rows: Array<Array<string | number | null | Array<number>>>;
  footnote?: string;
}

export interface CompareArtifactPayload {
  kind: "compare";
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  aName: string;
  bName: string;
  rows: Array<{ label: string; a: number; b: number }>;
}

export interface ChartArtifactPayload {
  kind: "chart";
  title: string;
  subtitle?: string;
  variant?: "line" | "bar" | "percentile";
  source?: string;
  provenance?: DimeProvenance;
  series: Array<ChartSeriesPayload>;
  footnote?: string;
  unit?: string;
  xLabels?: Array<string>;
  xLabel?: string;
  yLabel?: string;
  marks?: Array<ChartMark>;
  annotations?: Array<ChartAnnotation>;
  labelValues?: boolean;
}

export interface HistogramArtifactPayload {
  kind: "histogram";
  title: string;
  subtitle?: string;
  source?: string;
  provenance?: DimeProvenance;
  bins: Array<HistogramBinPayload>;
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  footnote?: string;
}

export interface ShotChartArtifactPayload {
  kind: "shot_chart";
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  zones: Array<{ x: number; y: number; att: number; pct: number; label?: string; zone?: string; league_pct?: number; makes?: number; delta?: number }>;
  footnote?: string;
}

export interface ScatterArtifactPayload {
  kind: "scatter";
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  xLabel: string;
  yLabel: string;
  points: Array<{ label: string; x: number; y: number; highlight?: boolean; labelFew?: boolean }>;
  xMid?: number;
  yMid?: number;
  footnote?: string;
}

export interface TimelineArtifactPayload {
  kind: "timeline";
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  events: Array<TimelineEventPayload>;
  xLabel?: string;
  yLabel?: string;
  footnote?: string;
}

export interface PlayerCardArtifactPayload {
  kind: "player_card";
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  playerName: string;
  team?: string;
  sourceRef: string;
  sourceRow: number;
  nameColumn: string;
  teamColumn?: string;
  metrics: Array<{ column: string; label: string; value: number | null; unit?: string }>;
  sections?: Array<PlayerCardSectionPayload>;
}

export interface TeamCardArtifactPayload {
  kind: "team_card";
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  teamName: string;
  sourceRef: string;
  sourceRow: number;
  nameColumn: string;
  metrics: Array<{ column: string; label: string; value: number | null; unit?: string }>;
  sections?: Array<PlayerCardSectionPayload>;
}

export interface MemoArtifactPayload {
  kind: "memo";
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  subtitle?: string;
  text: string;
  sections?: Array<MemoSectionPayload>;
  footnote?: string;
}

export interface TradeVerdictArtifactPayload {
  kind: "trade_verdict";
  construction?: import("@/lib/workbench-navigation").TradeConstructionSeed;
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  legal: boolean | null;
  issues?: Array<string>;
  teams: Array<TradeVerdictTeamPayload>;
  capLines?: TradeVerdictCapLinesPayload;
  decisiveMargin?: TradeVerdictDecisiveMarginPayload;
  checks?: Array<{ rule: string; note?: string }>;
  evaluationTool?: string;
  sourceRef: string;
}

export interface CapSummaryArtifactPayload {
  kind: "cap_summary";
  construction?: import("@/lib/workbench-navigation").CapScenarioSeed;
  title: string;
  source?: string;
  provenance?: DimeProvenance;
  team: string;
  season?: string;
  payrollBefore: number;
  payrollAfter: number;
  delta?: number;
  capRoom?: number;
  capRoomBefore?: number;
  taxRoom?: number;
  roomApron1?: number;
  roomApron2?: number;
  teamSalaryBefore?: number;
  teamSalaryAfter?: number;
  capHoldsAfter?: number;
  rosterChargesAfter?: number;
  rosterBefore?: number;
  rosterAfter?: number;
  overTax?: boolean;
  overApron1?: boolean;
  overApron2?: boolean;
  hardCap?: string;
  issues?: Array<string>;
  steps?: Array<{ kind: string; detail: string; delta?: number; payroll?: number }>;
  restrictions?: Array<{ threshold: string; rule: string }>;
  evaluationTool?: string;
  sourceRef: string;
}

export interface ReportLinkArtifactPayload {
  kind: "report_link";
  title: string;
  object_id: string;
  source?: string;
  provenance?: DimeProvenance;
}

export interface NotebookLinkArtifactPayload {
  kind: "notebook_link";
  title: string;
  object_id: string;
  dashboard?: true;
  source?: string;
  provenance?: DimeProvenance;
}

export type DimeArtifact =
  | TableArtifactPayload
  | CompareArtifactPayload
  | ChartArtifactPayload
  | HistogramArtifactPayload
  | ShotChartArtifactPayload
  | ScatterArtifactPayload
  | TimelineArtifactPayload
  | PlayerCardArtifactPayload
  | TeamCardArtifactPayload
  | MemoArtifactPayload
  | TradeVerdictArtifactPayload
  | CapSummaryArtifactPayload
  | ReportLinkArtifactPayload
  | NotebookLinkArtifactPayload;
