import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import type { ViewContext } from "./lib/view-context";
import {
  capScenarioFixture,
  capSheetFixture,
  type CapSheetResponse,
  type ScenarioMove,
  type ScenarioResponse,
} from "./lib/capsheet-fixture";

const forceObjectError = { value: false };

type ScenarioRequest = {
  season?: string;
  moves?: ScenarioMove[];
};

function scenarioResult(body: ScenarioRequest): ScenarioResponse {
  const moves = body.moves ?? [];
  const mixed = moves.some((move) => move.kind !== "option_decision");
  const errors = moves.flatMap((move, index) => {
    if (
      !mixed ||
      move.kind !== "option_decision" ||
      !move.season ||
      move.season === body.season
    )
      return [];
    return [
      {
      move: String(index),
      error: `option decision for ${move.season} cannot be combined with moves evaluated in ${body.season}; evaluate one season at a time`,
      },
    ];
  });
  return { ...capScenarioFixture, season: body.season ?? "2026-27", errors };
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

async function mountCapSheet(
  seededMoves?: ScenarioMove[],
  options: {
    seed?: import("./lib/workbench-navigation").CapScenarioSeed;
    handoff?: import("./lib/cap-handoff").CapHandoff;
    failTeams?: string[];
    rejectTeams?: string[];
    sheet?: CapSheetResponse;
    result?: Partial<ScenarioResponse>;
    draftUnavailable?: boolean;
    restoredDraft?: { season: string; moves: ScenarioMove[] };
    storedDrafts?: { objectId: string; team?: string; season: string; moves: ScenarioMove[]; latest?: boolean; getDelayMs?: number }[];
  } = {},
) {
  const dom = new JSDOM("<div id='root'></div>", {
    url: "http://localhost/?tab=cap",
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    SVGElement: dom.window.SVGElement,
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
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(callback, 0),
    cancelAnimationFrame: (handle: number) => clearTimeout(handle),
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const elementProto = dom.window.HTMLElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
  elementProto.attachEvent ??= () => {};
  elementProto.detachEvent ??= () => {};
  const previousFetch = globalThis.fetch;
  const previousStorage = globalThis.localStorage;
  const scenarioRequests: ScenarioRequest[] = [];
  const storedDrafts = options.storedDrafts ?? (options.restoredDraft ? [{ objectId: "obj-restored", team: "BOS", ...options.restoredDraft, latest: true }] : []);
  const objectRequests: {
    body: {
      kind: string;
      title: string;
      payload: { team: string; season: string; moves: ScenarioMove[] };
    };
    headers: unknown;
    url: string;
    method: string;
  }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/api/cap/sheet")) {
      const team = new URL(url).searchParams.get("team") ?? "BOS";
      if (options.failTeams?.includes(team))
        return Response.json({ ok: false, error: "cap sheet unavailable" }, { status: 503 });
      if (options.rejectTeams?.includes(team)) throw new TypeError("fetch failed");
      return Response.json(options.sheet ?? capSheetFixture);
    }
    if (url.includes("/api/cap/scenario")) {
      const body = JSON.parse(String(init?.body)) as ScenarioRequest;
      scenarioRequests.push(body);
      return Response.json({ ...scenarioResult(body), ...options.result });
    }
    if (url.includes("/api/objects/") && (init?.method ?? "GET") === "GET") {
      if (options.draftUnavailable) return new Response(null, { status: 503 });
      const objectId = decodeURIComponent(url.split("/api/objects/")[1]?.split(/[/?#]/)[0] ?? "");
      const draft = storedDrafts.find((entry) => entry.objectId === objectId);
      if (!draft) return new Response(null, { status: 404 });
      if (draft.getDelayMs) await new Promise((resolve) => setTimeout(resolve, draft.getDelayMs));
      return Response.json({
        object_id: draft.objectId,
        kind: "cap_scenario",
        title: `${draft.team ?? "BOS"} working scenario`,
        payload: {
          team: draft.team ?? "BOS",
          season: draft.season,
          moves: draft.moves,
        },
        schema_version: 1,
        created_at: "2026-11-27T13:00:00.000Z",
        updated_at: "2026-11-27T13:00:00.000Z",
        archived: false,
        read_token: "testreadtoken" + "x".repeat(20),
      });
    }
    if (url.includes("/api/objects")) {
      const body = JSON.parse(String(init?.body));
      objectRequests.push({
        body,
        headers: init?.headers,
        url,
        method: init?.method ?? "GET",
      });
      if (forceObjectError.value) return new Response("x", { status: 503 });
      if ((init?.method ?? "GET") === "PATCH") return Response.json({ ok: true });
      return Response.json(
        {
        object_id: "obj-" + "ab".repeat(16),
        kind: body.kind,
        title: body.title,
        payload: body.payload,
        schema_version: 1,
        created_at: "2026-11-27T13:00:00.000Z",
        updated_at: "2026-11-27T13:00:00.000Z",
        archived: false,
        read_token: "testreadtoken" + "x".repeat(20),
        owner_token: "testownertoken" + "y".repeat(40),
        },
        { status: 201 },
      );
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  if (seededMoves) {
    const { newBoard, pinArtifact, saveBoard } = await import("./lib/boards");
    const artifact = {
      kind: "cap_scenario",
      title: "Seeded cap scenario",
      team: "BOS",
      season: "2026-27",
      moves: seededMoves,
      pay_after: null,
      pinned_from: "cap_sheet_test",
    };
    saveBoard(pinArtifact(newBoard(), artifact as never));
  }
  if (options.handoff) {
    const { writeCapHandoff } = await import("./lib/cap-handoff");
    writeCapHandoff(options.handoff);
  }
  for (const draft of storedDrafts) {
    const draftTeam = draft.team ?? "BOS";
    window.localStorage.setItem(`dime_cap_draft:${draftTeam}:${draft.season}`, draft.objectId);
    window.localStorage.setItem(`dime_object_token:${draft.objectId}`, "owner-token");
    if (draft.latest) window.localStorage.setItem(`dime_cap_last:${draftTeam}`, draft.season);
  }
  const { default: CapSheetView } =
    await import("./components/dime/views/CapSheetView");
  const { SelectionContext } = await import("./components/shell/ToolAgent");
  const selections: (ViewContext | undefined)[] = [];
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  await act(async () => root.render(<SelectionContext.Provider value={selection => selections.push(selection)}><CapSheetView seed={options.seed ?? null} /></SelectionContext.Provider>));
  await flush();
  return {
    host,
    selections,
    scenarioRequests,
    objectRequests,
    cleanup: async () => {
      await act(async () => root.unmount());
      globalThis.fetch = previousFetch;
      globalThis.localStorage = previousStorage;
      dom.window.close();
    },
  };
}

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

async function chooseCapTeam(host: HTMLElement, teamName: string) {
  const trigger = host.querySelector("#cap-team");
  assert.ok(trigger, "the team object switcher renders");
  await click(trigger);
  const option = [...host.ownerDocument.querySelectorAll('[role="option"]')].find(
    (entry) => entry.textContent?.includes(teamName),
  );
  assert.ok(option, `${teamName} renders in the team listbox`);
  await click(option);
}

async function clickOption(
  host: ParentNode,
  playerName: string,
  season: string,
) {
  const player = capSheetFixture.players.find(
    (entry) => entry.player === playerName,
  )!;
  const yearIndex = player.years.findIndex((year) => year.season === season);
  const row = [...host.querySelectorAll("tr")].find((entry) =>
    entry.textContent?.includes(playerName),
  )!;
  const cell = row.querySelectorAll("td")[yearIndex + 1];
  assert.ok(cell);
  const toggle = cell.querySelector("button");
  assert.ok(
    toggle,
    "option cells are native buttons — keyboard-operable without a key handler shim",
  );
  assert.match(toggle.getAttribute("title") ?? "", /option/);
  assert.equal(
    toggle.getAttribute("aria-pressed") !== null,
    true,
    "toggle state is exposed to assistive tech",
  );
  await click(toggle);
}

test("mixed signing and future option stays in the current season and surfaces the backend rejection", async () => {
  const signing = {
    kind: "signing",
    label: "Contract Test",
    amount: 5_000_000,
  } satisfies ScenarioMove;
  const option = {
    kind: "option_decision",
    player: "Jayson Tatum",
    season: "2028-29",
    exercise: false,
  } satisfies ScenarioMove;
  const mounted = await mountCapSheet([signing, option]);
  try {
    assert.match(mounted.host.textContent!, /Jayson Tatum/);
    await clickOption(mounted.host, "Jayson Tatum", "2028-29");
    const loadSaved = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Load saved scenario",
    )!;
    await click(loadSaved);
    const request = mounted.scenarioRequests.at(-1)!;
    assert.equal(request.season, "2026-27");
    assert.deepEqual(request.moves, [
      { kind: "signing", label: "Contract Test", amount: 5_000_000 },
      {
        kind: "option_decision",
        player: "Jayson Tatum",
        season: "2028-29",
        exercise: false,
      },
    ]);
    assert.match(
      mounted.host.textContent!,
      /option decision for 2028-29 cannot be combined with moves evaluated in 2026-27; evaluate one season at a time/,
    );
  } finally {
    await mounted.cleanup();
  }
});

test("same-season option-only scenarios derive the future option season", async () => {
  const mounted = await mountCapSheet();
  try {
    await clickOption(mounted.host, "Jaylen Brown", "2029-30");
    assert.equal(
      mounted.host.querySelector("#cap-signing-composer"),
      null,
      "the collapsed signing composer stays closed once another move authors the scenario",
    );
    assert.ok(
      [...mounted.host.querySelectorAll("button")].some((entry) => entry.textContent?.includes("Sign a free agent")),
      "the signing composer keeps a persistent invoke after collapsing",
    );
    await clickOption(mounted.host, "Sam Hauser", "2029-30");
    const request = mounted.scenarioRequests.at(-1)!;
    assert.equal(request.season, "2029-30");
    assert.equal(request.moves?.length, 2);
    const selected = mounted.selections.at(-1);
    assert.equal(selected?.kind, "cap_scenario");
    assert.equal(selected?.entities.season, "2029-30");
    assert.deepEqual(selected?.entities.moves, request.moves);
    assert.equal(selected?.entities.payroll_after, capScenarioFixture.pay_after);
    assert.ok(
      request.moves?.every(
        (move) => move.kind === "option_decision" && move.season === "2029-30",
      ),
    );
    assert.match(mounted.host.textContent!, /Evaluation season 2029-30/);
    assert.doesNotMatch(mounted.host.textContent!, /session-only|not saved yet/, "the save debounce stays out of the working surface");
    const instrument = mounted.host.querySelector('[role="group"][aria-label*="payroll compared with cap thresholds"]');
    assert.match(instrument?.getAttribute("aria-label") ?? "", /2029-30/, "the hero instrument atomically follows the evaluated scenario season");
    assert.match(instrument?.textContent ?? "", /\$210\.0M/, "the scenario payroll stays attached to the needle");
    const scenarioSection = mounted.host.querySelector("section[aria-labelledby='cap-scenario-title']");
    const statusSection = mounted.host.querySelector("section[aria-label='Cap status']");
    assert.match(scenarioSection?.textContent ?? "", /Would trigger/, "scenario restrictions live in the horizontal scenario workspace");
    assert.doesNotMatch(statusSection?.textContent ?? "", /Would trigger/, "the compact status ledger no longer stretches around restriction prose");
  } finally {
    await mounted.cleanup();
  }
});

test("share minting creates a persistent object and surfaces the copyable link", async () => {
  const mounted = await mountCapSheet();
  try {
    assert.equal(
      [...mounted.host.querySelectorAll("button")].some(
        (button) => button.textContent?.trim() === "Share scenario",
      ),
      false,
      "no share entry before moves exist",
    );
    await clickOption(mounted.host, "Jayson Tatum", "2028-29");
    const share = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Share scenario",
    );
    assert.ok(share, "share entry point renders once moves exist");
    await click(share);
    const mint = mounted.objectRequests.find(
      (request) =>
        request.method === "POST" && !request.url.includes("pin-share"),
    );
    assert.ok(mint, "the scenario object is minted");
    assert.equal(mint.body.kind, "cap_scenario");
    assert.equal(mint.body.payload.team, "BOS");
    assert.equal(mint.body.payload.moves.length, 1);
    assert.equal(mint.body.payload.moves[0].kind, "option_decision");
    assert.equal(mint.body.payload.moves[0].player, "Jayson Tatum");
    assert.ok(
      JSON.stringify(mint.headers).includes("x-dime-owner"),
      "owner header sent",
    );
    assert.ok(
      mounted.objectRequests.some((request) =>
        request.url.includes("pin-share"),
      ),
      "the share pins a capture on the object",
    );
    assert.match(
      mounted.host.textContent!,
      /Recipients see the capture you last shared/,
      "confirmation copy rendered",
    );
    const link = [
      ...mounted.host.querySelectorAll("input[readonly],textarea"),
    ].find((el) => (el as HTMLInputElement).value.includes("/s/testreadtoken"));
    assert.ok(link, "copyable link field present");
    const stored =
      mounted.host.ownerDocument?.defaultView?.localStorage ??
      globalThis.localStorage;
    assert.ok(
      Object.keys(stored).some(
        (key) => key.includes("obj-") || key.includes("dime_owner"),
      ),
      "owner token retained client-side",
    );
    const copyButton = [...mounted.host.querySelectorAll("button")].find(
      (button) => /copy/i.test(button.textContent ?? ""),
    );
    assert.ok(copyButton, "copy affordance present");
  } finally {
    await mounted.cleanup();
  }
});

test("changing teams clears the previous scenario's shared link", async () => {
  const mounted = await mountCapSheet();
  try {
    await clickOption(mounted.host, "Jayson Tatum", "2028-29");
    const share = [...mounted.host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Share scenario");
    assert.ok(share);
    await click(share);
    assert.match(mounted.host.textContent!, /Recipients see the capture you last shared/);
    await chooseCapTeam(mounted.host, "Atlanta Hawks");
    await flush();
    await clickOption(mounted.host, "Jayson Tatum", "2028-29");
    assert.doesNotMatch(mounted.host.textContent!, /Recipients see the capture you last shared/);
    assert.match(mounted.host.textContent!, /Share scenario/);
  } finally {
    await mounted.cleanup();
  }
});

test("share minting failure is honest and in-place", async () => {
  const mounted = await mountCapSheet();
  try {
    await clickOption(mounted.host, "Jayson Tatum", "2028-29");
    const share = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Share scenario",
    )!;
    forceObjectError.value = true;
    await click(share);
    assert.match(
      mounted.host.textContent!,
      /couldn'?t be shared|share failed|try again/i,
    );
    assert.equal(
      (mounted.host.textContent ?? "").includes("/s/testreadtoken"),
      false,
      "no phantom link on failure",
    );
  } finally {
    forceObjectError.value = false;
    await mounted.cleanup();
  }
});

test("post-mint edits surface Share updated instead of a dead end", async () => {
  const mounted = await mountCapSheet();
  try {
    await clickOption(mounted.host, "Jaylen Brown", "2029-30");
    const share = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Share scenario",
    )!;
    await click(share);
    const pinsAtFirstShare = mounted.objectRequests.filter((request) =>
      request.url.includes("pin-share"),
    ).length;
    assert.ok(pinsAtFirstShare >= 1, "first share pins a capture");
    const mintsAtFirstShare = mounted.objectRequests.filter(
      (request) =>
        request.method === "POST" && !request.url.includes("pin-share"),
    ).length;
    assert.equal(
      [...mounted.host.querySelectorAll("button")].some(
        (button) => button.textContent?.trim() === "Share scenario",
      ),
      false,
      "share hidden while capture matches",
    );
    await clickOption(mounted.host, "Sam Hauser", "2029-30");
    const again = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Update shared link",
    );
    assert.ok(again, "Update shared link appears once moves diverge");
    assert.match(mounted.host.textContent!, /edits since the last share/);
    await click(again);
    const mintsAfter = mounted.objectRequests.filter(
      (request) =>
        request.method === "POST" && !request.url.includes("pin-share"),
    ).length;
    assert.equal(
      mintsAfter,
      mintsAtFirstShare,
      "Share updated re-pins the same object instead of minting a fresh copy",
    );
    assert.ok(
      mounted.objectRequests.filter((request) =>
        request.url.includes("pin-share"),
      ).length > pinsAtFirstShare,
      "the re-pin captures the updated state",
    );
  } finally {
    await mounted.cleanup();
  }
});

test("payroll math explains labeled components, dead-money rows and room derivation", async () => {
  const mounted = await mountCapSheet();
  try {
    const trigger = [...mounted.host.querySelectorAll("button")].find(
      (button) =>
        button.getAttribute("aria-label") === "Payroll math for 2027-28, $210.7M",
    );
    assert.ok(trigger, "payroll popover trigger renders");
    await click(trigger);
    const popover = mounted.host.ownerDocument.querySelector('[role="dialog"]');
    assert.ok(popover, "payroll popover opens");
    const text = popover.textContent ?? "";
    assert.match(text, /Roster payroll/);
    assert.match(text, /\$197,737,323/);
    assert.match(text, /Dead money/);
    assert.match(text, /\$7,660,317/);
    assert.match(text, /Dead-money example/);
    assert.match(text, /Committed salary subtotal/);
    assert.match(text, /\$205,397,640/);
    assert.match(text, /Cap holds/);
    assert.match(text, /\$4,100,000/);
    assert.match(text, /Minimum-roster charges/);
    assert.match(text, /\$1,234,567/);
    assert.match(text, /Payroll estimate/);
    assert.match(text, /\$210,732,207/);
    const committedIndex = text.indexOf("Committed salary subtotal");
    const deadIndex = text.indexOf("Dead money");
    const capHoldsIndex = text.indexOf("Cap holds");
    const chargesIndex = text.indexOf("Minimum-roster charges");
    const payrollIndex = text.indexOf("Payroll estimate");
    assert.ok(
      deadIndex >= 0 && committedIndex > deadIndex,
      "committed subtotal follows roster payroll and dead money",
    );
    assert.ok(
      capHoldsIndex > committedIndex,
      "cap holds render after the committed subtotal",
    );
    assert.ok(
      chargesIndex > capHoldsIndex,
      "minimum-roster charges render after cap holds",
    );
    assert.ok(
      payrollIndex > chargesIndex,
      "payroll estimate follows the additive components",
    );
    assert.match(text, /Team-option salary/);
    assert.match(text, /\$2,726,487/);
    assert.match(text, /Outside this estimate/);
    assert.match(text, /Salary cap/);
    assert.match(text, /\$176,508,270/);
    assert.match(text, /Cap room estimate/);
    assert.ok(
      text.includes("−$34,223,937"),
      "cap room derives exactly from cap minus payroll",
    );
  } finally {
    await mounted.cleanup();
  }
});

test("waived players strike through in the waive season and all forward cells", async () => {
  const mounted = await mountCapSheet([
    { kind: "waive", player: "Jayson Tatum" },
  ]);
  try {
    await clickOption(mounted.host, "Jayson Tatum", "2028-29");
    const loadSaved = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Load saved scenario",
    );
    assert.ok(loadSaved, "Load saved button present");
    await click(loadSaved);
    const rows = [...mounted.host.querySelectorAll("tbody tr")];
    const row = rows.find((tr) =>
      (tr.textContent ?? "").includes("Jayson Tatum"),
    );
    assert.ok(row, "player row renders");
    const cells = [...row.querySelectorAll("td")].slice(1);
    assert.ok(cells.length > 1, "year cells render");
    const struck = cells.filter((cell) =>
      cell.className.includes("line-through"),
    );
    assert.equal(
      struck.length,
      cells.length,
      `every year cell strikes from the waive season forward, got ${struck.length} of ${cells.length}`,
    );
  } finally {
    await mounted.cleanup();
  }
});

test("roster rows without player_ids render distinctly — no key collapse for unsigned camp players", async () => {
  const errors: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(" "));
  };
  const mounted = await mountCapSheet();
  try {
    const names = [
      ...mounted.host.querySelectorAll("tbody tr th, tbody tr td:first-child"),
    ].map((cell) => cell.textContent ?? "");
    assert.ok(names.length > 0, "roster renders");
    const dupeKeyWarnings = errors.filter((line) => line.includes("same key"));
    assert.deepEqual(
      dupeKeyWarnings,
      [],
      "no duplicate-key warnings even with null player_ids in the roster",
    );
  } finally {
    console.error = originalError;
    await mounted.cleanup();
  }
});

