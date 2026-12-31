import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EvidenceDrawerHost, useEvidenceDrawer, type EvidenceRequest } from "./components/dime/EvidenceDrawer";
import type { PiSource } from "./lib/evidence";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (!(window.Element.prototype as { scrollBy?: unknown }).scrollBy) {
  Object.assign(window.Element.prototype, { scrollBy: () => {} });
}

function source(rows: Record<string, unknown>[], units: Record<string, string> = { pts: "points/game" }): PiSource {
  return {
    ref: "s1",
    tool: "get_leaders",
    label: "illustrative_leaders",
    args: { stat: "pts", season: "illustrative" },
    rows,
    units,
    data: { meta: { season: "Illustrative season", source: "Fixture rows" } },
  } as unknown as PiSource;
}

function Probe({ onReady }: { onReady: (open: (request: EvidenceRequest) => void) => void }) {
  const drawer = useEvidenceDrawer();
  const trigger = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    const button = trigger.current;
    if (drawer && button) onReady(request => drawer.openEvidence(request, button));
  }, [drawer, onReady]);
  return <button ref={trigger}>Show source</button>;
}

async function renderHost(): Promise<{ root: Root; open: (request: EvidenceRequest) => void }> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  let open: ((request: EvidenceRequest) => void) | null = null;
  await act(async () => {
    root.render(<EvidenceDrawerHost><Probe onReady={fn => { open = fn; }} /></EvidenceDrawerHost>);
  });
  assert.ok(open, "the drawer context provides openEvidence");
  return { root, open: request => open!(request) };
}

async function openDrawer(request: EvidenceRequest): Promise<() => Promise<void>> {
  const { root, open } = await renderHost();
  await act(async () => { open(request); });
  return async () => {
    await act(async () => { root.unmount(); });
  };
}

test("the drawer headline names the player, exact figure, and declared unit", async (t) => {
  t.after(await openDrawer({ source: source([{ player: "Alex Example", pts: 24.6, ast: 7.2 }]), row: 0, columns: ["pts"] }));
  assert.equal(document.querySelector(".evidence-drawer-title")?.textContent, "Alex Example, 24.6 points/game");
  assert.match(document.querySelector(".evidence-drawer-subtitle")?.textContent ?? "", /Row 1 of 1/);
  assert.match(document.querySelector(".evidence-drawer-query")?.textContent ?? "", /^Query inputs, stat: pts, season: illustrative$/);
  assert.match(document.querySelector(".evidence-drawer-subtitle")?.textContent ?? "", /Illustrative season/);
});

test("the drawer headline derives assists from the selected cell, not the lookup input", async (t) => {
  t.after(await openDrawer({ source: source([{ player: "Alex Example", pts: 24.6, ast: 7.2 }], { ast: "assists/game" }), row: 0, columns: ["ast"] }));
  assert.equal(document.querySelector(".evidence-drawer-title")?.textContent, "Alex Example, 7.2 assists/game");
  assert.match(document.querySelector(".evidence-drawer-query")?.textContent ?? "", /stat: pts/);
});

test("the drawer headline omits the unit when none is declared rather than guessing", async (t) => {
  t.after(await openDrawer({ source: source([{ player: "Alex Example", ast: 7.2 }], {}), row: 0, columns: ["ast"] }));
  assert.equal(document.querySelector(".evidence-drawer-title")?.textContent, "Alex Example, 7.2");
});

test("the drawer headline falls back to the source label when the row is unresolved", async (t) => {
  t.after(await openDrawer({ source: source([{ player: "Alex Example", pts: 24.6 }]), row: 9, columns: ["pts"] }));
  assert.equal(document.querySelector(".evidence-drawer-title")?.textContent, "Illustrative leaders");
  assert.equal(document.querySelector(".evidence-drawer-subtitle")?.textContent?.includes("Illustrative leaders"), false);
});

test("the full query inputs live inside source details, not only the header preview", async (t) => {
  t.after(await openDrawer({ source: source([{ player: "Alex Example", pts: 24.6, ast: 7.2 }]), row: 0, columns: ["pts"] }));
  const details = document.querySelector(".evidence-drawer-provenance");
  assert.ok(details, "source details render when query inputs exist");
  const terms = Array.from(details!.querySelectorAll("dt")).map(node => node.textContent);
  const values = Array.from(details!.querySelectorAll("dd")).map(node => node.textContent);
  assert.ok(terms.includes("stat"), "the stat input key renders inside source details");
  assert.ok(values.includes("pts"), "the stat input value renders inside source details");
  assert.ok(terms.includes("season"), "the season input key renders inside source details");
});
test("project evidence leads with the named row, with SQL available under source details", async (t) => {
  const project = { ...source([{ Player: "Alex", Salary: 1234567 }], {}), tool: "query_project_source",
    label: "NBA contracts · v2", args: { sql: "SELECT * FROM contracts" },
    data: { meta: { source: "NBA contracts · v2" } } };
  t.after(await openDrawer({ source: project, row: 0, columns: ["Salary"], figure: "$1,234,567" }));
  assert.equal(document.querySelector(".evidence-drawer-title")?.textContent, "Alex, $1,234,567");
  assert.equal(document.querySelector(".evidence-drawer-subtitle")?.textContent, "NBA contracts · v2, Row 1 of 1");
  assert.equal(document.querySelector(".evidence-drawer-query"), null);
  assert.equal(document.querySelector(".evidence-cell-anchored")?.textContent, "1,234,567");
  assert.match(document.querySelector(".evidence-drawer-provenance")?.textContent ?? "", /SELECT \* FROM contracts/);
});
