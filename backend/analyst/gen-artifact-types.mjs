import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const typebox = await import("typebox");
const typeboxValue = await import("typebox/value");

const analystDir = dirname(fileURLToPath(import.meta.url));
const schemaPath = join(analystDir, "artifact-schemas.ts");
const catalogPath = join(analystDir, "artifact-catalog.json");
const outputPath = join(analystDir, "..", "..", "frontend", "lib", "stream", "artifact-types.generated.ts");

export function evaluateTypescriptModule(source, filename, dependencies = {}, exposedLocals = []) {
    const javascript = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true
        },
        fileName: filename
    }).outputText;
    const module = { exports: {} };
    const localRequire = id => {
        if (Object.hasOwn(dependencies, id)) return dependencies[id];
        return require(id);
    };
    const exposures = exposedLocals.map(name => `exports.${name} = ${name};`).join("\n");
    const factory = vm.runInThisContext(`(function(exports, require, module, __filename, __dirname) {\n${javascript}\n${exposures}\n})`, { filename });
    factory(module.exports, localRequire, module, filename, dirname(filename));
    return module.exports;
}

export function loadArtifactSchemaModule(path = schemaPath) {
    return evaluateTypescriptModule(readFileSync(path, "utf8"), path, {
        typebox,
        "typebox/value": typeboxValue,
        "./python-tools.js": {
            objectValue(value) {
                return typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;
            }
        }
    }, ["artifactSchemas", "artifactPayloadSchemas"]);
}

function sortedDifference(actual, expected) {
    return [...actual].filter(value => !expected.has(value)).sort();
}

function compareKindSet(label, actualValues, expectedValues, errors) {
    const actual = new Set(actualValues);
    const expected = new Set(expectedValues);
    for (const kind of sortedDifference(expected, actual)) errors.push(`${label}: catalog kind '${kind}' missing`);
    for (const kind of sortedDifference(actual, expected)) errors.push(`${label}: '${kind}' is not in the canonical artifact catalog`);
}

function inventoryObjectSchema(schema) {
    const required = new Set();
    const optional = new Set();
    const walk = (objectSchema, prefix) => {
        const properties = objectSchema.properties ?? {};
        const requiredProperties = new Set(objectSchema.required ?? []);
        for (const [property, child] of Object.entries(properties)) {
            const path = `${prefix}${property}`;
            if (requiredProperties.has(property)) required.add(path);
            else optional.add(path);
            let nested = null;
            let nestedArray = false;
            if (child?.type === "object") nested = child;
            if (child?.type === "array" && child.items?.type === "object") {
                nested = child.items;
                nestedArray = true;
            }
            if (nested) walk(nested, `${path}${nestedArray ? "[]" : ""}.`);
        }
    };
    walk(schema, "");
    return { required, optional };
}

function compareInventory(kind, actual, expected, errors) {
    const expectedRequired = new Set(expected.required ?? []);
    const expectedOptional = new Set(expected.optional ?? []);
    for (const path of sortedDifference(expectedRequired, actual.required)) errors.push(`${kind}: required field '${path}' missing from TypeBox schema`);
    for (const path of sortedDifference(actual.required, expectedRequired)) errors.push(`${kind}: TypeBox required field '${path}' missing from canonical artifact catalog`);
    for (const path of sortedDifference(expectedOptional, actual.optional)) errors.push(`${kind}: optional field '${path}' missing from TypeBox schema`);
    for (const path of sortedDifference(actual.optional, expectedOptional)) errors.push(`${kind}: TypeBox optional field '${path}' missing from canonical artifact catalog`);
}

export function catalogKinds(catalog) {
    return [...Object.keys(catalog.modelKinds ?? {}), ...Object.keys(catalog.hostInjectedKinds ?? {})];
}

export function validateCanonicalInputs(catalog, inputSchemas, payloadSchemas) {
    const errors = [];
    const modelKinds = Object.keys(catalog.modelKinds ?? {});
    const typeboxKinds = modelKinds.filter(kind => catalog.modelKinds[kind]?.typeboxSchema === true);
    compareKindSet("TypeBox artifact schemas", Object.keys(inputSchemas), typeboxKinds, errors);
    compareKindSet("frontend payload schemas", Object.keys(payloadSchemas), catalogKinds(catalog), errors);
    for (const kind of typeboxKinds) {
        const schema = inputSchemas[kind];
        const expected = catalog.modelKinds[kind]?.fields;
        if (!schema || !expected) continue;
        compareInventory(kind, inventoryObjectSchema(schema), expected, errors);
    }
    for (const kind of catalogKinds(catalog)) {
        const schema = payloadSchemas[kind];
        if (!schema) continue;
        if (schema.type !== "object") errors.push(`${kind}: frontend payload schema must be an object schema`);
        if (schema.properties?.kind?.const !== kind) errors.push(`${kind}: frontend payload kind literal does not match the canonical catalog kind`);
        if (typeof schema.tsName !== "string" || !schema.tsName) errors.push(`${kind}: frontend payload schema lacks a generated TypeScript type name`);
    }
    if (errors.length) {
        throw new Error(`artifact type generation canonical validation failed:\n${errors.map(error => `- ${error}`).join("\n")}`);
    }
}

