import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

test("timeline labels truncate inside narrow plots while preserving the full accessible label", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  const host = dom.window.document.getElementById("root")!;
  const original = Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, "clientWidth");
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", { configurable: true, get() { return 320; } });
  const { default: ArtifactTimeline } = await import("./components/dime/ArtifactTimeline");
  const longName = "Dikembe Mutombo Mpolondo Mukamba Jean-Jacques Wamutombo";
  const root = createRoot(host);
  await act(async () => root.render(
    <ArtifactTimeline title="Dense timeline" events={[
      { date: "2024-01-03", label: longName, value: 40, valueLabel: "40 pts · 5 blk" },
      { date: "2024-02-03", label: "Fixture Player 2", value: 51, valueLabel: "51 pts" },
      { date: "2024-03-03", label: "Fixture Player 3", value: 61, valueLabel: "61 pts" },
    ]} />,
  ));
  const label = [...host.querySelectorAll("svg text")].find(node => node.getAttribute("aria-label")?.includes(longName));
  assert.ok(label, "the long event label renders in the chart");
  assert.equal(label!.getAttribute("aria-label"), `${longName} 40 pts · 5 blk`);
  assert.ok(label!.textContent!.includes("…"), `visible label should truncate inside the plot, got ${label!.textContent}`);
  assert.ok(!label!.textContent!.includes(longName), "the untruncated long label must not overflow the narrow SVG");
  await act(async () => root.unmount());
  if (original) Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", original);
  dom.window.close();
});

test("artifact tables pin the first evidence column rather than the decorative rank column", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  const host = dom.window.document.getElementById("root")!;
  const { default: ArtifactTable } = await import("./components/dime/ArtifactTable");
  const rows = Array.from({ length: 12 }, (_, index) => [`Fixture Player ${index + 1}`, 30 - index, index % 3 === 0 ? null : index]);
  const root = createRoot(host);
  await act(async () => root.render(
    <ArtifactTable title="Dense evidence" columns={[
      { key: "player", label: "Player" },
      { key: "points", label: "Points/game", numeric: true },
      { key: "assists", label: "Assists/game", numeric: true },
    ]} rows={rows} />,
  ));
  const headerCells = [...host.querySelectorAll("thead th")];
  assert.equal(headerCells.length, 4, "rank plus three evidence columns render");
  assert.ok(!headerCells[0].classList.contains("artifact-table-pin"), "rank is not the pinned identity column");
  assert.ok(headerCells[1].classList.contains("artifact-table-pin"), "the first evidence column is pinned");
  const bodyCells = [...host.querySelectorAll("tbody tr:first-child td")];
  assert.ok(!bodyCells[0].classList.contains("artifact-table-pin"), "rank body cell remains unpinned");
  assert.ok(bodyCells[1].classList.contains("artifact-table-pin"), "player body cell is pinned");
  const cols = [...host.querySelectorAll("col")].map(col => (col as HTMLElement).style.width);
  assert.ok(cols[2], "the emphasized numeric column receives an explicit minimum width");
  assert.match(cols[2], /calc\(/, "emphasized numeric column width prevents zero-width overlap");
  await act(async () => root.unmount());
  dom.window.close();
});

test("compare rows and legends carry mobile wrapping constraints", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  const host = dom.window.document.getElementById("root")!;
  const { default: ArtifactCompare } = await import("./components/dime/ArtifactCompare");
  const root = createRoot(host);
  await act(async () => root.render(
    <ArtifactCompare
      aName="Nikola Jokić"
      bName="Dikembe Mutombo Mpolondo Mukamba Jean-Jacques Wamutombo"
      rows={[{ label: "Invented extremely long fixture metric label for narrow viewports", a: -482, b: 55700000, fmt: value => value.toLocaleString("en-US") }]}
    />,
  ));
  const rowHeader = host.querySelector(".flex.items-baseline.justify-between");
  assert.ok(rowHeader, "row header renders");
  const [label, values] = [...rowHeader!.children] as HTMLElement[];
  assert.ok(label.className.includes("min-w-0") && label.className.includes("flex-1"), "metric label can shrink instead of forcing overflow");
  assert.ok(values.className.includes("max-w-full") && values.className.includes("[overflow-wrap:anywhere]"), "extreme numeric pairs stay inside the row");
  assert.ok(host.textContent!.includes("55,700,000"), "the extreme value remains visible");
  await act(async () => root.unmount());
  dom.window.close();
});

test("memo, cap, and trade verdict text use anywhere-wrapping guards for degenerate strings", async () => {
  const long = "supercalifragilisticexpialidociousunbreakabletoken".repeat(3);
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  const host = dom.window.document.getElementById("root")!;
  const [{ default: ArtifactMemo }, { default: ArtifactCapSummary }, { default: ArtifactTradeVerdict }] = await Promise.all([
    import("./components/dime/ArtifactMemo"),
    import("./components/dime/ArtifactCapSummary"),
    import("./components/dime/ArtifactTradeVerdict"),
  ]);
  const root = createRoot(host);
  await act(async () => root.render(<>
    <ArtifactMemo artifact={{ kind: "memo", title: "Memo", subtitle: long, text: long, sections: [{ heading: "Heading", body: long }] }} />
    <ArtifactCapSummary artifact={{ kind: "cap_summary", title: "Cap", sourceRef: "fixture", team: long, payrollBefore: 1, payrollAfter: 2, hardCap: long, restrictions: [{ threshold: long, rule: long }] }} />
    <ArtifactTradeVerdict artifact={{ kind: "trade_verdict", title: "Trade", sourceRef: "fixture", legal: false, teams: [{ team: long, playersOut: [long], playersIn: [], hardCap: long, matchRule: long }], checks: [{ rule: long, note: long }] }} />
  </>));
  const subtitle = host.querySelector("p.mb-4") as HTMLElement;
  assert.ok(subtitle.className.includes("[overflow-wrap:anywhere]"), "memo subtitle can break an unbounded token");
  const pills = [...host.querySelectorAll(".rounded-full")].filter(node => node.textContent!.includes("hard-cap:"));
  assert.equal(pills.length, 2, "both hard-cap pills render");
  for (const pill of pills) {
    assert.ok((pill as HTMLElement).className.includes("max-w-full"), "hard-cap pill is bounded to its panel");
    assert.ok((pill.firstElementChild as HTMLElement | null)?.className.includes("[overflow-wrap:anywhere]"), "hard-cap text wraps inside the pill");
  }
  const headings = [...host.querySelectorAll("h4")].filter(node => node.textContent!.includes("supercalifragilistic"));
  assert.ok(headings.length >= 2, "degenerate team headings render");
  for (const heading of headings) assert.ok((heading as HTMLElement).className.includes("min-w-0"), "team heading can shrink inside flex chrome");
  const matchRule = [...host.querySelectorAll("p")].find(node => node.textContent === long && node.className.includes("pt-2")) as HTMLElement;
  assert.ok(matchRule.className.includes("[overflow-wrap:anywhere]"), "trade match rule cannot force horizontal overflow");
  await act(async () => root.unmount());
  dom.window.close();
});
