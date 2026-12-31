import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import type { SourceRecord } from "./python-tools.js";
import { artifactEvidence } from "./artifact-snapshot.js";
import { auditAnswerNumbers } from "./verify-answer.js";
import { agentRevision, type ObjectStore } from "./object-store.js";
import { namespacedOwner } from "./product-store.js";

const compileReportSchema = Type.Object({
    title: Type.String({ minLength: 1, maxLength: 200 }),
    intro: Type.Optional(Type.String({ maxLength: 2000 })),
    sections: Type.Array(Type.Union([
        Type.Object({
            kind: Type.Literal("text"),
            heading: Type.Optional(Type.String({ maxLength: 200 })),
            body: Type.String({ minLength: 1, maxLength: 4000 })
        }, { additionalProperties: false }),
        Type.Object({
            kind: Type.Literal("artifact"),
            run_id: Type.String({ minLength: 1, maxLength: 60 }),
            artifact_index: Type.Integer({ minimum: 0 }),
            note: Type.Optional(Type.String({ maxLength: 280 }))
        }, { additionalProperties: false })
    ]), { minItems: 1, maxItems: 40 })
});

export interface CompileIdentity {
    owner: string;
    thread: string;
}

export function createCompileReportTool(
    getIdentity: () => CompileIdentity | undefined,
    objects: ObjectStore,
    readRunArtifacts: (identity: CompileIdentity, runId: string) => unknown[] | null,
    getContextSources: () => SourceRecord[],
    question: string | undefined,
    onCompiled?: (compiled: { object_id: string; title: string; owner_token: string }) => void,
    getPinnableRefs?: () => { run_id: string; artifact_index: number; title: string }[],
    run?: string
) {
    return defineTool({
        name: "compile_report",
        label: "Compile report",
        description: "Compose the analysis into a durable report document the user can edit in the composer and share. Use when the user asks to compile, assemble or turn the analysis into a report or brief, and when a multi-part analysis warrants a composed document on your own judgment. sections: text blocks carrying your narrative prose (grounded in this thread's evidence — figures must trace to tool results exactly as in submit_answer, and ungrounded claims reject the compile) and artifact pins referencing artifacts from PRIOR submitted turns in this thread by run_id and artifact_index (both are listed in the prior-submission specs in your context). The compile never replaces your answer: always submit_answer as well, since the chat answer is the analysis and the report is its durable form. The output is a draft the user edits — you never share it.",
        parameters: compileReportSchema,
        async execute(_callId, args) {
            const identity = getIdentity();
            if (!identity)
                return { content: [{ type: "text", text: "Compilation is unavailable in this context — it requires a thread-backed session." }], details: undefined };
            const input = args as { title: string; intro?: string; sections: ({ kind: "text"; heading?: string; body: string } | { kind: "artifact"; run_id: string; artifact_index: number; note?: string })[] };
            const owner = namespacedOwner(identity.owner);
            const artifactCache = new Map<string, unknown[] | null>();
            const resolvedArtifacts = (runId: string): unknown[] | null => {
                if (!artifactCache.has(runId))
                    artifactCache.set(runId, readRunArtifacts(identity, runId));
                return artifactCache.get(runId) ?? null;
            };
            const badRefs: string[] = [];
            for (const section of input.sections) {
                if (section.kind !== "artifact")
                    continue;
                const artifacts = resolvedArtifacts(section.run_id);
                if (!artifacts?.[section.artifact_index] || typeof artifacts[section.artifact_index] !== "object")
                    badRefs.push(`${section.run_id}#${section.artifact_index}`);
            }
            if (badRefs.length > 0)
                return { content: [{ type: "text", text: `Compile rejected — artifact references that do not resolve in this thread: ${badRefs.join(", ")}. Use only run_id/artifact_index pairs from the prior-submission specs in your context.` }], details: undefined };
            const artifactSections = input.sections.filter(section => section.kind === "artifact");
            if (artifactSections.length === 0 && getPinnableRefs) {
                const refs = getPinnableRefs();
                if (refs.length > 0) {
                    const examples = refs.slice(0, 6).map(ref => `${ref.run_id}#${ref.artifact_index} (${ref.title})`).join("; ");
                    return { content: [{ type: "text", text: `Compile rejected — no artifact pins, but this thread has ${refs.length} artifact(s) from prior turns that a report should embed rather than narrate around: ${examples}. Pin the artifacts the analysis is built on as {kind:"artifact"} sections (a report carrying only prose is warranted only when the thread produced no artifacts), then compile again.` }], details: undefined };
                }
            }
            const textSections = input.sections.filter((section): section is { kind: "text"; heading?: string; body: string } => section.kind === "text");
            const sources = getContextSources();
            const audit = auditAnswerNumbers(
                { blocks: textSections.map(section => ({ text: section.body, anchors: [] as [] })), artifacts: [] },
                sources,
                question
            );
            if (audit.unsupported_claims.length > 0)
                return { content: [{ type: "text", text: `Compile rejected — narrative sections carry figures that trace to no tool output: ${audit.unsupported_claims.slice(0, 4).join("; ")}. Ground every number in the thread's evidence or drop it, exactly as in submit_answer.` }], details: undefined };
            const reportSections = input.sections.map(section => {
                if (section.kind === "text")
                    return { kind: "text", ...(section.heading ? { heading: section.heading } : {}), body: section.body, authored: "agent" };
                const artifacts = resolvedArtifacts(section.run_id)!;
                const artifact = artifacts[section.artifact_index] as Record<string, unknown>;
                const artifactTitle = typeof artifact?.title === "string" ? artifact.title.slice(0, 200) : "analysis artifact";
                const minted = objects.create({
                    kind: "artifact_ref",
                    owner,
                    title: artifactTitle,
                    payload: { run_id: section.run_id, artifact_index: section.artifact_index, thread: identity.thread, owner }
                }, agentRevision(run));
                objects.writeArtifactSnapshot(minted.object_id, {
                    artifact,
                    evidence: artifactEvidence(artifact, sources),
                    captured_at: new Date().toISOString()
                });
                return { kind: "pin", object_id: minted.object_id, ...(section.note ? { note: section.note } : {}) };
            });
            const title = input.title.trim().slice(0, 200);
            const report = objects.create({
                kind: "report",
                owner,
                title,
                payload: {
                    ...(input.intro ? { intro: input.intro } : {}),
                    sections: reportSections
                }
            }, agentRevision(run));
            onCompiled?.({ object_id: report.object_id, title, owner_token: report.owner_token });
            return { content: [{ type: "text", text: `Report draft compiled: "${input.title}" with ${reportSections.length} section(s), object ${report.object_id}. The user edits it in the composer at /compose?id=${report.object_id}. Tell them it exists — then submit your answer as usual.` }], details: { object_id: report.object_id } };
        }
    });
}
