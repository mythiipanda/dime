import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
