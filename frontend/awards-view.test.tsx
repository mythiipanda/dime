import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

const awardsPayload = {
  ok: true,
  season: "2026-27",
  awards: [
    {
      award: "MVP",
      ok: true,
      season: "2026-27",
      candidates: [
        {
          rank: 1,
          player: "Giannis Antetokounmpo",
          team: "MIL",
          score: 1.42,
          drivers: [
            { stat: "team win%", value: 0.78, z: 1.9 },
            { stat: "TS%", value: 0.62, z: 1.1 },
            { stat: "PPG", value: 25.0, z: 0.8 },
          ],
          case_for: "leads the pool in team win% at 78.0",
          case_against: "weakest edge is TS% (62.0 vs pool avg 58.0)",
        },
        {
          rank: 2,
          player: "Current Beta",
          team: "NYK",
          score: 1.11,
          drivers: [
            { stat: "team win%", value: 0.7, z: 1.0 },
            { stat: "TS%", value: 0.6, z: -0.4 },
            { stat: "BLK", value: 11.5, z: 0.6 },
          ],
          case_for: "stays close on team win% at 70.0",
          case_against: "trails the leader on efficiency",
        },
      ],
    },
    {
      award: "DPOY",
      ok: true,
      season: "2026-27",
      candidates: [
        {
          rank: 1,
          player: "Current Gamma",
          team: "BOS",
          score: 1.36,
          drivers: [{ stat: "defensive rating", value: 104.2, z: 2.4 }],
          case_for: "leads the pool in defensive rating at 104.2",
          case_against: "weakest edge is steals (1.1 vs pool avg 1.4)",
        },
        {
          rank: 2,
          player: "Current Delta",
          team: "MIN",
          score: 1.18,
          drivers: [{ stat: "defensive rating", value: 106.8, z: 1.7 }],
          case_for: "stays close on defensive rating at 106.8",
          case_against: "trails the leader on rim protection",
        },
      ],
    },
  ],
};

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

