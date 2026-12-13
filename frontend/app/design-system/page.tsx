"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Command, Copy, Moon, RotateCcw, Search, Sun } from "lucide-react";
import { Button } from "@/components/ds/Button";
import { OverflowMenu, OverflowMenuItem, OverflowMenuSeparator } from "@/components/ds/OverflowMenu";
import { Panel, PageHeader, Surface } from "@/components/ds/Panel";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { StatusPill } from "@/components/ds/StatusPill";
import { SyncStatus } from "@/components/ds/SyncStatus";
import { Form, FormField, TextField } from "@/components/ds/TextField";
import { RecordsTable } from "@/components/ds/RecordsTable";
import { DataBar, DataBarComparison } from "@/components/ds/DataBar";
import { CompositionBar } from "@/components/ds/CompositionBar";
import { ThresholdPositionedLabels, ThresholdTickLabels, ThresholdTickMark, thresholdTicks } from "@/components/ds/ThresholdAxis";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import DimeCommandPalette from "@/components/site/DimeCommandPalette";
import { StreamArtifacts } from "@/components/site/harness/ArtifactsView";
import { generativeFixtures } from "@/lib/generative-fixture";
import { histogramFixture } from "@/lib/histogram-fixture";
import { surfaceTeamColor } from "@/lib/team-colors";
import { ToolChips } from "@/components/ds/ToolChips";
import { ReasoningTrace } from "@/components/ds/ReasoningTrace";
import { MessageAction, MessageActions } from "@/components/ds/MessageActions";
import { PromptBar } from "@/components/ds/PromptBar";

const designGenerativeFixtures = [...generativeFixtures, histogramFixture];

const foundations = [
  { name: "Canvas", token: "canvas", className: "bg-canvas" },
  { name: "Page", token: "page", className: "bg-page" },
  { name: "Surface", token: "surface", className: "bg-surface" },
  { name: "Inset", token: "inset", className: "bg-inset" },
  { name: "Ink", token: "ink", className: "bg-ink" },
  { name: "Accent", token: "accent-ink", className: "bg-accent-ink" },
];
const materialSteps = [
  { name: "Material canvas", token: "material-canvas", className: "bg-material-canvas" },
  { name: "Inset well", token: "material-inset", className: "bg-material-inset" },
  { name: "Working panel", token: "material-panel", className: "bg-material-panel" },
  { name: "Raised layer", token: "material-raised", className: "bg-material-raised" },
];
const sections = ["Overview", "Foundations", "Controls", "Evidence", "Generative", "States"] as const;
const researchRows = [
  { player: "Wing A", minutes: 1240, points_per_36: 18.4, contract_years: 2 },
  { player: "Wing B", minutes: 986, points_per_36: 16.2, contract_years: 1 },
  { player: "Wing C", minutes: 722, points_per_36: null, contract_years: 3 },
];

