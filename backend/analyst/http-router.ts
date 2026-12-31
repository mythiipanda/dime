import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { validationDetail } from "./http-validation.js";

export type HttpHandler = (context: {
    req: IncomingMessage;
    res: ServerResponse;
    url: URL;
    params: string[];
}) => Promise<void>;

export type HttpRoute = {
    method: string;
    pattern: RegExp;
    run: HttpHandler;
};

type HttpResponse = ServerResponse & { dimeGzipOk?: boolean };

export class HttpError extends Error {
    constructor(readonly status: number, readonly detail: unknown, readonly headers: Record<string, string> = {}) {
        super(typeof detail === "string" ? detail : "Request failed");
    }
}

const CORS_ALLOWED_METHODS = ["GET", "POST", "PATCH", "DELETE"];
const CORS_ALLOWED_METHODS_HEADER = CORS_ALLOWED_METHODS.join(", ");
const MAX_BODY_BYTES = Number(process.env.DIME_MAX_BODY_BYTES ?? 1_048_576);

export async function body(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of req) {
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += data.length;
        if (bytes > MAX_BODY_BYTES) {
            throw new HttpError(413, [validationDetail("payload_too_large", ["body"], `body exceeds ${MAX_BODY_BYTES} bytes`, null)]);
        }
        chunks.push(data);
    }
    try {
        return JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"));
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "JSON decode error";
        const match = /position (\d+)/.exec(message);
        const loc: (string | number)[] = match ? ["body", Number(match[1])] : ["body"];
        throw new HttpError(422, [validationDetail("json_invalid", loc, "JSON decode error", {}, { error: message })]);
    }
}

export function json(res: HttpResponse, value: unknown, status = 200) {
    const body = JSON.stringify(value);
    if (res.dimeGzipOk && body.length > 1024) {
        res.writeHead(status, { "content-type": "application/json", "content-encoding": "gzip" });
        res.end(gzipSync(body));
        return;
    }
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body);
}

function handleCors(req: IncomingMessage, res: ServerResponse, origins: readonly string[]): boolean {
    const origin = req.headers.origin;
    const wildcard = origins.includes("*");
    if (origin && wildcard)
        res.setHeader("access-control-allow-origin", "*");
    if (origin && ((!wildcard && origins.includes(origin)) || (wildcard && req.headers.cookie))) {
        res.setHeader("vary", "Origin");
        res.setHeader("access-control-allow-origin", origin);
    }
    if (origin && req.method === "OPTIONS" && req.headers["access-control-request-method"]) {
        if (!wildcard)
            res.setHeader("vary", "Origin");
        else
            res.removeHeader("vary");
        res.setHeader("access-control-allow-methods", CORS_ALLOWED_METHODS_HEADER);
        res.setHeader("access-control-max-age", "600");
        const requested = req.headers["access-control-request-headers"];
        if (requested)
            res.setHeader("access-control-allow-headers", requested);
        const failures = [];
        if (!wildcard && !origins.includes(origin))
            failures.push("origin");
        if (!CORS_ALLOWED_METHODS.includes(String(req.headers["access-control-request-method"])))
            failures.push("method");
        res.writeHead(failures.length ? 400 : 200, { "content-type": "text/plain; charset=utf-8" });
        res.end(failures.length ? "Disallowed CORS " + failures.join(", ") : "OK");
        return true;
    }
    return false;
}

function respondToError(res: ServerResponse, error: unknown) {
    if (res.headersSent) {
        res.end();
        return;
    }
    if (error instanceof HttpError) {
        for (const [name, value] of Object.entries(error.headers))
            res.setHeader(name, value);
        json(res, { detail: error.detail }, error.status);
    }
    else {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        res.end("Internal Server Error");
    }
}

export function createRouteServer(routes: readonly HttpRoute[], origins: readonly string[]) {
    async function dispatch(req: IncomingMessage, res: HttpResponse) {
        if (handleCors(req, res, origins))
            return;
        const url = new URL(req.url ?? "/", "http://localhost");
        const found = routes.find(route => route.method === req.method && route.pattern.test(url.pathname));
        if (!found) {
            const knownPath = routes.some(route => route.pattern.test(url.pathname));
            throw new HttpError(knownPath ? 405 : 404, knownPath ? "Method Not Allowed" : "Not Found");
        }
        const match = found.pattern.exec(url.pathname);
        res.dimeGzipOk = (req.headers["accept-encoding"] ?? "").includes("gzip");
        await found.run({ req, res, url, params: match?.slice(1).map(decodeURIComponent) ?? [] });
    }

    return createServer((req, res) => {
        void dispatch(req, res).catch(error => respondToError(res, error));
    });
}
