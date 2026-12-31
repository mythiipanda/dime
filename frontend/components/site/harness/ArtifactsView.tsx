"use client";

import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { Skeleton } from "@/components/ds/Skeleton";
import { Surface } from "@/components/ds/Panel";
import { useEffect, useState } from "react";
import { mintObject, shareLink as objectShareLink } from "@/lib/objects-client";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import type { ChartSeries } from "@/components/dime/ArtifactChart";
import ArtifactCompare from "@/components/dime/ArtifactCompare";
import ArtifactTradeVerdict from "@/components/dime/ArtifactTradeVerdict";
import { tradeVerdictLabel } from "@/lib/trade-terms";
import ArtifactCapSummary from "@/components/dime/ArtifactCapSummary";
import ArtifactShell from "@/components/dime/ArtifactShell";
import ArtifactShotChart from "@/components/dime/ArtifactShotChart";
import ArtifactTable from "@/components/dime/ArtifactTable";
import ArtifactTimeline from "@/components/dime/ArtifactTimeline";
import ArtifactMemo from "@/components/dime/ArtifactMemo";
import ArtifactPlayerCard from "@/components/dime/ArtifactPlayerCard";
import { ReportLinkCard } from "@/components/dime/ReportLinkCard";
import { NotebookLinkCard } from "@/components/dime/NotebookLinkCard";
import ArtifactTeamCard from "@/components/dime/ArtifactTeamCard";
import OpenInViewButton, { VIEW_LABELS } from "@/components/dime/OpenInViewButton";
import { navigateToView, viewTargetForArtifact } from "@/lib/open-in-view";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { Button } from "@/components/ds/Button";
import { WorkbenchOpenButton } from "@/components/dime/WorkbenchOpenButton";
import PinButton from "@/components/dime/PinButton";
import { KIND_ICONS } from "@/components/dime/ArtifactShell";
import { openCapScenarioInWorkbench, openTradeInWorkbench } from "@/lib/workbench-navigation";
import { CaretRightIcon, ShareNetworkIcon, XIcon } from "@phosphor-icons/react";
import {
  memoToMarkdown,
  originPhrase,
  toolLabelFor,
  undeclaredProvenance,
  type ChartSeriesPayload,
  type DimeArtifact,
  type DimeProvenance,
  type ProvenanceEvidence,
} from "@/lib/dime-stream";

function ArtifactChartLoading() {
  return <div role="status" aria-label="Loading chart" className="p-4"><Skeleton className="h-40 w-full" /></div>;
}

const ArtifactChart = dynamic(() => import("@/components/dime/ArtifactChart"), { loading: ArtifactChartLoading });
const ArtifactHistogram = dynamic(() => import("@/components/dime/ArtifactChart").then(module => module.ArtifactHistogram), { loading: ArtifactChartLoading });
const ArtifactScatter = dynamic(() => import("@/components/dime/ArtifactScatter"), { loading: ArtifactChartLoading });

function toChartSeries(series: ChartSeriesPayload[]): ChartSeries[] {
  return series
    .filter((s) => s.values.length > 0)
    .map((s) => ({
      name: s.name,
      values: s.values,
      ...(s.valueLabels ? { valueLabels: s.valueLabels } : {}),
      ...(s.tone ? { tone: s.tone } : {}),
      ...(s.rollingAverageWindow ? { rollingAverageWindow: s.rollingAverageWindow } : {}),
    }));
}

