import { IntegrationError, type Destination } from "./integration-schema.js";

type Provider = Destination["kind"];
const LIMIT = 524288;

function credentialName(provider: Provider, writing: boolean) {
    const key = provider === "drive" || provider === "sheets" ? "GOOGLE" : provider.toUpperCase();
    return `DIME_${key}_${writing ? "WRITE_" : ""}TOKEN`;
}

export function connectionStatus(env: NodeJS.ProcessEnv) {
    const access = (kind: Provider) => ({
        read: !!env[credentialName(kind, false)]?.trim(),
        write: !!env[credentialName(kind, true)]?.trim(),
    });
    return { drive: access("drive"), sheets: access("sheets"), slack: access("slack"), notion: access("notion") };
}

export function credential(env: NodeJS.ProcessEnv, provider: Provider, writing = false) {
    const name = credentialName(provider, writing);
    const token = env[name]?.trim();
    if (!token) throw new IntegrationError(503, `Set ${name} on the Dime host and restart it to enable this connection.`);
    return token;
}

export function safeLink(value: string) {
    let url: URL;
    try { url = new URL(value); }
    catch { throw new IntegrationError(422, "Enter a complete HTTPS link."); }
    const keys = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()];
    if (!/^https:\/\/[^/]/i.test(value) || url.protocol !== "https:" || url.port || url.username || url.password
        || /[\s\\\x00-\x1f]/.test(value) || keys.some(key =>
            /^(?:access_token|id_token|refresh_token|token|sig|signature|api[_-]?key|x-(?:amz|goog)-(?:signature|credential|security-token))$/i.test(key)))
        throw new IntegrationError(422, "Use an HTTPS link without credentials or access tokens.");
    return url;
}

export function linkId(provider: Provider, raw: string, writing = false) {
    const { hostname, pathname, hash, searchParams } = safeLink(raw);
    if (provider === "notion" && (hostname === "notion.so" || hostname.endsWith(".notion.so") || hostname.endsWith(".notion.site"))) {
        if (hash || [...searchParams.keys()].some(key => key !== "source" && key !== "pvs"))
            throw new IntegrationError(422, "Copy the Notion page link without a block, view or selection.");
        const match = /(?:\/|-)([a-f0-9]{8}-?(?:[a-f0-9]{4}-?){3}[a-f0-9]{12})\/?$/i.exec(pathname);
        if (match?.[1]) return match[1].replaceAll("-", "");
    }
    if (provider === "slack" && hostname.endsWith(".slack.com")) {
        const match = writing ? /^\/archives\/([CG][A-Z0-9]{7,15})\/?$/.exec(pathname)
            : /^\/archives\/([CG][A-Z0-9]{7,15})\/p\d{16}\/?$/.exec(pathname);
        if (match?.[1]) return match[1];
    }
    if (provider === "sheets" && hostname === "docs.google.com") {
        const sheet = /^\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,150})(?:\/(?:edit|view|preview)?)?$/.exec(pathname);
        if (sheet?.[1]) return sheet[1];
    }
    if (provider === "drive" && (hostname === "drive.google.com" || hostname === "docs.google.com")) {
        const path = writing ? /^\/drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]{10,150})\/?$/
            : /^\/(?:file|document)\/d\/([a-zA-Z0-9_-]{10,150})(?:\/(?:view|edit|preview)?)?$/;
        const match = path.exec(pathname);
        if (match?.[1]) return match[1];
    }
    const label = provider === "drive" ? writing ? "Drive folder" : "Drive file or Google Doc"
        : provider === "slack" ? writing ? "Slack channel" : "Slack message"
        : provider === "sheets" ? "Google spreadsheet" : "Notion page";
    throw new IntegrationError(422, `Use a direct ${label} link.`);
}

function columnNumber(column: string) {
    return [...column].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0);
}

export function sheetEndpoint(id: string, selection: string, writing = false) {
    const range = /^([^!\x00-\x1F]{1,100})!([A-Z]{1,3})([1-9]\d{0,5}):([A-Z]{1,3})([1-9]\d{0,5})$/.exec(selection);
    if (!range?.[2] || !range[4]) throw new IntegrationError(422, "Use a named sheet and a rectangular range like Rotation!A1:E100.");
    const cols = columnNumber(range[4]) - columnNumber(range[2]) + 1;
    const rows = Number(range[5]) - Number(range[3]) + 1;
    if (cols < 1 || cols > 50 || rows < 1 || rows > 1001 || cols * (rows - 1) > 20000 || (writing && cols !== 2))
        throw new IntegrationError(422, writing ? "Select two adjacent columns for the title and text." : "Choose a smaller range with at most 20,000 data cells.");
    return `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent(selection)}`;
}

export function remote(env: NodeJS.ProcessEnv, request: typeof fetch, provider: Provider, writing = false) {
    const token = credential(env, provider, writing);
    async function bytes(endpoint: string, body?: string, contentType = "application/json"): Promise<Buffer> {
        try {
            const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
            if (provider === "notion") headers["Notion-Version"] = "2026-12-01";
            if (body !== undefined) headers["Content-Type"] = contentType;
            const response = await request(endpoint, {
                method: body === undefined ? "GET" : provider === "notion" ? "PATCH" : "POST",
                headers, ...(body === undefined ? {} : { body }), redirect: "error", credentials: "omit", signal: AbortSignal.timeout(12_000),
            });
            if (!response.ok || !response.body) {
                await response.body?.cancel();
                throw new IntegrationError(502, `Provider returned ${response.status}. Check the link and access permissions.`);
            }
            const reader = response.body.getReader();
            const parts: Uint8Array[] = [];
            let size = 0;
            for (;;) {
                const next = await reader.read();
                if (next.done) return Buffer.concat(parts, size);
                size += next.value.length;
                if (size > LIMIT) {
                    await reader.cancel();
                    throw new IntegrationError(413, "Provider response exceeds 512 KiB. Select a smaller source.");
                }
                parts.push(next.value);
            }
        } catch (error) {
            if (error instanceof IntegrationError) throw error;
            throw new IntegrationError(502, writing ? "Delivery uncertain. Check the destination before trying again." : "The provider did not respond. Check the connection.");
        }
    }
    async function json(endpoint: string, body?: string, contentType?: string): Promise<Record<string, unknown>> {
        const data = await bytes(endpoint, body, contentType);
        let payload: unknown;
        try { payload = JSON.parse(data.toString("utf8")); }
        catch { throw new IntegrationError(502, "The provider returned an unreadable response."); }
        if (!payload || typeof payload !== "object" || Array.isArray(payload))
            throw new IntegrationError(502, "Unexpected provider response.");
        if (provider === "slack" && (!("ok" in payload) || payload.ok !== true))
            throw new IntegrationError(502, "Slack refused the request. Check channel access and token permissions.");
        return Object.fromEntries(Object.entries(payload));
    }
    return { json, bytes };
}
