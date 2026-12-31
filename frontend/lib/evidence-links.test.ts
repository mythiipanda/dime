import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findFigureLinks, injectFigureLinks, parseEvidenceHref, evidenceHref } from "./evidence-links";
import type { PiSource } from "./evidence";

function source(rows: Record<string, unknown>[], ref = "s1"): PiSource {
  return { ref, tool: "get_leaders", label: "leaders", rows, units: {}, args: {}, data: {} };
}

const row = { player: "Alex Example", pts: 24.6, gp: 48, ts: 0.612, salary: 24600000 };

function linksFor(text: string, columns = ["pts"]) {
  const sources = new Map([["s1", source([row])]]);
  return findFigureLinks(text, [{ ref: "s1", row: 0, columns }], sources);
}

describe("findFigureLinks", () => {
  it("keeps commas and sentence punctuation outside salary links", () => {
    for (const mark of [",", "."]) {
      const [link] = linksFor("He earns $24,600,000" + mark, ["salary"]);
      assert.equal(link?.token, "$24,600,000");
    }
    assert.deepEqual(linksFor("He earns $24,600,000.80.", ["salary"]), []);
    assert.deepEqual(linksFor("24.6.9"), []);
  });

  it("links a plain decimal matching an anchored cell", () => {
    const links = linksFor("Alex has 24.6 points per game.");
    assert.equal(links.length, 1);
    assert.equal(links[0].token, "24.6");
    assert.equal(links[0].ref, "s1");
    assert.equal(links[0].row, 0);
  });

  it("links at most the first occurrence of a repeated figure", () => {
    const links = linksFor("24.6 now, 24.6 again.");
    assert.equal(links.length, 1);
  });

  it("matches percent text against fractional cells", () => {
    const links = linksFor("He shot 61.2% true.", ["ts"]);
    assert.equal(links.length, 1);
    assert.equal(links[0].token, "61.2%");
  });

  it("matches scaled money tokens", () => {
    const links = linksFor("He earns $24.6M this year.", ["salary"]);
    assert.equal(links.length, 1);
    assert.equal(links[0].token, "$24.6M");
  });

  it("matches comma-grouped money tokens", () => {
    const links = linksFor("He earns $24,600,000 this year.", ["salary"]);
    assert.equal(links.length, 1);
  });

  it("matches integer cells", () => {
    const links = linksFor("Across 48 games.", ["gp"]);
    assert.equal(links.length, 1);
    assert.equal(links[0].token, "48");
  });

  it("ignores figures not backed by anchored cells", () => {
    assert.equal(linksFor("He scored 31 last night.").length, 0);
    assert.equal(linksFor("In the 2024-25 season.").length, 0);
  });

  it("ignores figures inside code spans and markdown links", () => {
    assert.equal(linksFor("`24.6` in code.").length, 0);
    assert.equal(linksFor("[24.6](https://example.com) linked.").length, 0);
  });

  it("returns nothing without resolvable rows", () => {
    const sources = new Map([["s1", source([])]]);
    assert.equal(findFigureLinks("24.6 points.", [{ ref: "s1", row: 0, columns: ["pts"] }], sources).length, 0);
  });

  it("carries exactly the matched column", () => {
    const links = linksFor("Alex has 24.6 points per game.");
    assert.deepEqual(links[0].columns, ["pts"]);
  });

  it("leaves a figure unlinked when two anchored rows share the value", () => {
    const rows = [
      { player: "Alex Example", pts: 24.6 },
      { player: "Blake Example", pts: 24.6 },
    ];
    const sources = new Map([["s1", source(rows)]]);
    const links = findFigureLinks("Someone averages 24.6 points.", [
      { ref: "s1", row: 0, columns: ["pts"] },
      { ref: "s1", row: 1, columns: ["pts"] },
    ], sources);
    assert.equal(links.length, 0);
  });

  it("links when the anchor contract names only one of the tied rows", () => {
    const rows = [
      { player: "Alex Example", pts: 24.6 },
      { player: "Blake Example", pts: 24.6 },
    ];
    const sources = new Map([["s1", source(rows)]]);
    const links = findFigureLinks("Alex averages 24.6 points.", [{ ref: "s1", row: 0, columns: ["pts"] }], sources);
    assert.equal(links.length, 1);
    assert.equal(links[0].row, 0);
  });

  it("leaves a figure unlinked when two anchored columns of one row share the value", () => {
    const rows = [{ player: "Alex Example", pts: 24.6, avg: 24.6 }];
    const sources = new Map([["s1", source(rows)]]);
    const links = findFigureLinks("He averages 24.6.", [{ ref: "s1", row: 0, columns: ["pts", "avg"] }], sources);
    assert.equal(links.length, 0);
  });

  it("collapses duplicate anchors to the same cell instead of treating them as ambiguous", () => {
    const sources = new Map([["s1", source([row])]]);
    const links = findFigureLinks("Alex has 24.6 points.", [
      { ref: "s1", row: 0, columns: ["pts"] },
      { ref: "s1", row: 0, columns: ["pts", "gp"] },
    ], sources);
    assert.equal(links.length, 1);
  });

  it("links distinct figures in one block to their own cells", () => {
    const sources = new Map([["s1", source([row])]]);
    const links = findFigureLinks("24.6 points across 48 games.", [{ ref: "s1", row: 0, columns: ["pts", "gp"] }], sources);
    assert.equal(links.length, 2);
    assert.deepEqual(links.find(link => link.token === "24.6")?.columns, ["pts"]);
    assert.deepEqual(links.find(link => link.token === "48")?.columns, ["gp"]);
  });
});

describe("injectFigureLinks", () => {
  it("wraps tokens in evidence links with occurrence ordinals", () => {
    const text = "Alex has 24.6 points per game.";
    const links = linksFor(text);
    const out = injectFigureLinks(text, links);
    assert.equal(out, `Alex has [24.6](${evidenceHref("s1", 0, ["pts"], 0)}) points per game.`);
    const parts = parseEvidenceHref(evidenceHref("s1", 0, ["pts"], 0));
    assert.deepEqual(parts, { ref: "s1", row: 0, columns: ["pts"], occurrence: 0 });
  });

  it("assigns increasing ordinals in document order", () => {
    const text = "24.6 points across 48 games.";
    const sources = new Map([["s1", source([row])]]);
    const links = findFigureLinks(text, [{ ref: "s1", row: 0, columns: ["pts", "gp"] }], sources);
    const out = injectFigureLinks(text, links);
    const hrefs = [...out.matchAll(/#evidence:[^)]+/g)].map(match => match[0]);
    assert.equal(hrefs.length, 2);
    assert.deepEqual(parseEvidenceHref(hrefs[0])?.occurrence, 0);
    assert.deepEqual(parseEvidenceHref(hrefs[1])?.occurrence, 1);
  });

  it("round-trips encoded refs", () => {
    const href = evidenceHref("ref/with space", 3, ["a,b", "c"]);
    assert.deepEqual(parseEvidenceHref(href), { ref: "ref/with space", row: 3, columns: ["a,b", "c"], occurrence: null });
    assert.equal(parseEvidenceHref("#other"), null);
    assert.equal(parseEvidenceHref(undefined), null);
  });
});
