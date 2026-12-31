import { randomUUID } from "node:crypto";
import { decodeUpload, readFileTable, tableData } from "./integration-files.js";
import { credential, linkId, remote, safeLink, sheetEndpoint } from "./integration-remote.js";
import { IntegrationError, type Destination, type ImportSource, type SourceData } from "./integration-schema.js";

function notesData(notes: unknown, selection: string): SourceData {
    if (typeof notes !== "string" || !notes.trim() || notes.length > 32000 || notes.includes("\0"))
        throw new IntegrationError(422, "Choose a nonempty text source up to 32,000 characters.");
    return { columns: ["notes"], rows: [{ notes }], selection };
}

async function readDrive(id: string, selection: string, python: string, api: ReturnType<typeof remote>) {
    const endpoint = `https://www.googleapis.com/drive/v3/files/${id}`;
    const file = await api.json(`${endpoint}?fields=id,mimeType,name`);
    if (file.id !== id || typeof file.name !== "string")
        throw new IntegrationError(502, "Could not identify that Drive file.");
    const doc = file.mimeType === "application/vnd.google-apps.document";
    const suffix = file.name.toLowerCase().split(".").pop();
    if (selection && (doc || suffix !== "xlsx"))
        throw new IntegrationError(422, "Only Excel files support a sheet or range. Clear the selection to import this file.");
    if (!doc && (suffix === "csv" || suffix === "tsv" || suffix === "xlsx")) {
        const bytes = await api.bytes(`${endpoint}?alt=media`);
        return readFileTable(python, suffix, bytes, selection);
    }
    if (doc || suffix === "md" || suffix === "txt" || file.mimeType === "text/plain") {
        const data = await api.bytes(doc ? `${endpoint}/export?mimeType=text%2Fplain` : `${endpoint}?alt=media`);
        return notesData(data.toString("utf8"), "");
    }
    throw new IntegrationError(422, "Select a Drive CSV, TSV, XLSX, text file or Google Doc. For Google Sheets use the Sheets option.");
}

async function readMessage(raw: string, channel: string, api: ReturnType<typeof remote>) {
    const url = safeLink(raw);
    const ts = url.pathname.replace(/^.*\/p(\d{10})(\d{6})\/?$/, "$1.$2");
    const parent = url.searchParams.get("thread_ts");
    const reply = parent && parent !== ts && /^\d{10}\.\d{6}$/.test(parent);
    const args = new URLSearchParams({ channel, latest: ts, oldest: ts, inclusive: "true", limit: "1" });
    if (reply) args.set("ts", parent);
    const data = await api.json(`https://slack.com/api/conversations.${reply ? "replies" : "history"}?${args}`);
    const message = Array.isArray(data.messages) && data.messages.find(item => item?.ts === ts);
    if (!message) throw new IntegrationError(404, "That exact message was unavailable. Check its link and channel access.");
    return notesData(message.text, ts);
}

export async function readSelection(
    source: ImportSource, python: string, env: NodeJS.ProcessEnv, request: typeof fetch, previousColumns?: string[],
): Promise<SourceData> {
    if ("url" in source && source.url) safeLink(source.url);
    switch (source.kind) {
        case "film": {
            if (source.notes.includes("\0")) throw new IntegrationError(422, "Use plain text in the film note.");
            if ("file_name" in source) {
                const { timecode, notes, file_name, file_size, file_modified } = source;
                const row = { timecode, notes, file_name, file_size, file_modified };
                return { columns: Object.keys(row), rows: [row], selection: timecode };
            }
            return { columns: ["timecode", "notes"], rows: [{ timecode: source.timecode, notes: source.notes }], selection: source.timecode };
        }
        case "note": return notesData(source.notes, "");
        case "csv":
        case "tsv":
        case "txt":
        case "md":
        case "pdf":
        case "xlsx": return readFileTable(python, source.kind, decodeUpload(source.data), source.selection, previousColumns);
        case "sheets": {
            const endpoint = sheetEndpoint(linkId(source.kind, source.url), source.selection);
            const response = await remote(env, request, source.kind).json(`${endpoint}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`);
            return tableData(response.values, source.selection);
        }
        case "drive": return readDrive(linkId(source.kind, source.url), source.selection ?? "", python, remote(env, request, source.kind));
        case "slack": return readMessage(source.url, linkId(source.kind, source.url), remote(env, request, source.kind));
        case "notion": {
            if (source.selection)
                throw new IntegrationError(422, "Dime imports the entire Notion page. Clear the selection or paste an excerpt as a note.");
            const id = linkId(source.kind, source.url);
            const page = await remote(env, request, source.kind).json(`https://api.notion.com/v1/pages/${id}/markdown`);
            if (page.truncated || (Array.isArray(page.unknown_block_ids) && page.unknown_block_ids.length))
                throw new IntegrationError(422, "Notion returned an incomplete page. Choose a smaller accessible page.");
            return notesData(page.markdown, "");
        }
    }
}

export function prepareExport(destination: Destination, title: string, text: string, env: NodeJS.ProcessEnv) {
    const id = linkId(destination.kind, destination.url, true);
    if (destination.kind === "sheets") sheetEndpoint(id, destination.selection, true);
    if (/[\r\n\0]/.test(title) || text.includes("\0")) throw new IntegrationError(422, "Use a single-line title and plain text.");
    if (destination.kind === "slack" && title.length + text.length + 2 > 4000)
        throw new IntegrationError(422, "Use up to 4,000 characters including the Slack message title.");
    credential(env, destination.kind, true);
    return { destination: { ...destination }, title, text };
}

export async function sendExport(preview: ReturnType<typeof prepareExport>, env: NodeJS.ProcessEnv, request: typeof fetch) {
    const { destination, title, text } = preview;
    const id = linkId(destination.kind, destination.url, true);
    const api = remote(env, request, destination.kind, true);
    const content = `${title}\n\n${text}`;
    const uncertain = () => new IntegrationError(502, "Delivery uncertain. Check the destination before trying again.");
    switch (destination.kind) {
        case "slack": {
            const sent = await api.json("https://slack.com/api/chat.postMessage", JSON.stringify({
                channel: id, text: content, mrkdwn: false, parse: "none", unfurl_links: false, unfurl_media: false,
            }));
            if (sent.channel !== id || !sent.ts) throw uncertain();
            break;
        }
        case "notion": {
            const characters = Array.from(content);
            const rich_text = [];
            for (let i = 0; i < characters.length; i += 1000) {
                rich_text.push({ type: "text", text: { content: characters.slice(i, i + 1000).join("") } });
            }
            const sent = await api.json(`https://api.notion.com/v1/blocks/${id}/children`,
                JSON.stringify({ children: [{ object: "block", type: "paragraph", paragraph: { rich_text } }] }));
            if (!Array.isArray(sent.results) || !sent.results.length) throw uncertain();
            break;
        }
        case "sheets": {
            const endpoint = sheetEndpoint(id, destination.selection, true);
            const result = await api.json(`${endpoint}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
                JSON.stringify({ values: [[title, text]] }));
            if (!result.updates || typeof result.updates !== "object" || !("updatedRows" in result.updates)
                || result.updates.updatedRows !== 1) throw uncertain();
            break;
        }
        case "drive": {
            const boundary = randomUUID();
            const metadata = JSON.stringify({ name: `${title}.txt`, parents: [id], mimeType: "text/plain" });
            const body = [`--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", metadata,
                `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "", text, `--${boundary}--`, ""].join("\r\n");
            const saved = await api.json("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
                body, `multipart/related; boundary=${boundary}`);
            if (!saved.id) throw uncertain();
            break;
        }
    }
}