export function ArtifactBody({ artifact }: { artifact: DimeArtifact }) {
  if (artifact.kind === "memo") return artifact.sections ? <ArtifactMemo artifact={artifact} /> : <div className="p-4"><p className="whitespace-pre-wrap text-ui leading-relaxed text-ink">{artifact.text}</p></div>;
  if (artifact.kind === "player_card") return <ArtifactPlayerCard artifact={artifact} />;
  if (artifact.kind === "team_card") return <ArtifactTeamCard artifact={artifact} />;
  if (artifact.kind === "trade_verdict") return <ArtifactTradeVerdict artifact={artifact} />;
  if (artifact.kind === "cap_summary") return <ArtifactCapSummary artifact={artifact} />;
  if (artifact.kind === "table") {
    return <ArtifactTable columns={artifact.columns} rows={artifact.rows} title={artifact.title} footnote={artifact.footnote} />;
  }
  if (artifact.kind === "compare") {
    return (
      <ArtifactCompare
        rows={artifact.rows.map((r) => ({
          label: r.label,
          a: r.a,
          b: r.b,
          fmt: (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1)),
        }))}
        aName={artifact.aName}
        bName={artifact.bName}
      />
    );
  }
  if (artifact.kind === "chart") {
    const series = toChartSeries(artifact.series);
    if (!series.length) return null;
    return (
      <ArtifactChart
        title={artifact.title}
        series={series}
        footnote={artifact.footnote}
        unit={artifact.unit}
        xLabels={artifact.xLabels}
        subtitle={artifact.subtitle}
        variant={artifact.variant}
        xLabel={artifact.xLabel}
        yLabel={artifact.yLabel}
        marks={artifact.marks}
        annotations={artifact.annotations}
        labelValues={artifact.labelValues}
      />
    );
  }
  if (artifact.kind === "histogram") {
    if (!artifact.bins.length) return null;
    return (
      <ArtifactHistogram
        title={artifact.title}
        bins={artifact.bins}
        subtitle={artifact.subtitle}
        unit={artifact.unit}
        xLabel={artifact.xLabel}
        yLabel={artifact.yLabel}
        footnote={artifact.footnote}
      />
    );
  }
  if (artifact.kind === "shot_chart") {
    if (!artifact.zones.length) return null;
    return <ArtifactShotChart zones={artifact.zones} footnote={artifact.footnote} />;
  }
  if (artifact.kind === "timeline") {
    if (!artifact.events.length) return null;
    return (
      <ArtifactTimeline
        title={artifact.title}
        events={artifact.events}
        xLabel={artifact.xLabel}
        yLabel={artifact.yLabel}
        footnote={artifact.footnote}
      />
    );
  }
  if (artifact.kind === "scatter") {
    if (!artifact.points.length) return null;
    return (
      <ArtifactScatter
        title={artifact.title}
        xLabel={artifact.xLabel}
        yLabel={artifact.yLabel}
        points={artifact.points}
        xMid={artifact.xMid}
        yMid={artifact.yMid}
        footnote={artifact.footnote}
      />
    );
  }
  return null;
}

function ProvenanceRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-[92px] shrink-0 text-ink-3">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-ink-2">{children}</dd>
    </div>
  );
}

function capabilityText(raw: string | undefined): string {
  if (!raw) return "Not declared by the source";
  return raw.split(/\s+\+\s+/).map(part => {
    const label = toolLabelFor(part, "ok");
    return label === "Looked up data" ? part.replace(/_/g, " ") : label;
  }).join(" + ");
}

function liveSourceText(id: string): string {
  if (id === "nba_api") return "NBA statistics feed";
  if (id === "basketball_reference") return "Basketball Reference";
  if (id === "espn") return "ESPN";
  return id.replace(/_/g, " ");
}

