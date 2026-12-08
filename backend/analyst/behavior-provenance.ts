import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export type BehaviorProvenance = {
    product_sha: string;
    prompt_sha256: string;
    skill_sha256: string;
    artifact_catalog_sha256: string;
};

function sha256Text(text: string): string {
    return createHash("sha256").update(text, "utf8").digest("hex");
}

function canonicalize(value: unknown): string {
    if (Array.isArray(value))
        return `[${value.map(entry => canonicalize(entry)).join(",")}]`;
    if (value !== null && typeof value === "object") {
        const record = value as Record<string, unknown>;
        return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalize(record[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
}

export function sha256CanonicalJson(value: unknown): string {
    return sha256Text(canonicalize(value));
}

function productSha(repoRoot: string): string {
    const envSha = process.env.DIME_BEHAVIOR_PRODUCT_SHA ?? process.env.GITHUB_SHA;
    if (envSha && /^[0-9a-f]{40}$/.test(envSha))
        return envSha;
    try {
        return execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    }
    catch (error) {
        throw new Error(`unable to resolve product SHA for behavior eval provenance: ${error instanceof Error ? error.message : String(error)}`);
    }
}

function fileSha256(path: string): string {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function skillFiles(root: string): string[] {
    if (!statSync(root, { throwIfNoEntry: false })?.isDirectory())
        return [];
    const entries = readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name === b.name ? 0 : a.name < b.name ? -1 : 1);
    const files: string[] = [];
    for (const entry of entries) {
        const path = join(root, entry.name);
        if (entry.isDirectory())
            files.push(...skillFiles(path));
        else if (entry.isFile() && entry.name === "SKILL.md")
            files.push(path);
    }
    return files;
}

function skillsSha256(analystRoot: string, repoRoot: string): string {
    const hash = createHash("sha256");
    for (const path of skillFiles(join(analystRoot, "skills"))) {
        const rel = relative(repoRoot, path).replaceAll("\\", "/");
        const bytes = readFileSync(path);
        hash.update(rel, "utf8");
        hash.update("\0");
        hash.update(bytes);
        hash.update("\0");
    }
    return hash.digest("hex");
}

export function collectBehaviorProvenance(repoRoot: string, explicitProductSha?: string): BehaviorProvenance {
    const analystRoot = join(repoRoot, "backend", "analyst");
    const sha = explicitProductSha ?? productSha(repoRoot);
    if (!/^[0-9a-f]{40}$/.test(sha))
        throw new Error("behavior eval provenance requires a full 40-character lowercase product SHA");
    return {
        product_sha: sha,
        prompt_sha256: fileSha256(join(analystRoot, "runtime.ts")),
        skill_sha256: skillsSha256(analystRoot, repoRoot),
        artifact_catalog_sha256: fileSha256(join(analystRoot, "artifact-catalog.json")),
    };
}