test("a failed option save blocks quit and offers an explicit retry", async () => {
  const mounted = await mountCapSheet();
  try {
    const { default: DimeToaster } =
      await import("./components/dime/DimeToaster");
    const toasterHost = mounted.host.ownerDocument.createElement("div");
    mounted.host.ownerDocument.body.appendChild(toasterHost);
    const toasterRoot = createRoot(toasterHost);
    await act(async () => toasterRoot.render(<DimeToaster />));
    forceObjectError.value = true;
    await clickOption(mounted.host, "Jayson Tatum", "2028-29");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    const toastText = mounted.host.ownerDocument.body.textContent ?? "";
    assert.match(
      toastText,
      /aren't saving/i,
      "the sync failure surfaces as a toast",
    );
    assert.match(
      toastText,
      /Retry save or edit the scenario/i,
      "the toast states the honest recovery behavior",
    );
    function closeRequests() {
      const saves: Promise<boolean>[] = [];
      window.dispatchEvent(new window.CustomEvent("dime:prepare-close", {
        detail: { waitUntil: (save: Promise<boolean>) => saves.push(save) },
      }));
      return Promise.all(saves);
    }
    assert.deepEqual(await closeRequests(), [false]);
    forceObjectError.value = false;
    const retry = [...mounted.host.querySelectorAll("button")].find(b => b.textContent === "Retry save")!;
    await act(async () => retry.click());
    assert.deepEqual(await closeRequests(), []);
    assert.doesNotMatch(mounted.host.textContent!, /save failed/i);
    await act(async () => toasterRoot.unmount());
  } finally {
    forceObjectError.value = false;
    await mounted.cleanup();
  }
});