export default function DesignSystemPage() {
  const [dark, setDark] = useState(true);
  const [filter, setFilter] = useState("All research");
  const [palette, setPalette] = useState(false);
  const [name, setName] = useState("");
  const [evidenceState, setEvidenceState] = useState("With records");
  const [prompt, setPrompt] = useState("");
  const [composerFiles, setComposerFiles] = useState<import("@/lib/attachments").ComposerAttachment[]>([{ id: "fixture-att", name: "opposing-scout.csv", content: "name,pts,reb\nExample player,24,7", truncated: false }]);
  const [state, setState] = useState<"idle" | "error" | "saving" | "saved">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, []);
  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("bui-theme", next ? "dark" : "light"); } catch {}
  };
  const navigate = (section: typeof sections[number]) => {
    requestAnimationFrame(() => {
      const target = document.getElementById(section.toLowerCase());
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
    });
  };
  return <main className="min-h-dvh bg-page text-ink">
    <div className="system-page">
      <header className="mb-12 flex flex-wrap items-center justify-between gap-4 pb-5">
        <a href="/" className="inline-flex items-center gap-2 text-body font-bold"><ArrowLeft size={15} aria-hidden="true" /> Dime <span className="font-normal text-ink-3">/ Design system</span></a>
        <div className="flex items-center gap-2"><Button size="sm" onClick={() => setPalette(true)}><Command size={14} aria-hidden="true" /> Commands</Button><Button size="icon" variant="quiet" aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} onClick={toggleTheme}>{dark ? <Sun size={16} /> : <Moon size={16} />}</Button></div>
      </header>
      <section id="overview" tabIndex={-1} aria-label="Overview" className="system-section">
        <PageHeader eyebrow="Dime foundations / 01" title="Less interface. More intelligence." description="A quiet, precise workspace for basketball decisions. One visual language, accessible controls, and evidence always within reach." actions={<StatusPill tone="neutral" dot={false}>Component reference</StatusPill>} />
        <div className="mb-10 flex flex-wrap items-center justify-between gap-4"><nav aria-label="Reference sections" className="ds-segmented">{sections.map(section => <a key={section} href={`#${section.toLowerCase()}`} className="ds-segment">{section}</a>)}</nav><p className="system-label">Beautiful UI surfaces. shadcn/ui · Radix components.</p></div>
        <div className="system-preview mb-12">
          <Surface className="flex flex-col justify-between gap-8 p-7">
            <div><p className="system-label mb-3">The design direction</p><h2 className="max-w-sm text-title leading-snug font-bold tracking-tight">Make the next decision clearer.</h2><p className="mt-4 max-w-md text-body leading-relaxed text-ink-2">Neutral surfaces keep the research in focus. A restrained accent signals an action, not decoration. Compact controls leave room for the work.</p></div>
            <div className="flex flex-wrap items-center gap-2"><Button variant="primary" onClick={() => { window.location.href = "/?tab=chat"; }}>Open workbench <ArrowRight size={14} aria-hidden="true" /></Button><a href="#controls" className="system-link px-2 text-meta">Explore the controls</a></div>
          </Surface>
          <Surface className="p-7">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2"><h2 className="text-body font-bold">Research, at a glance</h2><StatusPill tone="accent">Illustrative</StatusPill></div>
            <p className="mb-6 text-meta leading-relaxed text-ink-2">A sample research card, not a live scouting result.</p>
            <div className="">{[["Question", "Which wings fit our rotation?"], ["Evidence", "Shooting, defense, and contract"], ["Next step", "Review the source rows"]].map(([label, value]) => <div key={label} className="flex flex-wrap items-center justify-between gap-3 py-4 text-meta"><span className="text-ink-3">{label}</span><span>{value}</span></div>)}</div>
            <p className="mt-6 pt-4 text-meta leading-relaxed text-ink-3">Status uses words as well as color. Numbers and sources remain attached to the claim.</p>
          </Surface>
        </div>
      </section>
      <section id="foundations" tabIndex={-1} aria-label="Foundations" className="system-section mb-12">
        <PageHeader eyebrow="01 / Foundations" title="One palette, two themes." description="Semantic roles adapt to the theme. Typography, density, corners, and elevation come from the same small set of tokens." />
        <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">{foundations.map(item => <div key={item.token}><div className={`system-swatch ${item.className}`} /><p className="mt-3 text-meta font-bold">{item.name}</p><code className="mt-1 block text-meta text-ink-3">--{item.token}</code></div>)}</div>
        <div className="mb-6 rounded-[var(--radius-panel)] bg-material-canvas p-4 shadow-material-panel"><p className="mb-3 text-meta font-bold">Stepped material scale</p><div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{materialSteps.map(item => <div key={item.token}><div className={`system-swatch ${item.className}`} /><p className="mt-3 text-meta font-bold">{item.name}</p><code className="mt-1 block text-meta text-ink-3">--{item.token}</code></div>)}</div></div>
        <div className="grid gap-5 md:grid-cols-2">
          <Panel title="Type hierarchy" description="Plus Jakarta Sans for headings. IBM Plex Sans for reading and tabular figures."><p className="mb-4 font-head text-title leading-tight font-bold tracking-tight">Your next question.</p><p className="mb-3 text-body leading-relaxed text-ink-2">Body text gives the analysis room to breathe.</p><p className="text-meta text-ink-3">Supporting text stays readable in both themes.</p><p className="mt-5 text-body tabular-nums">32.7 PPG <span className="px-2 text-ink-3">/</span> 63.7% TS</p></Panel>
          <Panel title="Density and motion" description="Compact on a pointer. Comfortable on touch."><dl className="grid grid-cols-2 gap-y-4 text-meta"><dt className="text-ink-3">Control heights</dt><dd className="text-right">28 / 32 / 36 px</dd><dt className="text-ink-3">Touch targets</dt><dd className="text-right">44 px minimum</dd><dt className="text-ink-3">Control / panel corners</dt><dd className="text-right">8 / 12 px</dd><dt className="text-ink-3">Feedback / transition</dt><dd className="text-right">150 / 200 ms</dd></dl><p className="mt-5 pt-4 text-meta leading-relaxed text-ink-2">Brief control feedback only. Reduced motion removes nonessential animation. No decorative movement in the analysis.</p></Panel>
        </div>
      </section>
      <section aria-label="Shape and space" className="system-section mb-12">
        <div className="grid gap-5 sm:grid-cols-3">
          <Panel title="Space is structure" description="A 4px rhythm, not a box around every thought."><div className="system-specimen gap-2 px-4" aria-hidden="true"><span className="size-2 rounded bg-line-strong" /><span className="size-3 rounded bg-line-strong" /><span className="size-4 rounded bg-line-strong" /><span className="size-6 rounded bg-line-strong" /><span className="size-8 rounded bg-line-strong" /></div><p className="mt-3 text-meta text-ink-3">8 / 12 / 16 / 24 / 32</p></Panel>
          <Panel title="Corners have roles" description="Shaped controls. Quiet panels."><div className="system-specimen gap-3" aria-hidden="true"><span className="size-9 rounded-md border border-line-strong bg-surface" /><span className="size-9 rounded-[var(--radius-control)] border border-line-strong bg-surface" /><span className="size-12 rounded-[var(--radius-panel)] border border-line-strong bg-surface" /></div><p className="mt-3 text-meta text-ink-3">6 / 8 / 12 px</p></Panel>
          <Panel title="Depth has a purpose" description="Material steps first; shadows only at the working-plane boundary."><div className="system-specimen gap-3 bg-material-canvas" aria-hidden="true"><span className="rounded-[var(--radius-control)] bg-material-inset px-3 py-2 text-meta shadow-inset-field">Inset</span><span className="rounded-[var(--radius-control)] bg-material-panel px-3 py-2 text-meta shadow-material-panel">Panel</span></div><p className="mt-3 text-meta text-ink-3">canvas / inset / panel / raised</p></Panel>
        </div>
      </section>
      <section id="controls" tabIndex={-1} aria-label="Controls" className="system-section mb-12">
        <PageHeader eyebrow="02 / Controls" title="Familiar by design." description="Library primitives own keyboard behavior and focus. Dime supplies the tokens, the density, and the basketball context." />
        <div className="grid gap-5 md:grid-cols-2">
          <Panel title="Actions" description="Exactly one primary-fill action per view region. Repeated actions in cards, rows and galleries render at quiet weight, with emphasis on hover and focus. A primary action stays accent-tinted when unavailable, never dead grey."><div className="flex flex-wrap gap-3"><Button variant="primary" onClick={() => setPalette(true)}>Primary action</Button><Button onClick={() => setPalette(true)}>Secondary</Button><Button variant="quiet" onClick={() => setPalette(true)}>Quiet</Button><Button variant="accentTint" onClick={() => setPalette(true)}>Accent tint</Button><Button variant="accent" onClick={() => setPalette(true)}>Accent</Button></div><div className="mt-5 flex flex-wrap items-center gap-3"><Button variant="primary" disabled>Primary unavailable</Button><Button disabled>Unavailable</Button><Button loading>Save research</Button><Button size="icon" aria-label="Search commands" onClick={() => setPalette(true)}><Search size={15} /></Button></div><div className="mt-5 flex flex-wrap items-center gap-3"><OverflowMenu label="Example overflow actions"><OverflowMenuItem onSelect={() => {}}>Share</OverflowMenuItem><OverflowMenuItem onSelect={() => {}}>Export CSV</OverflowMenuItem><OverflowMenuItem onSelect={() => {}}>Duplicate</OverflowMenuItem><OverflowMenuSeparator /><OverflowMenuItem destructive onSelect={() => {}}>Delete</OverflowMenuItem></OverflowMenu><span className="text-meta text-ink-3">Overflow holds secondary verbs — export, share, report, duplicate. Destructive actions sit last, separated, in red.</span></div><p className="mt-5 text-meta leading-relaxed text-ink-3">Pending actions keep their name, width, and focus. Repeated activation is blocked.</p></Panel>
          <Panel title="A complete field" description="Try an empty or short name, then a valid one."><Form noValidate onSubmit={event => {
            event.preventDefault();
            if (state === "saving") return;
            if (name.trim().length < 3) { setState("error"); return; }
            setState("saving");
            timer.current = setTimeout(() => setState("saved"), 700);
          }}><FormField name="research-name" label={<>Research name <span className="font-normal text-ink-3">(required)</span></>} description="Local example only. Nothing is sent or saved to your account." error={state === "error" ? "Use at least 3 characters for the research name." : undefined}><TextField id="research-name" required value={name} onChange={event => { setName(event.target.value); setState("idle"); }} readOnly={state === "saving"} placeholder="e.g. Rotation fits" /></FormField><div className="mt-5 flex flex-wrap items-center gap-3"><Button type="submit" variant="primary" loading={state === "saving"}>Save example</Button><span role="status" className="text-meta text-green">{state === "saved" && <span className="inline-flex items-center gap-1"><Check size={13} aria-hidden="true" /> Example saved locally</span>}</span></div></Form></Panel>
          <Panel title="Composer" description="Component reference with a fixture model. Nothing is sent to a provider." className="md:col-span-2"><PromptBar value={prompt} onChange={setPrompt} onSend={() => setPrompt("")} onStop={() => {}} busy={false} models={[{ id: "fixture:gemini-4-hydrogen", label: "Example deep model", engine: "fixture", available: true, default: true }, { id: "fixture:nemotron-3.5-lightning-30b-a3b", label: "Example fast model", engine: "fixture", available: true }, { id: "fixture:other", label: "Example unavailable model", engine: "fixture", available: false }]} model="fixture:gemini-4-hydrogen" onModelChange={() => {}} onRetry={() => {}} starters={[{ text: "Which five-man units have the best net rating on the Hornets?", detail: "Fixture starter" }]} attachments={composerFiles} onAttachmentsChange={setComposerFiles} /></Panel>
          <Panel title="Composer, blocked" description="No provider is connected: the input and send stay disabled, and the panel says why and what to do." className="md:col-span-2"><PromptBar value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} busy={false} models={[]} model={null} onModelChange={() => {}} onRetry={() => {}} /></Panel>
        </div>
      </section>
      <section id="evidence" tabIndex={-1} aria-label="Evidence" className="system-section mb-12">
        <PageHeader eyebrow="03 / Evidence" title="The detail behind the decision." description="Data is part of the answer, not a screenshot of it. Align numbers, state units, keep missing values honest, and make the source reachable without losing your place." />
        <Surface>
          <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="ds-panel-title">Rotation shortlist</h2><p className="ds-panel-description">Fictional players and illustrative values, not a live scouting result.</p></div><StatusPill tone="neutral" dot={false}>Design fixture</StatusPill></div>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><SegmentedControl options={["With records", "No matches"]} value={evidenceState} onChange={setEvidenceState} label="Evidence example state" /><Popover><PopoverTrigger asChild><Button size="sm">Source details</Button></PopoverTrigger><PopoverContent align="end" aria-label="Design fixture source details"><PopoverTitle>Design fixture</PopoverTitle><PopoverDescription className="text-meta leading-relaxed text-ink-2">These rows demonstrate density and missing values. No warehouse query was run.</PopoverDescription><dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 pt-3 text-meta"><dt className="text-ink-3">Units</dt><dd>Minutes, points per 36 minutes, years</dd><dt className="text-ink-3">Missing</dt><dd>Dash means not available, never zero.</dd></dl></PopoverContent></Popover></div>
          <RecordsTable title="Illustrative player records" rows={evidenceState === "With records" ? researchRows : []} source="Design fixture · no live warehouse query · minutes / points per 36 / contract years" />
          <p role="status" className="text-meta text-ink-2">{evidenceState === "With records" ? "3 illustrative records. Source and units stay attached to the table." : "No matching records. The table keeps its title, source, and next step."}</p>
        </Surface>
        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <Panel title="Proportional data bars" description="Square, flat marks on explicit domains. Zero stays empty, nonzero traces get a clean 2px minimum, signed values diverge from a visible zero line, and showScale pins quiet endpoint labels to the bar's own geometry.">
            <div className="space-y-5">
              <div><p className="mb-2 flex items-baseline justify-between gap-3 text-meta text-ink-3"><span>Dense table, right anchored, scale endpoints on the bar</span></p><DataBar value={18.4} domain={[0, 40]} anchor="right" label="18.4" showScale /></div>
              <div><p className="mb-2 text-meta text-ink-3">Zero and missing never draw fragments</p><div className="grid gap-2"><DataBar value={0} domain={[0, 40]} label="0.0" /><DataBar value={null} domain={[0, 40]} label="-" /></div></div>
              <div><p className="mb-2 text-meta text-ink-3">Signed scale, zero-aware endpoints and baseline</p><DataBar value={-8.4} domain={[-30, 30]} signed tone="accent" label="-8.4" showScale baseline format={(v) => (v > 0 ? "+" : "") + v.toFixed(0)} /></div>
              <div><p className="mb-2 text-meta text-ink-3">Emphasis row with an inside label</p><DataBar value={24.6} domain={[0, 40]} size="emphasis" tone="accent" label="24.6 PTS" labelPosition="inside" /></div>
              <div><p className="mb-2 text-meta text-ink-3">Trackless dense bars for long row lists</p><div className="grid gap-2"><DataBar value={57.1} domain={[0, 57.1]} trackless label="57.1" /><DataBar value={2.9} domain={[0, 57.1]} trackless label="2.9" /></div></div>
              <div><p className="mb-2 text-meta text-ink-3">Threshold axis — one legend row in fixed line order, clustered lines never collide or drop</p><ThresholdAxisExample /></div>
            </div>
          </Panel>
          <Panel title="Comparison scale" description="Two series share one explicit domain. Accent and ink, or accent and a team color, keep the lanes distinct without inventing a palette.">
            <div className="space-y-5">
              <DataBarComparison domain={[0, 40]} series={[
                { label: "Wing A", value: 24.6, valueLabel: "24.6", tone: "accent" },
                { label: "Wing B", value: 23.5, valueLabel: "23.5", tone: "ink" },
              ]} />
              <DataBarComparison domain={[-30, 30]} signed series={[
                { label: "DEN", value: 6.8, valueLabel: "+6.8", tone: "accent" },
                { label: "BOS", value: -4.2, valueLabel: "-4.2", team: "BOS" },
              ]} />
              <div>
                <p className="mb-2 text-meta text-ink-3">Part-to-whole composition — one stacked bar, quarter ticks, direct and legend labels</p>
                <CompositionBar label="Illustrative Boston shot composition" color={surfaceTeamColor("BOS")} segments={[
                  { key: "rim", label: "Rim", value: 0.32 },
                  { key: "short-mid", label: "Short mid", value: 0.18 },
                  { key: "long-mid", label: "Long mid", value: 0.1 },
                  { key: "corner-3", label: "Corner 3", value: 0.14 },
                  { key: "atb-3", label: "Above break 3", value: 0.26 },
                ]} />
              </div>
              <p className="text-meta leading-relaxed text-ink-3">Illustrative values. The domain is part of the contract, never inferred from the pair being compared.</p>
            </div>
          </Panel>
        </div>
      </section>
      <section id="generative" tabIndex={-1} aria-label="Generative" className="system-section mb-12">
        <PageHeader eyebrow="04 / Generative answers" title="The right shape for the answer." description="A bounded component catalog, not arbitrary generated code. Player snapshots, interactive charts and sortable tables stay inside the conversation, with raw values and source inspection." />
        <div className="max-w-[760px]"><StatusPill dot={false}>Fictional design fixtures · no live data</StatusPill><StreamArtifacts artifacts={designGenerativeFixtures} /></div>
        <div className="mt-8 grid max-w-[760px] gap-5 md:grid-cols-2">
          <Panel title="The run, while it works" description="One quiet status line. Rows appear as the evidence lands."><ToolChips busy thinking={[{ label: "Reading illustrative source rows" }]} tools={[
            { key: "ds-1", name: "get_leaders", label: "Fetching league statistical leaders", status: "ok", rows: 48, ms: 210 },
            { key: "ds-2", name: "sql_exec", label: "Queried warehouse", status: "ok", rows: 12, ms: 88 },
            { key: "ds-3", name: "get_shot_zones", label: "Analyzing shot distribution zones", status: "running" },
          ]} /></Panel>
          <Panel title="The evidence, when it settles" description="The trace stays with the answer. Red is reserved for failures."><ToolChips busy={false} thinking={[]} tools={[
            { key: "ds-4", name: "get_leaders", label: "Fetched league statistical leaders", status: "ok", rows: 48, ms: 210 },
            { key: "ds-5", name: "sql_exec", label: "Queried warehouse", status: "ok", rows: 12, ms: 88 },
            { key: "ds-6", name: "web_search", label: "Searched the web", status: "fail", error: "Fixture failure state" },
          ]} /></Panel>
          <Panel title="The reasoning, while it streams" description="Thinking tokens flow in muted, secondary to the answer. Illustrative trace."><ReasoningTrace streaming text={"The user is asking about cap space. First I check the team payroll ledger, then the exceptions available. The ledger rows are back — the room depends on whether the team keeps its own free agents, so I am comparing both paths before composing the answer."} /></Panel>
          <Panel title="The reasoning, once it settles" description="The trace collapses to one factual line and expands on demand. Illustrative trace."><ReasoningTrace streaming={false} durationMs={14000} text={"The user is asking about cap space. First I check the team payroll ledger, then the exceptions available. The ledger rows are back — the room depends on whether the team keeps its own free agents, so I am comparing both paths before composing the answer."} /></Panel>
          <Panel title="Turn actions" description="Secondary verbs reveal on hover or focus, never as permanent chrome. Hover or tab into the example."><div className="assistant-turn mb-0"><p className="text-meta leading-relaxed text-ink-2">An illustrative answer paragraph stands in for a finished turn.</p><div className="mt-2 flex justify-end"><MessageActions><MessageAction label="Retry this answer" onClick={() => {}}><RotateCcw width={13} height={13} aria-hidden="true" /></MessageAction><MessageAction label="Copy answer" onClick={() => {}}><Copy width={13} height={13} aria-hidden="true" /></MessageAction></MessageActions></div></div></Panel>
        </div>
      </section>
      <section id="states" tabIndex={-1} aria-label="States" className="system-section">
        <PageHeader eyebrow="04 / States" title="Always say what happened." description="A color is not an explanation. Every status has a label, every error keeps your input, and every empty state points to a useful next step." />
        <Surface><div className="flex flex-wrap gap-3"><StatusPill tone="neutral">Queued</StatusPill><StatusPill tone="accent">Researching</StatusPill><StatusPill tone="green">Ready to review</StatusPill><StatusPill tone="orange">Needs attention</StatusPill><StatusPill tone="red">Could not load</StatusPill></div><div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2"><SyncStatus state="synced" /><SyncStatus state="syncing" /><SyncStatus state="session-only" /><SyncStatus state="save-failed" /></div><div className="mt-6"><SegmentedControl options={["All research", "Conversations", "Projects"]} value={filter} onChange={setFilter} label="Example research filter" /><p role="status" className="mt-2 text-meta text-ink-3">Selected: {filter}. Illustrative filter only.</p></div><div className="mt-7 grid gap-5 pt-6 sm:grid-cols-2"><div><label htmlFor="disabled-field" className="mb-2 block text-meta font-bold">Unavailable field</label><TextField id="disabled-field" disabled value="Not available for this example" /></div><div><label htmlFor="long-field" className="mb-2 block text-meta font-bold">Long text</label><TextField id="long-field" readOnly defaultValue="A long research title stays inside its container without breaking the layout" /></div></div></Surface>
      </section>
      <footer className="mt-12 flex flex-wrap justify-between gap-4 pt-5 text-meta text-ink-3"><p>Shared foundations for every Dime workspace.</p><div className="flex flex-wrap gap-4"><a href="https://beautifului.dev/harness" className="system-link">Beautiful UI</a><a href="https://ui.shadcn.com/docs/components/radix" className="system-link">shadcn/ui · Radix</a><a href="https://design.how/directory/ui-libraries" className="system-link">design.how</a></div></footer>
    </div>
    <DimeCommandPalette open={palette} onClose={() => setPalette(false)} entries={[
      ...sections.map(section => ({ id: section, label: section, kind: "view" as const, run: () => navigate(section) })),
      { id: "theme", label: "Toggle theme", kind: "action", run: toggleTheme },
    ]} />
  </main>;
}

