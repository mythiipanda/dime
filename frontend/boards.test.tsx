import { testDom } from "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { addRow, boardTemplates, getBoard, listBoards, newBoard, saveBoard, type BoardMetric } from "./lib/boards";

const metricLabels: Record<string, string> = { ppg: "Points", ts_pct: "TS%", usg_pct: "Usage", ast_pct: "Assist share", fg3_pct: "3P%", salary_2026_27: "2026–27 salary", bpg: "Blocks", reb_pct: "Rebound share", def_rating: "Defensive rating", mpg: "Minutes", apg: "Assists", ast_to: "Assist / turnover", tov_pct: "Turnover rate", pie: "PIE", net_rating: "Net rating", gp: "Games played" };
const metrics: BoardMetric[] = [...new Set(boardTemplates.flatMap(template => template.columns))].map((id) => ({ id, label: metricLabels[id] ?? id, category: "Scoring", unit: id === "salary_2026_27" ? "usd" : id.endsWith("_pct") || id === "pie" ? "pct" : id === "gp" ? "count" : id.includes("rating") || id === "ast_to" ? "rating" : "per_game", table: "silver_player_season", column: id.toUpperCase(), higher_is_better: !["def_rating", "tov_pct", "salary_2026_27"].includes(id), definition: `${id} definition` }));
const players = { "201939": { name: "Stephen Curry", team: "GSW" }, "203999": { name: "Nikola Jokić", team: "DEN" }, "1629029": { name: "Luka Dončić", team: "DAL" }, "1628983": { name: "Shai Gilgeous-Alexander", team: "OKC" } };
const requests: { path: string; body: Record<string, unknown> }[] = [];
const asks: string[] = [];

test("compact salary formatting keeps one decimal in millions", async () => {
  const { formatBoardValue } = await import("./components/BoardsTable");
  const presentation = { label: "Salary", unit: "usd", format: "currency" } as const;
  assert.equal(formatBoardValue(2500000, presentation), "$2.5M");
  assert.equal(formatBoardValue(2000000, presentation), "$2.0M");
  assert.equal(formatBoardValue(2560000, presentation), "$2.6M");
  assert.equal(formatBoardValue(58500000, presentation), "$58.5M");
  assert.equal(formatBoardValue(59000000, presentation), "$59.0M");
  assert.equal(formatBoardValue(16900000, presentation), "$16.9M");
  assert.equal(formatBoardValue(575000, presentation), "$575K");
  assert.equal(formatBoardValue(-45000000, presentation), "−$45.0M");
  assert.equal(formatBoardValue(4.2, { label: "Net rating", unit: "rating", format: "decimal" }, true), "+4.2");
  assert.equal(formatBoardValue(-1.8, { label: "Net rating", unit: "rating", format: "decimal" }, true), "−1.8");
});

