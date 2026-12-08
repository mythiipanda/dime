import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderGeneratedPromptSource, renderRoutingDetailDocument, renderWarehouseGuideDocument } from "./routing-catalog-lib.mjs";

const dir = fileURLToPath(new URL(".", import.meta.url));
const check = process.argv.includes("--check");
const catalogPath = resolve(dir, "routing-catalog.json");
const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));

function loadCbaConstants() {
    const python = process.env.DIME_PI_PYTHON || process.env.PYTHON || "python";
    const season = JSON.stringify(catalog.cbaSeason);
    const code = [
        "import json",
        "from shared.sources.cba_article_vii import cba_cap_lines",
        "from shared.tools.cap_rules import expanded_tpe_band",
        `season=${season}`,
        "lines=cba_cap_lines(season)",
        "band=expanded_tpe_band(season, lines)",
        "print(json.dumps({'cap': lines['cap'], 'tax': lines['tax'], 'apron1': lines['apron1'], 'apron2': lines['apron2'], 'tpeCushion': band['cushion'], 'tpeLowMax': band['low_max'], 'tpeMidMax': band['mid_max']}))",
    ].join("; ");
    const output = execFileSync(python, ["-c", code], {
        cwd: resolve(dir, ".."),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(output);
}

const constants = loadCbaConstants();
const targets = [
    {
        path: resolve(dir, "routing-prompt.generated.ts"),
        render: () => renderGeneratedPromptSource(catalog),
    },
    {
        path: resolve(dir, "skills", "tool-routing-detail", "SKILL.md"),
        render: () => renderRoutingDetailDocument(catalog, constants),
    },
    {
        path: resolve(dir, "skills", "warehouse-guide", "SKILL.md"),
        render: () => renderWarehouseGuideDocument(catalog),
    },
];

const outputs = targets.map(target => {
    const current = existsSync(target.path) ? readFileSync(target.path, "utf8") : "";
    return { path: target.path, current, expected: target.render() };
});
const stale = outputs.filter(output => output.expected !== output.current);
if (!check) {
    for (const output of stale)
        writeFileSync(output.path, output.expected);
}

if (check && stale.length) {
    console.error(`routing catalog output is stale: ${stale.map(output => output.path.replace(dir, "")).join(", ")}`);
    process.exit(1);
}
if (!check && stale.length)
    console.log(`regenerated ${stale.length} routing catalog target(s)`);
else
    console.log("routing catalog output is current");