function ProvenanceFields({ provenance }: { provenance: DimeProvenance }) {
  const hasSources =
    provenance.liveSources.length > 0 || (provenance.liveSourceIds?.length ?? 0) > 0;
  return (
    <>
      <ProvenanceRow label="Capability">{capabilityText(provenance.capability)}</ProvenanceRow>
      <ProvenanceRow label="Origin">{originPhrase(provenance)}</ProvenanceRow>
      {provenance.warehouseId && (
        <ProvenanceRow label="Warehouse">{provenance.warehouseId}</ProvenanceRow>
      )}
      {provenance.dataset && (
        <ProvenanceRow label="Dataset">{provenance.dataset}</ProvenanceRow>
      )}
      {provenance.sql && (
        <ProvenanceRow label="SQL"><span className="break-all text-meta">{provenance.sql}</span></ProvenanceRow>
      )}
      <ProvenanceRow label="Season">{provenance.season ?? "Not declared by the source"}</ProvenanceRow>
      <ProvenanceRow label="As of">{provenance.asOf ?? "Not declared by the source"}</ProvenanceRow>
      <ProvenanceRow label="Live sources">
        {hasSources ? (
          <span className="flex flex-col gap-0">
            {provenance.liveSources.map((url) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noreferrer noopener"
                className="break-all text-ink underline decoration-line-strong underline-offset-2"
              >
                {url}
              </a>
            ))}
            {(provenance.liveSourceIds ?? []).map((id) => (
              <span key={id} className="break-all text-ink-2">
                {liveSourceText(id)}
              </span>
            ))}
          </span>
        ) : (
          "None provided"
        )}
      </ProvenanceRow>
    </>
  );
}