test("per-season non-standard cells disclose their exclusion without dimming", async () => {
  const mounted = await mountCapSheet();
  try {
    const rows = [...mounted.host.querySelectorAll("tbody tr")];
    const row = rows.find((tr) =>
      (tr.textContent ?? "").includes("Two-way Example"),
    );
    assert.ok(row, "two-way fixture row renders");
    const cells = [...row.querySelectorAll("td")].slice(1);
    const quieted = cells.filter((cell) =>
      (cell.getAttribute("title") ?? "").includes(
        "does not count as a standard roster contract",
      ),
    );
    assert.ok(
      quieted.length >= 1,
      "at least one non-standard season cell carries the disclosure title",
    );
    assert.ok(
      quieted.every((cell) => (cell.textContent ?? "").includes("excluded")),
      "non-standard cells name their exclusion in words",
    );
    assert.ok(
      quieted.every((cell) => !cell.className.includes("decoration-dashed") && !cell.querySelector(".decoration-dashed")),
      "excluded cells never borrow the guarantee channel",
    );
    const counting = cells.filter(
      (cell) => !(cell.getAttribute("title") ?? "").includes("does not count"),
    );
    assert.ok(
      counting.length >= 1,
      "counting seasons render without the disclosure",
    );
  } finally {
    await mounted.cleanup();
  }
});

test("unknown dead-money obligations read as disclosed unknowns, never as absent", async () => {
  const mounted = await mountCapSheet();
  try {
    const payrollTrigger = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label")?.startsWith("Payroll math"),
    );
    assert.ok(payrollTrigger, "payroll popover trigger renders");
    const partialCells = [...mounted.host.querySelectorAll("td")].filter(
      (cell) =>
        (cell.getAttribute("title") ?? "").includes("partial known sum"),
    );
    assert.ok(
      partialCells.length >= 1,
      "first-season totals admit their partial inputs",
    );
    assert.match(
      mounted.host.textContent ?? "",
      /Payroll floor\s+2026-27/,
      "the orientation basis and season stay attached to the hero payroll figure",
    );
    assert.doesNotMatch(
      mounted.host.textContent ?? "",
      /· floor|salary inputs incomplete/,
      "the totals rows and subtitle do not restate the floor caveat",
    );
    const methodologyTrigger = [...mounted.host.querySelectorAll("button")].find(
      (button) =>
        button.getAttribute("aria-label") ===
        "Cap sheet methodology and provenance",
    );
    assert.ok(methodologyTrigger, "methodology trigger renders");
    await click(methodologyTrigger);
    assert.match(
      mounted.host.ownerDocument.body.textContent ?? "",
      /Screening estimate from the salary ledger/,
      "the methodology disclosure owns the screening-estimate caveat",
    );
    assert.match(
      mounted.host.textContent ?? "",
      /under|over/,
      "apron status keeps its estimate qualifier",
    );
    await click(payrollTrigger);
    const popoverText = mounted.host.ownerDocument.body.textContent ?? "";
    assert.ok(
      popoverText.includes("amount unknown"),
      "unknown obligation reads as amount unknown, not a dash",
    );
    assert.match(
      popoverText,
      /Totals are a floor/,
      "popover footnote discloses the floor",
    );
    assert.match(popoverText, /1 obligation of unknown amount/, "singular unknown dead money count agrees with its noun");
    assert.doesNotMatch(popoverText, /1 obligations/);
    assert.ok(
      popoverText.includes("partial"),
      "known component sums are labeled partial rather than exact",
    );
    assert.ok(
      popoverText.includes("not declared"),
      "undeclared zero-valued components are not zero-filled as exact",
    );
    assert.equal(
      popoverText.includes("- not declared"),
      false,
      "undeclared components do not borrow a floating dash as a value",
    );
    assert.ok(
      !popoverText.includes("waived_standard_contract"),
      "machine basis strings never render",
    );
  } finally {
    await mounted.cleanup();
  }
});