function ThresholdAxisExample() {
  const format = (value: number) => {
    const rounded = (value / 1_000_000).toFixed(1);
    return `$${rounded.endsWith(".0") ? rounded.slice(0, -2) : rounded}M`;
  };
  const bars = [
    { label: "Spread lines on a shared season domain", lines: { cap: 165_000_000, tax: 200_400_000, apron1: 209_000_000, apron2: 221_700_000 }, domain: [0, 250_000_000] as readonly [number, number] },
    { label: "Clustered lines on a scenario scale", lines: { cap: 154_000_000, tax: 187_000_000, apron1: 195_000_000, apron2: 207_000_000 }, domain: [0, 215_000_000] as readonly [number, number] },
  ];
  return (
    <div className="grid gap-4" aria-label="Fictional threshold axis examples">
      {bars.map((bar) => {
        const ticks = thresholdTicks(bar.lines);
        const span = bar.domain[1] - bar.domain[0];
        const pos = (value: number) => Math.min(100, Math.max(0, ((value - bar.domain[0]) / span) * 100));
        return (
          <div key={bar.label}>
            <p className="mb-1.5 text-meta text-ink-3">{bar.label}</p>
            <span className="relative block h-3 bg-inset" aria-hidden="true">
              {ticks.map((tick) => (
                <ThresholdTickMark key={tick.key} color={tick.color} leftPercent={pos(tick.value)} />
              ))}
            </span>
            {bar.label.startsWith("Clustered") ? (
              <ThresholdPositionedLabels ticks={ticks} positionOf={pos} format={format} />
            ) : (
              <ThresholdTickLabels ticks={ticks} format={format} />
            )}
          </div>
        );
      })}
    </div>
  );
}
