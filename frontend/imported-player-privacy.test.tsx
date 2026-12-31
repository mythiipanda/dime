import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ArtifactTable from "./components/dime/ArtifactTable";
import { RecordsTable } from "./components/ds/RecordsTable";
import { QueryResult } from "./components/notebooks/DashboardTile";

const row = { Player_ID: "001234", Player: "Guard A" };
const columns = Object.keys(row).map(key => ({ key, label: key }));

test("a source preview does not look up local player numbers on the NBA image service", () => {
  const html = renderToStaticMarkup(<RecordsTable title="Roster" rows={[row]} />);
  assert.match(html, /Guard A/);
  assert.doesNotMatch(html, /<img|\/headshot\//);
});

test("notebook result tables and captured artifacts keep player IDs local by default", () => {
  const html = renderToStaticMarkup(<ArtifactTable columns={columns} rows={[Object.values(row)]} />);
  assert.match(html, /Guard A/);
  assert.doesNotMatch(html, /<img|\/headshot\//);
});

test("a dashboard pinned to a source does not request a headshot", () => {
  const html = renderToStaticMarkup(<QueryResult cell={{
    id: "contracts", kind: "sql", source: `SELECT * FROM src_${"a".repeat(32)}_v1`,
    dashboard: { title: "Roster", display: "table" },
    result: { columns: Object.keys(row), rows: [Object.values(row)] },
  }} />);
  assert.match(html, /Guard A/);
  assert.doesNotMatch(html, /<img|\/headshot\//);
});

test("tables with explicitly identified NBA players can display their photos", () => {
  const nba = { Player_ID: 201939, Player: "Stephen Curry" };
  const records = renderToStaticMarkup(<RecordsTable title="NBA" rows={[nba]} nbaPlayerIds />);
  const artifact = renderToStaticMarkup(<ArtifactTable columns={columns} rows={[Object.values(nba)]} nbaPlayerIds />);
  for (const html of [records, artifact]) assert.match(html, /src="\/headshot\/201939\.png"/);
});
