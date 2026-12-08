import { readFileSync } from "node:fs";

export const SKILL_INJECTION_TRACE = "skill_injection_measurement";
export const SKILL_INJECTION_SCHEMA = "dime.skill-injection-measurement/v1";

const TABLE_TOKEN_RE = /\b(?:silver|gold|bronze)_[a-z0-9_]+\b/gi;

export type SkillInjectionMeasurement = {
    schema: typeof SKILL_INJECTION_SCHEMA;
    family: string;
    skill: string;
    surface: "tool" | "table";
    name: string;
    skill_loaded_before_first_use: boolean;
};

export type SkillFamilyIndex = {
    families: ReadonlyMap<string, string>;
    tools: ReadonlyMap<string, string>;
    tables: ReadonlyMap<string, string>;
};

type CatalogFamilyShape = {
    skill?: unknown;
    tools?: unknown;
    tables?: unknown;
};

function stringList(value: unknown, label: string): string[] {
    if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item))
        throw new TypeError(`routing catalog skillFamilies ${label} must be a list of non-empty strings`);
    if (new Set(value).size !== value.length)
        throw new TypeError(`routing catalog skillFamilies ${label} carries duplicates`);
    return value as string[];
}

export function buildSkillFamilyIndex(catalog: unknown): SkillFamilyIndex {
    const root = catalog as { skillFamilies?: unknown };
    if (!root || typeof root !== "object" || !root.skillFamilies || typeof root.skillFamilies !== "object")
        throw new TypeError("routing catalog must carry a skillFamilies object");
    const families = new Map<string, string>();
    const tools = new Map<string, string>();
    const tables = new Map<string, string>();
    for (const [family, shape] of Object.entries(root.skillFamilies as Record<string, CatalogFamilyShape>)) {
        if (!shape || typeof shape !== "object" || typeof shape.skill !== "string" || !shape.skill)
            throw new TypeError(`routing catalog skillFamilies.${family} must name its skill`);
        families.set(family, shape.skill);
        for (const tool of stringList(shape.tools, `${family}.tools`)) {
            if (tools.has(tool))
                throw new TypeError(`routing catalog tool ${tool} is claimed by both ${tools.get(tool)} and ${family}`);
            tools.set(tool, family);
        }
        for (const table of stringList(shape.tables, `${family}.tables`)) {
            const key = table.toLowerCase();
            if (tables.has(key))
                throw new TypeError(`routing catalog table ${key} is claimed by both ${tables.get(key)} and ${family}`);
            tables.set(key, family);
        }
    }
    if (!families.size)
        throw new TypeError("routing catalog skillFamilies must not be empty");
    return { families, tools, tables };
}

export function loadSkillFamilyIndex(readFile: (path: string) => string = (path) => readFileSync(path, "utf8")): SkillFamilyIndex {
    const catalogPath = new URL("../routing-catalog.json", import.meta.url);
    return buildSkillFamilyIndex(JSON.parse(readFile(catalogPath.pathname)));
}

export function createSkillInjectionTelemetry(
    index: SkillFamilyIndex,
    emitMeasurement: (measurement: SkillInjectionMeasurement) => void
) {
    const loadedSkills = new Set<string>();
    const measuredFamilies = new Set<string>();
    const measure = (family: string, surface: "tool" | "table", name: string) => {
        if (measuredFamilies.has(family))
            return;
        measuredFamilies.add(family);
        const skill = index.families.get(family);
        if (!skill)
            throw new Error(`skill family ${family} has no mapped skill`);
        emitMeasurement({
            schema: SKILL_INJECTION_SCHEMA,
            family,
            skill,
            surface,
            name,
            skill_loaded_before_first_use: loadedSkills.has(skill)
        });
    };
    const recordSkillLoad = (name: unknown) => {
        if (typeof name !== "string")
            return;
        const normalized = name.trim().toLowerCase();
        if (normalized)
            loadedSkills.add(normalized);
    };
    const recordToolUse = (toolName: unknown) => {
        if (typeof toolName !== "string")
            return;
        const family = index.tools.get(toolName);
        if (family)
            measure(family, "tool", toolName);
    };
    const recordQueryText = (text: string) => {
        const seen = new Set<string>();
        for (const match of text.matchAll(TABLE_TOKEN_RE)) {
            const table = match[0].toLowerCase();
            if (seen.has(table))
                continue;
            seen.add(table);
            const family = index.tables.get(table);
            if (family)
                measure(family, "table", table);
        }
    };
    const observeToolCall = (toolName: unknown, args: unknown) => {
        if (toolName === "load_skill") {
            const name = args && typeof args === "object" ? (args as { name?: unknown }).name : undefined;
            recordSkillLoad(name);
            return;
        }
        recordToolUse(toolName);
        if ((toolName === "sql_exec" || toolName === "run_python") && args && typeof args === "object")
            recordQueryText(JSON.stringify(args));
    };
    return {
        recordSkillLoad,
        recordToolUse,
        recordQueryText,
        observeToolCall,
        loadedSkillCount: () => loadedSkills.size,
        measuredFamilyCount: () => measuredFamilies.size
    };
}