test("cap grid labels millions and exposes its horizontal scroll region to keyboards", async () => {
  const mounted = await mountCapSheet();
  try {
    assert.match(
      mounted.host.textContent ?? "",
      /\$\d+\.\dM/,
      "money cells carry the millions unit instead of a bare dollar amount",
    );
    const region = mounted.host.querySelector('[role="region"][aria-label="Cap sheet season grid"]');
    assert.ok(region, "the overflowing cap grid is a named region");
    assert.equal((region as HTMLElement).tabIndex, 0, "the region is keyboard-focusable for horizontal scrolling");
    assert.equal(region?.getAttribute("aria-describedby"), "cap-grid-scroll-hint");
    assert.ok(mounted.host.querySelector("#cap-grid-scroll-hint"), "the mobile horizontal-scroll cue is present");
    assert.match(
      mounted.host.textContent ?? "",
      new RegExp(`${capSheetFixture.players.length} players`),
      "the roster inventory stays visible when the grid scrolls",
    );
  } finally {
    await mounted.cleanup();
  }
});

test("trailing seasons with no contracts or holds are clipped from the horizon", async () => {
  const mounted = await mountCapSheet();
  try {
    const headerText = [...mounted.host.querySelectorAll("th")].map((th) => th.textContent ?? "").join(" ");
    assert.match(headerText, /2030-31/, "the last contracted season renders");
    assert.doesNotMatch(headerText, /2031-32/, "the empty trailing season column is clipped");
    assert.doesNotMatch(mounted.host.textContent ?? "", /2031-32/, "no void column or zero totals render for the empty horizon");
  } finally {
    await mounted.cleanup();
  }
});

test("trailing seasons carrying only automatic roster charges are clipped", async () => {
  const sheet = structuredClone(capSheetFixture);
  for (const player of sheet.players) {
    const year = player.years.find((entry) => entry.season === "2030-31");
    if (year) year.salary = null;
  }
  sheet.totals["2030-31"] = {
    ...sheet.totals["2030-31"],
    committed: 0,
    roster_payroll: 0,
    pending_option: 0,
    dead_money: 0,
    dead_money_detail: [],
    cap_holds: 0,
    incomplete_roster_charges: 1234567,
    payroll: 1234567,
  };
  const mounted = await mountCapSheet(undefined, { sheet });
  try {
    const headerText = [...mounted.host.querySelectorAll("th")].map((th) => th.textContent ?? "").join(" ");
    assert.match(headerText, /2029-30/, "the last season with contract data renders");
    assert.doesNotMatch(headerText, /2030-31/, "the roster-charge-only column is clipped");
  } finally {
    await mounted.cleanup();
  }
});

