const SEASON_TOKEN = "[[season]]";
const GENERATED_STRING_CHUNK = 360;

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

function textContent(value, label) {
    if (typeof value === "string")
        return value;
    if (!value || typeof value !== "object")
        throw new Error(`${label} must be a routing catalog text entry`);
    if (typeof value.text === "string")
        return value.text;
    if (Array.isArray(value.chunks) && value.chunks.every(chunk => typeof chunk === "string"))
        return value.chunks.join("");
    throw new Error(`${label} must carry text or string chunks`);
}

function resolvePart(part, catalog, sliceSet, label) {
    if (part && typeof part === "object" && typeof part.slice === "string") {
        const slice = catalog[sliceSet]?.[part.slice];
        if (!slice)
            throw new Error(`${label} references missing ${sliceSet} slice ${part.slice}`);
        return textContent(slice, `${label}.${part.slice}`);
    }
    if (part && typeof part === "object" && typeof part.row === "string") {
        const row = catalog.warehouseRows?.rows?.[part.row];
        if (!row)
            throw new Error(`${label} references missing warehouse row ${part.row}`);
        return textContent(row, `${label}.${part.row}`);
    }
    return textContent(part, label);
}

function resolveEntry(entry, catalog, sliceSet, label) {
    if (Array.isArray(entry?.segments))
        return entry.segments.map((part, index) => resolvePart(part, catalog, sliceSet, `${label}.segments[${index}]`)).join("");
    return resolvePart(entry, catalog, sliceSet, label);
}

export function systemPromptEntries(catalog) {
    return catalog.systemPrompt.map((entry, index) => resolveEntry(entry, catalog, "runtimeSlices", `systemPrompt[${index}]`));
}

function stringChunks(text) {
    const characters = Array.from(text);
    const chunks = [];
    for (let index = 0; index < characters.length; index += GENERATED_STRING_CHUNK)
        chunks.push(characters.slice(index, index + GENERATED_STRING_CHUNK).join(""));
    return chunks.length ? chunks : [""];
}

function expressionTokens(text) {
    const pieces = text.split(SEASON_TOKEN);
    const tokens = [];
    pieces.forEach((piece, index) => {
        for (const chunk of stringChunks(piece)) {
            if (chunk)
                tokens.push(JSON.stringify(chunk));
        }
        if (index < pieces.length - 1)
            tokens.push("season");
    });
    return tokens.length ? tokens : ["\"\""];
}

export function renderGeneratedPromptSource(catalog) {
    const entries = systemPromptEntries(catalog);
    const lines = [
        "export function renderSystemPrompt(season: string): string {",
        "    return [",
    ];
    for (const entry of entries) {
        const tokens = expressionTokens(entry);
        if (tokens.length === 1) {
            lines.push(`        ${tokens[0]},`);
            continue;
        }
        lines.push(`        ${tokens[0]}`);
        for (const [index, token] of tokens.slice(1).entries()) {
            const suffix = index === tokens.length - 2 ? "," : "";
            lines.push(`            + ${token}${suffix}`);
        }
    }
    lines.push("    ].join(\"\\n\");", "}");
    return `${lines.join("\n")}\n`;
}

export function renderRoutingDetailDocument(catalog, constants) {
    const values = cbaTemplateValues(catalog, constants);
    const lines = catalog.toolRoutingDetail.map((entry, index) => {
        if (Array.isArray(entry?.segments))
            return entry.segments
                .map((part, partIndex) => renderTemplate(resolvePart(part, catalog, "detailSlices", `toolRoutingDetail[${index}].segments[${partIndex}]`), values))
                .join("\n");
        const text = resolveEntry(entry, catalog, "detailSlices", `toolRoutingDetail[${index}]`);
        return renderTemplate(text, values);
    });
    return `${lines.join("\n")}\n`;
}

export function renderWarehouseGuideDocument(catalog) {
    const lines = catalog.warehouseGuide.map((entry, index) => resolveEntry(entry, catalog, "detailSlices", `warehouseGuide[${index}]`));
    return `${lines.join("\n")}\n`;
}
