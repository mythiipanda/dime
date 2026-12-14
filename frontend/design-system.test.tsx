import "./test-dom";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { Button } from "./components/ds/Button";
import { SegmentedControl } from "./components/ds/SegmentedControl";
import { Form, FormField, TextField } from "./components/ds/TextField";
import { RecordsTable } from "./components/ds/RecordsTable";
import { niceAxisTicks, planScatterLabelPlacements } from "./components/dime/ArtifactScatter";
import ArtifactChart, { planHorizontalBarValueLabel, planPaddedLineScale } from "./components/dime/ArtifactChart";
import { DimeShell } from "./components/shell/DimeShell";

test("actions do not submit a form unless explicitly marked submit", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  let submissions = 0, actions = 0;
  try {
    await act(async () => root.render(<form onSubmit={event => { event.preventDefault(); submissions++; }}><Button onClick={() => actions++}>Preview</Button><Button type="submit">Save</Button><Button type="submit" loading onClick={() => actions++}>Pending</Button><Button disabled onClick={() => actions++}>Unavailable</Button></form>));
    const [preview, save, pending, disabled] = host.querySelectorAll("button");
    await act(async () => { preview.click(); pending.click(); disabled.click(); });
    assert.equal(actions, 1);
    assert.equal(submissions, 0);
    assert.equal(pending.getAttribute("aria-busy"), "true");
    assert.equal(pending.getAttribute("aria-disabled"), "true");
    assert.equal(pending.textContent, "Pending");
    pending.focus();
    assert.equal(dom.window.document.activeElement, pending);
    assert.equal(disabled.disabled, true);
    await act(async () => save.click());
    assert.equal(submissions, 1);
  } finally { await act(async () => root.unmount()); dom.window.close(); }
});

test("pending asChild actions block the child's own handler", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  let actions = 0;
  try {
    await act(async () => root.render(<Button asChild loading><a href="#saved" onClick={() => actions++}>Save</a></Button>));
    await act(async () => host.querySelector("a")!.click());
    assert.equal(actions, 0);
    assert.equal(dom.window.location.hash, "");
  } finally { await act(async () => root.unmount()); dom.window.close(); }
});

test("dialogs keep their bounded scroll area inside the Radix scroll-lock shard", () => {
  const system = readFileSync(new URL("./app/system.css", import.meta.url), "utf8");
  const content = system.match(/\.ds-dialog\s*\{([^}]+)\}/)![1];
  assert.match(content, /max-height:\s*100%/);
  assert.match(content, /overflow-y:\s*auto/);
  assert.match(content, /overscroll-behavior:\s*contain/);
  const palette = readFileSync(new URL("./components/site/DimeCommandPalette.tsx", import.meta.url), "utf8");
  assert.match(palette, /className="overflow-x-hidden"/);
  assert.doesNotMatch(palette, /className="overflow-hidden"/);
});

test("row actions reveal on intent for fine pointers and stay visible on coarse", () => {
  const system = readFileSync(new URL("./app/system.css", import.meta.url), "utf8");
  const resting = system.match(/\.ds-row-action\s*\{([^}]+)\}/)![1];
  assert.match(resting, /opacity:\s*0;/, "secondary row chrome rests invisible on fine pointers rather than striping the column with faint tactical noise");
  assert.match(system, /\.group:hover \.ds-row-action[^{]*\{[^}]*opacity:\s*1/, "row hover reveals the action at full strength");
  assert.match(system, /\.ds-row-action:focus-visible[^{]*\{[^}]*opacity:\s*1|\.ds-row-action:focus-visible[,{]/, "keyboard focus reveals the action");
  assert.match(system, /@media \(pointer: coarse\)\s*\{\s*\.ds-row-action\s*\{[^}]*opacity:\s*1/, "coarse pointers keep the action fully visible since touch has no hover path");
});

test("chat layout keeps horizontal containment so only vertical scrolling exists", () => {
  const dime = readFileSync(new URL("./app/dime.css", import.meta.url), "utf8");
  const rule = (selector: string) => {
    const match = dime.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]+)\\}"));
    assert.ok(match, `missing rule for ${selector}`);
    return match[1];
  };
  assert.match(rule(".user-turn"), /overflow-wrap:\s*anywhere/);
  assert.match(rule(".user-turn-wrap"), /min-width:\s*0/);
  assert.match(rule(".assistant-turn"), /min-width:\s*0/);
  assert.match(rule(".chat-split"), /min-width:\s*0/);
  assert.match(rule(".chat-main"), /min-width:\s*0/);
  assert.match(rule(".chat-view"), /min-width:\s*0/);
  assert.match(rule(".followup-pill"), /overflow-wrap:\s*anywhere/);
  assert.match(rule(".artifact-rail"), /overflow-x:\s*(clip|hidden)/);
  assert.match(rule(".rail-drawer"), /overflow-x:\s*(clip|hidden)/);
  assert.match(rule(".rail-item-body"), /min-width:\s*0/);
  assert.match(rule(".answer-markdown"), /overflow-wrap:\s*anywhere/);
});