function propertyKey(key) {
    return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function unique(values) {
    return [...new Set(values)];
}

function inlineObjectType(schema) {
    const properties = Object.entries(schema.properties ?? {});
    const required = new Set(schema.required ?? []);
    const rendered = properties.map(([key, child]) => `${propertyKey(key)}${required.has(key) ? "" : "?"}: ${typeExpression(child)}`);
    return `{ ${rendered.join("; ")} }`;
}

export function typeExpression(schema, useName = true) {
    if (!schema || typeof schema !== "object") return "unknown";
    if (typeof schema.tsType === "string" && schema.tsType) return schema.tsType;
    if (useName && typeof schema.tsName === "string" && schema.tsName) return schema.tsName;
    if (schema.const !== undefined) return JSON.stringify(schema.const);
    if (Array.isArray(schema.anyOf)) return unique(schema.anyOf.map(item => typeExpression(item))).join(" | ");
    if (schema.type === "string") return "string";
    if (schema.type === "number" || schema.type === "integer") return "number";
    if (schema.type === "boolean") return "boolean";
    if (schema.type === "null") return "null";
    if (schema.type === "array") return `Array<${typeExpression(schema.items)}>`;
    if (schema.type === "object") return inlineObjectType(schema);
    return "unknown";
}

function collectNamedSchemas(schema, named, seen) {
    if (!schema || typeof schema !== "object" || seen.has(schema)) return;
    seen.add(schema);
    if (typeof schema.tsName === "string" && schema.tsName) {
        const existing = named.get(schema.tsName);
        if (existing && existing !== schema && JSON.stringify(existing) !== JSON.stringify(schema)) throw new Error(`duplicate generated TypeScript type name '${schema.tsName}'`);
        named.set(schema.tsName, schema);
    }
    for (const child of Object.values(schema.properties ?? {})) collectNamedSchemas(child, named, seen);
    if (schema.items) collectNamedSchemas(schema.items, named, seen);
    for (const child of schema.anyOf ?? []) collectNamedSchemas(child, named, seen);
}

function renderInterface(schema) {
    const lines = [`export interface ${schema.tsName} {`];
    const required = new Set(schema.required ?? []);
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
        lines.push(`  ${propertyKey(key)}${required.has(key) ? "" : "?"}: ${typeExpression(child)};`);
    }
    lines.push("}");
    return lines;
}

function renderNamedDeclaration(schema) {
    if (schema.type === "object") return renderInterface(schema);
    return [`export type ${schema.tsName} = ${typeExpression(schema, false)};`];
}

export function renderArtifactTypes(catalog, payloadSchemas) {
    const kinds = catalogKinds(catalog);
    const named = new Map();
    const seen = new Set();
    for (const kind of kinds) collectNamedSchemas(payloadSchemas[kind], named, seen);
    const artifactSchemas = kinds.map(kind => payloadSchemas[kind]);
    const artifactSchemaSet = new Set(artifactSchemas);
    const helperSchemas = [...named.values()].filter(schema => !artifactSchemaSet.has(schema));
    const lines = [
        'import type { DimeProvenance } from "./provenance-types";',
        ""
    ];
    for (const schema of helperSchemas) {
        lines.push(...renderNamedDeclaration(schema), "");
    }
    for (const schema of artifactSchemas) {
        lines.push(...renderNamedDeclaration(schema), "");
    }
    lines.push("export type DimeArtifact =");
    kinds.forEach((kind, index) => {
        const name = payloadSchemas[kind].tsName;
        lines.push(`  | ${name}${index === kinds.length - 1 ? ";" : ""}`);
    });
    lines.push("");
    return lines.join("\n");
}

export function generateArtifactTypes(catalog, inputSchemas, payloadSchemas) {
    validateCanonicalInputs(catalog, inputSchemas, payloadSchemas);
    return renderArtifactTypes(catalog, payloadSchemas);
}

export function artifactTypePaths() {
    return { schemaPath, catalogPath, outputPath };
}

export function main() {
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    const schemaModule = loadArtifactSchemaModule(schemaPath);
    const output = generateArtifactTypes(catalog, schemaModule.artifactSchemas, schemaModule.artifactPayloadSchemas);
    writeFileSync(outputPath, output);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    main();
}