test("cap orientation integrates an uncertainty-aware threshold instrument and legible contract states", async () => {
  const sheet = structuredClone(capSheetFixture);
  const undeclaredYear = sheet.players[0]?.years[1];
  if (undeclaredYear) undeclaredYear.guaranteed = null;
  const mounted = await mountCapSheet(undefined, { sheet });
  try {
    const group = mounted.host.querySelector('[role="group"][aria-label*="payroll compared with cap thresholds"]');
    assert.ok(group, "payroll and thresholds share one instrument");
    const instrument = group;
    const text = instrument.textContent ?? "";
    assert.equal(text.includes("Committed salary"), false, "an identical committed figure is suppressed");
    assert.equal((text.match(/\$198\.0M/g) ?? []).length, 2, "the hero payroll figure and its scale needle carry the same value");
    assert.ok(instrument.querySelector("dl") === null && instrument.querySelector("dt") === null, "the segmented stat-card strip is gone");
    const scale = [...instrument.querySelectorAll("span")].find(
      (span) => span.className.includes("relative") && span.className.includes("h-8"),
    );
    assert.ok(scale, "the threshold meter renders as a filled scale");
    const bands = [...scale.querySelectorAll("span")].filter(
      (span) => span.getAttribute("style")?.includes("color-mix") && span.className.includes("inset-y-0"),
    );
    assert.equal(bands.length, 4, "tonal zone bands fill the regions between and beyond the threshold ticks");
    assert.equal(
      bands.filter((span) => span.getAttribute("style")?.includes("var(--ink)")).length,
      1,
      "the pre-tax zone stays neutral",
    );
    assert.equal(
      bands.filter((span) => span.getAttribute("style")?.includes("var(--orange)")).length,
      2,
      "tax and first-apron zones carry escalating warning hues",
    );
    assert.equal(
      bands.filter((span) => span.getAttribute("style")?.includes("var(--red)")).length,
      1,
      "the second-apron zone carries the breach hue",
    );
    const payrollCallouts = [...instrument.querySelectorAll(".text-title")].map((node) => node.textContent ?? "");
    assert.deepEqual(payrollCallouts, ["$198.0M", "Over the tax"], "the payroll figure and exact verdict pair at display scale");
    assert.match(text, /Payroll floor\s+2026-27/, "the supporting measure binds the floor qualifier to the season");
    assert.doesNotMatch(text, /salary inputs incomplete/, "the orientation subtitle does not restate the input caveat");
    assert.match(text, /The payroll shown is below the line\. Apron team salary exceeds it\./, "the reconciliation note names the exact-salary basis without restating the measured gap");
    assert.match(text, /\$2\.4M below/, "the payroll-to-tax gap reports the distance below the line");
    assert.doesNotMatch(text, /\$2\.4M room/, "a payroll floor does not imply available room when the reported salary exceeds the threshold");
    assert.equal((text.match(/\$2\.4M/g) ?? []).length, 1, "the measured gap renders once");
    assert.doesNotMatch(text, /\$11\.0M room|\$23\.7M room/, "non-binding apron margins no longer compete with the binding gap");
    const needle = [...instrument.querySelectorAll("span")].filter(
      (span) => span.className.includes("inset-y-0") && span.className.includes("w-[7px]"),
    );
    assert.equal(needle.length, 1, "payroll carries one filled measure through the scale");
    assert.equal((needle[0] as HTMLElement).style.backgroundColor, "var(--accent)", "the payroll measure owns the accent");
    assert.equal((text.match(/Payroll floor/g) ?? []).length, 1, "the payroll basis appears once in the instrument");
    const tickMarks = [...scale.querySelectorAll("span")].filter(
      (span) => span.getAttribute("style")?.includes("background") && span.className.includes("h-[10px]") && span.className.includes("w-px"),
    );
    assert.equal(tickMarks.length, 4, "each threshold carries a positioned hairline");
    assert.equal(
      tickMarks.filter((span) => (span as HTMLElement).style.backgroundColor === "var(--red)").length,
      1,
      "only the breached tax threshold carries the breach hue",
    );
    assert.match(text, /Luxury tax \$200\.4M/, "threshold labels carry their explicit values at their positions");
    assert.match(text, /First apron \$209\.0M/, "the first apron label carries its value");
    const labelOrder = ["Salary cap", "Luxury tax", "First apron", "Second apron"].map((name) => text.indexOf(`${name} $`));
    assert.ok(labelOrder.every((index) => index >= 0), "every threshold label renders");
    assert.ok(
      labelOrder.every((index, i) => i === 0 || index > labelOrder[i - 1]),
      "threshold labels read in ascending scale order",
    );
    const thresholdLabels = ["Salary cap", "Luxury tax", "First apron", "Second apron"];
    const labelCells = [...mounted.host.querySelectorAll("td")].filter((cell) =>
      thresholdLabels.includes((cell.textContent ?? "").trim()),
    );
    assert.equal(labelCells.length, 4, "each league threshold carries its own labeled footer row");
    const capRow = labelCells.find((cell) => (cell.textContent ?? "").trim() === "Salary cap")?.closest("tr");
    assert.match(capRow?.textContent ?? "", /\$165\.0M/, "threshold rows render unit-bearing money values");
    const apronRow = labelCells.find((cell) => (cell.textContent ?? "").trim() === "Second apron")?.closest("tr");
    assert.ok((apronRow?.querySelectorAll("td").length ?? 0) > 2, "threshold rows span one value per season");
    const tatumRow = [...mounted.host.querySelectorAll("tr")].find((row) =>
      row.textContent?.includes("Jayson Tatum"),
    )!;
    const quietCell = tatumRow.querySelectorAll("td")[1];
    assert.equal(quietCell?.textContent?.trim(), "$54.1M", "unannotated money keeps its exact value while reserving the annotation line");
    assert.equal(
      [...(quietCell?.querySelectorAll("span") ?? [])].filter((span) => span.className.includes("h-3")).length,
      1,
      "unannotated money reserves the same status line as option cells",
    );
    const optionCell = tatumRow.querySelectorAll("td")[3];
    assert.match(optionCell?.textContent ?? "", /player option/, "option state is legible in words at the cell");
    assert.doesNotMatch(optionCell?.textContent ?? "", /PO/, "the microscopic option code is gone");
    const brownRow = [...mounted.host.querySelectorAll("tr")].find((row) =>
      row.textContent?.includes("Jaylen Brown"),
    )!;
    const brownOptionCell = brownRow.querySelectorAll("td")[4];
    assert.match(brownOptionCell?.textContent ?? "", /player option/, "the option state remains visible beside the amount");
    const brownButton = brownOptionCell?.querySelector("button");
    assert.ok(brownButton, "interactive option cells remain buttons");
    assert.match(brownButton?.className ?? "", /\[font:inherit\]/, "interactive money inherits the static cell font");
    assert.match(brownButton?.className ?? "", /text-inherit/, "interactive money inherits the static cell color");
    const marker = [...(brownOptionCell?.querySelectorAll("span") ?? [])].find(
      (span) => span.textContent === "†" && span.getAttribute("aria-hidden") === "true",
    );
    assert.ok(marker, "the guarantee caveat carries an explicit dagger");
    assert.ok(
      [...(brownOptionCell?.querySelectorAll("span") ?? [])].some(
        (span) => span.className.includes("sr-only") && span.textContent === "not fully guaranteed",
      ),
      "the exact guarantee state remains available to assistive technology",
    );
    assert.equal(
      [...(brownOptionCell?.querySelectorAll("span") ?? [])].filter((span) => span.className.includes("h-3")).length,
      1,
      "cell annotations occupy one compact line",
    );
    const gridSection = mounted.host.querySelector("section[aria-labelledby='cap-grid-title']");
    const caveatedCell = tatumRow.querySelectorAll("td")[4] as HTMLElement | undefined;
    assert.ok(
      [...(caveatedCell?.querySelectorAll("span") ?? [])].some(
        (span) => span.textContent === "†" && span.getAttribute("aria-hidden") === "true",
      ),
      "not-fully-guaranteed salary carries the dagger in place",
    );
    assert.match(caveatedCell?.getAttribute("title") ?? "", /not fully guaranteed/, "caveated salary remains interrogable");
    assert.ok(
      [...(gridSection?.querySelectorAll("span") ?? [])].some(
        (span) => !span.className.includes("sr-only") && span.textContent?.trim() === "not fully guaranteed",
      ),
      "the dagger is decoded beside the grid header",
    );
    const undeclaredCell = tatumRow.querySelectorAll("td")[2];
    assert.ok(
      [...(undeclaredCell?.querySelectorAll("span") ?? [])].some(
        (span) => span.textContent === "‡" && span.getAttribute("aria-hidden") === "true",
      ),
      "undeclared guarantee carries the distinct double dagger",
    );
    assert.ok(
      [...(undeclaredCell?.querySelectorAll("span") ?? [])].some(
        (span) => span.className.includes("sr-only") && span.textContent === "guarantee unknown",
      ),
      "the undeclared guarantee state remains available to assistive technology",
    );
    assert.ok(
      [...(gridSection?.querySelectorAll("span") ?? [])].some(
        (span) => !span.className.includes("sr-only") && span.textContent?.trim() === "guarantee unknown",
      ),
      "the double dagger is decoded beside the grid header",
    );
    const twoWayRow = [...mounted.host.querySelectorAll("tr")].find((row) =>
      row.textContent?.includes("Two-way Example"),
    )!;
    assert.match(twoWayRow.querySelectorAll("td")[1]?.textContent ?? "", /excluded/, "excluded salary names its payroll treatment in words");
    assert.doesNotMatch(gridSection?.textContent ?? "", /Select an option cell/, "no imperative instruction copy sits under the grid");
    const outOfContractCell = [...mounted.host.querySelectorAll("td")].find(
      (cell) => cell.querySelector("span.sr-only")?.textContent === "not under contract",
    );
    assert.ok(outOfContractCell, "seasons beyond a contract end carry an explicit not-under-contract treatment instead of a blank hole");
    const contractEndGlyph = [...outOfContractCell.querySelectorAll("span")].find(
      (span) => span.getAttribute("aria-hidden") === "true" && span.textContent?.trim() === "–",
    );
    assert.ok(contractEndGlyph, "the contract-end cell carries a quiet en dash glyph");
    assert.equal(
      [...(gridSection?.querySelectorAll("li") ?? [])].some((item) => /PO player option|TO team option|EX excluded/.test(item.textContent ?? "")),
      false,
      "the remote glyph key is gone with the glyph codes",
    );
    const legendTrigger = [...mounted.host.querySelectorAll("button")].find(
      (button) =>
        button.getAttribute("aria-label") ===
        "Cap sheet methodology and provenance",
    );
    assert.ok(legendTrigger, "methodology trigger renders");
    await click(legendTrigger);
    const legendText = mounted.host.ownerDocument.body.textContent ?? "";
    assert.match(legendText, /Payroll combines declared roster salaries/, "the methodology popover carries the payroll methodology");
    assert.match(legendText, /Amber marks a payroll estimate within \$10M/, "threshold color semantics remain inspectable");
  } finally {
    await mounted.cleanup();
  }
});