test("non-modal dialogs render independently of the optional overlay and close", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement, Element: dom.window.Element, Node: dom.window.Node, NodeFilter: dom.window.NodeFilter, MutationObserver: dom.window.MutationObserver, CustomEvent: dom.window.CustomEvent, Event: dom.window.Event, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true });
  const { Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription, DialogClose } = await import("./components/ui/dialog");
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  try {
    await act(async () => root.render(<Dialog modal={false}><DialogTrigger>Inspect</DialogTrigger><DialogContent><DialogTitle>Source</DialogTitle><DialogDescription>Evidence details</DialogDescription><DialogClose>Close</DialogClose></DialogContent></Dialog>));
    await act(async () => host.querySelector("button")!.click());
    const dialog = dom.window.document.querySelector('[role="dialog"]')!;
    assert.ok(dialog);
    assert.match(dialog.textContent!, /Evidence details/);
    assert.equal(dom.window.document.querySelector(".ds-dialog-backdrop"), null);
    await act(async () => dialog.querySelector<HTMLButtonElement>("button")!.click());
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null);
  } finally { await act(async () => root.unmount()); dom.window.close(); }
});

test("complete fields associate explicit IDs, help and errors and retain disabled input semantics", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  try {
    await act(async () => root.render(<Form><FormField name="research" label="Research name" description="Keep the draft" error="Use at least 3 characters"><TextField id="explicit-research" required disabled defaultValue="Draft" /></FormField></Form>));
    const input = host.querySelector("input")!;
    assert.equal(host.querySelector("label")!.htmlFor, input.id);
    assert.equal(input.name, "research");
    assert.equal(input.disabled, true);
    assert.equal(input.required, true);
    assert.equal(input.value, "Draft");
    assert.equal(input.getAttribute("aria-invalid"), "true");
    const descriptions = input.getAttribute("aria-describedby")!.split(" ").map(id => dom.window.document.getElementById(id)!.textContent);
    assert.ok(descriptions.includes("Keep the draft"));
    assert.ok(descriptions.includes("Use at least 3 characters"));
    assert.equal(host.querySelector('[role="alert"]')!.textContent, "Use at least 3 characters");
  } finally { await act(async () => root.unmount()); dom.window.close(); }
});

test("evidence tables distinguish zero from missing values and keep numeric alignment, source and empty recovery", () => {
  const dom = new JSDOM(renderToStaticMarkup(<RecordsTable title="Player evidence" source="warehouse · minutes" rows={[{ player: "Wing A", minutes: 0 }, { player: "Wing B", minutes: null }]} />));
  const region = dom.window.document.querySelector('[role="region"]')!;
  assert.equal(region.getAttribute("aria-label"), "Player evidence records");
  assert.equal(region.getAttribute("tabindex"), "0");
  assert.equal(region.querySelector("caption")!.textContent, "Player evidence");
  assert.equal(region.querySelectorAll('th[scope="col"]').length, 2);
  const headings = region.querySelectorAll('th[scope="col"]');
  assert.match(headings[0].className, /text-left/);
  assert.match(headings[1].className, /text-right/);
  assert.match(headings[1].className, /tabular-nums/);
  assert.equal(region.querySelector("td.is-numeric")!.textContent, "0");
  assert.equal(region.querySelector('[aria-label="Not available"]')!.textContent, "-");
  assert.match(dom.window.document.body.textContent!, /2 records/);
  assert.match(dom.window.document.body.textContent!, /warehouse · minutes/);
  dom.window.close();
  const empty = renderToStaticMarkup(<RecordsTable title="Player evidence" rows={[]} source="warehouse · minutes" />);
  assert.match(empty, /0 records/);
  assert.match(empty, /No records available/);
  assert.match(empty, /Adjust the query/);
  assert.match(empty, /warehouse · minutes/);
  assert.doesNotMatch(empty, /<table/);
});

