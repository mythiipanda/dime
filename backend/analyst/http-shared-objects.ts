import { artifactEvidence, projectArtifactForShare } from "./artifact-snapshot.js";
import type { DirectData } from "./direct-data.js";
import type { ObjectStore } from "./object-store.js";
import { namespacedOwner, type ProductStore } from "./product-store.js";
import { objectValue } from "./python-tools.js";

export function validateReportPins(store: ObjectStore, owner: string, payload: unknown): string | null {
    owner = namespacedOwner(owner);
    const shape = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    if (!Array.isArray(shape.sections))
        return null;
    for (const section of shape.sections) {
        const s = section && typeof section === "object" ? section as Record<string, unknown> : {};
        if (s.kind !== "pin")
            continue;
        const target = typeof s.object_id === "string" ? store.get(s.object_id) : undefined;
        if (!target) {
            if (s.captured && typeof s.captured === "object")
                continue;
            return `pin section target does not exist`;
        }
        if (target.owner !== owner && !(s.captured && typeof s.captured === "object"))
            return `pin section target is owned by someone else — cross-owner composition requires a self-contained frozen capture`;
        if (target.archived)
            return `pin section target is archived`;
    }
    return null;
}

export function validateBoardPins(store: ObjectStore, owner: string, payload: unknown): string | null {
    owner = namespacedOwner(owner);
    const shape = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    if (!Array.isArray(shape.pins))
        return null;
    for (const pin of shape.pins) {
        const p = pin && typeof pin === "object" ? pin as Record<string, unknown> : {};
        const target = typeof p.object_id === "string" ? store.get(p.object_id) : undefined;
        if (!target)
            return `pin target does not exist`;
        if (target.owner !== owner)
            return `pin target is owned by someone else — cross-owner pinning is not supported`;
        if (target.kind !== p.kind)
            return `pin kind does not match the referenced object`;
    }
    return null;
}

export async function resolveThreadTranscript(data: Pick<DirectData, "call">, payload: unknown) {
    const shape = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const thread = typeof shape.thread === "string" ? shape.thread : "";
    const owner = typeof shape.owner === "string" ? shape.owner : "";
    const grantedBefore = typeof shape.granted_before === "string" ? shape.granted_before : "";
    if (!thread || !owner || !grantedBefore)
        return [];
    const result = await data.call("product_runs", { thread, owner }).catch(() => null);
    const runs = result && Array.isArray(result.runs) ? result.runs : [];
    return runs
        .filter((run: unknown) => {
            const row = objectValue(run);
            return row && typeof row.created_at === "string" && row.created_at <= grantedBefore;
        })
        .slice(0, 50)
        .map((run: unknown) => {
            const row = objectValue(run);
            return {
                question: typeof row?.question === "string" ? row.question : "",
                answer: typeof row?.answer === "string" ? row.answer : "",
                tables: Array.isArray(row?.tables) ? row.tables : [],
                created_at: typeof row?.created_at === "string" ? row.created_at : ""
            };
        });
}

export function resolveSharedArtifact(store: Pick<ProductStore, "readSources">, payload: unknown): { artifact: unknown; evidence: unknown[]; unavailable: boolean } {
    const shape = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const runId = typeof shape.run_id === "string" ? shape.run_id : "";
    const thread = typeof shape.thread === "string" ? shape.thread : "";
    const owner = typeof shape.owner === "string" ? shape.owner : "";
    const index = typeof shape.artifact_index === "number" ? shape.artifact_index : -1;
    try {
        const resolved = store.readSources({ owner, thread }, runId);
        const artifacts = resolved.submission && Array.isArray((resolved.submission as Record<string, unknown>).artifacts) ? (resolved.submission as Record<string, unknown>).artifacts as unknown[] : [];
        const artifact = index >= 0 && index < artifacts.length ? artifacts[index] : null;
        if (!artifact)
            throw new Error("artifact missing");
        const evidence = artifactEvidence(artifact, resolved.sources ?? []);
        return { artifact: projectArtifactForShare(artifact), evidence, unavailable: false };
    }
    catch {
        return { artifact: null, evidence: [], unavailable: true };
    }
}