test("cap orientation itemizes the additions when payroll diverges from committed salary", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const season = "2027-28";
  const base = capSheetFixture.totals[season];
  const totals = {
    committed: base.committed,
    rosterPayroll: base.roster_payroll,
    pending: 0,
    payroll: base.payroll,
    base,
  };
  const { CapOrientation } = await import("./components/dime/views/cap-panels");
  const root = createRoot(dom.window.document.getElementById("root")!);
  try {
    await act(async () => root.render(
      <CapOrientation
        sheet={{ ...capSheetFixture, season }}
        totals={totals}
        lines={capSheetFixture.lines[season]}
        state={capSheetFixture.state}
        showStatus={false}
        includePending={false}
      />,
    ));
    await flush();
    const text = dom.window.document.body.textContent ?? "";
    assert.match(text, /Committed salary \$205\.4M/);
    assert.match(text, /including \$7\.7M dead money/);
    assert.match(text, /\+\$4\.1M cap holds/);
    assert.match(text, /\+\$1\.2M roster charges/);
    assert.equal(text.includes("team options"), false);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("cap orientation keeps payroll visible when threshold lines are unavailable", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const season = "2026-27";
  const base = capSheetFixture.totals[season];
  const totals = {
    committed: base.committed,
    rosterPayroll: base.roster_payroll,
    pending: 0,
    payroll: base.payroll,
    base,
  };
  const { CapOrientation } = await import("./components/dime/views/cap-panels");
  const root = createRoot(dom.window.document.getElementById("root")!);
  try {
    await act(async () => root.render(
      <CapOrientation
        sheet={{ ...capSheetFixture, season }}
        totals={totals}
        lines={undefined}
        state={null}
        showStatus
        includePending={false}
      />,
    ));
    await flush();
    const text = dom.window.document.body.textContent ?? "";
    assert.match(text, /\$198\.0M/, "the payroll figure survives missing threshold data");
    assert.match(text, /Payroll floor\s+2026-27/);
    assert.doesNotMatch(text, /salary inputs incomplete/);
    assert.match(text, /Cap thresholds and apron state unavailable\./, "the missing scale and state share one honest absence");
    assert.equal((text.match(/unavailable\./g) ?? []).length, 1, "the two missing inputs never stack duplicate absence panels");
    assert.equal(
      dom.window.document.querySelector(".border-b-2.border-line-strong"),
      null,
      "no empty threshold track imitates data",
    );
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("cap orientation promotes the strictest breached constraint", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const season = "2027-28";
  const base = capSheetFixture.totals[season];
  const totals = {
    committed: base.committed,
    rosterPayroll: base.roster_payroll,
    pending: 0,
    payroll: base.payroll,
    base,
  };
  const lines = {
    ...capSheetFixture.lines[season],
    tax: 180_000_000,
    apron1: 190_000_000,
    apron2: 200_000_000,
  };
  const { CapOrientation } = await import("./components/dime/views/cap-panels");
  const root = createRoot(dom.window.document.getElementById("root")!);
  try {
    await act(async () => root.render(
      <CapOrientation
        sheet={{ ...capSheetFixture, season }}
        totals={totals}
        lines={lines}
        state={{ over_tax: false, over_apron1: false, over_apron2: true }}
        showStatus={false}
        includePending={false}
      />,
    ));
    await flush();
    const text = dom.window.document.body.textContent ?? "";
    assert.deepEqual([...dom.window.document.querySelectorAll(".text-title")].map((node) => node.textContent ?? ""), ["$210.7M", "Over the second apron"], "the payroll figure and strictest breach pair at display scale");
    assert.match(text, /\$10\.7M over/, "the strictest breached interval renders at the scale");
    assert.doesNotMatch(text, /Estimated \$10\.7M over/, "the interval inherits the estimate framing instead of repeating it");
    const apronName = [...dom.window.document.querySelectorAll('[role="group"][aria-label*="payroll compared with cap thresholds"] span')].find(
      (span) => span.textContent === "Second apron",
    );
    assert.ok(apronName, "the second apron label renders on the scale");
    const apronLabel = apronName.closest("span[class*='absolute']");
    assert.match(apronLabel?.textContent ?? "", /Second apron \$200\.0M/, "the label carries name and value beneath its tick");
    assert.doesNotMatch(apronLabel?.textContent ?? "", /\$10\.7M over/, "the binding margin lives at the measured interval, not duplicated at its tick");
    const breachedTicks = [...dom.window.document.querySelectorAll<HTMLElement>('[role="group"][aria-label*="payroll compared with cap thresholds"] span')].filter(
      (span) => span.className.includes("h-[10px]") && span.style.backgroundColor === "var(--red)",
    );
    assert.ok(breachedTicks.length > 0, "breached threshold ticks carry the shared breach hue");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("cap orientation pairs payroll with the exact verdict and measures estimated room once", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const season = "2026-27";
  const base = capSheetFixture.totals[season];
  const totals = {
    committed: base.committed,
    rosterPayroll: base.roster_payroll,
    pending: 0,
    payroll: base.payroll,
    base,
  };
  const { CapOrientation } = await import("./components/dime/views/cap-panels");
  const root = createRoot(dom.window.document.getElementById("root")!);
  try {
    await act(async () => root.render(
      <CapOrientation
        sheet={{ ...capSheetFixture, season }}
        totals={totals}
        lines={capSheetFixture.lines[season]}
        state={{ over_tax: false, over_apron1: false, over_apron2: false }}
        showStatus
        includePending={false}
      />,
    ));
    await flush();
    const text = dom.window.document.body.textContent ?? "";
    const hero = [...dom.window.document.querySelectorAll(".text-title")].map((node) => node.textContent ?? "");
    assert.deepEqual(hero, ["$198.0M", "Under tax"], "the payroll figure and exact verdict pair at display scale");
    assert.equal((text.match(/\$2\.4M/g) ?? []).length, 1, "the binding margin renders once at the measured interval");
    assert.match(text, /\$2\.4M room/, "the measured room renders at the interval");
    assert.doesNotMatch(text, /Estimated \$2\.4M room/, "the measured room inherits the estimate framing instead of repeating it");
    assert.doesNotMatch(text, /\$11\.0M room|\$23\.7M room/, "non-binding apron margins stay out of the scale");
    assert.match(text, /Payroll floor\s+2026-27/, "the floor qualifier and season bind to the supporting measure");
    assert.doesNotMatch(text, /salary inputs incomplete/, "the supporting measure does not restate the input caveat");
    assert.equal((text.match(/Payroll floor/g) ?? []).length, 1, "the payroll basis appears once in the instrument");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("seed seasons are preserved for non-option moves in evaluation and persistence", async () => {
  const mounted = await mountCapSheet(undefined, {
    seed: {
      team: "BOS",
      season: "2029-30",
      moves: [{ kind: "signing", label: "Future Signing", amount: 5_000_000 }],
    },
  });
  try {
    await flush();
    const request = mounted.scenarioRequests.at(-1)!;
    assert.equal(request.season, "2029-30", "the seed season reaches scenario evaluation");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    });
    const mint = mounted.objectRequests.find(
      (entry) => entry.method === "POST" && !entry.url.includes("pin-share"),
    );
    assert.ok(mint, "the seeded scenario syncs a working draft");
    assert.equal(mint.body.payload.season, "2029-30", "the draft object keeps the seed season");
  } finally {
    await mounted.cleanup();
  }
});

test("seeded scenarios are not overwritten by a restored working draft", async () => {
  const mounted = await mountCapSheet(undefined, {
    seed: {
      team: "BOS",
      season: "2029-30",
      moves: [{ kind: "signing", label: "Future Signing", amount: 5_000_000 }],
    },
    restoredDraft: {
      season: "2028-29",
      moves: [{ kind: "option_decision", player: "Jayson Tatum", season: "2028-29", exercise: false }],
    },
  });
  try {
    await flush();
    const request = mounted.scenarioRequests.at(-1)!;
    assert.equal(request.season, "2029-30", "the seed season remains authoritative");
    assert.equal(
      (mounted.host.textContent ?? "").includes("decline Jayson Tatum"),
      false,
      "the saved draft does not replace the seed moves",
    );
  } finally {
    await mounted.cleanup();
  }
});

test("clearing a restored future draft archives only that draft object", async () => {
  const currentMove = { kind: "signing", label: "Current Signing", amount: 4_000_000 } satisfies ScenarioMove;
  const futureMove = { kind: "option_decision", player: "Jayson Tatum", season: "2028-29", exercise: false } satisfies ScenarioMove;
  const mounted = await mountCapSheet(undefined, {
    storedDrafts: [
      { objectId: "obj-current", season: "2026-27", moves: [currentMove], getDelayMs: 1_200 },
      { objectId: "obj-future", season: "2028-29", moves: [futureMove], latest: true },
    ],
  });
  try {
    await flush();
    assert.match(mounted.host.textContent ?? "", /decline Jayson Tatum/, "the latest future-season draft restores first");
    await clickOption(mounted.host, "Jayson Tatum", "2028-29");
    for (const delay of [900, 100, 900, 1_000]) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, delay));
      });
    }
    const archives = mounted.objectRequests.filter(
      (request) => request.method === "PATCH" && (request.body as { archived?: boolean }).archived === true,
    );
    assert.equal(archives.length, 1, "exactly one object is archived");
    assert.ok(
      archives[0].url.includes("/api/objects/obj-future"),
      "the future-season object the user cleared is archived",
    );
    assert.ok(
      !archives.some((request) => request.url.includes("/api/objects/obj-current")),
      "the unrelated current-season object is not archived",
    );
  } finally {
    await mounted.cleanup();
  }
});

test("switching away and back restores the working scenario without rewriting or archiving it", async () => {
  const mounted = await mountCapSheet(undefined, {
    restoredDraft: {
      season: "2026-27",
      moves: [{ kind: "signing", label: "Guard offer", amount: 5_000_000 }],
    },
  });
  try {
    assert.match(mounted.host.textContent ?? "", /Guard offer/);
    await chooseCapTeam(mounted.host, "Atlanta Hawks");
    assert.doesNotMatch(mounted.host.textContent ?? "", /Guard offer/);
    await chooseCapTeam(mounted.host, "Boston Celtics");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 900)); });
    assert.deepEqual(mounted.objectRequests, [], "viewing or switching teams never writes to the working draft");
    assert.match(mounted.host.textContent ?? "", /Guard offer/);
  } finally {
    await mounted.cleanup();
  }
});

