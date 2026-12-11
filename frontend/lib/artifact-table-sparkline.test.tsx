import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import ArtifactTable from "../components/dime/ArtifactTable";

test("sparkline columns render an inline svg trend with the latest value", () => {
    const html = renderToStaticMarkup(
        <ArtifactTable
            title="Leaders"
            columns={[
                { key: "player", label: "Player" },
                { key: "form", label: "Recent form", sparkline: true },
            ]}
            rows={[["A", [10, 12, 14, 16, 18]]]}
        />
    );
    assert.match(html, /<svg/);
    assert.match(html, /<polyline/);
    assert.match(html, /<circle/);
    assert.match(html, />18</);
});

test("non-sparkline array cells fall back to string rendering", () => {
    const html = renderToStaticMarkup(
        <ArtifactTable
            title="Leaders"
            columns={[
                { key: "player", label: "Player" },
                { key: "form", label: "Recent form" },
            ]}
            rows={[["A", [1, 2, 3] as unknown as number]]}
        />
    );
    assert.doesNotMatch(html, /<polyline/);
});

test("null sparkline cells render the missing marker without crashing", () => {
    const html = renderToStaticMarkup(
        <ArtifactTable
            title="Leaders"
            columns={[{ key: "form", label: "Recent form", sparkline: true }]}
            rows={[[null]]}
        />
    );
    assert.match(html, /Not available/);
});

test("numeric columns render one consistent decimal precision across rows", () => {
    const html = renderToStaticMarkup(
        <ArtifactTable
            title="Leaders"
            columns={[
                { key: "player", label: "Player" },
                { key: "ppg", label: "PPG", numeric: true },
            ]}
            rows={[["A", 31.4], ["B", 32], ["C", 28.42]]}
        />
    );
    assert.match(html, />31\.40</);
    assert.match(html, />32\.00</);
    assert.match(html, />28\.42</);
});

test("all-integer numeric columns keep zero decimals", () => {
    const html = renderToStaticMarkup(
        <ArtifactTable
            title="Leaders"
            columns={[
                { key: "player", label: "Player" },
                { key: "gp", label: "GP", numeric: true },
            ]}
            rows={[["A", 64], ["B", 20]]}
        />
    );
    assert.match(html, />64</);
    assert.doesNotMatch(html, /64\.0/);
});

test("sub-unit rate columns use three decimals consistently", () => {
    const html = renderToStaticMarkup(
        <ArtifactTable
            title="Leaders"
            columns={[
                { key: "player", label: "Player" },
                { key: "usg", label: "USG", numeric: true },
            ]}
            rows={[["A", 0.32], ["B", 0.2845]]}
        />
    );
    assert.match(html, />0\.320</);
    assert.match(html, />0\.285</);
});

const rankedColumns = [
    { key: "rank", label: "Rank", numeric: true },
    { key: "player", label: "Player" },
    { key: "points", label: "Points/game", numeric: true },
];
const rankedRows = Array.from({ length: 12 }, (_, index) => [index + 1, `Player ${index + 1}`, 30 - index * 2] as (string | number)[]);

test("large ranked tables do not duplicate rank with a positional index column", () => {
    const dom = new JSDOM(renderToStaticMarkup(<ArtifactTable title="Scoring leaders" columns={rankedColumns} rows={rankedRows} />));
    assert.equal(dom.window.document.querySelectorAll("thead th").length, rankedColumns.length);
    assert.equal(dom.window.document.querySelector('th[aria-label="Rank"]'), null);
    assert.equal(dom.window.document.querySelectorAll("tbody tr")[0].children.length, rankedColumns.length);
    dom.window.close();
});

test("numeric emphasis carries a proportional bar scaled to the column maximum", () => {
    const dom = new JSDOM(renderToStaticMarkup(<ArtifactTable title="Scoring leaders" columns={rankedColumns} rows={rankedRows} />));
    const bodyRows = [...dom.window.document.querySelectorAll("tbody tr")];
    const firstRow = bodyRows[0];
    const leaderBar = firstRow.querySelector('[role="meter"]');
    assert.notEqual(leaderBar, null);
    assert.equal(leaderBar!.getAttribute("aria-valuemax"), "30");
    assert.equal(leaderBar!.getAttribute("aria-valuenow"), "30");
    const leaderFill = leaderBar!.querySelector(".bg-accent");
    assert.notEqual(leaderFill, null);
    assert.match((leaderFill! as unknown as HTMLElement).style.width, /100%/);
    const secondBar = bodyRows[1].querySelector('[role="meter"]');
    assert.equal(secondBar!.getAttribute("aria-valuenow"), "28");
    const secondFill = secondBar!.querySelector(".bg-accent, .bg-ink")! as unknown as HTMLElement;
    assert.ok(Math.abs(parseFloat(secondFill.style.width) - (28 / 30) * 100) < 0.5);
    assert.match(firstRow.children[2].textContent!, /30/);
    dom.window.close();
});

