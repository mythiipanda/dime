import { Type, type Static } from "typebox";
import { dashboardPinSchema } from "./object-payloads.js";
import { defineTool } from "@earendil-works/pi-coding-agent";
import type { SourceRecord } from "./python-tools.js";
import { auditAnswerNumbers, auditNotebookSqlSeasonScope } from "./verify-answer.js";
import { agentRevision, type ObjectStore } from "./object-store.js";
import type { CompileIdentity } from "./compile-tool.js";
import { namespacedOwner } from "./product-store.js";
import { withProjectResult } from "./project-query-result.js";

const compileNotebookSchema = Type.Object({
    title: Type.String({ minLength: 1, maxLength: 160 }),
    cells: Type.Array(Type.Object({
        dashboard: Type.Optional(dashboardPinSchema),
        kind: Type.Union([Type.Literal("markdown"), Type.Literal("sql")]),
        source: Type.String({ minLength: 1, maxLength: 8000 })
    }, { additionalProperties: false }), { minItems: 1, maxItems: 40 })
});

export function createCompileNotebookTool(
    getIdentity: () => CompileIdentity | undefined,
    objects: ObjectStore,
    getContextSources: () => SourceRecord[],
    question: string | undefined,
    onCompiled?: (compiled: { object_id: string; title: string; owner_token: string }) => void,
    runId?: string
) {
    return defineTool({
        name: "compile_notebook",
        label: "Compile notebook",
        description: "Compose the analysis into a durable notebook — narrative markdown cells interleaved with executable sql cells the user can rerun, edit, fork and share. Use when the user asks for a notebook, a reproducible analysis, or a write-up they can rerun and build on. markdown cells carry your narrative prose (grounded in this thread's evidence exactly as in submit_answer — ungrounded figures reject the compile). For imports, first run query_project_source with versioned tables. Reuse the exact successful SQL, including quoted values, to save the rows and source versions. For warehouse queries, reuse successful sql_exec calls whenever they produced the evidence. Pin season scope explicitly for season-based queries — a this-season cell carries the exact season filter the chat evidence used; resolving 'latest' through max(season) on the hist tables or filtering nothing at all reruns to the completed-season population and the compile rejects it. The compile never replaces your answer: always submit_answer as well, since the chat answer is the analysis and the notebook is its durable form. For a dashboard, pin selected cells by setting dashboard with a short title and display auto, table, bar or metric. Never publish the draft. To change an existing notebook, use edit_notebook when available.",
        parameters: compileNotebookSchema,
        async execute(_callId, args) {
            const identity = getIdentity();
            if (!identity)
                return { content: [{ type: "text", text: "Compilation is unavailable in this context — it requires a thread-backed session." }], details: undefined };
            const input: Static<typeof compileNotebookSchema> = args;
            const owner = namespacedOwner(identity.owner);
            const markdownCells = input.cells.filter(cell => cell.kind === "markdown");
            if (markdownCells.length === 0)
                return { content: [{ type: "text", text: "Compile rejected — no markdown cells. A notebook without narrative is a query list; the markdown cells carry the analysis the sql cells evidence." }], details: undefined };
            const records = getContextSources();
            const audit = auditAnswerNumbers(
                { blocks: markdownCells.map(cell => ({ text: cell.source, anchors: [] as [] })), artifacts: [] },
                records,
                question
            );
            if (audit.unsupported_claims.length > 0)
                return { content: [{ type: "text", text: `Compile rejected — markdown cells carry figures that trace to no tool output: ${audit.unsupported_claims.slice(0, 4).join("; ")}. Ground every number in the thread's evidence or drop it, exactly as in submit_answer.` }], details: undefined };
            const sqlCells = input.cells.filter(cell => cell.kind === "sql");
            const priorSql = new Set<string>();
            for (const record of records) {
                const sql = typeof record.args?.sql === "string" ? record.args.sql.trim().replace(/\s+/g, " ").toLowerCase() : "";
                if (sql)
                    priorSql.add(sql);
            }
            let cells;
            try {
                cells = input.cells.map((cell, index) => withProjectResult({
                    ...cell, id: `cell-${index + 1}-${Math.random().toString(36).slice(2, 8)}`
                }, records));
            } catch (error) {
                const message = error instanceof Error ? error.message : "Review the imported queries before saving.";
                return { content: [{ type: "text", text: "Compile rejected — " + message }], details: undefined };
            }
            const freshSql = sqlCells.filter(cell => !priorSql.has(cell.source.trim().replace(/\s+/g, " ").toLowerCase()));
            if (sqlCells.length > 0 && freshSql.length === sqlCells.length && priorSql.size > 0)
                return { content: [{ type: "text", text: "Compile rejected — none of the sql cells reuse a query that actually ran in this thread. Reproducible cells should be the exact SQL from your successful sql_exec calls; write fresh SQL only when no ran query covers the evidence, and mix it with the verified ones." }], details: undefined };
            const seasonScopeFlags = auditNotebookSqlSeasonScope(question, input.cells);
            if (seasonScopeFlags.length > 0)
                return { content: [{ type: "text", text: `Compile rejected — ${seasonScopeFlags.join(" ")}. Fix the cell SQL so rerunning it resolves the same current-season population the answer used, then compile again.` }], details: undefined };
            const title = input.title.trim().slice(0, 160);
            const notebook = objects.create({
                kind: "notebook",
                owner,
                title,
                payload: { cells }
            }, agentRevision(runId));
            onCompiled?.({ object_id: notebook.object_id, title, owner_token: notebook.owner_token });
            return { content: [{ type: "text", text: `Notebook draft compiled: "${title}" with ${input.cells.length} cell(s), object ${notebook.object_id}. The user reruns and edits it in the notebook surface. Tell them it exists — then submit your answer as usual.` }], details: { object_id: notebook.object_id } };
        }
    });
}