async function mount(options: { failure?: boolean; seedEmpty?: boolean; boardId?: string; nullReason?: string; teamState?: "null" | "missing"; catalogFailure?: boolean } = {}) {
  const dom = testDom;
  dom.window.document.body.innerHTML = "<div id='root'></div>";
  dom.window.localStorage.clear();
  dom.window.history.replaceState({}, "", "/");
  Object.assign(globalThis, { localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {}, scrollIntoView() {} });
  const { BoardsPanel } = await import("./components/BoardsPanel");
  function Harness() { const [id, setId] = useState<string | null>(null); return <BoardsPanel boardId={id} onOpen={setId} onAsk={(p) => asks.push(p)} />; }
  const previous = globalThis.fetch;
  requests.length = 0; asks.length = 0;
  globalThis.fetch = async (url, init) => {
    const path = String(url); const body = init?.body ? JSON.parse(String(init.body)) : {};
    requests.push({ path, body });
    if (path.endsWith("/metrics")) return options.catalogFailure ? Response.json({ detail: "Metric catalog unavailable" }, { status: 503 }) : Response.json({ ok: true, metrics });
    if (path.endsWith("/seed")) {
      const requested = typeof body.n === "number" ? body.n : 3;
      const ids = options.seedEmpty ? [] : [201939, 203999, 1629029, 1628983].slice(0, requested);
      const metricId = String(body.metric_id || "ppg");
      const cells = Object.fromEntries(ids.map((pid, index) => [pid, { [metricId]: { value: index === 0 ? 31.4 : 27.6, citation: { table: "silver_player_season", column: metricId.toUpperCase(), season: body.season, source: "warehouse-test", fetched_at: "2026-09-01", sql: "SELECT * FROM silver_player_season WHERE _season = ?", params: [body.season], row_key: { PLAYER_ID: pid } } } }]));
      return Response.json({ ok: true, player_ids: ids, cells, players });
    }
    if (path.endsWith("/fill")) {
      if (options.failure) return Response.json({ detail: "Boards warehouse unavailable" }, { status: 503 });
      const cells = Object.fromEntries((body.player_ids as number[]).map((pid) => [pid, Object.fromEntries((body.metric_ids as string[]).map((id) => [id, { value: id === "salary_2026_27" ? 16900000 : 25.5, citation: { table: "silver_player_season", column: id.toUpperCase(), season: body.season, source: "warehouse-test", fetched_at: "2026-09-01", sql: "SELECT * FROM silver_player_season WHERE _season = ?", params: [body.season], row_key: { PLAYER_ID: pid } } }]))]));
      if (options.nullReason) for (const row of Object.values(cells)) for (const cell of Object.values(row)) Object.assign(cell, { value: null, reason: options.nullReason });
      const filledPlayers = options.teamState === "missing" ? {} : options.teamState === "null" ? Object.fromEntries(Object.entries(players).map(([id, player]) => [id, { ...player, team: null }])) : players;
      return Response.json({ ok: true, cells, players: filledPlayers });
    }
    return Response.json({ rows: { players: [] } });
  };
  const root = createRoot(dom.window.document.getElementById("root")!);
  await act(async () => { root.render(options.boardId ? <BoardsPanel boardId={options.boardId} onOpen={() => {}} onAsk={() => {}} /> : <Harness />); });
  const host = dom.window.document.getElementById("root")!;
  return { dom, host, options, root, cleanup: async () => { await act(async () => { root.unmount(); await new Promise(resolve => setTimeout(resolve, 25)); }); globalThis.fetch = previous; } };
}
const button = (host: ParentNode, text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
const templateButton = (host: ParentNode, title: string) => host.querySelector<HTMLButtonElement>(`[aria-label="Use the ${title} template"]`)!;
async function click(el: HTMLElement) { assert.ok(el); await act(async () => { el.click(); await new Promise((r) => setTimeout(r, 25)); }); }
async function clickBlankBoard(m: { host: ParentNode; dom: { window: { document: Document } } }) {
  await click(button(m.host, "Create custom board"));
  await click(button(m.dom.window.document.body, "Blank board"));
}

test("empty libraries put custom creation first and templates second", async () => {
  const m = await mount();
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
    assert.doesNotMatch(m.host.textContent!, /Start from a template, or create a custom board/);
    assert.equal((m.host.textContent!.match(/Create custom board/g) ?? []).length, 1, "one creation call to action in the custom-board section");
    assert.equal(button(m.host, "Create custom board").dataset.variant, "accent", "custom creation is the page-level primary action");
    assert.equal(templateButton(m.host, "Scoring guards").dataset.variant, "quiet", "template adoption is a quiet text action; the filled accent stays with custom creation");
    assert.match(m.host.textContent!, /Compare production, cost and efficiency across players, lineups and trades\./);
    assert.doesNotMatch(m.host.textContent!, /No boards yet/, "the strip never headlines absence; the action-forward lead runs in every library state");
    assert.equal(m.host.querySelector("#custom-board-heading")?.textContent, "Build your own board");
    const customHeadingRow = m.host.querySelector("#custom-board-heading")!.parentElement!;
    assert.ok(customHeadingRow.contains(button(m.host, "Create custom board")), "the creation action sits inline beside the heading as one compact action row");
    assert.ok(!customHeadingRow.className.includes("justify-between"), "the row no longer justifies the action a page-width away from the heading");
    assert.ok(!m.host.querySelector("#custom-board-heading")!.closest("section")!.className.includes("border-y"), "the custom-board section drops the full-width ruled strip");
    assert.match(m.host.textContent!, /Player templates/);
    const customBoard = m.host.querySelector("#custom-board-heading")!.closest("section")!;
    const templates = m.host.querySelector("#board-templates-heading")!.closest("section")!;
    assert.ok((customBoard.compareDocumentPosition(templates) & m.dom.window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0, "the custom-board section precedes the template gallery");
    assert.ok(customBoard.textContent!.includes("Create custom board"), "the empty library's primary action lives in the creation section");
    assert.deepEqual([...m.host.querySelectorAll("article h3")].map(el => el.textContent), ["Scoring guards", "Playmakers", "Rim protectors", "Value contracts"], "offense templates sit together before defense and contract value");
    assert.deepEqual([...m.host.querySelectorAll("article div span")].filter(el => ["Offense", "Defense", "Contract value"].includes(el.textContent ?? "")).map(el => el.textContent), [], "the cards do not repeat a detached taxonomy label the summary already carries");
    const useTemplateButtons = [...m.host.querySelectorAll<HTMLButtonElement>("button[aria-label$=' template']")].filter(el => el.textContent === "Use template");
    assert.equal(useTemplateButtons.length, 4);
    assert.ok(useTemplateButtons.every(el => el.dataset.variant === "quiet"), "template adoption is a quiet text action on each card while the solid accent stays with custom creation");
    assert.doesNotMatch(m.host.textContent!, /Start your first workspace|workspace/);
    assert.doesNotMatch(m.host.textContent!, /Blank board/);
    await click(button(m.host, "Create custom board"));
    assert.match(m.dom.window.document.body.textContent!, /Compare players/);
    assert.match(m.dom.window.document.body.textContent!, /Compare lineups/);
    assert.match(m.dom.window.document.body.textContent!, /Compare trades/);
    assert.match(m.dom.window.document.body.textContent!, /Blank board/);
    const previewFills = requests.filter(r => r.path.endsWith("/fill"));
    assert.equal(previewFills.length, 4);
    assert.deepEqual(previewFills.map(fill => (fill.body.metric_ids as string[])[0]).sort(), ["ast_pct", "pie", "reb_pct", "ts_pct"]);
    assert.ok(requests.some(r => r.path.endsWith("/seed") && r.body.n === 3), "previews seed exactly the three visible rows; the footer caption carries the continuation fact");
    const candidateSeeds = requests.filter(r => r.path.endsWith("/seed") && r.body.n === 25).map(r => r.body.metric_id).sort();
    assert.deepEqual(candidateSeeds, ["pie", "salary_2026_27"], "the value template seeds a cost-adjusted candidate pool, not raw production");
    const valueTemplateCard = m.host.querySelector('[aria-label="Value contracts template"]')!;
    assert.match(valueTemplateCard.textContent!, /Top 3 of 10 · 15\+ MPG · 2025–26/);
    assert.doesNotMatch(valueTemplateCard.textContent!, /ranked by/i, "the footer keeps stable filter facts; the ranking method moves to the definitions popover");
    const caption = [...valueTemplateCard.querySelectorAll("p")].find(el => el.textContent?.includes("Top 3 of 10"));
    assert.ok(caption);
    assert.ok(!caption.className.includes("truncate"));
    assert.ok(caption.parentElement?.querySelector('[aria-label="Use the Value contracts template"]'), "the caption and the primary action share one footer row");
    assert.doesNotMatch(valueTemplateCard.textContent!, /2026–27 salary · Net rating · PIE · Games played · Minutes/, "the card drops the spec-sheet line; the column list lives in the definitions popover");
    assert.ok(!valueTemplateCard.querySelector("ul"), "the schema is quiet text, not a pill cloud");
    assert.doesNotMatch(m.host.textContent!, /Preview: top/);
    const stephenName = [...m.host.querySelectorAll("article span")].find(el => el.textContent === "Stephen Curry");
    assert.ok(stephenName);
    assert.ok(stephenName.className.includes("truncate"), "player names truncate to one line so preview rows keep even heights, matching the main board");
    assert.equal(stephenName.getAttribute("title"), "Stephen Curry", "the full name stays available on hover");
    assert.ok(stephenName.className.includes("text-body"), "player identity uses body scale rather than sitting below the metric numerals");
    assert.equal(stephenName.closest("th")?.getAttribute("scope"), "row", "preview player identity is the row header rather than an anonymous first cell");
    const previewDot = stephenName.closest("article")?.querySelector('span[style*="box-shadow"]');
    assert.ok(previewDot);
    assert.ok(previewDot.className.includes("size-2"));
    assert.ok(!previewDot.className.includes("size-1.5"));
    assert.doesNotMatch(m.host.textContent!, /Scoring & creation/);
    assert.match(m.host.textContent!, /Judge whether a high-volume guard is efficient enough to build an offense around\./);
    assert.doesNotMatch(m.host.textContent!, /ranked by .{0,80} context\./);
    assert.doesNotMatch(m.host.textContent!, /10-player pool/);
    assert.match(m.host.textContent!, /Top 3 of 10 · 20\+ MPG · 2025–26/);
    assert.doesNotMatch(m.host.textContent!, /See \d+ more in the full board/);
    assert.doesNotMatch(m.host.textContent!, /Points, TS%, Usage, Assist share, 3P%, 2026–27 salary/);
    const scoringCard = m.host.querySelector('[aria-label="Scoring guards template"]')!;
    const previewHeadshot = scoringCard.querySelector("img")!;
    assert.equal(previewHeadshot.parentElement?.style.getPropertyValue("--headshot-bg"), "", "the fallback disc no longer carries a team tint");
    assert.ok(previewHeadshot.parentElement?.className.includes("bg-inset"), "the fallback disc is neutral inset chrome");
    assert.ok(previewHeadshot.parentElement?.className.includes("text-ink-3"), "fallback initials use neutral ink");
    assert.ok(previewHeadshot.parentElement?.className.includes("ring-line-soft"), "the fallback ring stays neutral");
    assert.ok(previewHeadshot.className.includes("scale-125"), "headshots use one face-forward crop treatment");
    const headerLabel = (th: Element) => th.querySelector("span")?.textContent ?? "";
    const scoringHeaders = [...scoringCard.querySelectorAll("thead th")].slice(1);
    assert.deepEqual(scoringHeaders.map(headerLabel), ["PTS", "TS%", "USG%"], "preview headers use short single-line stat labels instead of wrapping phrases");
    assert.ok(scoringHeaders.every(el => !el.textContent!.includes("▲") && !el.textContent!.includes("▼")), "static preview headers stay free of sort-like direction glyphs");
    const pointsHeader = scoringHeaders[0];
    assert.match(pointsHeader.textContent!, /per game/, "per-game counting stats declare their per-game basis in the header");
    const valueCard = m.host.querySelector('[aria-label="Value contracts template"]')!;
    assert.deepEqual([...scoringHeaders, ...[...valueCard.querySelectorAll("thead th")].slice(1)].map(el => el.querySelectorAll(":scope > span").length), [2, 1, 1, 1, 1, 1], "unit glosses appear only where the compact label does not already carry the unit");
    assert.ok([...scoringHeaders, ...[...valueCard.querySelectorAll("thead th")].slice(1)].every(el => [...el.querySelectorAll(":scope > span")].every(span => span.className.includes("whitespace-nowrap"))), "every header line is nowrap so no label ever wraps raggedly");
    const previewRegion = valueCard.querySelector('[role="region"][aria-label="Value contracts preview"]');
    assert.ok(previewRegion);
    assert.ok(previewRegion.className.includes("overflow-x-auto"));
    assert.ok(!valueCard.className.includes("border"), "the template card separates tonally from the page instead of carrying a hairline frame");
    assert.ok(!previewRegion.className.includes("border-t"), "the preview table opens on spacing rather than its own rule inside the card");
    const cardFooter = caption!.parentElement!;
    assert.ok(!cardFooter.className.includes("border-t"), "the card footer divides by spacing alone");
    const previewTable = previewRegion.querySelector("table")!;
    assert.ok(previewTable.className.includes("table-fixed"));
    assert.ok(previewTable.className.includes("w-full"), "the table fills its card so row rules and the numeric edge resolve together");
    const colWidths = [...previewTable.querySelectorAll("col")].map(col => col.style.width);
    assert.equal(colWidths[0], "44%", "the player column flexes with the card instead of trapping names at a fixed measure");
    assert.ok(colWidths.slice(1).every(width => width.endsWith("%") && Math.abs(parseFloat(width) - (56 / 3)) < 0.01), "numeric columns distribute the remaining table width evenly");
    assert.equal(previewTable.querySelectorAll("tbody tr").length, 3, "the preview renders three complete rows with no clipped continuation sliver");
    const scoringPreview = scoringCard.querySelector('[role="region"][aria-label="Scoring guards preview"] table')!;
    assert.equal(scoringPreview.querySelectorAll("tbody tr").length, 3);
    assert.ok(!scoringPreview.querySelector("span[class*='mask-image']"), "no clipped half-legible row sits inside the static preview");
    assert.doesNotMatch(scoringCard.textContent!, /Shai Gilgeous-Alexander/, "the fourth-ranked player stays out of the preview; the caption already communicates more rows");
    assert.ok([...previewTable.querySelectorAll("thead th")].slice(1).every(el => el.className.includes("align-top")), "metric headers top-align so compact labels share one baseline whether or not they carry a unit gloss");
    assert.ok([...previewTable.querySelectorAll("tbody tr")].every(el => el.className.includes("hover:bg-hover")), "preview rows carry a hover scanability cue so the sample reads as a live instrument, not a spec sheet");
    const rimCard = m.host.querySelector('[aria-label="Rim protectors template"]')!;
    const rimHeaders = [...rimCard.querySelectorAll("thead th")].slice(1);
    const defRatingHeader = rimHeaders.find(el => el.getAttribute("aria-label")?.includes("Defensive rating"))!;
    assert.match(defRatingHeader.getAttribute("aria-label") ?? "", /lower is better/, "lower-is-better metrics declare their direction");
    assert.ok(!defRatingHeader.textContent!.includes("▼"), "the static lower-is-better column does not carry a sort-like glyph");
    assert.ok(defRatingHeader.textContent!.includes("per 100"), "the defensive rating header declares its per-100 basis");
    const reboundHeader = rimHeaders.find(el => el.getAttribute("aria-label")?.includes("Rebound share"))!;
    assert.match(reboundHeader.getAttribute("aria-label") ?? "", /higher is better/);
    assert.ok(!reboundHeader.textContent!.includes("▲"), "higher-is-better columns stay free of the matching static glyph");
    assert.deepEqual(rimHeaders.map(headerLabel), ["BLK", "REB%", "DEF RTG"], "rim protector headers share the same compact label rhythm");
    assert.ok(valueCard.className.includes("min-w-0"));
    const valueHeaders = [...valueCard.querySelectorAll("thead th")].map(headerLabel);
    assert.deepEqual(valueHeaders.slice(1), ["PIE / $1M", "PIE", "SALARY"], "the value card leads with the per-dollar ranking basis so the emphasis column agrees with the row order");
    const emphasisCell = valueCard.querySelector("tbody td:nth-child(2)")!;
    assert.match(emphasisCell.textContent!, /^\d+\.\d$/, "the per-dollar index renders at one deliberate decimal, not spreadsheet noise precision");
    assert.ok(emphasisCell.className.includes("ds-data-lg"), "the ranking metric uses the data-large scale");
    assert.ok(!emphasisCell.className.includes("text-2xl"), "the ranking metric no longer spikes to a display scale");
    const numericCells = [...valueCard.querySelectorAll("tbody td")].filter(el => el.className.includes("tabular-nums"));
    assert.ok(numericCells.length > 0);
    assert.ok(numericCells.every(el => el.className.includes("align-middle")), "numeric cells share the row's middle alignment with the two-line player cell");
    const definitionsButtons = [...m.host.querySelectorAll<HTMLButtonElement>("button[aria-label^='Metric definitions']")];
    assert.equal(definitionsButtons.length, 4, "every card carries one compact definitions affordance");
    assert.ok(definitionsButtons.every(el => el.textContent?.trim() === ""), "definitions is demoted to an icon-only utility so it cannot compete with the conversion action");
    assert.ok(definitionsButtons.every(el => el.querySelector("svg")), "the icon-only affordance keeps its info glyph");
    assert.ok(definitionsButtons.every(el => el.getAttribute("aria-label")!.length > 0), "the icon-only affordance stays named for assistive technology");
    await click(scoringCard.querySelector<HTMLButtonElement>('[aria-label="Metric definitions for the Scoring guards board"]')!);
    assert.match(m.dom.window.document.body.textContent!, /Lower is better for 2026–27 salary\. Higher is better for the other metrics\./, "direction moves into the definitions popover as quiet text");
    assert.match(m.dom.window.document.body.textContent!, /TS%[\s\S]*ts_pct definition/);
    assert.match(m.dom.window.document.body.textContent!, /2026–27 salary[\s\S]*3P%|3P%[\s\S]*2026–27 salary/, "the popover carries the full column list");
    await click(valueTemplateCard.querySelector<HTMLButtonElement>('[aria-label="Metric definitions for the Value contracts board"]')!);
    assert.match(m.dom.window.document.body.textContent!, /PIE divided by 2026–27 salary in millions of dollars/, "the value-index formula lives in the metric-definitions popover");
    assert.match(m.dom.window.document.body.textContent!, /production per dollar/, "the value-index definition explains what the number means");
    assert.ok(m.host.textContent!.includes("$16.9M"));
    assert.doesNotMatch(m.host.textContent!, /outplay their salaries|outrun what they cost|without wasting possessions|underpriced relative to salary/);
    assert.doesNotMatch(m.host.textContent!, /Saved boards|0 workspaces|No comparison workspaces yet|No saved boards yet/);
  } finally { await m.cleanup(); }
});


test("populated libraries put existing boards before creation and templates", async () => {
  const m = await mount();
  try {
    await act(async () => { saveBoard(newBoard()); await new Promise(resolve => setTimeout(resolve, 25)); });
    const comparison = m.host.querySelector("#comparison-boards-heading")?.closest("section");
    const saved = m.host.querySelector("#saved-boards-heading")?.closest("section");
    const custom = m.host.querySelector("#custom-board-heading")?.closest("section");
    const templates = m.host.querySelector("#board-templates-heading")?.closest("section");
    assert.ok(comparison && saved && custom && templates);
    const ordered = [comparison, saved, custom, templates];
    for (let index = 0; index < ordered.length - 1; index += 1) {
      assert.ok((ordered[index].compareDocumentPosition(ordered[index + 1]) & m.dom.window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0, "existing boards, custom creation and templates keep their composition order");
    }
    assert.equal(m.host.querySelector("#comparison-boards-heading")?.textContent, "Comparison boards");
    assert.equal(m.host.querySelector("#saved-boards-heading")?.textContent, "Player boards");
    assert.ok(!m.host.querySelector("#comparison-boards-heading")?.className.includes("uppercase"));
    assert.ok(!m.host.querySelector("#saved-boards-heading")?.className.includes("uppercase"));
    assert.equal(m.host.querySelector("#custom-board-heading")?.textContent, "Build your own board");
  } finally { await m.cleanup(); }
});

test("creates a template, fills real row ids, saves its cache and opens a source card", async () => {
  const m = await mount();
  try {
    await click(templateButton(m.host, "Scoring guards"));
    assert.ok(m.host.textContent?.includes("Stephen Curry"));
    assert.ok(m.host.textContent?.includes("25.5"));
    assert.equal(m.host.querySelector("thead th")!.textContent, "Player");
    assert.ok([...m.host.querySelectorAll("thead th")].every(el => !el.textContent!.includes("▲") && !el.textContent!.includes("▼")), "the sortable board reserves directional arrows for actual sort state");
    assert.ok(m.host.querySelector("thead")!.textContent!.includes("Higher is better"), "the sortable board keeps better-direction context available to assistive technology");
    assert.ok(m.host.querySelector('tbody th img[src*="/headshot/"]'));
    assert.doesNotMatch(m.host.querySelector("tbody th")!.textContent!, /^1SC/);
    assert.doesNotMatch(m.host.textContent!, /Warehouse only|No model required/);
    const fill = requests.find((r) => r.path.endsWith("/fill"))!;
    assert.deepEqual(fill.body.player_ids, [201939, 203999, 1629029, 1628983]);
    assert.equal(fill.body.season, "2025-26");
    const saved = listBoards()[0]; assert.equal(getBoard(saved.id)?.cells["201939"].ppg.value, 25.5);
    await click(m.host.querySelector<HTMLButtonElement>('[aria-label="Source: Stephen Curry · Points"]')!);
    assert.match(m.dom.window.document.body.textContent!, /warehouse-test/);
    assert.match(m.dom.window.document.body.textContent!, /SELECT \* FROM silver_player_season/);
    assert.match(m.dom.window.document.body.textContent!, /2026-09-01/);
  } finally { await m.cleanup(); }
});

test("live board headers use human unit copy rather than catalog enum strings", async () => {
  const m = await mount();
  try {
    await click(templateButton(m.host, "Rim protectors"));
    const unitText = [...m.host.querySelectorAll("thead th")].slice(1).map(el => el.querySelector(":scope > div > span")?.textContent ?? "");
    assert.ok(unitText.some(text => text.includes("per 100")));
    assert.ok(unitText.every(text => !text.includes("Unit not declared") && !text.startsWith("rating") && !text.startsWith("count")), "catalog enum strings never appear as header unit copy");
  } finally { await m.cleanup(); }
});

test("blank boards do not seed or fill and Ask only receives a prefill prompt", async () => {
  const m = await mount();
  try {
    await clickBlankBoard(m);
    assert.ok(m.host.textContent?.includes("Add players to start the board"));
    assert.equal(requests.filter((r) => /\/(fill|seed)$/.test(r.path) && r.body.n !== 3).length, 0);
    await click(button(m.host, "Ask Dime"));
    assert.equal(asks.length, 1); assert.match(asks[0], /Blank board/);
    assert.equal(requests.filter((r) => r.path.includes("chat")).length, 0);
  } finally { await m.cleanup(); }
});

test("fill errors remain visible and retry fills without reseeding", async () => {
  const m = await mount({ failure: true });
  try {
    await click(templateButton(m.host, "Scoring guards"));
    assert.match(m.host.querySelector('[role="alert"]')!.textContent!, /Boards warehouse unavailable/);
    m.options.failure = false;
    await click(button(m.host, "Retry"));
    assert.equal(m.host.querySelector('[role="alert"]'), null);
    assert.equal(requests.filter((r) => r.path.endsWith("/seed") && r.body.n !== 3).length, 1);
    assert.equal(requests.filter((r) => r.path.endsWith("/fill")).length, 2);
    assert.ok(m.host.textContent?.includes("25.5"));
  } finally { await m.cleanup(); }
});

test("an empty seed is explicit, not fabricated player rows", async () => {
  const m = await mount({ seedEmpty: true });
  try { await click(templateButton(m.host, "Scoring guards")); assert.match(m.host.querySelector('[role="alert"]')!.textContent!, /No players matched/); assert.equal(listBoards()[0].rows.length, 0); } finally { await m.cleanup(); }
});

for (const teamState of ["null", "missing"] as const) {
  test(`season changes clear previous teams when new identities are ${teamState}`, async () => {
    const m = await mount();
    try {
      await click(templateButton(m.host, "Scoring guards"));
      assert.equal(listBoards()[0].rows[0].team, "GSW");
      m.options.teamState = teamState;
      await click([...m.host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(el => el.textContent === "2024-25")!);
      assert.equal(listBoards()[0].season, "2024-25");
      assert.ok(listBoards()[0].rows.every(row => row.team === ""));
      assert.match(m.host.querySelector("tbody")!.textContent!, /Team not recorded/);
      assert.doesNotMatch(m.host.querySelector("tbody")!.textContent!, /GSW|DEN/);
    } finally { await m.cleanup(); }
  });
}

test("metric picker shows definitions and Library reuses saved-board links", async () => {
  const m = await mount();
  try {
    await clickBlankBoard(m);
    await click(button(m.host, "Add metric"));
    assert.match(m.dom.window.document.body.textContent!, /ppg definition/);
    const saved = saveBoard(addRow(newBoard(), { player_id: 201939, name: "Curry", team: "GSW" }));
    const opened: string[] = [];
    const { SavedBoards } = await import("./components/SavedBoards");
    await act(async () => m.root.render(<SavedBoards onOpen={(id) => opened.push(id)} />));
    assert.ok(m.host.querySelector("span.rounded-full img"), "saved-board avatars reuse the controlled headshot disc");
    await click(button(m.host, "Open"));
    assert.ok(opened.length === 1);
    assert.ok(listBoards().some((b) => b.id === saved.id));
  } finally { await m.cleanup(); }
});

test("Library opens local boards even when server research fails", async () => {
  const m = await mount();
  try {
    const saved = saveBoard(newBoard());
    globalThis.fetch = async () => Response.json({ detail: "offline" }, { status: 503 });
    const opened: string[] = [];
    const { LibraryView } = await import("./components/shell/WorkspaceViews");
    await act(async () => m.root.render(<LibraryView onThread={() => {}} onBoard={id => opened.push(id)} />));
    assert.match(m.host.textContent!, /Blank board/);
    await click(button(m.host, "Blank board"));
    assert.deepEqual(opened, [saved.id]);
    assert.match(m.host.textContent!, /Conversations could not be loaded/);
  } finally { await m.cleanup(); }
});

test("Boards URL opens in the shell and Ask restores a prefill without auto-sending", async () => {
  const m = await mount();
  try {
    const saved = saveBoard(addRow(newBoard(boardTemplates[0]), { player_id: 201939, name: "Stephen Curry", team: "GSW" }));
    m.dom.window.history.replaceState({}, "", `/?tab=boards&board=${saved.id}`);
    Object.defineProperty(m.dom.window, "matchMedia", { value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("/api/boards/")) return originalFetch(url, init);
      requests.push({ path: String(url), body: {} });
      return Response.json({ ok: true, rows: [], threads: [], projects: [], models: [], providers: {} });
    };
    const { DimeShell } = await import("./components/shell/DimeShell");
    await act(async () => m.root.render(<DimeShell />));
    assert.ok(m.host.querySelector("aside.dime-sidebar"));
    assert.ok(m.host.querySelector('table[aria-label="Scoring guards"]'));
    await click(button(m.host, "Ask Dime"));
    assert.equal(m.dom.window.location.pathname, "/ask");
    const composer = m.host.querySelector("textarea")!;
    assert.match(composer.value, /Scoring guards/);
    assert.match(composer.value, /Stephen Curry/);
    assert.equal(requests.filter(request => request.path.includes("chat/stream") || request.path.includes("analyst/sessions")).length, 0);
    assert.ok(!m.dom.window.location.search.includes("board="));
  } finally { await m.cleanup(); }
});

test("reopening a board replaces cached nulls with a fresh warehouse fill", async () => {
  const m = await mount({ nullReason: "unmatched_salary_name" });
  try {
    await click(templateButton(m.host, "Scoring guards"));
    const saved = listBoards()[0];
    assert.equal(getBoard(saved.id)?.cells[201939].ppg.value, null);
    await click(button(m.host, "All boards"));
    m.options.nullReason = undefined;
    await click(button(m.host, "Open"));
    assert.equal(requests.filter((r) => r.path.endsWith("/fill")).length, 2);
    assert.equal(getBoard(saved.id)?.cells[201939].ppg.value, 25.5);
  } finally { await m.cleanup(); }
});

for (const nullReason of [undefined, "no_metric_row"]) {
  test(`cached ${nullReason ? "missing" : "numeric"} values retain evidence when catalog and fill fail`, async () => {
    const m = await mount({ nullReason });
    try {
      await click(templateButton(m.host, "Scoring guards"));
      const saved = listBoards()[0];
      m.options.catalogFailure = true;
      m.options.failure = true;
      const { BoardsPanel } = await import("./components/BoardsPanel");
      await act(async () => { m.root.render(<BoardsPanel boardId={saved.id} onOpen={() => {}} onAsk={() => {}} />); });
      assert.match(m.host.querySelector('[role="alert"]')!.textContent!, /Metric catalog unavailable/);
      const trigger = m.host.querySelector<HTMLButtonElement>('[aria-label^="Source: Stephen Curry · Points"]')!;
      assert.ok(trigger);
      assert.equal(trigger.textContent, nullReason ? "-" : "25.5");
      assert.doesNotMatch(m.host.querySelector("tbody")!.textContent!, /Not filled/);
      await click(trigger);
      const evidence = m.dom.window.document.querySelector('[role="dialog"]')!;
      assert.match(evidence.textContent!, /warehouse-test/);
      assert.match(evidence.textContent!, /SELECT \* FROM silver_player_season/);
      assert.match(evidence.textContent!, /2025-26/);
      if (nullReason) assert.match(evidence.textContent!, /No data for this player/);
    } finally { await m.cleanup(); }
  });
}

test("saved column metadata preserves labels, currency and percent units through a catalog outage", async () => {
  const m = await mount();
  try {
    await click(templateButton(m.host, "Scoring guards"));
    const saved = listBoards()[0];
    assert.deepEqual(saved.columns.find(column => column.metric_id === "salary_2026_27")?.presentation, { label: "2026–27 salary", unit: "usd", format: "currency" });
    saved.cells[201939].salary_2026_27.value = 2500000;
    saved.cells[201939].ts_pct.value = 62.5;
    await act(async () => { saveBoard(saved); });
    m.options.catalogFailure = true;
    m.options.failure = true;
    const { BoardsPanel } = await import("./components/BoardsPanel");
    await act(async () => { m.root.render(<BoardsPanel boardId={saved.id} onOpen={() => {}} onAsk={() => {}} />); });
    assert.match(m.host.querySelector("thead")!.textContent!, /Points/);
    assert.doesNotMatch(m.host.querySelector("thead")!.textContent!, /Percent/);
    assert.match(m.host.querySelector("thead")!.textContent!, /USD/);
    for (const [label, formatted, evidenceValue] of [["TS%", "62.5%", "62.5%"], ["2026–27 salary", "$2.5M", "2,500,000 USD"]]) {
      const trigger = m.host.querySelector<HTMLButtonElement>(`[aria-label="Source: Stephen Curry · ${label}"]`)!;
      assert.equal(trigger.textContent, formatted);
      await click(trigger);
      const evidence = m.dom.window.document.querySelector('[role="dialog"]')!;
      assert.ok(evidence.textContent!.includes(evidenceValue));
      await act(async () => { evidence.dispatchEvent(new m.dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await new Promise(resolve => setTimeout(resolve, 25)); });
    }
  } finally { await m.cleanup(); }
});

for (const [reason, words] of [["unmatched_salary_name", "No 2026-27 salary row for this player"], ["ambiguous_salary_name", "Name matches multiple players"]]) {
  test(`null ${reason} retains a hover reason and opens evidence only on activation`, async () => {
    const m = await mount({ nullReason: reason });
    try {
      await click(templateButton(m.host, "Scoring guards"));
      const trigger = m.host.querySelector<HTMLButtonElement>('[aria-label^="Source: Stephen Curry · Points"]')!;
      assert.ok(trigger.getAttribute("aria-label")?.includes(words));
      assert.ok(trigger.title.includes(words));
      await act(async () => { trigger.focus(); });
      assert.equal(m.dom.window.document.querySelector('[role="dialog"]'), null);
      await act(async () => { trigger.dispatchEvent(new m.dom.window.MouseEvent("pointerenter", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 200)); });
      assert.equal(m.dom.window.document.querySelector('[role="dialog"]'), null);
      await click(trigger);
      assert.ok(m.dom.window.document.querySelector('[role="status"]')?.textContent?.includes(words));
      assert.ok(m.dom.window.document.querySelector('[role="dialog"]')!.contains(m.dom.window.document.activeElement));
      await act(async () => { m.dom.window.document.activeElement!.dispatchEvent(new m.dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await new Promise(resolve => setTimeout(resolve, 25)); });
      assert.equal(m.dom.window.document.querySelector('[role="dialog"]'), null);
      assert.equal(m.dom.window.document.activeElement === trigger, true);
    } finally { await m.cleanup(); }
  });
}

test("column sorting is reflected in the table", async () => {
  const m = await mount();
  try {
    await click(templateButton(m.host, "Scoring guards"));
    const saved = listBoards()[0];
    saved.cells["201939"].ppg.value = 20; saved.cells["203999"].ppg.value = 30;
    saveBoard(saved);
    const { BoardsTable, boardColumnScale } = await import("./components/BoardsTable");
    assert.deepEqual(boardColumnScale(saved, "ppg"), [20, 30]);
    assert.equal(boardColumnScale(saved, "ts_pct"), null);
    const { sortByColumn } = await import("./lib/boards");
    function Grid() {
      const [board, setBoard] = useState(saved);
      const [sort, setSort] = useState<{ id: string; best: boolean } | null>(null);
      return <BoardsTable board={board} metrics={metrics} loading={false} sort={sort} onSort={metric => { setSort({ id: metric.id, best: true }); setBoard(sortByColumn(board, metric)); }} onRemoveRow={() => {}} onRemoveColumn={() => {}} onMoveRow={() => {}} onMoveColumn={() => {}} />;
    }
    await act(async () => m.root.render(<Grid />));
    await click(button(m.host, "Points"));
    assert.match(m.host.querySelector("tbody tr")!.textContent!, /Nikola Jokić/);
    assert.equal(m.host.querySelector('[aria-sort="descending"]')?.textContent?.includes("Points"), true);
    assert.equal(m.host.querySelector('[aria-sort="descending"]')!.textContent!.includes("20.0"), false);
    assert.match(m.host.querySelector("tbody tr")!.textContent!, /30\.0/);
  } finally { await m.cleanup(); }
});

test("citation activation moves focus inside and makes the saved row key reachable", async () => {
  const m = await mount();
  try {
    await click(templateButton(m.host, "Scoring guards"));
    const trigger = m.host.querySelector<HTMLButtonElement>('[aria-label="Source: Stephen Curry · Points"]')!;
    await act(async () => trigger.focus());
    await click(trigger);
    const evidence = m.dom.window.document.querySelector('[role="dialog"]')!;
    assert.ok(evidence.contains(m.dom.window.document.activeElement));
    const summary = evidence.querySelector("summary")!;
    await act(async () => { summary.focus(); summary.click(); });
    assert.equal(m.dom.window.document.activeElement === summary, true);
    assert.equal(summary.parentElement!.hasAttribute("open"), true);
    assert.match(summary.parentElement!.textContent!, /201939/);
    await act(async () => { summary.dispatchEvent(new m.dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await new Promise(resolve => setTimeout(resolve, 25)); });
    assert.equal(m.dom.window.document.querySelector('[role="dialog"]'), null);
    assert.equal(m.dom.window.document.activeElement === trigger, true);
  } finally { await m.cleanup(); }
});

test("cost-adjusted templates rank production per salary dollar and drop unpaid or unmatched contracts", async () => {
  const { seedTemplateRows } = await import("./lib/boards-api");
  const template = boardTemplates.find(entry => entry.id === "value-contracts")!;
  const pies: Record<number, number | null> = { 1: 18, 2: 12, 3: 9, 4: 11, 5: 8 };
  const salaries: Record<number, number | null> = { 1: 58000000, 2: 4000000, 3: 1500000, 4: null, 5: 0 };
  const citation = { table: "t", column: "c", season: "2025-26", sql: null, params: [], source: null, fetched_at: null, row_key: {} };
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const path = String(url); const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path.endsWith("/seed")) {
      const ids = body.metric_id === "pie" ? [1, 2, 3] : [2, 3, 4, 5];
      return Response.json({ ok: true, player_ids: ids, cells: {}, players: {} });
    }
    if (path.endsWith("/fill")) {
      const cells = Object.fromEntries((body.player_ids as number[]).map(pid => [pid, {
        pie: { value: pies[pid] ?? null, citation },
        salary_2026_27: { value: salaries[pid] ?? null, citation },
      }]));
      return Response.json({ ok: true, cells, players: {} });
    }
    return Response.json({});
  };
  try {
    const result = await seedTemplateRows("2025-26", template, 3);
    assert.deepEqual(result.player_ids, [3, 2, 1], "the $1.5M rotation player outranks the max-salary star on production per dollar");
    const single = await seedTemplateRows("2025-26", template, 1);
    assert.deepEqual(single.player_ids, [3]);
  } finally { globalThis.fetch = previous; }
});
