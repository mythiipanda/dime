import { randomBytes } from "node:crypto";
import { Value } from "typebox/value";
import { IntegrationError, integrationRequestSchema, type ImportSource, type SourceSnapshot } from "./integration-schema.js";
import { IntegrationStore, serializeSourceRows } from "./integration-store.js";
import { connectionStatus } from "./integration-remote.js";
import { prepareExport, readSelection, sendExport } from "./integration-providers.js";

export { IntegrationError } from "./integration-schema.js";
export { IntegrationStore, integrationStorePath } from "./integration-store.js";

function repeatSource(prior: SourceSnapshot, data?: string, notes?: string): ImportSource {
    const { kind, selection, url } = prior;
    if (kind === "csv" || kind === "tsv" || kind === "xlsx" || kind === "pdf" || kind === "md" || kind === "txt") {
        if (!data || notes) throw new IntegrationError(422, "Select the updated file.");
        return { kind, data, selection, ...(url ? { url } : {}) };
    }
    if (data) throw new IntegrationError(422, "This source does not accept files.");
    if (kind === "note" || kind === "film") {
        if (!notes) throw new IntegrationError(422, "Provide the revised notes.");
        if (kind === "note") return { kind, notes, ...(url ? { url } : {}) };
        if (url) return { kind, notes, url, timecode: selection };
        const { file_name, file_size, file_modified } = prior.rows[0] ?? {};
        if (typeof file_name === "string" && typeof file_size === "number" && typeof file_modified === "number")
            return { kind, notes, timecode: selection, file_name, file_size, file_modified };
    }
    if (!url || notes || kind === "film") throw new IntegrationError(422, "Refresh the original link.");
    return { kind, url, selection };
}

type Pending = { owner: string; expires: number; preview: ReturnType<typeof prepareExport> };

export class IntegrationService {
    private readonly pending = new Map<string, Pending>();

    constructor(
        readonly store: IntegrationStore,
        private env: NodeJS.ProcessEnv,
        private readonly python: string,
        private readonly request: typeof fetch = fetch,
    ) {}

    replaceCredentials(env: NodeJS.ProcessEnv) {
        // A preview may only be sent with the account it was prepared for.
        this.pending.clear();
        this.env = env;
    }

    async handle(owner: string, input: unknown, canUseProject: (projectId: string) => boolean) {
        if (!owner.trim() || owner.length > 80) throw new IntegrationError(401, "Owner identity required.");
        if (!Value.Check(integrationRequestSchema, input))
            throw new IntegrationError(422, "Check the source, selection and required fields.");
        const requireAccess = (id: string) => {
            if (!canUseProject(id)) throw new IntegrationError(404, "Project unavailable.");
        };
        switch (input.action) {
            case "connections":
                return { connections: connectionStatus(this.env) };
            case "list": {
                if (input.project_id) requireAccess(input.project_id);
                const sources = this.store.list(owner, input.project_id).filter(item => canUseProject(item.project_id));
                return { sources };
            }
            case "get":
            case "preview_refresh":
            case "refresh": {
                const saved = this.store.get(owner, input.id, input.action === "get" ? input.revision : undefined);
                if (!saved) throw new IntegrationError(404, "Source unavailable.");
                requireAccess(saved.project_id);
                if (input.action === "get") return { source: saved };
                if (saved.revision !== input.revision)
                    throw new IntegrationError(409, "The source changed. Reopen it before refreshing.");
                if (input.action === "preview_refresh" && !["csv", "tsv", "xlsx"].includes(saved.kind))
                    throw new IntegrationError(422, "Preview a replacement CSV, TSV or Excel file.");
                const spec = repeatSource(saved, input.data, input.action === "refresh" ? input.notes : undefined);
                const data = await readSelection(spec, this.python, this.env, this.request, saved.columns);
                requireAccess(saved.project_id);
                if (input.action === "preview_refresh") {
                    serializeSourceRows(data.rows);
                    if (this.store.get(owner, saved.id)?.revision !== saved.revision)
                        throw new IntegrationError(409, "The source changed. Review the latest version.");
                    return { preview: { id: saved.id, revision: saved.revision, columns: data.columns, row_count: data.rows.length } };
                }
                return { source: this.store.save(owner, { project_id: saved.project_id, title: input.title?.trim() ?? saved.title,
                    kind: saved.kind, url: saved.url, ...data }, saved) };
            }
            case "import": {
                requireAccess(input.project_id);
                const { kind } = input.source;
                if (input.require_spreadsheet && !["csv", "tsv", "xlsx", "sheets", "drive"].includes(kind))
                    throw new IntegrationError(422, "Choose a spreadsheet. Add documents and notes in Sources.");
                const data = await readSelection(input.source, this.python, this.env, this.request);
                requireAccess(input.project_id);
                if (input.require_spreadsheet && data.columns.length < 2) {
                    if (kind === "drive")
                        throw new IntegrationError(422, "Choose a Drive CSV, TSV or Excel file with at least two columns. Add documents in Sources.");
                    if (kind === "csv" || kind === "tsv")
                        throw new IntegrationError(422, "Include at least two columns. Use commas in CSV files or tabs in TSV files.");
                    throw new IntegrationError(422, "Choose a sheet or range with at least two columns.");
                }
                return { source: this.store.save(owner, { project_id: input.project_id, title: input.title.trim(),
                    kind, url: "url" in input.source ? input.source.url ?? null : null, ...data }) };
            }
            case "preview": {
                const preview = prepareExport(input.destination, input.title.trim(), input.text, this.env);
                const now = Date.now();
                for (const [key, entry] of this.pending) if (entry.expires <= now) this.pending.delete(key);
                if (this.pending.size >= 100) throw new IntegrationError(429, "Too many open previews. Try again in five minutes.");
                const ticket = randomBytes(32).toString("hex");
                const expires = now + 300_000;
                this.pending.set(ticket, { owner, preview: structuredClone(preview), expires });
                return { ticket, expires_at: new Date(expires).toISOString(), ...preview };
            }
            case "confirm": {
                const pending = this.pending.get(input.ticket);
                if (!pending || pending.owner !== owner || pending.expires <= Date.now())
                    throw new IntegrationError(409, "Preview unavailable or already used. Review the export again.");
                this.pending.delete(input.ticket);
                await sendExport(pending.preview, this.env, this.request);
                return { sent: true };
            }
        }
    }
}
