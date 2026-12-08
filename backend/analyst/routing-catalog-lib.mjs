function moneyMillions(value) {
    const text = (value / 1_000_000).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
    return `$${text}M`;
}

function cbaTemplateValues(catalog, constants) {
    return {
        "cba.season": catalog.cbaSeason,
        "cba.cap": moneyMillions(constants.cap),
        "cba.tax": moneyMillions(constants.tax),
        "cba.apron1": moneyMillions(constants.apron1),
        "cba.apron2": moneyMillions(constants.apron2),
        "tpe.cushion": moneyMillions(constants.tpeCushion),
        "tpe.low_max": moneyMillions(constants.tpeLowMax),
        "tpe.mid_max": moneyMillions(constants.tpeMidMax),
    };
}

function renderTemplate(text, values) {
    let rendered = text;
    for (const [key, value] of Object.entries(values))
        rendered = rendered.replaceAll(`{${key}}`, value);
    if (/\{(?:cba|tpe)\./.test(rendered))
        throw new Error(`unresolved CBA template token in ${rendered.slice(0, 120)}`);
    return rendered;
}

function replaceAnchored(text, before, after, replacement) {
    const startIndex = text.indexOf(before);
    if (startIndex < 0)
        throw new Error(`missing generated-section leading anchor ${before.slice(0, 100)}`);
    const contentStart = startIndex + before.length;
    const endIndex = text.indexOf(after, contentStart);
    if (endIndex < 0)
        throw new Error(`missing generated-section trailing anchor ${after.slice(0, 100)}`);
    return text.slice(0, contentStart) + replacement + text.slice(endIndex);
}

function escapeTypeScriptStringContent(text) {
    return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

export function renderRuntimeSource(text, catalog) {
    let rendered = text;
    for (const slice of Object.values(catalog.runtimeSlices))
        rendered = replaceAnchored(rendered, slice.before, slice.after, escapeTypeScriptStringContent(slice.text));
    return rendered;
}

export function renderRoutingDetail(text, catalog, constants) {
    const values = cbaTemplateValues(catalog, constants);
    let rendered = text;
    for (const slice of Object.values(catalog.detailSlices))
        rendered = replaceAnchored(rendered, slice.before, slice.after, renderTemplate(slice.text, values));
    return rendered;
}

function warehouseRowPrefix(key) {
    return `| \`${key}`;
}

export function renderWarehouseGuide(text, catalog) {
    const lines = text.split("\n");
    const keys = Object.values({
        cap: catalog.warehouseRows.cap,
        lineup: catalog.warehouseRows.lineup,
        shotZones: catalog.warehouseRows.shotZones,
    }).flat();
    for (const key of keys) {
        const row = catalog.warehouseRows.rows[key];
        if (!row)
            throw new Error(`routing catalog lacks warehouse row ${key}`);
        const prefix = warehouseRowPrefix(key);
        const matches = lines.map((line, index) => line.startsWith(prefix) ? index : -1).filter(index => index >= 0);
        if (matches.length !== 1)
            throw new Error(`warehouse guide must carry exactly one generated row for ${key}; found ${matches.length}`);
        lines[matches[0]] = row;
    }
    return lines.join("\n");
}