export function ProvenancePanel({ provenance, source }: { provenance: DimeProvenance; source?: string }) {
  const evidence: ProvenanceEvidence[] = provenance.evidence?.length
    ? provenance.evidence
    : [{ label: "", provenance }];
  return (
    <QuietDetails subtle className="mx-4 mt-0 mb-1" label="Provenance">
      <dl className="mt-2 flex flex-col gap-3 text-meta leading-relaxed">
        {source ? <ProvenanceRow label="Source text">{source}</ProvenanceRow> : null}
        {evidence.map((entry, i) => (
          <div key={i} className="flex flex-col gap-1">
            {entry.label && <div className="font-bold text-ink-2">{entry.label}</div>}
            <ProvenanceFields provenance={entry.provenance} />
          </div>
        ))}
      </dl>
    </QuietDetails>
  );
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return "";
  const s = String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export function artifactToCopyText(artifact: DimeArtifact): string {
  if (artifact.kind === "trade_verdict") {
    const lines = [`Verdict,${tradeVerdictLabel(artifact)}`];
    if (artifact.capLines) {
      lines.push(["Cap Lines", artifact.capLines.cap, artifact.capLines.tax, artifact.capLines.apron1, artifact.capLines.apron2, artifact.capLines.season ?? "", artifact.capLines.source ?? ""].map(escapeCsvCell).join(","));
    }
    if (artifact.decisiveMargin) {
      const margin = artifact.decisiveMargin;
      lines.push(["Decisive Margin", margin.team, margin.rule, margin.payrollAfter ?? margin.incoming ?? "", margin.line ?? margin.allowedIncoming ?? "", margin.margin, (margin.causes ?? []).join("; ")].map(escapeCsvCell).join(","));
    }
    lines.push("Team,Players Out,Outgoing,Outgoing Matching,Players In,Incoming,Payroll Before,Payroll After,Allowed Incoming,Matching Margin,Match Rule,Hard Cap");
    for (const team of artifact.teams) {
      const pickCell = (picks: { year: number; round: number; swap?: boolean; protection?: string }[] | undefined) =>
        (picks ?? []).map(p => `${p.year} ${p.round === 1 ? "1st" : p.round === 2 ? "2nd" : `R${p.round}`}${p.swap ? " swap" : ""}${p.protection ? ` (${p.protection})` : ""}`).join("; ");
      const playerCell = (players: string[], details: typeof team.playersOutDetail) =>
        players.map((player, index) => {
          const detail = details?.length === players.length ? details[index] : details?.find(row => row.player.trim().toLowerCase() === player.trim().toLowerCase());
          return detail ? `${player} (${detail.salary})` : player;
        }).join("; ");
      const outAssets = [playerCell(team.playersOut, team.playersOutDetail), pickCell(team.picksOut)].filter(Boolean).join("; ");
      const inAssets = [playerCell(team.playersIn, team.playersInDetail), pickCell(team.picksIn)].filter(Boolean).join("; ");
      lines.push([
        team.team,
        outAssets,
        team.outgoing,
        team.outgoingMatching,
        inAssets,
        team.incoming,
        team.payrollBefore,
        team.payrollAfter ?? (team.payrollAfterKnown != null ? `at least ${team.payrollAfterKnown}` : ""),
        team.allowedIncoming,
        team.matchingMargin,
        team.matchRule,
        team.hardCap,
      ].map(escapeCsvCell).join(","));
      for (const line of team.hardCapLines ?? []) {
        lines.push(["Hard Cap", team.team, line.apron, line.amount, line.room ?? `at most ${line.room_upper_bound}`, line.violated === null ? "unknown" : line.violated ? "violated" : "within line", (line.causes ?? []).join("; ")].map(escapeCsvCell).join(","));
      }
    }
    for (const issue of artifact.issues ?? []) lines.push(["Issue", issue].map(escapeCsvCell).join(","));
    for (const check of artifact.checks ?? []) lines.push(["Check", check.rule, check.note ?? ""].map(escapeCsvCell).join(","));
    return lines.join("\n");
  }
  if (artifact.kind === "cap_summary") {
    const lines: string[] = [`Team,${artifact.team}${artifact.season ? ` (${artifact.season})` : ""}`];
    lines.push(["Payroll Before", artifact.payrollBefore, "Payroll After", artifact.payrollAfter, "Delta", artifact.delta ?? artifact.payrollAfter - artifact.payrollBefore].map(escapeCsvCell).join(","));
    const rooms: (string | number)[] = [];
    for (const [label, value] of [["Cap Room", artifact.capRoom], ["Cap Room Before", artifact.capRoomBefore], ["Tax Room", artifact.taxRoom], ["Room Under Apron 1", artifact.roomApron1], ["Room Under Apron 2", artifact.roomApron2]] as const) {
      if (value !== undefined) rooms.push(label, value);
    }
    if (rooms.length) lines.push(rooms.map(escapeCsvCell).join(","));
    const flags = [artifact.overTax ? "over tax" : "", artifact.overApron1 ? "over first apron" : "", artifact.overApron2 ? "over second apron" : "", artifact.hardCap ? `hard-cap: ${artifact.hardCap}` : ""].filter(Boolean);
    if (flags.length) lines.push(["Flags", flags.join("; ")].map(escapeCsvCell).join(","));
    for (const step of artifact.steps ?? []) lines.push(["Step", step.detail, step.delta ?? "", step.payroll ?? ""].map(escapeCsvCell).join(","));
    for (const issue of artifact.issues ?? []) lines.push(["Issue", issue].map(escapeCsvCell).join(","));
    for (const restriction of artifact.restrictions ?? []) lines.push(["Restriction", restriction.threshold, restriction.rule].map(escapeCsvCell).join(","));
    return lines.join("\n");
  }
  if (artifact.kind === "memo") return memoToMarkdown(artifact);
  if (artifact.kind === "player_card" || artifact.kind === "team_card") {
    const name = artifact.kind === "player_card" ? artifact.playerName : artifact.teamName;
    const team = artifact.kind === "player_card" ? artifact.team : undefined;
    const lines = artifact.metrics.map(metric =>
      ["", name, team, metric.label, metric.value, metric.unit, artifact.sourceRef, artifact.sourceRow, metric.column].map(escapeCsvCell).join(",")
    );
    for (const section of artifact.sections ?? []) {
      for (const field of section.fields ?? [])
        lines.push([section.label, name, team, field.label, field.value, "", section.sourceRef, section.sourceRow, field.column].map(escapeCsvCell).join(","));
      for (const metric of section.metrics ?? [])
        lines.push([section.label, name, team, metric.label, metric.value, metric.unit, section.sourceRef, section.sourceRow, metric.column].map(escapeCsvCell).join(","));
    }
    return ["Section,Player,Team,Metric,Value,Unit,Source,Row,Column", ...lines].join("\n");
  }
  if (artifact.kind === "table") {
    const header = artifact.columns.map((c) => escapeCsvCell(c.label || c.key)).join(",");
    const rows = artifact.rows.map((row) => row.map(escapeCsvCell).join(","));
    return [header, ...rows].join("\n");
  }
  if (artifact.kind === "compare") {
    const header = `Metric,${escapeCsvCell(artifact.aName)},${escapeCsvCell(artifact.bName)}`;
    const rows = artifact.rows.map(
      (r) => `${escapeCsvCell(r.label)},${escapeCsvCell(r.a)},${escapeCsvCell(r.b)}`,
    );
    return [header, ...rows].join("\n");
  }
  if (artifact.kind === "chart") {
    if (artifact.variant === "percentile") {
      const profile = artifact.series[0];
      if (!profile) return "Metric,Percentile,Exact value";
      const rows = profile.values.map((value, index) => [
        artifact.xLabels?.[index] ?? `Metric ${index + 1}`,
        value,
        profile.valueLabels?.[index] ?? "",
      ].map(escapeCsvCell).join(","));
      return ["Metric,Percentile,Exact value", ...rows].join("\n");
    }
    const maxVals = Math.max(0, ...artifact.series.map((s) => s.values.length));
    const valHeaders =
      artifact.xLabels && artifact.xLabels.length >= maxVals
        ? artifact.xLabels.slice(0, maxVals).map(escapeCsvCell)
        : Array.from({ length: maxVals }, (_, i) => `Val ${i + 1}`);
    const header = maxVals > 0 ? `Series,${valHeaders.join(",")}` : "Series";
    const rows = artifact.series.map((s) =>
      [escapeCsvCell(s.name), ...s.values.map(escapeCsvCell)].join(","),
    );
    return [header, ...rows].join("\n");
  }
  if (artifact.kind === "histogram") {
    const header = "Bin start,Bin end,Count";
    const rows = artifact.bins.map((bin) => [bin.start, bin.end, bin.count].map(escapeCsvCell).join(","));
    return [header, ...rows].join("\n");
  }
  if (artifact.kind === "shot_chart") {
    const header = "Zone,X,Y,Attempts,Makes,FG%,Delta vs league";
    const rows = artifact.zones.map(
      (z) => [z.label, z.x, z.y, z.att, z.makes, z.pct, z.delta].map(escapeCsvCell).join(","),
    );
    return [header, ...rows].join("\n");
  }
  if (artifact.kind === "timeline") {
    const header = "Date,Player,Metric,Detail";
    const rows = artifact.events.map((event) => [
      event.date,
      event.label,
      event.valueLabel ?? event.value ?? "",
      event.detail ?? "",
    ].map(escapeCsvCell).join(","));
    return [header, ...rows].join("\n");
  }
  if (artifact.kind === "scatter") {
    const header = `Label,${escapeCsvCell(artifact.xLabel)},${escapeCsvCell(artifact.yLabel)}`;
    const rows = artifact.points.map((p) => `${escapeCsvCell(p.label)},${p.x},${p.y}`);
    return [header, ...rows].join("\n");
  }
  return "";
}

type SharePhase =
  | { phase: "idle" }
  | { phase: "minting" }
  | { phase: "minted"; link: string; copied: boolean }
  | { phase: "error" };

function workbenchTargetFor(artifact: DimeArtifact): "trade" | "cap_scenario" | null {
  if (artifact.kind === "trade_verdict" && artifact.construction) return "trade";
  if (artifact.kind === "cap_summary" && artifact.construction) return "cap_scenario";
  return null;
}

export function useArtifactShare(artifact: DimeArtifact, shareContext?: { run_id: string; thread: string; index: number }) {
  const [share, setShare] = useState<SharePhase>({ phase: "idle" });
  const mint = () => {
    if (!shareContext || share.phase === "minting") return;
    setShare({ phase: "minting" });
    mintObject("artifact_ref", artifact.title || "shared artifact", {
      run_id: shareContext.run_id,
      thread: shareContext.thread,
      artifact_index: shareContext.index,
    })
      .then((created) => setShare({ phase: "minted", link: objectShareLink(created.read_token), copied: false }))
      .catch(() => setShare({ phase: "error" }));
  };
  const copyLink = (link: string) => {
    copyToClipboard(link, () => setShare((current) => current.phase === "minted" ? { ...current, copied: true } : current));
  };
  return { share, mint, copyLink };
}

function ShareableArtifact({ artifact, shareContext }: { artifact: DimeArtifact; shareContext?: { run_id: string; thread: string; index: number } }) {
  const { share, mint, copyLink } = useArtifactShare(artifact, shareContext);
  return (
    <div className="flex flex-col gap-2">
      <ArtifactShell
        title={artifact.title}
        kind={artifact.kind}
        source={artifact.source}
        provenance={artifact.provenance ?? undeclaredProvenance()}
        copyText={artifactToCopyText(artifact)}
        footer={<WorkbenchOpenButton artifact={artifact} />}
        actions={<>
          {workbenchTargetFor(artifact) ? null : <OpenInViewButton artifact={artifact} />}
          <PinButton artifact={artifact} shareContext={shareContext} />
          {shareContext && (
            <button
              className="icon-button"
              aria-label={share.phase === "minting" ? "Creating share link" : "Share artifact"}
              title={share.phase === "error" ? "Could not create share link; try again" : "Share artifact"}
              disabled={share.phase === "minting"}
              onClick={mint}
            >
              <ShareNetworkIcon width={14} height={14} aria-hidden="true" />
            </button>
          )}
        </>}
      >
        <ArtifactBody artifact={artifact} />
        <ProvenancePanel provenance={artifact.provenance ?? undeclaredProvenance()} source={artifact.source} />
      </ArtifactShell>
      {share.phase === "minted" && (
        <MintedLink
          link={share.link}
          copied={share.copied}
          onCopy={copyLink}
          note="Anyone with this link can view this artifact and its pinned evidence. The link is read-only, and the numbers stay fixed at capture time."
        />
      )}
      {share.phase === "error" && (
        <p role="status" className="text-meta text-red">Could not create the share link. Try again.</p>
      )}
    </div>
  );
}

export function ArtifactShimmer() {
  return (
    <Surface className="artifact-shell-flat relative min-w-0 overflow-hidden" aria-hidden="true">
      <header className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
        <Skeleton className="h-4 w-2/5" />
      </header>
      <div className="flex flex-col gap-3 px-4 pb-4">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-11/12" />
        <Skeleton className="h-3 w-3/5" />
        <Skeleton className="mt-1 h-28 w-full" />
      </div>
    </Surface>
  );
}

function stableArtifactString(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "";
  if (Array.isArray(value)) return `[${value.map(stableArtifactString).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableArtifactString(record[key])}`).join(",")}}`;
}

function dedupeIndexedArtifacts(artifacts: DimeArtifact[]) {
  const seen = new Set<string>();
  const out: { artifact: DimeArtifact; index: number }[] = [];
  artifacts.forEach((artifact, index) => {
    const key = stableArtifactString(artifact);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ artifact, index });
  });
  return out;
}

export function artifactDedupeKey(artifact: DimeArtifact) {
  return stableArtifactString(artifact);
}

export function dedupeArtifacts(artifacts: DimeArtifact[]) {
  return dedupeIndexedArtifacts(artifacts).map(entry => entry.artifact);
}

export function firstArtifactLocations<T>(groups: { location: T; artifacts: DimeArtifact[] }[]) {
  const locations = new Map<string, T>();
  groups.forEach(group => {
    group.artifacts.forEach(artifact => {
      const key = artifactDedupeKey(artifact);
      if (!locations.has(key)) locations.set(key, group.location);
    });
  });
  return locations;
}

export function StreamArtifacts({ artifacts, shareContext, excludeKinds, includeKinds, includeArtifact, anchorPrefix }: { artifacts: DimeArtifact[]; shareContext?: { run_id: string; thread: string }; excludeKinds?: string[]; includeKinds?: string[]; includeArtifact?: (artifact: DimeArtifact, index: number) => boolean; anchorPrefix?: string }) {
  const indexed = dedupeIndexedArtifacts(artifacts);
  const visible = indexed.filter(({ artifact, index }) =>
    includeArtifact && !includeArtifact(artifact, index) ? false : excludeKinds?.length ? !excludeKinds.includes(artifact.kind) : includeKinds?.length ? includeKinds.includes(artifact.kind) : true
  );
  if (visible.length === 0) return null;
  return (
    <div className="mt-4 flex flex-col gap-3">
      {visible.map(({ artifact, index }) => {
        const card = artifact.kind === "report_link"
          ? <ReportLinkCard artifact={artifact} />
          : artifact.kind === "notebook_link"
            ? <NotebookLinkCard artifact={artifact} />
            : <ShareableArtifact
              artifact={artifact}
              shareContext={shareContext ? { ...shareContext, index } : undefined}
            />;
        return anchorPrefix
          ? <div key={index} data-artifact-anchor={`${anchorPrefix}${index}`} tabIndex={-1} role="group" aria-label={artifact.title} className="outline-none">{card}</div>
          : <div key={index}>{card}</div>;
      })}
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function artifactFreshness(artifact: DimeArtifact): string | null {
  const raw = artifact.provenance?.asOf ?? artifact.provenance?.as_of ?? "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (!match) return null;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return null;
  const day = Number(match[3]);
  const year = Number(match[1]);
  return year === new Date().getFullYear() ? `as of ${month} ${day}` : `as of ${month} ${day}, ${year}`;
}

export type RailEntry = {
  key: string;
  artifact: DimeArtifact;
  shareContext?: { run_id: string; thread: string; index: number };
  anchorId: string;
  inlineOnly: boolean;
};

function revealRailRow(row: HTMLElement) {
  const scroller = row.closest(".artifact-rail");
  if (!(scroller instanceof HTMLElement)) return;
  if (scroller.scrollHeight <= scroller.clientHeight + 1) return;
  const rowRect = row.getBoundingClientRect();
  const scrollerRect = scroller.getBoundingClientRect();
  const margin = 6;
  if (rowRect.top < scrollerRect.top + margin) {
    scroller.scrollTop -= scrollerRect.top + margin - rowRect.top;
  } else if (rowRect.bottom > scrollerRect.bottom - margin) {
    scroller.scrollTop += rowRect.bottom - (scrollerRect.bottom - margin);
  }
}

function ArtifactRailItem({ entry, expandable, expanded, onToggle, onNavigate }: {
  entry: RailEntry;
  expandable: boolean;
  expanded: boolean;
  onToggle: () => void;
  onNavigate: (anchorId: string) => void;
}) {
  const { artifact } = entry;
  const { share, mint, copyLink } = useArtifactShare(artifact, entry.shareContext);
  const KindIcon = KIND_ICONS[artifact.kind] ?? KIND_ICONS.memo;
  const freshness = artifactFreshness(artifact);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const workbench = workbenchTargetFor(artifact);
  const viewTarget = workbench ? null : viewTargetForArtifact(artifact);
  const activate = () => {
    if (expandable) onToggle();
    else onNavigate(entry.anchorId);
  };
  const copyData = () => {
    setCopyFailed(false);
    void navigator.clipboard.writeText(artifactToCopyText(artifact) || artifact.title).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }).catch(() => setCopyFailed(true));
  };
  return (
    <div className="rail-item" data-expanded={expanded || undefined} onFocusCapture={(event) => { if (event.target instanceof HTMLElement) revealRailRow(event.target); }}>
      <div className="rail-item-row">
        <button
          type="button"
          className="rail-item-main"
          data-rail-item={artifactDedupeKey(artifact)}
          aria-expanded={expandable ? expanded : undefined}
          title={artifact.title}
          onClick={activate}
        >
          <CaretRightIcon width={14} height={14} aria-hidden="true" className="rail-chevron" visibility={expandable ? "visible" : "hidden"} />
          <KindIcon width={14} height={14} aria-hidden="true" className="rail-item-icon" />
          <span className="rail-item-title">{artifact.title}</span>
          {freshness ? <span className="rail-chip">{freshness}</span> : null}
        </button>
        <div className="rail-item-actions">
          <PinButton artifact={artifact} shareContext={entry.shareContext} />
          <OverflowMenu label={`Actions for ${artifact.title}`} align="end" size="icon">
            {workbench ? <OverflowMenuItem onSelect={() => {
              if (artifact.kind === "trade_verdict" && artifact.construction) openTradeInWorkbench(artifact.construction);
              else if (artifact.kind === "cap_summary" && artifact.construction) openCapScenarioInWorkbench(artifact.construction);
            }}>{workbench === "trade" ? "Open in war room" : "Open in cap sheet"}</OverflowMenuItem> : null}
            {viewTarget ? <OverflowMenuItem onSelect={() => navigateToView(viewTarget)}>Open in {VIEW_LABELS[viewTarget.tab]}</OverflowMenuItem> : null}
            {entry.shareContext ? <OverflowMenuItem disabled={share.phase === "minting"} onSelect={mint}>{share.phase === "minting" ? "Creating share link…" : "Share artifact"}</OverflowMenuItem> : null}
            <Button
              variant="quiet"
              size="sm"
              className="w-full justify-start"
              aria-label={copied ? "Copied" : copyFailed ? "Copy failed" : "Copy artifact data"}
              onClick={copyData}
            >
              {copied ? "Copied" : copyFailed ? "Copy failed — try again" : "Copy artifact data"}
            </Button>
          </OverflowMenu>
        </div>
      </div>
      {share.phase === "minted" ? (
        <MintedLink
          link={share.link}
          copied={share.copied}
          onCopy={copyLink}
          note="Anyone with this link can view this artifact and its pinned evidence. The link is read-only, and the numbers stay fixed at capture time."
        />
      ) : null}
      {share.phase === "error" ? <p role="status" className="px-2 pb-2 text-meta text-red">Could not create the share link. Try again.</p> : null}
      {expandable && expanded ? (
        <div className="rail-item-body" data-artifact-anchor={entry.anchorId}>
          <ArtifactBody artifact={artifact} />
          <div className="px-2 pb-2">
            <ProvenancePanel provenance={artifact.provenance ?? undeclaredProvenance()} source={artifact.source} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ArtifactRail({ entries, mode, liveWorking, onClose, onNavigate }: {
  entries: RailEntry[];
  mode: "panel" | "overlay";
  liveWorking?: boolean;
  onClose: () => void;
  onNavigate: (anchorId: string) => void;
}) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.closest(".artifact-rail")) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === active) revealRailRow(active);
    });
    return () => cancelAnimationFrame(frame);
  }, [expandedKey]);
  const panel = mode === "panel";
  return (
    <div className="rail-inner">
      <div className="rail-head">
        <span className="rail-title">Artifacts</span>
        <span className="flex items-center gap-1">
          <button type="button" className="icon-button" aria-label="Close artifact panel" title="Close artifact panel (Esc)" onClick={onClose}>
            <XIcon size={16} aria-hidden="true" />
          </button>
        </span>
      </div>
      {entries.map((entry) => {
        const expandable = panel && !entry.inlineOnly;
        const identity = artifactDedupeKey(entry.artifact);
        const expanded = expandable && expandedKey === identity;
        return (
          <ArtifactRailItem
            key={artifactDedupeKey(entry.artifact)}
            entry={entry}
            expandable={expandable}
            expanded={expanded}
            onToggle={() => setExpandedKey(current => current === identity ? null : identity)}
            onNavigate={onNavigate}
          />
        );
      })}
      {liveWorking ? <div className="mt-4"><ArtifactShimmer /></div> : null}
    </div>
  );
}
