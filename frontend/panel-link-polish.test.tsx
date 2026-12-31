import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DraftBoardPanel } from "./components/dime/DraftBoardPanel";
import { MintedLink } from "./components/dime/MintedLink";
import { SavedWorkLink } from "./components/dime/SavedWorkLink";
import { asResolvedArtifacts } from "./lib/stream/artifacts";

test("report and notebook link cards use card radius, quiet ds actions, and coarse-pointer targets", () => {
  const report = renderToStaticMarkup(<SavedWorkLink artifact={{ kind: "report_link", title: "Fixture report", object_id: "report object" }} />);
  const notebook = renderToStaticMarkup(<SavedWorkLink artifact={{ kind: "notebook_link", title: "Fixture notebook", object_id: "notebook object" }} />);
  for (const html of [report, notebook]) {
    assert.match(html, /rounded-card/);
    assert.match(html, /border-line/);
    assert.match(html, /ds-button/);
    assert.match(html, /any-pointer-coarse:min-h-11/);
    assert.doesNotMatch(html, /shadow-hairline/);
    assert.doesNotMatch(html, /width="15"/);
  }
  assert.match(report, /href="\/compose\?id=report%20object"/);
  assert.match(notebook, /href="\/notebooks\?nb=notebook%20object"/);
});

test("only a saved dashboard pin routes an answer to its dashboard view", () => {
  const raw = { kind: "notebook_link", title: "July payroll", object_id: "July payroll&nb=2" };
  for (const dashboard of [true, false, undefined, "true"]) {
    const [artifact] = asResolvedArtifacts([{ ...raw, dashboard }]);
    assert.ok(artifact.kind === "notebook_link");
    const html = renderToStaticMarkup(<SavedWorkLink artifact={artifact} />);
    const route = dashboard === true ? "dashboards" : "notebooks";
    assert.ok(html.includes(`href="/${route}?nb=July%20payroll%26nb%3D2"`));
    assert.ok(html.includes(dashboard === true ? "Open dashboard" : "Open notebook"));
  }
});

test("minted links compose ds field and button primitives at control sizes", () => {
  const html = renderToStaticMarkup(<MintedLink link="https://example.test/share/fixture" copied={false} onCopy={() => undefined} note="Fixture share note" onRotate={() => undefined} />);
  assert.match(html, /rounded-card/);
  assert.match(html, /ds-field/);
  assert.match(html, /ds-button/);
  assert.match(html, /h-8/);
  assert.match(html, /any-pointer-coarse:h-11/);
  assert.match(html, /any-pointer-coarse:min-h-11/);
  assert.match(html, /flex-wrap/);
  assert.doesNotMatch(html, /bg-\[var\(--accent\)\]/);
  assert.doesNotMatch(html, /h-7/);
});

test("draft board empty state and row controls keep card radius and pointer minimums", () => {
  const empty = renderToStaticMarkup(<DraftBoardPanel rows={[]} season="2026" availableSeasons={["2025"]} sort={{ key: "board_order", direction: "asc" }} onSeasonChange={() => undefined} onSortChange={() => undefined} />);
  assert.match(empty, /rounded-card/);
  assert.doesNotMatch(empty, /rounded-xl/);
  const row = { pick: 1, name: "Fixture Prospect", position: "G", school: "Fixture U", age: 19.2, gp: 30, pts: 20.1, reb: 5.2, ast: 4.3, ts_pct: 0.61, usg: 28.4 };
  const board = renderToStaticMarkup(<DraftBoardPanel rows={[row]} season="2026" availableSeasons={["2026"]} sort={{ key: "board_order", direction: "asc" }} onSeasonChange={() => undefined} onSortChange={() => undefined} />);
  assert.match(board, /rounded-control/);
  assert.match(board, /md:min-h-7/);
  assert.match(board, /md:size-7/);
  assert.match(board, /any-pointer-coarse:min-h-11/);
  assert.match(board, /any-pointer-coarse:size-11/);
  assert.doesNotMatch(board, /gap-1 rounded-sm/);
  assert.doesNotMatch(board, /bg-accent\/10/);
  assert.doesNotMatch(board, /focus-visible:ring-2/);
});
