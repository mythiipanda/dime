import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

function installDom() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=scout" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    HTMLAnchorElement: dom.window.HTMLAnchorElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    PointerEvent: dom.window.PointerEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame?.bind(dom.window) ?? ((callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0)),
    cancelAnimationFrame: dom.window.cancelAnimationFrame?.bind(dom.window) ?? clearTimeout,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  return dom;
}

function userClick(element: HTMLElement) {
  const win = element.ownerDocument.defaultView!;
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
    const eventClass = type.startsWith("pointer") && typeof win.PointerEvent === "function" ? win.PointerEvent : win.MouseEvent;
    element.dispatchEvent(new eventClass(type, { bubbles: true, cancelable: true, composed: true, detail: type === "mousedown" || type === "mouseup" ? 1 : 0 }));
  }
  element.click();
}

test("a scouting link restores the matchup and keeps both selections when swapping sides", async () => {
  const dom = installDom();
  const previousFetch = globalThis.fetch;
  const root = createRoot(dom.window.document.getElementById("root")!);
  const { default: ScoutView } = await import("./components/dime/views/ScoutView");
  globalThis.fetch = async () => Response.json({}, { status: 503 });
  try {
    window.history.replaceState({}, "", "/scout?team=BOS&opponent=DEN");
    await act(async () => root.render(<ScoutView />));
    const opponent = document.querySelector<HTMLSelectElement>("#scout-opponent")!;
    assert.equal(opponent.value, "DEN");
    await act(async () => {
      opponent.value = "BOS";
      opponent.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.equal(window.location.search, "?team=DEN&opponent=BOS");
    window.history.replaceState({}, "", "/scout?team=NYK&opponent=NYK");
    await act(async () => root.render(<ScoutView key="reload" />));
    assert.equal(window.location.search, "?team=NYK&opponent=BOS");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

test("scout rotation renders per-game points rather than season totals", async () => {
  const dom = installDom();
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/scout-dossier")) {
      return Response.json({
        ok: true,
        season: "2025-26",
        edge: "Boston holds the narrow net-rating edge.",
        pack: {
          team: { abbrev: "BOS", record: "46-24", net_rating: 5.8, net_rank: 3, off_rating: 119.4, def_rating: 113.6, top_lineups: [{ PLUS_MINUS: 8.4, SAMPLE_TIER: "high" }] },
          opponent: { abbrev: "NYK", record: "43-27", net_rating: 3.9, net_rank: 7, off_rating: 117.8, def_rating: 113.9, injury_count: 2, top_lineups: [{ PLUS_MINUS: 5.6, SAMPLE_TIER: "medium" }] },
        },
        provenance: { warehouse_id: "warehouse-test", sources: [
          { section: "rotation", table: "silver_player_game_stats", as_of: "2026-09-07", note: "Team context" },
          { section: "shot_profile", table: "silver_shots", as_of: "2026-09-07", note: "silver_shots payload unavailable" },
        ] },
        sections: {
          recent_form: { source: "silver_team_games", as_of: "2026-09-07", rows: { last10_record: "7-3", games: [] } },
          head_to_head: { source: "silver_team_games", rows: { record: "1-0", games: [{ date: "Feb 24, 2026", matchup: "NYK at BOS", wl: "L", pts: 104, opp_pts: 112 }] } },
          four_factors: { source: "silver_team_games", rows: { offense: { efg_pct: 0.55 }, defense: { efg_pct: 0.52 } } },
          injuries: { source: "silver_injury_entries", rows: [{ player: "Mitchell Robinson", status: "Out" }, { player: "Pacome Dadiet", status: "Questionable" }] },
          top_lineups: { source: "silver_lineups", note: "silver_lineups payload failed" },
          rotation: {
            source: "rotation_check",
            ok: true,
            rows: {
              tiers: {
                core: [
                  { PLAYER: "Jaylen Brown", PLAYER_ID: 1627759, GP: 71, MPG: 34.4, PPG: 28.7, PTS: 2037.7, DIFF: 6.2, floorprint: 4.26, floorprint_offense: 3.04, floorprint_defense: 1.22, floorprint_box: 3.82, floorprint_lineup: 5.14, lineup_reliability: 0.68, lineup_component_source: "possession_rapm" },
                  { PLAYER: "Karl-Anthony Towns", PLAYER_ID: 1626157, GP: 70, MPG: 30.9, PPG: 24.1, PTS: 1687.0, DIFF: -1.4, floorprint: -0.84, floorprint_offense: 0.42, floorprint_defense: -1.26, floorprint_box: -0.62, floorprint_lineup: -1.34, lineup_reliability: 0.32, lineup_component_source: "onoff_proxy" },
                ],
                bench: [
                  { PLAYER: "Payton Pritchard", PLAYER_ID: 1630202, MPG: 24.2, PPG: 12.4 },
                  { PLAYER: "Derrick White", PLAYER_ID: 1628401, MPG: 28.1, PPG: 13.2 },
                  { PLAYER: "Jrue Holiday", PLAYER_ID: 201950, MPG: 27.6, PPG: 11.1 },
                ],
                fringe: [
                  { PLAYER: "Sam Hauser", PLAYER_ID: 1630573, MPG: 14.8, PPG: 6.3 },
                ],
              },
            },
          },
        },
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: ScoutView } = await import("./components/dime/views/ScoutView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const asked: string[] = [];
  try {
    await act(async () => root.render(<ScoutView onAsk={(text) => asked.push(text)} />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const row = Array.from(host.querySelectorAll("tr")).find((candidate) => candidate.textContent?.includes("Jaylen Brown"));
    assert.ok(row, "Jaylen Brown rotation row renders");
    const cells = Array.from(row.querySelectorAll("td")).map((cell) => cell.textContent ?? "");
    assert.equal(cells[0], "34.4");
    assert.match(cells[1], /28\.7$/);
    assert.equal(cells[2], "+6.2");
    assert.equal(row.querySelector("td:last-child")?.className.includes("text-ink"), true, "signed impact numerals wear the uniform data ink rather than a hue that collides with accents or team colors");
    assert.equal(row.querySelector("td:last-child")?.innerHTML.includes("text-accent-ink"), false, "positive numerals no longer borrow the interactive accent hue");
    assert.equal(row.querySelector("td:last-child")?.innerHTML.includes("text-orange"), false, "negative numerals no longer borrow the opponent team hue");
    assert.equal(row.querySelector('[aria-label="Minutes per game, 34.4"]'), null, "minutes render as clean numerals rather than a scale-less fill that restates the numeral");
    const diffMeter = row.querySelector('[role="meter"][aria-label="On/off per 100 possessions, +6.2"]');
    assert.ok(diffMeter, "on/off carries a signed meter beside its exact value");
    assert.equal(diffMeter?.getAttribute("aria-valuemin"), "-10", "the signed meter shares one symmetric scale across the rotation");
    assert.ok(diffMeter?.className.includes("h-2.5"), "the diverging meter has enough height to read as data");
    assert.match(diffMeter?.innerHTML ?? "", /bg-ink-2/, "the diverging meter carries a legible explicit zero rail");
    const rotationColumns = Array.from(host.querySelectorAll("colgroup:first-of-type col"));
    assert.ok(rotationColumns[0]?.className.includes("w-32"), "player identity uses a bounded column instead of consuming the row");
    assert.equal(rotationColumns[3]?.className.includes("w-"), false, "the impact meter owns the flexible measurement space beside the numerals");
    const rotationHeader = Array.from(host.querySelectorAll("th")).find((cell) => cell.textContent?.includes("On/off"));
    assert.match(rotationHeader?.textContent ?? "", /−10/, "the on/off axis declares its lower domain endpoint inline in the header");
    assert.match(rotationHeader?.textContent ?? "", /\+10/, "the on/off axis declares its upper domain endpoint inline in the header");
    assert.ok(rotationHeader?.querySelector("[data-zero-tick]"), "the signed on/off axis labels its zero midpoint");
    assert.match(rotationHeader?.textContent ?? "", /per 100/, "the on/off column keeps its units in the header");
    assert.equal(row.querySelector("img"), null, "dense rotation rows do not spend recognition space on tiny headshots");
    const longNameRow = Array.from(host.querySelectorAll("tr")).find((candidate) => candidate.textContent?.includes("Karl-Anthony Towns"));
    assert.ok(longNameRow, "long player names render in rotation rows");
    const longNameCell = longNameRow.querySelector("th");
    assert.equal(longNameCell?.textContent, "Karl-Anthony Towns", "long player names keep their full text");
    assert.ok(!longNameCell?.className.includes("text-ellipsis"), "player identity no longer depends on ellipsized truncation");
    assert.match(host.textContent!, /MPG/);
    assert.match(host.textContent!, /PPG/);
    assert.doesNotMatch(host.textContent!, /2037\.7/);
    assert.match(host.textContent!, /Net edge/, "the comparison leads with the derived net edge");
    assert.match(host.textContent!, /BOS leads NYK by 1\.9 points per 100 possessions/, "the edge hero states the comparison and unit explicitly");
    assert.doesNotMatch(host.textContent!, /BOS \+1\.9/, "the margin no longer wears the same signed shape as a net rating");
    const netEdgeSection = Array.from(host.querySelectorAll("section")).find((section) => section.textContent?.includes("Net edge"));
    assert.ok(netEdgeSection, "the net edge band renders");
    assert.match(netEdgeSection?.textContent ?? "", /BOS leads NYK by 1\.9 points per 100 possessions/, "the edge hero names both teams, the margin, and the unit at headline scale");
    assert.match(netEdgeSection?.textContent ?? "", /Team net rating/, "the scale names the plotted metric");
    assert.match(netEdgeSection?.textContent ?? "", /Points per 100 possessions, 0 is league average/, "the scale declares units and the league-average baseline");
    const heroValue = netEdgeSection?.querySelector("p span[style*='--edge-ink']");
    assert.ok(heroValue, "the edge delta wears the leading team's color");
    assert.equal(heroValue?.textContent, "1.9", "the margin reads as an unsigned lead rather than a third net rating");
    assert.ok(heroValue?.closest("p")?.className.includes("text-2xl"), "the comparison is set well above section-label scale");
    const edgeScale = netEdgeSection?.querySelector('[role="img"][aria-label*="Net rating comparison"]');
    assert.ok(edgeScale, "endpoint ratings sit on one accessible shared scale");
    assert.match(edgeScale?.getAttribute("aria-label") ?? "", /league-wide scale from −10 to \+10/, "ordinary ratings stay on the fixed league-wide reference scale");
    assert.doesNotMatch(netEdgeSection?.textContent ?? "", /119\.4 off|117\.8 off/, "secondary offense and defense rates no longer compete with the net-rating scale");
    assert.doesNotMatch(netEdgeSection?.textContent ?? "", /46-24|43-27/, "records no longer float as unattached endpoint metadata");
    assert.equal(host.textContent!.match(/\+5\.8/g)?.length ?? 0, 1, "the net rating appears once at its endpoint instead of repeating in a competing table");
    assert.equal(host.querySelector('[role="group"][aria-label*="Net rating comparison"]'), null, "the edge leads with the delta figure rather than a paired-bar group");
    assert.equal(host.querySelector('[role="meter"][aria-label*="net rating"]'), null, "absolute net ratings no longer render as same-shaped magnitude bars");
    const edgeText = netEdgeSection?.textContent ?? "";
    assert.ok(edgeText.indexOf("BOS+5.8") < edgeText.indexOf("NYK+3.9"), "hero endpoints keep the matchup's left-to-right team order");
    assert.doesNotMatch(host.textContent!, /Top unit margin/, "top-unit evidence no longer owns a primary comparison column");
    assert.doesNotMatch(host.textContent!, /Boston holds the narrow net-rating edge/, "the quantitative edge table carries the story without a narrated headline sentence");
    assert.match(host.textContent!, /Rotation shape/);
    const impactHeading = Array.from(host.querySelectorAll("h2")).find((heading) => heading.textContent === "Player impact");
    assert.ok(impactHeading, "player impact owns a plain-language section header beside the other sections");
    assert.equal(impactHeading?.closest("section")?.querySelector("h2")?.textContent, "Player impact", "player impact is its own section rather than a footnote inside Rotation shape");
    assert.match(host.textContent!, /Net point impact per 100 possessions versus an average player/, "the impact section leads with one short factual subtitle");
    assert.doesNotMatch(host.textContent!, /Floorprint blends box-score/, "the full methodology no longer sits inline ahead of the player rows");
    assert.match(host.textContent!, /\+4\.3/, "player impact renders signed at one decimal");
    assert.match(host.textContent!, /Offense \+3\.0/, "the offense component carries a full label");
    assert.match(host.textContent!, /Defense \+1\.2/, "the defense component carries a full label");
    assert.match(host.textContent!, /Blend: box score \+3\.8, lineup impact \+5\.1/, "the blend inputs use expanded labels");
    assert.match(host.textContent!, /Low lineup reliability 32%/, "low lineup reliability is visible");
    assert.match(host.textContent!, /current-season on\/off results instead of detailed possession data/, "the lineup-input caveat uses plain language");
    assert.match(host.textContent!, /Shared scale −5 to \+5/, "the decomposition declares one shared signed scale");
    const impactMeter = host.querySelector('[role="img"][aria-label*="impact decomposition"]');
    assert.ok(impactMeter, "each impact row carries a decomposition visual");
    assert.match(impactMeter?.getAttribute("aria-label") ?? "", /offense \+3\.0, defense \+1\.2, total \+4\.3/, "the decomposition exposes both parts and the total to assistive tech");
    assert.doesNotMatch(host.textContent!, /\+4\.26/, "Floorprint avoids false precision");
    const methodButton = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Method"));
    assert.ok(methodButton, "the impact methodology is available on demand");
    await act(async () => userClick(methodButton));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const methodPanel = dom.window.document.querySelector('[aria-label="How Floorprint is measured"]');
    assert.match(methodPanel?.textContent ?? "", /Floorprint blends box-score and lineup evidence into net point impact per 100 possessions versus an average player/, "the impact metric is defined in plain language");
    assert.match(methodPanel?.textContent ?? "", /positive defense helps/, "the defense sign convention stays explicit");
    assert.match(methodPanel?.textContent ?? "", /Reliability rises with lineup possessions/, "reliability explains its possession-evidence driver");
    await act(async () => userClick(methodButton));
    assert.match(host.textContent!, /Recent form/);
    for (const title of ["Rotation shape", "Top lineups", "Shot profile", "Four factors"]) {
      const heading = Array.from(host.querySelectorAll("h2")).find((candidate) => candidate.textContent === title);
      const headerRow = heading?.closest("section")?.querySelector("div");
      assert.equal(headerRow?.textContent, title, `${title} stands without repeating the page-level opponent`);
      assert.equal(headerRow?.querySelector("[style*='background-color']"), null, `${title} does not repeat the opponent color chip`);
    }
    const rotationSection = Array.from(host.querySelectorAll("section")).find((section) => section.querySelector("h2")?.textContent === "Rotation shape");
    assert.equal(rotationSection?.querySelector('[role="img"][aria-label*="share of rotation minutes by player"]'), null, "the unlabeled minute mosaic is gone");
    assert.ok(rotationSection?.querySelector("table"), "the sorted rotation table carries minutes directly");
    assert.equal(host.querySelector("tfoot"), null, "provenance no longer shares a table footer with the decision readout");
    assert.match(host.textContent!, /Last 10: 7-3/, "recent form owns the last-ten record");
    assert.doesNotMatch(host.textContent!, /Last meeting/, "the hero carries no duplicate fact rail");
    assert.doesNotMatch(host.textContent!, /1 out, 1 questionable/, "injury status counts are not concatenated into hero copy");
    assert.match(host.textContent!, /as of Sep 7/, "provenance renders as a quiet as-of date");
    assert.equal(host.textContent!.match(/Data as of Sep 7/g)?.length ?? 0, 1, "the canonical freshness is hoisted once instead of repeating beside every section");
    const header = host.querySelector("header");
    assert.match(header?.textContent ?? "", /Data as of Sep 7/, "the dossier header owns the canonical freshness date");
    assert.doesNotMatch(host.textContent!, /updated Sep 7/, "provenance no longer leads with updated");
    assert.doesNotMatch(host.textContent!, /Team games/, "source names stay out of section headers");
    assert.match(host.textContent!, /Sources/, "source access uses user-facing language");
    assert.doesNotMatch(host.textContent!, /Inspect exact sources|Warehouse reference/, "implementation language stays out of the closed source control");
    assert.doesNotMatch(host.textContent!, /silver_lineups payload failed/, "raw section noise degrades to an unavailable state instead of leaking into the surface");
    const topLineupsHeading = Array.from(host.querySelectorAll("h2")).find((heading) => heading.textContent === "Top lineups");
    const topLineupsSection = topLineupsHeading?.closest("section");
    assert.match(topLineupsSection?.textContent ?? "", /Not available/, "missing sections use concise unavailability copy");
    assert.equal(topLineupsSection?.querySelector('[role="alert"]'), null, "routine missing evidence does not wear error urgency");
    const sourcesButton = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Sources");
    assert.ok(sourcesButton, "the edge strip owns the source action");
    await act(async () => userClick(sourcesButton));
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const panel = dom.window.document.querySelector('[aria-label="Sources for opponent prep"]');
      if (panel?.querySelector(":scope > dl")?.textContent) break;
    }
    const sourcePanel = dom.window.document.querySelector('[aria-label="Sources for opponent prep"]');
    const sourceText = sourcePanel?.querySelector(":scope > dl")?.textContent ?? "";
    assert.match(sourceText, /Rotation/, "source rows use basketball-section language");
    assert.match(sourceText, /Team context/, "ordinary source notes remain visible");
    assert.doesNotMatch(sourceText, /silver_player_game_stats|silver_shots|warehouse-test|payload/, "machine identifiers and raw-payload noise stay behind technical details");
    const details = sourcePanel?.querySelector("details");
    assert.ok(details && !details.open, "technical source details are explicitly opt-in");
    const technicalDetails = Array.from(dom.window.document.querySelectorAll("summary")).find((summary) => summary.textContent?.includes("Technical details"));
    assert.ok(technicalDetails, "technical source details are available");
    await act(async () => technicalDetails.click());
    assert.equal(details.open, true, "technical details open on demand");
    assert.match(details.textContent ?? "", /silver_player_game_stats/, "technical details reveal the exact table when opened");
    assert.match(details.textContent ?? "", /warehouse-test/, "technical details reveal the warehouse reference when opened");
    await act(async () => userClick(sourcesButton));
    const factorMeter = host.querySelector('[role="meter"][aria-label*="eFG%"]');
    assert.ok(factorMeter, "four factors render as normalized delta meters");
    const factorLabel = factorMeter?.getAttribute("aria-label") ?? "";
    assert.match(factorLabel, /offense 55\.0%, defense 52\.0%/, "the factor meter exposes both values to assistive tech");
    assert.match(factorLabel, /offense stronger by 3\.0 percentage points/, "the factor meter declares the directional gap");
    assert.doesNotMatch(factorMeter?.innerHTML ?? "", /bg-accent|bg-orange/, "factor gap bars wear the uniform data ink instead of a hue that collides with accents or team colors");
    assert.doesNotMatch(factorMeter?.innerHTML ?? "", /background-color/, "factor direction uses the shared sign palette rather than team color");
    assert.doesNotMatch(host.textContent!, /right of zero always favors the offense/, "the defense-offense column pairing encodes the gap direction spatially, not in prose");
    assert.doesNotMatch(host.textContent!, /Offense \+3\.0 pp/, "rows no longer repeat verdict fragments beside every bar");
    assert.doesNotMatch(host.textContent!, /Arrows point in the better direction/, "the factor chart needs no instruction line");
    assert.doesNotMatch(host.textContent!, /→55\.0%|←52\.0%/, "factor values no longer carry repeated direction arrows");
    assert.equal(host.querySelector('[role="img"][aria-label*="eFG%"]'), null, "the prototype dumbbell is replaced by the delta scale");
    const action = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Create game plan");
    assert.ok(action, "the game-plan action uses terse task language");
    assert.equal(action?.getAttribute("data-variant"), "secondary", "the game-plan action wears real button chrome rather than caption styling");
    const title = host.querySelector("h1");
    assert.equal(title?.textContent, "BOS vs NYK", "the matchup owns the visible page title");
    assert.ok(!title?.className.includes("sr-only"), "the matchup title is visible rather than screen-reader-only");
    const caption = Array.from(host.querySelectorAll("p")).find((el) => el.textContent?.startsWith("Rotation, lineups and tendencies for NYK"));
    assert.ok(caption, "the scouting context reads as secondary metadata");
    assert.ok(!caption?.closest("div")?.contains(action ?? null), "the game-plan action is separated from the caption line");
    assert.equal(host.querySelector('[role="meter"][aria-label*="net points per 100 possessions"]'), null, "the net-rating gap no longer owns a decorative meter");
    assert.doesNotMatch(host.textContent!, /ahead of NYK per 100 possessions/, "no narrated restatement of the subtraction sits beside the comparison table");
    await act(async () => action?.click());
    assert.equal(asked[0], "Create a game plan for BOS against NYK. Cover where NYK is dangerous, where they are vulnerable, and what BOS should attack.");
    assert.doesNotMatch(host.textContent!, /Ask Dime for a game plan/);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

test("scout hero renders honest plus-minus units, percentage factors, and demotes stale injuries", async () => {
  const dom = installDom();
  const previousFetch = globalThis.fetch;
  const fresh = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const stale = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/scout-dossier")) {
      return Response.json({
        ok: true,
        season: "2025-26",
        edge: "Boston holds the narrow net-rating edge.",
        pack: {
          team: { abbrev: "BOS", record: "46-24", net_rating: 5.8, net_rank: 3, top_lineups: [{ PLUS_MINUS: 80.0, MIN: 312, SAMPLE_TIER: "high" }] },
          opponent: { abbrev: "NYK", record: "43-27", net_rating: 3.9, net_rank: 7, injury_count: 3, top_lineups: [{ PLUS_MINUS: 20.0, MIN: 284, SAMPLE_TIER: "medium" }] },
        },
        provenance: { warehouse_id: "warehouse-test", sources: [] },
        sections: {
          four_factors: { source: "silver_team_games", rows: { offense: { efg_pct: 0.55, tov_pct: 0.15, ftr: 0.358 }, defense: { efg_pct: 0.52, tov_pct: 0.12, ftr: 0.201 } } },
          injuries: {
            source: "silver_injury_entries",
            rows: [
              { player: "Mitchell Robinson", status: "Out", date: fresh },
              { player: "Stale Guard", status: "Day-to-day", date: stale },
              { player: "Stale Wing", status: "Day-to-day", date: stale },
            ],
          },
        },
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: ScoutView } = await import("./components/dime/views/ScoutView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScoutView />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.match(host.textContent!, /\+12\.3/, "top unit plus-minus is normalized to a per-48 rate before comparison");
    const edgeBand = Array.from(host.querySelectorAll("section")).find((section) => section.textContent?.includes("Net edge"));
    const topUnitText = edgeBand?.textContent ?? "";
    assert.match(topUnitText, /Most-used lineups/, "lineup evidence owns a compact supporting cluster");
    assert.match(topUnitText, /Team margin per 48 minutes/, "the lineup cluster declares its normalized units");
    assert.match(topUnitText, /BOS\+12\.3/, "lineup evidence keeps the leading team's rate");
    assert.match(topUnitText, /312 min/, "lineup evidence keeps the minutes base beside the rate");
    assert.match(topUnitText, /NYK\+3\.4/, "the opponent rate stays visible");
    assert.match(topUnitText, /284 min/, "the opponent minutes base stays visible");
    const lineupCluster = edgeBand?.querySelector("aside");
    assert.ok(lineupCluster, "the edge strip clusters lineup evidence beside the comparison scale");
    assert.ok(lineupCluster?.textContent?.includes("Most-used lineups"), "the lineup cluster owns the lineup evidence");
    assert.ok(Array.from(lineupCluster?.querySelectorAll("button") ?? []).some((button) => button.textContent === "Sources"), "source access sits inside the evidence cluster");
    assert.match(edgeBand?.querySelector(":scope > div")?.className ?? "", /lg:grid-cols/, "the edge strip uses a horizontal composition at desktop width");
    assert.equal(edgeBand?.querySelector(".max-w-xl"), null, "the comparison scale is no longer capped into a half-empty band");
    assert.doesNotMatch(topUnitText, /top unit/, "the cryptic top-unit label is gone");
    assert.doesNotMatch(host.textContent!, /\+80\.0/, "raw season plus-minus no longer renders as a head-to-head verdict");
    assert.match(host.textContent!, /per 48/, "the supporting metadata declares the normalized units");
    assert.doesNotMatch(topUnitText, /BOS \+12\.3 per 48 in 312 min/, "top-unit stats no longer concatenate into a prose run-on");
    assert.match(host.textContent!, /35\.8%/, "free-throw rate renders as a percentage");
    assert.doesNotMatch(host.textContent!, /0\.358/, "free-throw rate no longer renders as a bare decimal");
    const ftrDelta = host.querySelector('[role="meter"][aria-label*="FTr"]')?.getAttribute("aria-label") ?? "";
    assert.match(ftrDelta, /offense stronger by 15\.7 percentage points/, "the directional delta uses the full outlying values instead of clipping them");
    const tovDelta = host.querySelector('[role="meter"][aria-label*="TOV%"]')?.getAttribute("aria-label") ?? "";
    assert.match(tovDelta, /defense stronger by 3\.0 percentage points/, "lower-is-better factors normalize onto the same edge direction");
    const injurySection = host.textContent!;
    assert.ok(injurySection.includes("Mitchell Robinson"), "current injury stays listed");
    assert.ok(injurySection.includes("2 earlier short-term entries"), "stale short-term entries are demoted into a collapsed group");
    assert.doesNotMatch(injurySection, /1 out, 2 earlier/, "no concatenated injury count copy anywhere on the surface");
    assert.doesNotMatch(injurySection, /0 current/, "injury copy never leads with a zero count");
    const injuryHeading = Array.from(host.querySelectorAll("h2")).find((heading) => heading.textContent === "Injury report");
    assert.match(injuryHeading?.closest("section")?.querySelector('[aria-label="Current injuries"]')?.textContent ?? "", /Mitchell Robinson/);
    const details = host.querySelector("details");
    assert.ok(details && !details.open, "stale entries render collapsed");
    assert.ok(details?.textContent?.includes("Stale Guard"), "demoted entries remain inspectable");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

test("scout compacts an empty injury report below the shot and factor evidence", async () => {
  const dom = installDom();
  const previousFetch = globalThis.fetch;
  const stale = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/scout-dossier")) {
      return Response.json({
        ok: true,
        season: "2025-26",
        pack: {
          team: { abbrev: "BOS", record: "46-24", net_rating: 5.8 },
          opponent: { abbrev: "NYK", record: "43-27", net_rating: 3.9 },
        },
        sections: {
          four_factors: { source: "silver_team_games", rows: { offense: { efg_pct: 0.55 }, defense: { efg_pct: 0.52 } } },
          shot_profile: { source: "silver_shots", rows: [{ zone: "Restricted area", fga: 120, share: 0.4, fg_pct: 0.62 }, { zone: "Above the break 3" }, { zone: "Mid-Range", fga: 80, share: 0.25, fg_pct: 0.34 }] },
          injuries: { source: "silver_injury_entries", rows: [{ player: "Stale Guard", status: "Day-to-day", date: stale }] },
        },
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: ScoutView } = await import("./components/dime/views/ScoutView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScoutView />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const text = host.textContent!;
    assert.ok(text.includes("No current injuries listed"), "the empty injury state remains visible");
    assert.ok(text.includes("Shot profile"), "shot evidence renders");
    assert.ok(text.includes("Four factors"), "factor evidence renders");
    const shotHeading = Array.from(host.querySelectorAll("h2")).find((heading) => heading.textContent === "Shot profile");
    const shotSection = shotHeading?.closest("section");
    assert.ok(shotSection?.textContent?.includes("Share"), "shot frequency has an explicit column");
    assert.ok(shotSection?.textContent?.includes("FG 62.0%"), "shot accuracy stays labeled inside secondary metadata");
    assert.ok(shotSection?.textContent?.includes("40.0%"), "zone share renders directly beside its label");
    assert.ok(shotSection?.textContent?.includes("62.0%"), "zone accuracy renders on narrow and wide layouts");
    assert.equal(shotSection?.querySelector("[style*='color-mix']"), null, "shot zones no longer use a ranked pastel color ramp");
    const shareMeter = shotSection?.querySelector('[role="meter"][aria-label="Restricted area share of attempts"]');
    assert.ok(shareMeter, "each zone row carries its own share meter with an accessible label");
    assert.ok(shareMeter?.className.includes("h-2"), "share bars carry enough height to read as data");
    assert.match(shareMeter?.innerHTML ?? "", /background-color/, "shot frequency uses the opponent team hue as its data fill");
    const restrictedRow = Array.from(shotSection?.querySelectorAll("tr") ?? []).find((row) => row.textContent?.includes("Restricted area"));
    const midrangeRow = Array.from(shotSection?.querySelectorAll("tr") ?? []).find((row) => row.textContent?.includes("Mid-Range"));
    assert.ok(restrictedRow?.textContent?.includes("1.24"), "points per shot renders as a directly comparable value");
    assert.ok(midrangeRow?.textContent?.includes("0.68"), "two-point zone efficiency reads below the three-point zones without a key");
    assert.ok(shotSection?.textContent?.includes("Pts/shot"), "the efficiency column declares its units in the header");
    assert.ok(shotSection?.textContent?.includes("FG 62.0%, 120 FGA"), "attempt volume folds into accuracy as secondary metadata");
    const restrictedCells = Array.from(restrictedRow?.querySelectorAll("td") ?? []);
    const efficiencyParts = Array.from(restrictedCells[1]?.children ?? []);
    assert.ok(efficiencyParts[0]?.className.includes("font-bold"), "points per shot owns the primary numeric emphasis");
    assert.ok(!efficiencyParts[1]?.className.includes("font-bold"), "raw field-goal accuracy is demoted to secondary metadata");
    assert.equal(efficiencyParts[1]?.className.includes("text-accent-ink"), false, "raw accuracy no longer wears an undecodable efficiency hue");
    assert.equal(efficiencyParts[1]?.className.includes("text-orange"), false, "no zone accuracy collides with the opponent team hue");
    assert.doesNotMatch(shotSection?.textContent ?? "", /NaN|undefined/, "incomplete zone rows degrade to missing-value marks");
    assert.equal(shotSection?.querySelector('[role="img"]'), null, "the detached flat composition strip is gone in favor of row-integrated share bars");
    assert.ok(text.indexOf("Shot profile") < text.indexOf("Four factors"), "shot evidence leads the right rail when injuries are empty");
    assert.ok(text.indexOf("Four factors") < text.indexOf("Injury report"), "the compact injury state yields to factor evidence");
    const injuryHeading = Array.from(host.querySelectorAll("h2")).find((heading) => heading.textContent === "Injury report");
    assert.ok(injuryHeading, "the compact injury state keeps a named heading");
    assert.equal(injuryHeading?.closest("section")?.querySelector('[aria-label="Current injuries"]'), null, "older reports don’t count as active injuries");
    const details = host.querySelector("details");
    assert.ok(details && !details.open, "stale short-term entries stay collapsed inside the compact state");
    assert.ok(details?.textContent?.includes("Stale Guard"), "the earlier injury remains inspectable");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

test("scout fatal failure renders a compact inline alert coupled to the header", async () => {
  const dom = installDom();
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  const { default: ScoutView } = await import("./components/dime/views/ScoutView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScoutView />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const alert = host.querySelector('[role="alert"]');
    assert.ok(alert, "the fatal failure renders an inline alert");
    assert.match(alert?.textContent ?? "", /The BOS vs NYK report isn't available/, "the alert names the requested matchup");
    assert.match(alert?.textContent ?? "", /never reached the report service/, "a network failure says the request never arrived");
    assert.match(alert?.textContent ?? "", /Failed at \d{1,2}:\d{2}/, "the failure carries a timestamp");
    assert.doesNotMatch(alert?.textContent ?? "", /selection is unchanged/i, "no first-load copy references a selection that never existed");
    const alertBox = alert?.closest("section");
    assert.ok(!(alertBox?.className.includes("min-h-") ?? false), "the alert is compact rather than a viewport-height void");
    assert.equal(host.querySelector(".min-h-\\[55vh\\]"), null, "the dead-void full-height error surface is gone");
    const retryButton = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Try again");
    const matchupButton = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Choose another matchup");
    assert.ok(retryButton, "retry is one explicit recovery path");
    assert.ok(matchupButton, "changing the matchup is a separate explicit recovery path");
    await act(async () => matchupButton?.click());
    assert.equal(dom.window.document.activeElement?.id, "scout-opponent", "choosing another matchup moves focus into the opponent selector");
    const caption = Array.from(host.querySelectorAll("p")).find((el) => el.textContent?.startsWith("Rotation, lineups and tendencies"));
    assert.equal(caption, undefined, "the header no longer promises a dossier that failed to load");
    assert.equal(host.querySelector("h1")?.textContent, "BOS vs NYK", "the requested matchup still names the page");
    assert.equal(host.textContent?.includes("The scouting report couldn't be assembled"), false, "template-grade copy is gone");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

test("scout fatal failure filters machine noise from server errors", async () => {
  const dom = installDom();
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: "duckdb IOException: warehouse_runtime payload traceback" }), { status: 500 });
  const { default: ScoutView } = await import("./components/dime/views/ScoutView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScoutView />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const alert = host.querySelector('[role="alert"]');
    assert.doesNotMatch(alert?.textContent ?? "", /duckdb|warehouse_runtime|traceback/i, "raw backend noise never reaches the surface");
    assert.match(alert?.textContent ?? "", /failed without details/, "noise degrades to an honest unexplained failure");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

test("scout edge scale widens its symmetric domain for outlying ratings", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { EdgeScale } = await import("./components/dime/views/scout-edge-scale");
  const html = renderToStaticMarkup(<EdgeScale a={{ abbrev: "BOS", net_rating: 12.4 }} b={{ abbrev: "NYK", net_rating: -2.1 }} />);
  assert.match(html, /scale from −15 to \+15/, "outlying ratings are not clamped onto the ordinary ±10 axis");
  assert.match(html, /0 is league average/, "the widened axis keeps its league-average meaning visible");
});
