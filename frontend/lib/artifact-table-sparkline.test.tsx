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