test("evidence tables render long floats at four significant digits without touching integers", () => {
  const dom = new JSDOM(renderToStaticMarkup(<RecordsTable title="Float evidence" rows={[{ player: "Guard A", pts: 32.68421052631579, rate: 0.0045671, games: 82 }]} />));
  const text = dom.window.document.body.textContent!;
  assert.match(text, /32\.68/);
  assert.doesNotMatch(text, /32\.684210526/);
  assert.match(text, /0\.004567/);
  assert.match(text, /82/);
  dom.window.close();
});

test("evidence tables infer numeric strings, compact percents and quiet signed deltas", () => {
  const dom = new JSDOM(renderToStaticMarkup(<RecordsTable title="Impact evidence" rows={[
    { player: "Wing A", player_id: 1628369, efg: "31.9 %", plus_minus: "+4.2" },
    { player: "Wing B", player_id: 1627759, efg: "30.2 %", plus_minus: "-1.8" },
  ]} />));
  const headers = dom.window.document.querySelectorAll("th");
  const first = dom.window.document.querySelectorAll("tbody tr")[0];
  assert.doesNotMatch(headers[1].className, /text-right/);
  assert.equal(first.children[1].textContent, "1628369");
  assert.match(headers[2].className, /text-right/);
  assert.match(headers[3].className, /text-right/);
  assert.equal(first.children[2].textContent, "31.9%");
  assert.equal(first.children[3].textContent, "+4.2");
  assert.match(first.children[3].querySelector("span")!.className, /text-green/);
  assert.doesNotMatch(dom.window.document.body.textContent!, /31\.9 %/);
  dom.window.close();
});