test("a failed restore offers recovery and protects the saved object from a new edit", async () => {
  const mounted = await mountCapSheet(undefined, {
    draftUnavailable: true,
    restoredDraft: {
      season: "2028-29",
      moves: [{ kind: "signing", label: "Existing offer", amount: 4_000_000 }],
    },
  });
  try {
    assert.match(mounted.host.querySelector('[role="alert"]')?.textContent ?? "", /Try again/);
    await clickOption(mounted.host, "Jayson Tatum", "2028-29");
    await flush();
    assert.ok(mounted.objectRequests.some(request => request.method === "POST" && request.body.kind === "cap_scenario"));
    assert.ok(mounted.objectRequests.every(request => !request.url.endsWith("obj-restored")));
  } finally {
    await mounted.cleanup();
  }
});

test("a team switch after an initial seed can restore that team's working draft", async () => {
  const restoredMove = { kind: "option_decision", player: "Jayson Tatum", season: "2028-29", exercise: false } satisfies ScenarioMove;
  const mounted = await mountCapSheet(undefined, {
    seed: {
      team: "BOS",
      season: "2029-30",
      moves: [{ kind: "signing", label: "Future Signing", amount: 5_000_000 }],
    },
    storedDrafts: [
      { objectId: "obj-atl", team: "ATL", season: "2028-29", moves: [restoredMove], latest: true },
    ],
  });
  try {
    await flush();
    assert.equal(
      (mounted.host.textContent ?? "").includes("decline Jayson Tatum"),
      false,
      "the initial seed remains authoritative on its own team",
    );
    await chooseCapTeam(mounted.host, "Atlanta Hawks");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    assert.match(
      mounted.host.textContent ?? "",
      /decline Jayson Tatum/,
      "switching teams releases the initial-seed bypass and restores the newly selected team's draft",
    );
  } finally {
    await mounted.cleanup();
  }
});

test("imported exercised options are named as exercises, not declines", async () => {
  const mounted = await mountCapSheet(undefined, {
    seed: {
      team: "BOS",
      season: "2028-29",
      moves: [{ kind: "option_decision", player: "Jayson Tatum", season: "2028-29", exercise: true }],
    },
  });
  try {
    await flush();
    const player = capSheetFixture.players.find((entry) => entry.player === "Jayson Tatum")!;
    const yearIndex = player.years.findIndex((year) => year.season === "2028-29");
    const row = [...mounted.host.querySelectorAll("tr")].find((entry) => entry.textContent?.includes("Jayson Tatum"))!;
    const cell = row.querySelectorAll("td")[yearIndex + 1];
    const toggle = cell.querySelector("button")!;
    assert.match(toggle.getAttribute("aria-label") ?? "", /clear the exercise from the scenario/);
    assert.match(toggle.getAttribute("title") ?? "", /clear the exercise from the scenario/);
    assert.ok(!/decline/.test(toggle.getAttribute("aria-label") ?? ""), "an exercise is never called a decline");
  } finally {
    await mounted.cleanup();
  }
});

test("a trade opens a separate scenario and explains its evaluation without overwriting existing work", async () => {
  const mounted = await mountCapSheet(undefined, {
    restoredDraft: {
      season: "2026-27",
      moves: [{ kind: "signing", label: "Existing offer", amount: 4_000_000 }],
    },
    handoff: {
      team: "BOS", season: "2026-27", source: "BOS and NYK",
      moves: [{ kind: "trade_in", player: "Example forward", amount: 5_000_000, group: "trade" }],
      groups: { trade: { partner: "NYK", verdict: false } },
    },
    result: {
      pay_before: 200_000_000, pay_after: 205_000_000, includes_illegal_moves: true,
      roster_issues: ["Too many players"], issues: ["Too many players", "Salary matching failed"],
    },
  });
  try {
    await flush();
    assert.ok(mounted.objectRequests.some(request => request.method === "POST" && request.body.kind === "cap_scenario"));
    assert.ok(mounted.objectRequests.every(request => !request.url.endsWith("obj-restored")));
    const text = mounted.host.textContent!;
    assert.match(text, /Starting payroll.+\$200\.0M/);
    assert.match(text, /Payroll after.+\$205\.0M/);
    assert.match(text, /includes illegal moves/i);
    assert.match(text, /Salary matching failed/);
    assert.equal(text.match(/Too many players/g)?.length, 1);
    assert.deepEqual(mounted.selections.at(-1)?.entities.issues, [
      "Trade with NYK was illegal when imported.", "Too many players", "Salary matching failed",
    ]);
    assert.match(text, /Salary table before signings, waivers and trades/);
  } finally {
    await mounted.cleanup();
  }
});