test("season and identifier columns never render proportional bars", () => {
    const dom = new JSDOM(renderToStaticMarkup(<ArtifactTable title="Seasons" columns={[
        { key: "player", label: "Player" },
        { key: "season", label: "Season", numeric: true },
    ]} rows={[["A", 2022], ["B", 2023], ["C", 2024]]} />));
    assert.equal(dom.window.document.querySelector('[role="meter"]'), null);
    dom.window.close();
});

test("table provenance owns a full footer row below the record count", () => {
    const footnote = "Source: Dime warehouse, 2026-27 regular season; qualification 500+ total minutes.";
    const dom = new JSDOM(renderToStaticMarkup(<ArtifactTable title="Scoring leaders" columns={rankedColumns} rows={rankedRows.slice(0, 1)} footnote={footnote} />));
    const count = [...dom.window.document.querySelectorAll("p")].find(node => node.textContent === "1 record")!;
    const source = [...dom.window.document.querySelectorAll("p")].find(node => node.textContent === footnote)!;
    assert.notEqual(source.parentElement, count.parentElement);
    assert.equal(source.classList.contains("flex-1"), false);
    assert.equal(source.classList.contains("basis-64"), false);
    dom.window.close();
});

test("table fills its card width and metric columns keep their minimums", () => {
    const dom = new JSDOM(renderToStaticMarkup(<ArtifactTable title="Scoring leaders" columns={[
        { key: "rank", label: "Rank", numeric: true },
        { key: "player", label: "Player" },
        { key: "team", label: "Team" },
        { key: "ppg", label: "PPG", numeric: true },
        { key: "gp", label: "GP", numeric: true },
    ]} rows={[[1, "Player One", "Boston Celtics", 31.4, 20]]} />));
    const table = dom.window.document.querySelector("table")!;
    assert.equal(table.classList.contains("w-full"), true);
    assert.equal(table.classList.contains("w-auto"), false);
    const cells = [...dom.window.document.querySelectorAll("tbody td")] as unknown as HTMLElement[];
    assert.equal(cells[3].style.minWidth, "44px");
    assert.equal(cells[1].style.minWidth, "64px");
    dom.window.close();
});

test("export affordance is labeled instead of an unlabeled icon", () => {
    const dom = new JSDOM(renderToStaticMarkup(<ArtifactTable title="Scoring leaders" columns={rankedColumns} rows={rankedRows.slice(0, 1)} />));
    const button = dom.window.document.querySelector('button[aria-label="Download Scoring leaders as CSV"]')!;
    assert.equal(button.textContent, "CSV");
    dom.window.close();
});

test("numeric-looking string columns infer right alignment and compact percent units without annotations", () => {
    const dom = new JSDOM(renderToStaticMarkup(<ArtifactTable title="Shooting" columns={[
        { key: "player", label: "Player" },
        { key: "efg", label: "eFG%" },
    ]} rows={[["Wing A", "31.9 %"], ["Wing B", "30.2 %"]]} />));
    const headers = dom.window.document.querySelectorAll("th");
    const cells = dom.window.document.querySelectorAll("tbody td");
    assert.match(headers[1].className, /text-right/);
    assert.match(headers[1].className, /tabular-nums/);
    assert.match(cells[1].className, /text-right/);
    assert.equal(cells[1].textContent, "31.9%");
    assert.doesNotMatch(dom.window.document.body.textContent!, /31\.9 %/);
    dom.window.close();
});

test("consistent non-percent units move to the column header and cells carry bare aligned numerals", () => {
    const dom = new JSDOM(renderToStaticMarkup(<ArtifactTable title="Scoring" columns={[
        { key: "player", label: "Player" },
        { key: "points", label: "Points" },
    ]} rows={[["Wing A", "31 pts"], ["Wing B", "28 pts"]]} />));
    const headers = dom.window.document.querySelectorAll("th");
    const cells = dom.window.document.querySelectorAll("tbody td");
    assert.equal(headers[1].textContent, "Points (pts)");
    assert.equal(cells[1].textContent, "31");
    assert.match(cells[1].className, /text-right/);
    assert.doesNotMatch(dom.window.document.body.textContent!, /31 pts/);
    dom.window.close();
});

test("signed delta columns normalize signs and commit semantic color only through signed values", () => {
    const dom = new JSDOM(renderToStaticMarkup(<ArtifactTable title="Impact" columns={[
        { key: "player", label: "Player" },
        { key: "plus_minus", label: "+/-" },
    ]} rows={[["Wing A", "+4.2"], ["Wing B", "-1.8"], ["Wing C", "0"]]} />));
    const cells = [...dom.window.document.querySelectorAll("tbody tr")].map(row => row.children[1]);
    assert.equal(cells[0].textContent, "+4.2");
    assert.equal(cells[1].textContent, "−1.8");
    assert.equal(cells[2].textContent, "0.0");
    assert.match(cells[0].querySelector("span span")!.className, /text-green/);
    assert.match(cells[1].querySelector("span span")!.className, /text-red/);
    assert.doesNotMatch(cells[2].querySelector("span span")!.className, /text-green|text-red/);
    dom.window.close();
});