test("native field validation supplies associated feedback without an explicit error", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement, Element: dom.window.Element, Node: dom.window.Node, Event: dom.window.Event, FormData: dom.window.FormData, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  const cases = [
    { props: { required: true }, feedback: /missing/, valid: "Scouting report" },
    { props: { type: "email", defaultValue: "not-email" }, feedback: /required type/, valid: "analyst@example.com" },
    { props: { type: "number", min: 3, defaultValue: "1" }, feedback: /too small/, valid: "3" },
  ];
  try {
    for (const [index, entry] of cases.entries()) {
      let submissions = 0;
      await act(async () => root.render(<Form key={index} onSubmit={event => { event.preventDefault(); submissions++; }}><FormField name="research" label="Research field" description="Keep the draft"><TextField {...entry.props} /></FormField><Button type="submit">Save</Button></Form>));
      const input = host.querySelector("input")!;
      await act(async () => host.querySelector("button")!.click());
      const message = host.querySelector('[role="alert"]')!;
      assert.equal(submissions, 0);
      assert.ok(message);
      assert.match(message.textContent!, entry.feedback);
      assert.ok(input.getAttribute("aria-describedby")!.split(" ").includes(message.id));
      assert.match(host.textContent!, /Keep the draft/);
      await act(async () => { input.value = entry.valid; input.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
      assert.equal(host.querySelector('[role="alert"]'), null);
      await act(async () => host.querySelector("button")!.click());
      assert.equal(submissions, 1);
    }
  } finally { await act(async () => root.unmount()); dom.window.close(); }
});

test("filters expose named single-choice semantics instead of orphan tabs", () => {
  const html = renderToStaticMarkup(<SegmentedControl options={["all", "thread"]} value="thread" onChange={() => {}} label="Research filters" labels={{ all: "All research", thread: "Conversations" }} />);
  assert.match(html, /role="radiogroup"/);
  assert.match(html, /aria-label="Research filters"/);
  assert.equal((html.match(/role="radio"/g) || []).length, 2);
  assert.match(html, /aria-checked="true"/);
  assert.doesNotMatch(html, /role="tab"/);
  assert.match(html, /Conversations/);
});

test("filter selection follows library-managed arrow focus even on rapid key presses", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  function Filters({ disabled = false }: { disabled?: boolean }) {
    const [value, setValue] = useState("With records");
    return <SegmentedControl options={["With records", "No matches"]} value={value} onChange={setValue} disabled={disabled} label="Evidence state" />;
  }
  try {
    await act(async () => root.render(<Filters />));
    const [withRecords, noMatches] = host.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    await act(async () => withRecords.focus());
    await act(async () => {
      withRecords.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      withRecords.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(dom.window.document.activeElement, noMatches);
    assert.equal(noMatches.getAttribute("aria-checked"), "true");
    assert.equal(noMatches.getAttribute("data-state"), "checked");
    await act(async () => {
      noMatches.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      noMatches.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: "ArrowLeft", bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(withRecords.getAttribute("aria-checked"), "true");
    await act(async () => root.render(<Filters disabled />));
    await act(async () => noMatches.click());
    assert.equal(withRecords.getAttribute("aria-checked"), "true");
    assert.equal(noMatches.disabled, true);
  } finally { await act(async () => root.unmount()); dom.window.close(); }
});

test("fields retain native required, error, disabled and help associations", () => {
  const html = renderToStaticMarkup(<TextField id="research" required aria-invalid="true" aria-describedby="research-error" disabled defaultValue="Keep this draft" />);
  for (const expected of ['id="research"', 'required=""', 'aria-invalid="true"', 'aria-describedby="research-error"', 'disabled=""', 'value="Keep this draft"']) assert.ok(html.includes(expected), expected);
});

type Color = { rgb: number[]; alpha: number };
const css = readFileSync(new URL("./app/globals.css", import.meta.url), "utf8");
const variables = (section: string) => Object.fromEntries([...section.matchAll(/--([\w-]+):\s*(oklch\([^;]+\));/g)].map(match => [match[1], match[2]]));
const light = variables(css.match(/:root\s*\{([\s\S]*?)\n\}/)![1]);
const dark = { ...light, ...variables(css.match(/\.dark\s*\{([\s\S]*?)\n\}/)![1]) };
function color(value: string): Color {
  const [l, c, h, alpha = 1] = value.replace(/oklch\(|\)/g, "").split(/[\s/]+/).filter(Boolean).map(Number);
  const a = c * Math.cos(h * Math.PI / 180), b = c * Math.sin(h * Math.PI / 180);
  const ll = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * ll - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * ll + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * ll - 0.7034186147 * m + 1.707614701 * s].map(v => Math.max(0, Math.min(1, v))).map(v => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  return { rgb, alpha };
}
function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
for (const [theme, palette] of [["light", light], ["dark", dark]] as const) {
  test(`${theme} material scale is hued and stepped without replacing legacy surfaces`, () => {
    const step = (name: string) => palette[name].replace(/oklch\(|\)/g, "").split(/[\s/]+/).filter(Boolean).map(Number);
    const [canvasL, canvasC] = step("material-canvas");
    const [insetL] = step("material-inset");
    const [panelL] = step("material-panel");
    const [raisedL] = step("material-raised");
    assert.ok(canvasC > 0, "material charcoal carries a measured hue chroma");
    if (theme === "dark") assert.ok(canvasL < insetL && insetL < panelL && panelL < raisedL, "dark material values step upward");
    else assert.ok(insetL < canvasL && canvasL < panelL && panelL < raisedL, "light material values preserve canvas, inset, panel and raised roles");
  });
  for (const foreground of ["control-edge", "accent-ink"]) {
    test(`${theme} ${foreground} on surface meets control/focus contrast`, () => {
      const l1 = luminance(color(palette[foreground]).rgb), l2 = luminance(color(palette.surface).rgb);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      assert.ok(ratio >= 3, `${ratio.toFixed(2)}:1 is below 3:1`);
    });
  }
  for (const [foreground, background] of [["ink", "page"], ["ink-2", "surface"], ["ink-3", "surface"], ["ink-3", "inset"], ["ink", "material-panel"], ["ink-2", "material-panel"], ["ink-3", "material-inset"], ["green", "green-tint"], ["orange", "orange-tint"], ["red", "red-tint"], ["accent-ink", "accent-tint"], ["page", "accent-ink"], ["page", "green"], ["page", "red"]]) {
    test(`${theme} ${foreground} on ${background} meets normal-text contrast`, () => {
      const fg = color(palette[foreground]), bg = color(palette[background]), surface = color(palette.surface);
      const composite = bg.rgb.map((v, i) => v * bg.alpha + surface.rgb[i] * (1 - bg.alpha));
      const l1 = luminance(fg.rgb), l2 = luminance(composite);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1 is below 4.5:1`);
    });
  }
}

test("artifact rendering has no bespoke entrance keyframes", () => {
  const globals = readFileSync(new URL("./app/globals.css", import.meta.url), "utf8");
  assert.ok(!globals.includes("@keyframes artifact-fade"), "artifact fades are not bespoke motion");
  assert.ok(!globals.includes("@keyframes artifact-enter"), "artifact entrances are not bespoke motion");
  assert.ok(!globals.includes(".artifact-enter"), "artifact markup does not depend on entrance animation");
});

test("reduced motion disables animation while preserving essential color and opacity feedback", () => {
  const globals = readFileSync(new URL("./app/globals.css", import.meta.url), "utf8");
  const reduceBlocks = [...globals.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)].map(m => m[1]);
  const blanket = reduceBlocks.find(b => b.includes("animation-duration"));
  assert.ok(blanket, "a reduced-motion animation override exists");
  assert.ok(!blanket!.includes("transition-duration"), "the blanket override must not kill opacity/color transitions");
  assert.ok(!globals.includes("@media (prefers-reduced-motion: no-preference)"), "decorative transform motion is not opt-in layered");
  assert.ok(!globals.includes("animated-underline"), "decorative underline motion is absent");
});


test("chart threshold marks keep the collision-safe legend by default and opt into line-end labels explicitly", () => {
  const source = readFileSync(new URL("./components/dime/ArtifactChart.tsx", import.meta.url), "utf8");
  assert.ok(source.includes("mark-legend"), "mark labels ride in the legend strip by default");
  assert.ok(source.includes("!marksLabeledInChart && (marks ?? []).length > 0"), "the legend path remains the default");
  assert.ok(source.includes("lineInlineMarkLabels ? renderInlineReferenceLabel"), "direct reference labels are an explicit per-chart opt-in");
  assert.ok(source.includes("viewBox.x + viewBox.width - 4"), "direct reference labels hug the end of their line inside the plot — never a detached gutter");
  assert.ok(!source.includes("longestMarkLabelChars"), "no margin rail is reserved for mark labels — the plot reclaims the full width");
});

test("valid line observations use filled markers with a ringed active selection", () => {
  const source = readFileSync(new URL("./components/dime/ArtifactChart.tsx", import.meta.url), "utf8");
  assert.ok(source.includes('const fill = isActive ? "var(--accent-ink)" : color;'), "unselected observations render as filled evidence points and the active selection is a solid accent point");
  assert.ok(source.includes('stroke="var(--surface)"'), "every observation knot carries surface separation from its line");
  assert.ok(source.includes('if (typeof rows[index]?.[seriesKey] !== "number") return <g />;'), "missing observations never borrow the hollow active-marker reading");
});


test("line scales pad extrema inside labeled end ticks", () => {
  const scale = planPaddedLineScale([13.9, 15.7, 23.4, 26.4, 26.9, 30.1]);
  assert.ok(scale, "a fitted line scale exists");
  assert.ok(scale.domain[0] < 13.9, "the lowest observation is padded off the frame");
  assert.ok(scale.domain[1] > 30.1, "the highest observation is padded off the frame");
  assert.equal(scale.ticks[0], scale.domain[0], "the lower frame carries a labeled tick");
  assert.equal(scale.ticks[scale.ticks.length - 1], scale.domain[1], "the upper frame carries a labeled tick");
});

test("history trajectories outrank their chrome and references", () => {
  const chart = readFileSync(new URL("./components/dime/ArtifactChart.tsx", import.meta.url), "utf8");
  const career = readFileSync(new URL("./components/dime/views/history-career.tsx", import.meta.url), "utf8");
  const shared = readFileSync(new URL("./components/dime/views/history-shared.tsx", import.meta.url), "utf8");
  assert.ok(chart.includes("strokeWidth={smoothed ? 1.4 : 2.25}"), "primary trajectories carry the strongest line weight");
  assert.ok(!career.includes('name: "RAPTOR impact", tone: "muted"'), "the impact trajectory is not muted beneath its references");
  assert.equal((career.match(/variant="primary"/g) ?? []).length, 0, "no control in the career surface spends the primary color budget — accent means selection, not chrome");
  assert.match(career, /variant="quiet" size="icon" onClick=\{analyzeArc\} aria-label="Ask about this arc"/, "the ask affordance is a quiet tooltip-labeled icon-button inside one consistent header action cluster");
  assert.match(career, /variant="secondary" size="sm" onClick=\{\(\) => navigateToWarehouseShotChart\(player\)\}/, "the only navigational exit wears a stronger treatment than the quiet in-place actions");
  assert.ok(!career.includes('stroke: var(--accent-ink); stroke-width: 2.3px'), "data-extrema markers never wear the user-selection accent");
  assert.match(career, /fill: var\(--surface\); stroke: var\(--ink\)/, "peak markers encode data as quiet hollow ink rings");
  const comps = readFileSync(new URL("./components/dime/views/history-comps.tsx", import.meta.url), "utf8");
  assert.ok(comps.includes('aria-label="Select a season to compare eras"'), "the season picker lives inside the era-comps section it controls");
  assert.ok(!career.includes('aria-label="Select a season to compare eras"'), "the trajectory panel carries no picker whose consequence materializes off-screen");
  assert.ok(!career.includes('href="#era-comps"'), "the trajectory panel title row carries no jump link — the era-comps section below already owns the season picker");
  assert.ok(!career.includes("Select a season for era comparisons"), "no helper copy narrates the selection interaction in the panel header");
  assert.ok(!career.includes("TeamDot"), "season-log team cells render as plain repeated values — no status-looking decoration in every row");
  assert.ok(career.includes("Export PNG"), "export remains available as a labelled quiet action scoped to the trajectory panel heading");
  assert.ok(!career.includes("ArrowRight"), "in-app navigation actions carry no trailing wayfinding arrow — the button affordance already communicates clickability");
  assert.ok(!career.includes("rowSpan") && !career.includes("teamSpans"), "repeated teams repeat as muted values in every row — no rowspan compression reads as missing data");
  assert.ok(!career.includes("QuietDetails label=\"Chart data\""), "the redundant chart-data disclosure stays removed — the season log carries exact values");
  assert.ok(!shared.includes("recharts-cartesian-axis-tick-value]:[font-weight:600]"), "axis ticks stay regular-weight metadata");
});

test("shot chart court strokes use a legible mid-tone, not a hairline token", () => {
  const source = readFileSync(new URL("./components/dime/ArtifactShotChart.tsx", import.meta.url), "utf8");
  assert.ok(!source.includes('const LINE = "var(--line-strong)"'), "court geometry must not render in the hairline token — illegible in light mode");
  assert.ok(source.includes("var(--ink-3)"), "court strokes use the mid-tone ink token");
});

test("card bodies do not repeat the kind label the shell already carries", () => {
  for (const file of ["./components/dime/ArtifactPlayerCard.tsx", "./components/dime/ArtifactTeamCard.tsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.ok(!source.includes("Player snapshot</p>") && !source.includes("Team snapshot</p>"), `${file} re-labels the kind inside the body — redundant with the shell header`);
  }
});

test("card sections dedupe a citation shared by every section to one line", () => {
  const source = readFileSync(new URL("./components/dime/ArtifactCardSections.tsx", import.meta.url), "utf8");
  assert.ok(source.includes("sharedCitation"), "sections accept the card-level shared citation");
  assert.ok(source.includes("citation !== sharedCitation"), "a section repeats its citation only when it differs from the shared one");
  for (const file of ["./components/dime/ArtifactPlayerCard.tsx", "./components/dime/ArtifactTeamCard.tsx"]) {
    const card = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.ok(!card.includes("Scope not declared"), `${file} must not headline missing scope in the subtitle — the quiet provenance row carries it`);
  }
});

test("the shell never renders undeclared provenance as a headline subtitle", () => {
  const source = readFileSync(new URL("./components/dime/ArtifactShell.tsx", import.meta.url), "utf8");
  assert.ok(source.includes('source === "source not declared"'), "the shell drops the undeclared-provenance string from the subtitle slot");
});

test("scatter labels sparse points and honestly limits dense clouds", () => {
  const sparse = [
    { label: "A", x: 8, y: 88 }, { label: "B", x: 34, y: 82 }, { label: "C", x: 66, y: 78 }, { label: "D", x: 90, y: 66 },
    { label: "E", x: 12, y: 30 }, { label: "F", x: 38, y: 24 }, { label: "G", x: 66, y: 18 }, { label: "H", x: 92, y: 12 },
  ];
  const sparsePlacements = planScatterLabelPlacements(sparse, 0, 100, 0, 100, 500, 220);
  assert.equal(sparsePlacements.size, sparse.length);
  const dense = Array.from({ length: 30 }, (_, index) => ({ label: `Player ${index}`, x: 48 + (index % 5), y: 48 + (index % 7) }));
  const densePlacements = planScatterLabelPlacements(dense, 0, 100, 0, 100, 500, 220);
  assert.ok(densePlacements.size < dense.length, "dense scatter plots withhold labels rather than overlapping them");
  assert.ok(densePlacements.size > 0, "dense scatter plots still label orienting extreme points");
});

test("scatter axis ticks stay inside fitted domains while using round steps", () => {
  assert.deepEqual(niceAxisTicks(15.756, 32.344, 4), [20, 25, 30]);
  assert.deepEqual(niceAxisTicks(0.416, 0.648, 4), [0.5, 0.6]);
  assert.deepEqual(niceAxisTicks(-32.344, -15.756, 4), [-30, -25, -20]);
  const source = readFileSync(new URL("./components/dime/ArtifactScatter.tsx", import.meta.url), "utf8");
  assert.ok(source.includes("domain={[domain.minX, domain.maxX]}"), "x domain stays fitted to the padded data extent");
  assert.ok(source.includes("domain={[domain.minY, domain.maxY]}"), "y domain stays fitted to the padded data extent");
});

test("bar value labels move inside before crossing a reference line", () => {
  const clear = planHorizontalBarValueLabel({ barX: 0, barWidth: 40, plotX: 0, plotWidth: 120, labelWidth: 24, obstacleXs: [90] });
  assert.deepEqual(clear, { x: 46, anchor: "start", inside: false });
  const collision = planHorizontalBarValueLabel({ barX: 0, barWidth: 60, plotX: 0, plotWidth: 120, labelWidth: 24, obstacleXs: [82] });
  assert.deepEqual(collision, { x: 53, anchor: "end", inside: true });
  const shortBar = planHorizontalBarValueLabel({ barX: 0, barWidth: 20, plotX: 0, plotWidth: 120, labelWidth: 24, obstacleXs: [35] });
  assert.deepEqual(shortBar, { x: 39, anchor: "start", inside: false });
  const trapped = planHorizontalBarValueLabel({ barX: 0, barWidth: 20, plotX: 0, plotWidth: 60, labelWidth: 24, obstacleXs: [45], marginAllowance: 0 });
  assert.equal(trapped.inside, false);
  assert.equal(trapped.anchor, "end");
  assert.ok(trapped.x < 45, "the last-resort label still ends before the reference line");
});

test("bar value labels use real plot bounds instead of the full Recharts parent view box", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true });
  const originalGetBoundingClientRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
  Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ x: 0, y: 0, top: 0, left: 0, right: 320, bottom: 220, width: 320, height: 220, toJSON: () => ({}) }),
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 320 });
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 220 });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ArtifactChart title="Label regression" variant="bar" labelValues xLabels={["Near edge", "Near reference"]} marks={[{ value: 90, label: "Reference" }]} series={[{ name: "Illustrative space", values: [99.123456, 80.123456], tone: "accent" }]} />));
    const label = [...host.querySelectorAll("text")].find(node => node.textContent === "99.123456");
    assert.ok(label, "the exact bar value label renders");
    assert.equal(label.getAttribute("text-anchor"), "end");
    assert.ok(Number.isFinite(Number(label.getAttribute("x"))), "the label has a finite x position");
    const source = readFileSync(new URL("./components/dime/ArtifactChart.tsx", import.meta.url), "utf8");
    assert.ok(source.includes("usePlotArea()"), "label positions derive from the real plot area, not the parent view box");
    assert.ok(source.includes("planHorizontalBarValueLabel({ barX, barWidth, plotX, plotWidth"), "the label planner receives real plot bounds and the bar geometry");
  } finally {
    await act(async () => root.unmount());
    Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", { configurable: true, value: originalGetBoundingClientRect });
    dom.window.close();
  }
});

test("currency-shorthand units compose inline with the number, not as a detached caption", () => {
  const format = readFileSync(new URL("./lib/metric-format.ts", import.meta.url), "utf8");
  assert.ok(format.includes('unit.startsWith("$")'), "shorthand currency units compose inline ($172M not 172 + $M beneath)");
  const card = readFileSync(new URL("./components/dime/ArtifactTeamCard.tsx", import.meta.url), "utf8");
  assert.ok(card.includes("unitEmbeddedInline(metric.unit)"), "the detached caption drops when the unit already rides inline");
});

test("an empty verification verdict compresses to one quiet line", () => {
  const source = readFileSync(new URL("./components/site/harness/AnswerView.tsx", import.meta.url), "utf8");
  assert.ok(source.includes("emptyCase"), "no-verified-claims renders as one quiet line, not a heavy card");
});

test("section metrics use the headline formatter and inline units never double as captions", () => {
  const sections = readFileSync(new URL("./components/dime/ArtifactCardSections.tsx", import.meta.url), "utf8");
  assert.ok(sections.includes("formatHeadlineMetric(metric.value, metric.unit)") || sections.includes("formatHeadlineMetric(metric.value,"), "section metrics compose through the shared formatter — no String(value) bypass");
  const format = readFileSync(new URL("./lib/metric-format.ts", import.meta.url), "utf8");
  assert.ok(format.includes('unit === "usd_dollars"'), "the canonical currency token counts as inline-embedded — no machine-token caption");
});

test("compressed empty verdict does not duplicate the zero-claims fact", () => {
  const source = readFileSync(new URL("./components/site/harness/AnswerView.tsx", import.meta.url), "utf8");
  assert.ok(source.includes("replace(/^0 verified claims?"), "the detail's duplicate claim-count prefix strips in the compressed line");
});

test("table artifact rows type admits null, matching the renderer and real data", () => {
  const source = readFileSync(new URL("./lib/stream/artifact-types.generated.ts", import.meta.url), "utf8");
  assert.ok(source.includes("rows: Array<Array<string | number | null | Array<number>>>;"), "the row type widened to reality, including sparkline trend arrays");
});

test("the shell exposes a skip-to-content link as the first focusable stop", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "http://localhost/?tab=chat" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.matchMedia = ((query: string) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof dom.window.matchMedia;
  const previous = globalThis.fetch;
  globalThis.fetch = async (input) => String(input).includes("/api/threads") ? Response.json({ threads: [] }) : Response.json({}, { status: 404 });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<DimeShell />));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
    const link = host.querySelector('a[href="#dime-main-content"]');
    const sidebar = host.querySelector(".dime-sidebar");
    const main = host.querySelector("#dime-main-content");
    assert.ok(link, "skip link present in the rendered shell");
    assert.ok(sidebar && main, "sidebar and main render");
    assert.ok(link!.compareDocumentPosition(sidebar!) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, "the skip link precedes the sidebar in rendered tab order");
    assert.ok(link!.compareDocumentPosition(main!) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, "the skip link precedes the main content");
    assert.equal(main!.getAttribute("tabindex"), "-1", "the main content is focusable for the skip target");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
  const css = readFileSync(new URL("./app/dime.css", import.meta.url), "utf8");
  const hidden = css.match(/\.skip-to-content\s*\{([^}]+)\}/)![1];
  assert.match(hidden, /left:\s*-9999px/);
  assert.match(css, /\.skip-to-content:focus-visible\s*\{[^}]*left:\s*\d/);
});

test("font tokens use the installed families consistently", () => {
  const globals = readFileSync(new URL("./app/globals.css", import.meta.url), "utf8");
  const layout = readFileSync(new URL("./app/layout.tsx", import.meta.url), "utf8");
  for (const family of ["plus-jakarta-sans", "ibm-plex-sans"]) {
    assert.match(layout, new RegExp(`@fontsource-variable/${family}`));
  }
  assert.match(globals, /--font-head:\s*"Plus Jakarta Sans Variable"/);
  assert.match(globals, /--font-ui:\s*"IBM Plex Sans Variable"/);
  assert.match(globals, /--font-mono:\s*var\(--font-ui\)/);
  assert.doesNotMatch(globals, /Inter Variable|JetBrains Mono/);
});