test("awards renders fraction-scale percentage drivers as percents", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=awards" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previousFetch = globalThis.fetch;
  const awardHistoryRequests: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/awards")) return Response.json(awardsPayload);
    if (url.includes("/api/warehouse/tables/silver_bbref_awards")) {
      awardHistoryRequests.push(url);
      return Response.json({
        ok: true,
        rows: [
          { SEASON: "2025-26", AWARD: "MVP", RANK: 1, PLAYER: "Shai Gilgeous-Alexander", AWARD_SHARE: 0.939, VOTES_FIRST: 91, _source: "basketball-reference" },
          { SEASON: "2024-25", AWARD: "MVP", RANK: 1, PLAYER: "Shai Gilgeous-Alexander", AWARD_SHARE: 0.913, VOTES_FIRST: 87, _source: "basketball-reference" },
        ],
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: AwardsView } = await import("./components/dime/views/AwardsView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AwardsView onAsk={() => {}} />));
    await flush();
    const text = host.textContent ?? "";
    assert.match(text, /2026-27/);
    assert.match(text, /WIN%[\s\S]{0,8}78\.0%/);
    assert.match(text, /TS%[\s\S]{0,8}62\.0%/);
    assert.doesNotMatch(text, /best in pool/, "raw backend pool phrasing does not leak into each row");
    assert.doesNotMatch(text, /nearest pool average/, "a non-weakness renders no case-against fragment at all");
    assert.doesNotMatch(text, /weakest edge/, "raw weakest-edge shorthand does not leak into the case narrative");
    assert.match(text, /Player/, "the identity column does not promise a case that may be intentionally deduplicated");
    assert.doesNotMatch(text, /Player & case/, "the fixed evidence matrix does not overpromise an always-visible case");
    assert.doesNotMatch(text, /Pool scale \+1\.0σ is one standard deviation/, "the methods footnote is deleted in favor of one sigma-unit explainer");
    assert.doesNotMatch(text, /Evidence statistics show standard deviations from the pool average/, "the methodology stays behind its info affordance instead of sitting in the footer");
    assert.doesNotMatch(text, /\+1\.9σ/, "pool-relative evidence uses a visual magnitude cue rather than repeating sigma numerals");
    assert.equal((host.textContent?.match(/σ/g) ?? []).length, 3, "sigma numerals belong only to projection index values and the compact race leaders; the scale legend lives in the methodology popover");
    assert.doesNotMatch(text, /−3σ to \+3σ/, "the meter range lives inside the methodology popover rather than a persistent strip");
    assert.equal(host.querySelector('[aria-label="Evidence"]'), null, "the evidence cluster carries no per-column scale furniture");
    assert.equal(host.querySelectorAll("[data-zero-tick]").length, 0, "no aggregate axis spans the drivers column, because each driver lane carries its own independent baseline");
    assert.doesNotMatch(text, /−3[\s\S]{0,40}\+3/, "no geometrically false shared axis labels signed endpoints above independent lanes");
    assert.equal(host.querySelectorAll('[role="meter"]').length, 6, "each ranked evidence slot carries a visual field-distance meter");
    const leaderUnits = host.querySelector('[aria-label="Giannis Antetokounmpo projection leader"]');
    assert.ok(leaderUnits, "the leader row is present before unit assertions");
    const leaderText = leaderUnits?.textContent ?? "";
    assert.ok(
      leaderText.indexOf("WIN%") < leaderText.indexOf("TS%") && leaderText.indexOf("TS%") < leaderText.indexOf("PPG"),
      "driver units render in descending strength order within each row's three ranked evidence slots",
    );
    assert.equal((leaderText.match(/PPG/g) ?? []).length, 1, "each driver stat labels its own compact unit exactly once");
    assert.doesNotMatch(text, /z\+1\.4|z \+1\.4/, "raw z-score shorthand does not leak into the interface");
    assert.doesNotMatch(text, /\+104\.2/, "defensive rating is a level, not a signed net-rating style delta");
    assert.doesNotMatch(text, /Case against/);
    assert.doesNotMatch(text, /0\.78\s*team win%/);
    assert.match(text, /Shai Gilgeous-Alexander[\s\S]{0,40}2025-26[\s\S]{0,20}93\.9%/, "winner history renders as structured season entries");
    assert.match(text, /Shai Gilgeous-Alexander[\s\S]{0,90}2024-25[\s\S]{0,20}91\.3%/, "each winning season keeps its own season and share pair");
    const winnersText = host.querySelector('[aria-label="Recent award winners"]')?.textContent ?? "";
    assert.equal((winnersText.match(/Shai Gilgeous-Alexander/g) ?? []).length, 1, "consecutive repeat winners collapse into one entry instead of doubling the longest name");
    const winnersTable = host.querySelector('[aria-label="Recent award winners"] table');
    assert.ok(winnersTable, "the winners strip is a structured table with aligned columns rather than a concatenated token run");
    const winnersHeadText = winnersTable?.querySelector("thead")?.textContent ?? "";
    assert.ok(winnersHeadText.includes("Season") && winnersHeadText.includes("Vote share"), "season and share carry labeled column headers so the percentages are never unexplained");
    const winnerNameCell = [...winnersTable?.querySelectorAll("th[scope='row']") ?? []].find((node) => node.textContent === "Shai Gilgeous-Alexander");
    assert.equal(winnerNameCell?.getAttribute("rowspan"), null, "consecutive seasons group inside one row without rowspanned blank cells");
    assert.equal(host.querySelector('[aria-label="Recent award winners"] .ml-auto'), null, "no share is pinned to a cell's far edge away from the player it describes");
    assert.equal(host.querySelector('[aria-label="Recent award winners"] .max-w-md'), null, "the winners block no longer pins a narrow table against a dead void");
    const shareNode = [...host.querySelectorAll('[aria-label="Recent award winners"] span')].find((node) => node.textContent === "93.9%");
    assert.ok(shareNode?.className.includes("text-right"), "the share stays right-aligned inside its numeric sequence");
    const shareItem = shareNode?.closest("li");
    assert.match(shareItem?.textContent ?? "", /2025-26[\s\S]{0,20}91[\s\S]{0,20}93\.9%/, "the season, first-place votes and share keep one fixed left-to-right order");
    const shareHead = [...winnersTable.querySelectorAll("thead span")].find((node) => node.textContent === "Vote share");
    assert.ok(shareNode?.className.includes("text-right") && shareHead?.className.includes("text-right"), "every share right-aligns inside one numeric column so shares read at a consistent position");
    assert.ok(winnersHeadText.includes("1st votes"), "the winners table carries first-place vote context instead of a sparse name-season-share triplet");
    assert.match(text, /Award history from Basketball Reference/, "the provenance credit names what it covers");
    assert.match(text, /Recent winners/);
    const requestedSeasons = new Set(awardHistoryRequests.map((url) => new URL(url).searchParams.get("season")));
    assert.equal(requestedSeasons.size, 8, "winner history reaches eight seasons back so the second act fills the surface with real records");
    assert.ok(requestedSeasons.has("2018-19"), "the eight-season window reaches its oldest season");
    const playerLine = host.querySelector<HTMLElement>("[title='Current Beta · NYK']");
    assert.ok(playerLine);
    assert.equal(playerLine.classList.contains("truncate"), false);
    const playerName = [...playerLine.querySelectorAll("span")].find((node) => node.textContent === "Current Beta");
    assert.equal(playerName?.classList.contains("truncate"), false, "player names stay untruncated while horizontal room exists");
    const askButton = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Analyze race"));
    const winnersFooter = host.querySelector('[aria-label="Recent award winners"]');
    const selectorShell = host.querySelector('[role="region"][aria-label="Award race selector"]')?.parentElement;
    assert.ok(askButton && selectorShell?.contains(askButton), "the analyze action sits in the race-level header beside the active award selector");
    assert.equal(winnersFooter?.contains(askButton), false, "the winners provenance no longer doubles as an action shelf");
    assert.equal(askButton?.getAttribute("data-variant"), "secondary", "the analyze action carries real button weight rather than footer-microcopy weight");
    const seasonValue = [...host.querySelectorAll("span")].find((node) => node.textContent?.trim() === "2026-27 season");
    assert.ok(seasonValue, "the season is stated in the header beside the award tabs");
    assert.ok(seasonValue?.className.includes("tabular-nums"), "the season value keeps numeric alignment");
    assert.ok(selectorShell?.contains(seasonValue ?? null), "the season sits in the race-level header where the tabs are");
    assert.equal(winnersFooter?.contains(seasonValue ?? null), false, "the season no longer hides in the provenance footer");
    const leaderRow = host.querySelector<HTMLElement>('[aria-label="Giannis Antetokounmpo projection leader"]');
    assert.ok(leaderRow, "the projection leader anchors the ladder as its first row");
    assert.ok(leaderRow.textContent?.includes("Giannis Antetokounmpo"));
    assert.ok(leaderRow.querySelector(".font-head"), "the leader row carries display emphasis inline");
    const evidenceGrid = leaderRow.children[4] as HTMLElement | undefined;
    assert.ok(evidenceGrid?.className.includes("flex-wrap"), "driver evidence wraps as a ranked sequence instead of forming sparse fixed columns");
    assert.equal(evidenceGrid?.className.includes("lg:grid-cols-3"), false, "driver evidence no longer reserves empty columns for missing statistics");
    const firstDriverLabel = [...(evidenceGrid?.querySelectorAll("span") ?? [])].find((node) => node.textContent === "WIN%");
    assert.ok(firstDriverLabel?.className.includes("truncate"), "driver labels stay inside their ranked evidence slots");
    assert.equal(firstDriverLabel?.className.includes("lg:hidden"), false, "per-row stat labels remain visible because each row owns its evidence order");
    const ladderHead = host.querySelector('[aria-label="Award race ladder"]')?.querySelector(".border-b.border-line-strong");
    assert.ok(ladderHead?.textContent?.includes("Strongest evidence"), "the ladder header names the ranked evidence region without promising fixed statistic columns");
    assert.equal(ladderHead?.textContent?.includes("WIN%"), false, "player-specific statistics are labeled in their own slots rather than as fixed columns");
    assert.ok(ladderHead?.textContent?.includes("Case"), "the case column carries a real header so its content has a column identity");
    assert.ok(ladderHead?.textContent?.includes("Award index"), "the index column carries its header in the same row and register as its sibling columns");
    assert.equal(ladderHead?.textContent?.includes("+1σ"), false, "the sigma scale legend is demoted into the methodology popover instead of floating beside the header");
    assert.equal(ladderHead?.textContent?.includes("vs field average"), false, "the plain-language subtitle moves into the methodology popover so the header holds one line per column");
    assert.doesNotMatch(text, /No clear weakness/, "an absent weakness renders as an empty cell rather than repeated filler copy");
    const chasePack = host.querySelector('[aria-label="Chase pack"]');
    assert.ok(chasePack?.textContent?.includes("Current Beta"), "the chase pack is one continuous dense ladder below the leader");
    const runnerUpRow = playerLine.parentElement?.parentElement;
    assert.equal(leaderRow.firstElementChild?.textContent, "1", "the leader row opens the continuous ranking");
    assert.equal(runnerUpRow?.firstElementChild?.textContent, "2", "the chase pack continues the ranking");
    assert.equal(host.querySelector('[aria-label^="Projection scale from"]'), null, "the ladder carries no floating scale annotation");
    assert.ok(leaderRow.textContent?.includes("+1.42σ"), "the leader row states its projection in standard-deviation units at glance-level precision");
    assert.ok(leaderRow.className.includes("minmax(16rem,19rem)"), "the widened player column fits long identities without reserving a full-width dead band");
    assert.ok(leaderRow.className.includes("minmax(19rem,1fr)"), "the driver region absorbs medium-desktop slack after the player column cap");
    assert.ok(leaderRow.className.includes("minmax(19rem,20rem)"), "the wide driver region is capped so slack cannot pull the numeric axes apart");
    assert.ok(!leaderRow.textContent?.includes("leads by"), "the leader row drops the mirrored leads-by chip the runner-up already carries");
    assert.doesNotMatch(leaderRow.textContent ?? "", /Pool best/, "a pool-best case already visible in the driver columns is not restated underneath the name");
    assert.equal((leaderRow.textContent?.match(/78\.0%/g) ?? []).length, 1, "the leader's pool-best value appears only in its evidence cell");
    assert.match(leaderRow.textContent ?? "", /Concern:[\s\S]{0,24}TS%[\s\S]{0,12}field average 58\.0%/, "the replacement case line carries normalized non-duplicative counter-evidence");
    assert.equal((leaderRow.textContent?.match(/62\.0%/g) ?? []).length, 1, "counter-evidence does not repeat a player value already visible in its driver column");
    const meter = host.querySelector<HTMLElement>('[role="meter"]');
    assert.equal(meter?.parentElement?.className.includes("flex-1"), false, "evidence meters no longer stretch away from their values across the composed evidence band");
    assert.ok(meter?.parentElement?.className.includes("w-full"), "each evidence meter fills its fixed signed lane beside the value");
    const driverSlot = meter?.closest('[aria-label$=" evidence"]');
    assert.ok(driverSlot?.className.includes("flex-col"), "the value and its directional evidence lane form one compact ranked slot");
    assert.ok(meter?.className.includes("bg-line-strong"), "the meter lane keeps a visible full-domain track so very small divergences still read as evidence");
    const meterSpans = [...(meter?.querySelectorAll("span") ?? [])];
    const meterFill = meterSpans.find((node) => node.className.includes("inset-y-0"));
    assert.ok(meterFill, "the z-score fill is present in the lane");
    assert.ok(meterSpans.some((node) => node.className.includes("w-px") && node.className.includes("bg-ink")), "the signed lane carries one fixed zero baseline inside its track");
    assert.equal(meterFill?.className.includes("opacity-55"), false, "the fill no longer washes out into a gray-on-gray progress-bar read");
    assert.ok(meterFill?.className.includes("bg-accent"), "a positive z-score fill reads as accent so magnitude comparisons survive the five-foot test");
    const allFills = [...host.querySelectorAll('[role="meter"]')].flatMap((node) => [...node.querySelectorAll("span")]).filter((node) => node.className.includes("inset-y-0") && !node.className.includes("w-px"));
    assert.ok(allFills.some((node) => node.className.includes("bg-orange")), "a negative z-score fill diverges to orange so direction reads instantly");
    assert.ok(chasePack?.textContent?.includes("+1.11σ"), "each chase row states its projection in standard-deviation units at glance-level precision");
    const ladder = host.querySelector('[aria-label="Award race ladder"]');
    assert.equal((runnerUpRow?.textContent?.match(/—/g) ?? []).length, 0, "ranked evidence slots remove non-driver dashes instead of imitating missing data");
    assert.equal((leaderRow.textContent?.match(/—/g) ?? []).length, 0, "the leader fills every ranked evidence slot in this fixture, so no dash appears");
    assert.doesNotMatch(ladder?.textContent ?? "", /is not among .*three strongest drivers/, "the ladder no longer explains absent shared-matrix cells as missing data");
    assert.doesNotMatch(ladder?.textContent ?? "", /z-score vs pool average/, "the persistent legend strip is deleted; the info popover carries the methodology once");
    assert.equal(host.querySelector(".h-1\\.5.w-1\\.5.rounded-full.border"), null, "non-driver cells no longer render hollow-circle glyphs");
    assert.ok(!chasePack?.textContent?.includes("trails by"), "chase rows do not repeat arithmetic already encoded by the two index values");
    assert.equal(host.querySelectorAll('[role="img"]').length, 0, "no absence glyphs remain anywhere in the ladder");
    assert.ok(chasePack?.textContent?.includes("11.5"), "a player's third-strongest driver remains visible instead of dropping out of a shared matrix");
    assert.equal(runnerUpRow?.querySelectorAll('[role="meter"]').length, 3, "the runner-up fills three ranked evidence slots");
    const runnerUp = [...host.querySelectorAll("span")].find((node) => node.textContent?.includes("Current Beta"));
    assert.equal(runnerUp?.className.includes("font-bold"), false, "only the projection leader uses bold player emphasis");
    const selectorRegion = host.querySelector('[role="region"][aria-label="Award race selector"]');
    assert.ok(selectorRegion, "the horizontal award selector exposes a named scroll region");
    assert.equal(selectorRegion.getAttribute("tabindex"), "0", "the horizontal award selector is keyboard focusable");
    assert.ok(seasonValue && !selectorRegion.contains(seasonValue), "the season context lives outside the tab strip so the strip holds only real choices");
    const raceIndex = host.querySelector('[aria-label="Other award races"]');
    assert.ok(raceIndex, "the cross-award index is present");
    assert.ok(raceIndex.textContent?.includes("Current Gamma"), "the cross-award index fills the remaining viewport with the next contenders");
    assert.equal(host.querySelector('[aria-label="Award context"]'), null, "the sparse side rail is collapsed; no narrow column strands a void beside the ladder");
    const measure = [...host.querySelectorAll("div")].find((node) => node.className.includes("max-w-[62rem]"));
    assert.ok(measure?.contains(raceIndex), "the cross-award index joins the single centered measure at full grid width");
    const ladderSection = host.querySelector('[aria-label="Award race ladder"]');
    assert.ok(
      ladderSection && raceIndex.compareDocumentPosition(ladderSection) & 2,
      "the cross-award index follows the ladder inside the shared column",
    );
    const compactName = host.querySelector<HTMLElement>("[title='Current Gamma · BOS']");
    assert.ok(compactName, "the cross-award rail renders compact contender identities");
    assert.equal(compactName.classList.contains("truncate"), false, "rail contender names wrap at full width instead of ellipsizing");
    const winnerName = [...host.querySelectorAll('[aria-label="Recent award winners"] span')].find((node) => node.textContent === "Shai Gilgeous-Alexander");
    assert.equal(winnerName?.classList.contains("truncate"), false, "winner names remain intact in the history strip");
    assert.ok(raceIndex?.textContent?.includes("Other award leaders"), "the cross-award index reads as one compressed leaders summary");
    assert.equal([...raceIndex.querySelectorAll("h3")].length, 0, "secondary awards no longer repeat four miniature leaderboard heads");
    assert.equal(raceIndex?.textContent?.includes("Current Delta"), false, "the compressed cross-award index keeps only each race leader");
    assert.ok(!raceIndex?.textContent?.includes("leads by"), "the cross-award index drops the mirrored leader margin");
    assert.ok(!raceIndex?.textContent?.includes("trails by"), "the cross-award index does not repeat derivable gap arithmetic");
    assert.doesNotMatch(text, /Bold values are a player's three strongest drivers/, "the ladder no longer narrates its own visual language in a prose legend");
    assert.doesNotMatch(text, /Index is the weighted composite in standard deviations/, "the index key is not stated as instructional prose");
    assert.doesNotMatch(text, /Bars show z-scores: each stat's distance from the pool average in standard deviations/, "the full methodology no longer sits in a persistent prose strip");
    assert.doesNotMatch(text, /center tick = pool average/, "the pinned decoder legend is deleted; the track carries its own scale");
    assert.doesNotMatch(text, /blank = outside the top three/, "blank-cell meaning lives only in the methodology popover");
    assert.doesNotMatch(text, /Bars: z-score vs pool average/, "no persistent prose legend duplicates the methodology popover");
    assert.doesNotMatch(text, /outside the three strongest drivers/, "the em-dash meaning lives in the popover instead of an ambiguous prose legend");
    assert.ok(![...host.querySelectorAll("span")].some((node) => node.textContent === "WIN%" && node.hasAttribute("title")), "no hover-only title attribute carries the methodology anymore");
    assert.equal(host.querySelector('[aria-label="How award evidence is scaled"]'), null, "the methodology is no longer hidden behind a hover-only icon");
    const infoButton = host.querySelector<HTMLButtonElement>('button[aria-label="About the evidence bars and index"]');
    assert.ok(infoButton, "the full methodology lives behind one small info affordance");
    await act(async () => {
      infoButton.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const popoverText = dom.window.document.body.textContent ?? "";
    assert.match(popoverText, /how far that statistic sits from the field average, in standard deviations/, "the info affordance reveals the full z-score methodology");
    assert.match(popoverText, /Bars extend right above the field average and left below it, capped at 3σ/, "the directional meter rule is stated inside the methodology popover");
    assert.match(popoverText, /exactly equal index scores share a rank/, "the methodology discloses that only exact underlying ties share a rank");
    assert.equal(leaderRow.className.split(/\s+/).some((token) => token === "border-l-accent" || token === "border-l-2"), false, "the leader row drops the accent rail that read as tab-selection language");
    assert.equal(leaderRow.className.split(/\s+/).includes("bg-surface"), false, "the leader row drops the persistent selected-looking fill");
    assert.doesNotMatch(leaderRow.textContent ?? "", /\sLeader/, "rank one reads through scale and weight, not a redundant label restating the numeral");
    const leaderScore = [...leaderRow.querySelectorAll("span")].find((node) => node.textContent === "+1.42\u03c3");
    assert.ok(leaderScore?.className.includes("font-head") && leaderScore.className.includes("text-[1.45rem]"), "the leader index carries display scale the chase rows do not");
    const chaseScore = [...(chasePack?.querySelectorAll("span") ?? [])].find((node) => node.textContent === "+1.11\u03c3");
    assert.ok(chaseScore && !chaseScore.className.includes("font-head"), "chase index values keep quiet row scale so the leader reads first");
    assert.ok(leaderRow.className.includes("border-line-strong"), "a stronger rule separates the leader from the chase pack");
    const leaderAvatarBox = leaderRow.querySelector<HTMLElement>("img, span[aria-hidden='true']");
    assert.ok(leaderAvatarBox?.getAttribute("style")?.includes("56px"), "the leader avatar steps up in scale so rank one anchors the composition");
    const chaseAvatarBox = chasePack?.querySelector<HTMLElement>("img, span[aria-hidden='true']");
    assert.ok(chaseAvatarBox?.getAttribute("style")?.includes("40px"), "chase avatars keep the quieter shared row geometry");
    const chaseRowText = chasePack?.textContent ?? "";
    assert.match(chaseRowText, /Stays close on WIN%/, "every row carries its single case edge in the same anatomy, including unparseable backend noise degraded gracefully");
    const unitValue = [...leaderRow.querySelectorAll("span")].find((node) => node.textContent === "78.0%" && node.children.length === 0);
    assert.equal(unitValue?.className.includes("font-semibold"), false, "driver values recede to regular weight below player identity and the award index");
    assert.ok(unitValue?.className.includes("text-right"), "a positive driver right-aligns its value so the following bar starts at the digits");
    const negativeUnitValue = [...(runnerUpRow?.querySelectorAll("span") ?? [])].find((node) => node.textContent === "60.0%" && node.children.length === 0);
    assert.ok(negativeUnitValue?.className.includes("text-right"), "positive and negative driver values share one right-aligned numeric axis");
    const unitLabel = unitValue?.parentElement?.firstElementChild;
    assert.equal(unitLabel?.textContent, "WIN%", "the stat label shares one line with its value so the two read as one coupled unit");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

function tiedPayload(scores: number[]) {
  return {
    ok: true,
    season: "2026-27",
    awards: [
      {
        award: "MVP",
        ok: true,
        season: "2026-27",
        candidates: scores.map((score, index) => ({
          rank: index + 1,
          player: `Candidate ${index + 1}`,
          team: "MIL",
          score,
          drivers: [{ stat: "PPG", value: 25 + index, z: 1 + index * 0.1 }],
          case_for: "",
          case_against: "",
        })),
      },
    ],
  };
}

async function renderAwards(payload: unknown) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=awards" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/awards")) return Response.json(payload);
    if (url.includes("/api/warehouse/tables/silver_bbref_awards")) return Response.json({ ok: true, rows: [] });
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: AwardsView } = await import("./components/dime/views/AwardsView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  await act(async () => root.render(<AwardsView onAsk={() => {}} />));
  await flush();
  return { host, root, dom, previousFetch };
}

test("awards ranks from unrounded scores and reserves shared ranks for true ties", async () => {
  const close = await renderAwards(tiedPayload([2.31, 2.34]));
  try {
    const text = close.host.textContent ?? "";
    assert.match(text, /\+2\.31σ/, "the leader index renders at two-decimal precision so close ordering stays legible");
    assert.match(text, /\+2\.34σ/, "the runner-up index renders at the same precision, exposing the real gap");
    const ladder = close.host.querySelector('[aria-label="Award race ladder"]');
    const closeRanks = [...(ladder?.querySelectorAll("[class*='tabular-nums']") ?? [])]
      .map((node) => node.textContent)
      .filter((value) => value === "1" || value === "2");
    assert.deepEqual(closeRanks.slice(0, 2), ["1", "2"], "a genuine gap at any precision keeps the ranking ordinal instead of collapsing into a false tie");
    assert.equal(close.host.querySelectorAll('[aria-label$="projection leader"]').length, 1, "a single visual leader anchors the ladder when scores differ at all");
    assert.doesNotMatch(ladder?.textContent ?? "", /T-1/, "no tie marking appears without an exactly equal index");
  } finally {
    await act(async () => close.root.unmount());
    globalThis.fetch = close.previousFetch;
    close.dom.window.close();
  }
  const level = await renderAwards(tiedPayload([1.5, 1.5]));
  try {
    const ladder = level.host.querySelector('[aria-label="Award race ladder"]');
    const ranks = [...(ladder?.querySelectorAll("[class*='tabular-nums']") ?? [])]
      .map((node) => node.textContent)
      .filter((value) => value === "T-1" || value === "1" || value === "2");
    assert.deepEqual(ranks.slice(0, 2), ["T-1", "T-1"], "a true underlying tie shares one explicitly marked rank");
    assert.equal(level.host.querySelectorAll('[aria-label$="projection leader"]').length, 2, "true co-leaders carry visually equal leader treatment");
  } finally {
    await act(async () => level.root.unmount());
    globalThis.fetch = level.previousFetch;
    level.dom.window.close();
  }
});

test("awards suppresses the no-clear-weakness fallback instead of repeating filler copy", async () => {
  const payload = {
    ok: true,
    season: "2026-27",
    awards: [
      {
        award: "MVP",
        ok: true,
        season: "2026-27",
        candidates: [
          {
            rank: 1,
            player: "Pool Leader",
            team: "MIL",
            score: 1.9,
            drivers: [
              { stat: "ppg", value: 30.0, z: 2.2 },
              { stat: "rpg", value: 8.1, z: 0.4 },
              { stat: "apg", value: 6.0, z: 1.1 },
            ],
            case_for: "leads the pool in ppg at 30.0",
            case_against: "no clear weakness - closest to the pool average in rpg (8.1)",
          },
        ],
      },
    ],
  };
  const session = await renderAwards(payload);
  try {
    const ladder = session.host.querySelector('[aria-label="Award race ladder"]');
    assert.ok(ladder, "the ladder renders");
    assert.doesNotMatch(ladder?.textContent ?? "", /No clear weakness/, "the absent-weakness fallback is suppressed entirely");
    assert.doesNotMatch(ladder?.textContent ?? "", /nearest pool average/i, "the raw backend non-weakness phrasing never leaks");
    assert.doesNotMatch(ladder?.textContent ?? "", /8\.1.*pool average/i, "a stat that is not a real weakness is not dressed up as one");
    const ladderHead = ladder?.querySelector(".border-b.border-line-strong");
    assert.equal(ladderHead?.textContent?.includes("Case"), false, "a board whose case fragments are sparse drops the labeled case column rather than heading a void");
    const ladderRow = ladder?.querySelector('[aria-label$="projection leader"]');
    assert.equal(ladderRow?.className.includes("minmax(10rem,1fr)"), false, "the dropped case column reserves no flexible track in the row grid");
    const centeredMeasure = [...session.host.querySelectorAll("div")].find((node) => node.className.includes("max-w-[62rem]"));
    assert.ok(centeredMeasure?.contains(ladder ?? null), "a board with no winners or peer races is constrained to a readable centered measure");
  } finally {
    await act(async () => session.root.unmount());
    globalThis.fetch = session.previousFetch;
    session.dom.window.close();
  }
});

test("awards renders an explicit dash for a missing case when the case column is active", async () => {
  const payload = {
    ok: true,
    season: "2026-27",
    awards: [
      {
        award: "MVP",
        ok: true,
        season: "2026-27",
        candidates: [
          {
            rank: 1,
            player: "Case Alpha",
            team: "MIL",
            score: 1.9,
            drivers: [
              { stat: "ppg", value: 30.0, z: 2.2 },
              { stat: "rpg", value: 8.1, z: 0.4 },
              { stat: "apg", value: 6.0, z: 1.1 },
            ],
            case_for: "leads the pool in spg at 2.4",
            case_against: "weakest edge is rpg (8.1 vs pool avg 9.0)",
          },
          {
            rank: 2,
            player: "Case Beta",
            team: "NYK",
            score: 1.2,
            drivers: [
              { stat: "ppg", value: 27.0, z: 1.4 },
              { stat: "rpg", value: 7.5, z: 0.1 },
              { stat: "apg", value: 5.0, z: 0.6 },
            ],
            case_for: "stays close on ppg at 27.0",
            case_against: "trails the leader on playmaking",
          },
          {
            rank: 3,
            player: "Caseless Gamma",
            team: "BOS",
            score: 0.8,
            drivers: [
              { stat: "ppg", value: 24.0, z: 0.7 },
              { stat: "rpg", value: 7.0, z: -0.2 },
              { stat: "apg", value: 4.0, z: 0.2 },
            ],
            case_for: "leads the pool in ppg at 24.0",
            case_against: "no clear weakness - closest to the pool average in rpg (7.0)",
          },
        ],
      },
    ],
  };
  const session = await renderAwards(payload);
  try {
    const ladder = session.host.querySelector('[aria-label="Award race ladder"]');
    assert.ok(ladder, "the ladder renders");
    const ladderHead = ladder?.querySelector(".border-b.border-line-strong");
    assert.ok(ladderHead?.textContent?.includes("Case"), "a board with mostly-present cases keeps the labeled case column");
    assert.match(ladder?.textContent ?? "", /Leads field:[\s\S]{0,16}SPG 2\.4/, "pool-leader backend phrasing renders in analyst language");
    assert.doesNotMatch(ladder?.textContent ?? "", /Pool best|pool average/, "internal pool vocabulary does not leak into visible case copy");
    const absentNote = [...ladder?.querySelectorAll(".sr-only") ?? []].find((node) => node.textContent === "No case beyond the visible drivers");
    assert.ok(absentNote, "a row whose case is already fully visible renders an explicit absence instead of a blank cell");
    const dashCell = absentNote?.parentElement;
    assert.ok(dashCell?.textContent?.includes("—"), "the absence reads as an honest em-dash in the case track");
    assert.ok(dashCell?.className.includes("max-xl:hidden"), "the dash appears only where the labeled case column exists, without competing display utilities");
  } finally {
    await act(async () => session.root.unmount());
    globalThis.fetch = session.previousFetch;
    session.dom.window.close();
  }
});

test("awards suppresses repeated case fragments instead of filling the column with template sludge", async () => {
  const repeatedCase = "weakest edge is APG (5.8 vs pool avg 6.8)";
  const payload = {
    ok: true,
    season: "2026-27",
    awards: [
      {
        award: "MVP",
        ok: true,
        season: "2026-27",
        candidates: ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map((player, index) => ({
          rank: index + 1,
          player,
          team: "MIL",
          score: 1.8 - index * 0.2,
          drivers: [
            { stat: "ppg", value: 30 - index, z: 1.8 - index * 0.2 },
            { stat: "rpg", value: 8 - index * 0.2, z: 0.8 - index * 0.1 },
            { stat: "ts%", value: 0.61 - index * 0.01, z: 0.6 - index * 0.1 },
          ],
          case_for: `strongest edge is ppg at ${30 - index} (z +1.80)`,
          case_against: repeatedCase,
        })),
      },
    ],
  };
  const session = await renderAwards(payload);
  try {
    const ladder = session.host.querySelector('[aria-label="Award race ladder"]');
    assert.ok(ladder, "the ladder renders");
    assert.doesNotMatch(ladder?.textContent ?? "", /Weakest edge[\s\S]*APG/, "a weakness shared by every row is suppressed instead of repeated as filler");
    const ladderHead = ladder?.querySelector(".border-b.border-line-strong");
    assert.equal(ladderHead?.textContent?.includes("Case"), false, "the case column is removed when its entries carry no row-level distinction");
    const leaderRow = ladder?.querySelector<HTMLElement>('[aria-label$="projection leader"]');
    assert.ok(leaderRow?.className.includes("minmax(16rem,19rem)"), "the released case width returns to identity and evidence rather than a filler column");
  } finally {
    await act(async () => session.root.unmount());
    globalThis.fetch = session.previousFetch;
    session.dom.window.close();
  }
});

test("awards keeps distinctive drivers visible in ranked evidence instead of rotating hidden evidence", async () => {
  const hiddenStats = ["bpg", "spg", "dreb/g", "eff/g", "net rating"];
  const payload = {
    ok: true,
    season: "2026-27",
    awards: [
      {
        award: "MVP",
        ok: true,
        season: "2026-27",
        candidates: hiddenStats.map((stat, index) => ({
          rank: index + 1,
          player: `Distinctive ${index + 1}`,
          team: "MIL",
          score: 1.8 - index * 0.2,
          drivers: [
            { stat: "ppg", value: 30 - index, z: 1.8 - index * 0.2 },
            { stat: "rpg", value: 8 - index * 0.2, z: 0.8 - index * 0.1 },
            { stat, value: index === 4 ? 4.2 : 2.1 + index * 0.2, z: 1.1 - index * 0.1 },
          ],
          case_for: `strongest edge is ppg at ${30 - index} (z +1.80)`,
          case_against: "weakest edge is APG (5.8 vs pool avg 6.8)",
        })),
      },
    ],
  };
  const session = await renderAwards(payload);
  try {
    const ladder = session.host.querySelector('[aria-label="Award race ladder"]');
    assert.ok(ladder, "the ladder renders");
    assert.doesNotMatch(ladder?.textContent ?? "", /Weakest edge[\s\S]*APG/, "the repeated pool-wide weakness is not restated down the column");
    assert.equal((ladder?.textContent?.match(/Strength/g) ?? []).length, 0, "visible ranked evidence is not restated as case filler");
    for (const label of ["BPG", "SPG", "DREB/G", "EFF/G", "NET RTG"]) {
      assert.match(ladder?.textContent ?? "", new RegExp(label.replace("/", "\\/")), `${label} stays visible in the row's ranked evidence slots`);
    }
    const ladderHead = ladder?.querySelector(".border-b.border-line-strong");
    assert.equal(ladderHead?.textContent?.includes("Case"), false, "the case column disappears when every distinctive measure is already visible");
  } finally {
    await act(async () => session.root.unmount());
    globalThis.fetch = session.previousFetch;
    session.dom.window.close();
  }
});

test("awards leads with the award index and demotes floorprint to a labeled secondary line", async () => {
  const payload = tiedPayload([1.42, 1.11]) as any;
  payload.awards[0].candidates[0] = {
    ...payload.awards[0].candidates[0],
    minutes: 320,
    floorprint: 2.36,
    floorprint_offense: 1.82,
    floorprint_defense: 0.54,
    floorprint_box: 2.11,
    floorprint_lineup: 3.02,
    lineup_reliability: 0.32,
    lineup_component_source: "onoff_proxy",
  };
  payload.awards[0].candidates[1] = {
    ...payload.awards[0].candidates[1],
    minutes: 810,
    floorprint: -0.82,
    floorprint_offense: 0.24,
    floorprint_defense: -1.06,
    floorprint_box: -0.64,
    floorprint_lineup: -1.2,
    lineup_reliability: 0.71,
    lineup_component_source: "possession_rapm",
  };
  const session = await renderAwards(payload);
  try {
    const text = session.host.textContent ?? "";
    const ladderHead = session.host.querySelector('[aria-label="Award race ladder"]')?.querySelector(".border-b.border-line-strong");
    assert.ok(ladderHead?.textContent?.includes("Award index"), "the evidence column is headed by the award index that ranks the ladder");
    assert.doesNotMatch(ladderHead?.textContent ?? "", /points per 100 possessions vs average/, "the methodology caption no longer spans the full header width; the popover carries the units");
    assert.doesNotMatch(ladderHead?.textContent ?? "", /σ values are the award index/, "the sigma caption line is deleted from the header");
    assert.match(text, /\+2\.4 pts\/100/, "impact stays visible as a signed secondary line at one decimal with its unit");
    assert.equal((text.match(/Impact/g) ?? []).length, 0, "the repeated impact prefix is hoisted out of the rows instead of serialized down the column");
    assert.doesNotMatch(text, /\+2\.36/, "Floorprint never carries false precision");
    assert.match(text, /\+1\.42σ/, "the award index remains visible as the dominant figure");
    assert.doesNotMatch(text, /Award index \+/ , "the per-row award-index label is hoisted out of the rows instead of repeated down the column");
    const floorprintLeaderRow = session.host.querySelector('[aria-label="Candidate 1 projection leader"]');
    assert.ok(floorprintLeaderRow, "the floorprint fixture leader row renders");
    const indexNode = [...(floorprintLeaderRow?.querySelectorAll("span") ?? [])].find((node) => node.textContent === "+1.42σ");
    assert.ok(indexNode?.className.includes("font-head"), "the award index carries the dominant figure weight so rank and magnitude agree");
    const impactNode = [...(floorprintLeaderRow?.querySelectorAll("span") ?? [])].find((node) => node.textContent === "+2.4 pts/100");
    assert.ok(impactNode?.className.includes("text-ink-3") && !impactNode.className.includes("font-head"), "impact reads as a quiet secondary line beneath the index");
    assert.match(text, /Low reliability/, "a low lineup-reliability row carries a visible caveat");
    const infoButton = session.host.querySelector<HTMLButtonElement>('button[aria-label="About the evidence bars and index"]');
    assert.ok(infoButton, "the methodology affordance remains available");
    await act(async () => {
      infoButton.dispatchEvent(new session.dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const popoverText = session.dom.window.document.body.textContent ?? "";
    assert.match(popoverText, /blending lineup outcomes with box-score and play-by-play evidence/, "the popover states the real Floorprint evidence blend");
    assert.match(popoverText, /Positive values are better on offense and defense/, "the popover states the defensive sign convention");
  } finally {
    await act(async () => session.root.unmount());
    globalThis.fetch = session.previousFetch;
    session.dom.window.close();
  }
});

test("awards filters malformed and duplicate driver noise instead of serializing it", async () => {
  const payload = {
    ok: true,
    season: "2026-27",
    awards: [
      {
        award: "MVP",
        ok: true,
        season: "2026-27",
        candidates: [
          {
            rank: 1,
            player: "Noise Player",
            team: "NYK",
            score: 1,
            drivers: [
              { stat: "ppg", value: null, z: 1 },
              { stat: "ppg", value: 30, z: 2 },
              { stat: "ppg", value: 29, z: 1.5 },
            ],
            case_for: "POOL noise (Z +1.2)",
            case_against: "",
          },
        ],
      },
    ],
  };
  const session = await renderAwards(payload);
  try {
    const ladder = session.host.querySelector('[aria-label="Award race ladder"]');
    const text = ladder?.textContent ?? "";
    assert.equal((text.match(/PPG/g) ?? []).length, 1, "duplicate driver statistics collapse into one ranked evidence slot");
    assert.doesNotMatch(text, /null|POOL/i, "malformed values and internal pool noise never serialize into the row");
    assert.match(text, /Field noise/, "unparsed model noise degrades into sentence-case user-facing copy");
    assert.equal(ladder?.querySelectorAll('[role="meter"]').length, 1, "only the valid de-duplicated driver carries a magnitude meter");
  } finally {
    await act(async () => session.root.unmount());
    globalThis.fetch = session.previousFetch;
    session.dom.window.close();
  }
});