test("a board round trip keeps imported trade evidence and a full board never reports success", async () => {
  const mounted = await mountCapSheet(undefined, {
    handoff: {
      team: "BOS", season: "2026-27", source: "BOS and NYK",
      moves: [{ kind: "trade_out", player: "Guard", group: "trade" }],
      groups: { trade: { partner: "NYK", verdict: null } },
    },
  });
  try {
    const { listBoards, newBoard, pinArtifact, saveBoard } = await import("./lib/boards");
    const target = saveBoard({ ...newBoard(), title: "Offer scenarios" });
    const unrelated = saveBoard({ ...newBoard(), title: "Other plan" });
    const button = (name: string) => [...mounted.host.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
    const menu = () => mounted.host.ownerDocument.querySelector('[aria-label="Pin artifact to a board"]')!;
    const selectTarget = async () => {
      await click(button("Save to board"));
      await click([...menu().querySelectorAll("button")].find(b => b.textContent?.includes(target.title))!);
    };
    await selectTarget();
    assert.ok(menu().querySelector("a")?.href.includes(target.id));
    assert.equal(listBoards().find(board => board.id === unrelated.id)?.pins, undefined);
    await click(button("Save to board"));
    await click(button("Load saved scenario"));
    assert.ok((mounted.selections.at(-1)?.entities.issues as string[]).includes("Trade with NYK could not be verified when imported."));
    let board = listBoards().find(board => board.id === target.id)!;
    const pin = board.pins![0];
    for (let i = 1; i < 60; i++) board = pinArtifact(board, pin.artifact);
    saveBoard(board);
    await selectTarget();
    assert.match(menu().textContent!, /is full\. Remove a pin/);
    assert.equal(menu().querySelector("a"), null);
  } finally {
    await mounted.cleanup();
  }
});

test("handoff seasons are preserved for non-option moves", async () => {
  const mounted = await mountCapSheet(undefined, {
    handoff: {
      team: "BOS",
      season: "2029-30",
      source: "forked share",
      moves: [{ kind: "signing", label: "Future Signing", amount: 5_000_000 }],
    },
  });
  try {
    await flush();
    const request = mounted.scenarioRequests.at(-1)!;
    assert.equal(request.season, "2029-30", "the handoff season reaches scenario evaluation");
    assert.match(mounted.host.textContent ?? "", /Evaluation season 2029-30/);
  } finally {
    await mounted.cleanup();
  }
});

test("a failed team switch leaves the stale sheet inert instead of editable", async () => {
  const mounted = await mountCapSheet(undefined, { failTeams: ["ATL"] });
  try {
    assert.equal(mounted.host.querySelector("[inert]"), null, "the loaded sheet is editable before the failed switch");
    await chooseCapTeam(mounted.host, "Atlanta Hawks");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    assert.match(mounted.host.textContent ?? "", /last completed cap sheet is shown read-only/);
    assert.ok(mounted.host.querySelector("[inert]"), "the stale sheet is inert after the failed switch");
  } finally {
    await mounted.cleanup();
  }
});

test("a network failure during a team switch stays human-readable", async () => {
  const mounted = await mountCapSheet(undefined, { rejectTeams: ["ATL"] });
  try {
    await chooseCapTeam(mounted.host, "Atlanta Hawks");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    assert.match(mounted.host.textContent ?? "", /cap sheet service is unavailable/);
    assert.doesNotMatch(mounted.host.textContent ?? "", /fetch failed/);
  } finally {
    await mounted.cleanup();
  }
});

test("option toggle naming follows the action activation performs", async () => {
  const mounted = await mountCapSheet();
  try {
    const player = capSheetFixture.players.find((entry) => entry.player === "Jayson Tatum")!;
    const yearIndex = player.years.findIndex((year) => year.season === "2028-29");
    const row = [...mounted.host.querySelectorAll("tr")].find((entry) => entry.textContent?.includes("Jayson Tatum"))!;
    const cell = row.querySelectorAll("td")[yearIndex + 1];
    const toggleFor = () => cell.querySelector("button")!;
    assert.match(toggleFor().getAttribute("aria-label") ?? "", /mark declined in the scenario/);
    assert.match(toggleFor().getAttribute("title") ?? "", /mark declined in the scenario/);
    await click(toggleFor());
    assert.match(toggleFor().getAttribute("aria-label") ?? "", /clear the decline from the scenario/);
    assert.match(toggleFor().getAttribute("title") ?? "", /clear the decline from the scenario/);
    assert.ok(!/exercised/.test(toggleFor().getAttribute("aria-label") ?? ""), "clearing is never described as exercising");
  } finally {
    await mounted.cleanup();
  }
});

test("the cap workspace keeps signing behind one action until valid terms exist", async () => {
  const mounted = await mountCapSheet();
  try {
    const trigger = [...mounted.host.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Sign a free agent")) as HTMLButtonElement;
    assert.ok(trigger, "the header offers one signing action");
    assert.equal(trigger.getAttribute("aria-expanded"), "false", "the signing composer starts closed");
    assert.equal(trigger.getAttribute("aria-controls"), null, "the closed action does not point at an unmounted form");
    assert.equal(mounted.host.querySelector("#cap-signing-composer"), null, "blank signing fields stay hidden before intent");
    assert.equal(mounted.host.querySelector("aside"), null, "the surface no longer reserves a peripheral rail");
    const restingText = mounted.host.textContent ?? "";
    assert.match(restingText, /Over the tax/, "the cap-status verdict stays in the instrument strip");
    assert.doesNotMatch(restingText, /Payroll vs tax/, "the derived season ledger is subsumed by the payroll and threshold rows");
    assert.doesNotMatch(restingText, /No moves yet|Option decisions, waives, and trades start in the grid/, "the resting surface carries no empty scenario furniture");
    await click(trigger);
    const form = mounted.host.querySelector("#cap-signing-composer");
    assert.ok(form, "the action reveals the signing composer");
    assert.match(mounted.host.textContent ?? "", /Scenario/, "the contextual scenario workspace appears with intent");
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.equal(trigger.getAttribute("aria-controls"), "cap-signing-composer");
    const inputs = [...form.querySelectorAll("input")] as HTMLInputElement[];
    const [nameInput, amountInput] = inputs;
    assert.equal(inputs.length, 2, "the composer keeps only player and salary fields");
    assert.equal(mounted.host.ownerDocument.activeElement, nameInput, "opening the composer moves keyboard focus into its first field");
    assert.match(nameInput.closest("label")?.textContent ?? "", /Player/);
    assert.match(amountInput.closest("label")?.textContent ?? "", /Salary \(\$M per year\)/, "the salary label carries the unit in language");
    assert.equal(amountInput.placeholder, "", "no placeholder masquerades as a prefilled salary");
    const button = [...form.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Add signing")) as HTMLButtonElement;
    assert.ok(button, "the composer exposes its submit action");
    assert.equal(button.disabled, true, "the action stays disabled while the form is empty");
    assert.equal(button.getAttribute("data-variant"), "accent", "the unavailable submit keeps its accent identity at reduced emphasis instead of collapsing to dead grey");
    assert.ok(button.hasAttribute("data-unavailable"), "the unavailable submit carries the dimmed-accent treatment");
    const requestsBefore = mounted.scenarioRequests.length;
    await click(button);
    assert.equal(mounted.scenarioRequests.length, requestsBefore, "an empty submission adds no signing move");
    assert.ok(mounted.host.querySelector("#cap-signing-composer"), "an empty submission does not close or reset the composer");
    assert.doesNotMatch(mounted.host.textContent ?? "", /Payroll after/, "no scenario evaluation appears for an empty submission");
    await act(async () => {
      nameInput.dispatchEvent(new mounted.host.ownerDocument.defaultView!.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.equal(mounted.host.querySelector("#cap-signing-composer"), null, "Escape closes the composer");
    assert.equal(mounted.host.ownerDocument.activeElement, trigger, "closing returns focus to the signing action");

  } finally {
    await mounted.cleanup();
  }
});

test("a player row menu adds a waiver to the scenario", async () => {
  const mounted = await mountCapSheet();
  try {
    const trigger = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Actions for Jayson Tatum",
    );
    assert.ok(trigger, "the player row exposes scenario actions");
    const actionResting = trigger.parentElement?.className ?? "";
    assert.ok(actionResting.includes("opacity-0"), "the row action leaves the resting surface clean on hover-capable pointers");
    assert.ok(actionResting.includes("group-hover:opacity-100"), "hovering the row raises the action to full emphasis");
    assert.ok(actionResting.includes("group-focus-within:opacity-100"), "keyboard focus into the row reveals the action");
    assert.ok(actionResting.includes("any-pointer-coarse:opacity-100"), "touch devices keep the action visible without a hover path");
    await click(trigger);
    const waive = [...mounted.host.ownerDocument.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Waive",
    );
    assert.ok(waive, "the waiver action renders");
    await click(waive);
    assert.match(mounted.host.textContent ?? "", /waive Jayson Tatum/);
    assert.match(mounted.host.textContent ?? "", /1 move/);
    assert.match(mounted.host.textContent ?? "", /Would trigger\s+first apron/, "restriction states use curated status language");
    const statusLabels = [...mounted.host.querySelectorAll("span")].filter((span) => span.className.includes("tracking-wide")).map((span) => span.textContent);
    assert.ok(!statusLabels.includes("trigger"), "raw restriction enums never leak into the rail");
  } finally {
    await mounted.cleanup();
  }
});

test("waiving a traded player clears the incomplete trade group", async () => {
  const mounted = await mountCapSheet([
    { kind: "trade_out", player: "Jayson Tatum", group: "trade-1" },
    { kind: "trade_in", player: "Incoming Player", group: "trade-1" },
  ]);
  try {
    const loadSaved = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Load saved scenario",
    );
    assert.ok(loadSaved, "the seeded scenario can be loaded");
    await click(loadSaved);
    assert.match(mounted.host.textContent ?? "", /trade in Incoming Player/);
    const trigger = [...mounted.host.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Actions for Jayson Tatum",
    );
    assert.ok(trigger, "the player row exposes scenario actions");
    await click(trigger);
    const waive = [...mounted.host.ownerDocument.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Waive",
    );
    assert.ok(waive, "the waiver action renders");
    await click(waive);
    const text = mounted.host.textContent ?? "";
    assert.match(text, /waive Jayson Tatum/);
    assert.doesNotMatch(text, /trade in Incoming Player/, "the orphaned incoming leg is removed with its group");
  } finally {
    await mounted.cleanup();
  }
});

test("team-option inclusion updates the cap sheet and restores the original payroll", async () => {
  const mounted = await mountCapSheet();
  try {
    const checkbox = mounted.host.querySelector<HTMLButtonElement>('button[role="checkbox"]');
    assert.ok(checkbox);
    assert.match(checkbox.closest("label")?.textContent ?? "", /Include pending team options/);
    assert.equal(checkbox.getAttribute("aria-checked"), "false");
    assert.doesNotMatch(mounted.host.textContent ?? "", /\$213\.5M/);
    await click(checkbox);
    assert.equal(checkbox.getAttribute("aria-checked"), "true");
    assert.match(mounted.host.textContent ?? "", /\$213\.5M/);
    await click(checkbox);
    assert.equal(checkbox.getAttribute("aria-checked"), "false");
    assert.doesNotMatch(mounted.host.textContent ?? "", /\$213\.5M/);
  } finally {
    await mounted.cleanup();
  }
});

test("methodology detail stays behind the provenance popover", async () => {
  const mounted = await mountCapSheet();
  try {
    assert.match(mounted.host.textContent ?? "", /fetched Nov 20, 2026/);
    assert.doesNotMatch(
      mounted.host.ownerDocument.body.textContent ?? "",
      /Missing exactness inputs/,
    );
    const trigger = [...mounted.host.querySelectorAll("button")].find(
      (button) =>
        button.getAttribute("aria-label") ===
        "Cap sheet methodology and provenance",
    );
    assert.ok(trigger, "provenance popover trigger renders");
    await click(trigger);
    const text = mounted.host.ownerDocument.body.textContent ?? "";
    assert.match(text, /Methodology and provenance/);
    assert.match(text, /Missing inputs for exact apron team salary/);
    assert.match(text, /Performance bonus amounts and likelihood/);
    assert.doesNotMatch(text, /performance_bonus_amounts_and_likelihood/);
  } finally {
    await mounted.cleanup();
  }
});
