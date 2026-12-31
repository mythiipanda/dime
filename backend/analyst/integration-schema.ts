import { Type, type Static } from "typebox";

const closed = { additionalProperties: false };
const label = (maxLength = 160) => Type.String({ minLength: 1, maxLength, pattern: "\\S" });
const project = label(80);
const id = Type.String({ pattern: "^[0-9a-f]{32}$" });
const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const link = label(2048);
const localFile = Type.String({ minLength: 4, maxLength: 699052, pattern: "^[A-Za-z0-9+/]+={0,2}$" });
const selection = Type.Optional(label(150));
const fileKind = Type.Union([
    Type.Literal("csv"), Type.Literal("tsv"), Type.Literal("xlsx"),
    Type.Literal("pdf"), Type.Literal("md"), Type.Literal("txt"),
]);
export type LocalFileKind = Static<typeof fileKind>;
const remoteKind = Type.Union([Type.Literal("drive"), Type.Literal("slack"), Type.Literal("notion")]);
const timecode = Type.String({ pattern: "^(?:\\d{1,3}:)?[0-5]?\\d:[0-5]\\d$" });
const localFilm = Type.Object({
    kind: Type.Literal("film"),
    file_name: Type.String({ minLength: 1, maxLength: 255, pattern: "^(?!\\.{1,2}$)(?=.*\\S)[^/\\\\:\\x00-\\x1f\\x7f]+$" }),
    file_size: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
    file_modified: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
    timecode, notes: label(16000),
}, closed);
const source = Type.Union([
    Type.Object({ kind: fileKind, data: localFile, selection, url: Type.Optional(link) }, closed),
    Type.Object({ kind: Type.Literal("film"), url: link, timecode, notes: label(16000) }, closed),
    localFilm,
    Type.Object({ kind: Type.Literal("note"), notes: label(16000), url: Type.Optional(link) }, closed),
    Type.Object({ kind: remoteKind, url: link, selection }, closed),
    Type.Object({ kind: Type.Literal("sheets"), url: link, selection: label(150) }, closed),
]);
const destination = Type.Union([
    Type.Object({ kind: remoteKind, url: link }, closed),
    Type.Object({ kind: Type.Literal("sheets"), url: link, selection: label(150) }, closed),
]);
export const integrationRequestSchema = Type.Union([
    Type.Object({ action: Type.Literal("connections") }, closed),
    Type.Object({ action: Type.Literal("list"), project_id: Type.Optional(project) }, closed),
    Type.Object({ action: Type.Literal("get"), id, revision: Type.Optional(revision) }, closed),
    Type.Object({
        action: Type.Literal("import"), project_id: project, title: label(),
        require_spreadsheet: Type.Optional(Type.Boolean({
            description: "Require CSV, TSV, Excel, Google Sheets or a Drive table with at least two parsed columns. An unsuitable selection returns 422 without saving a source.",
        })),
        source,
    }, closed),
    Type.Object({ action: Type.Literal("preview_refresh"), id, revision, data: localFile }, closed),
    Type.Object({ action: Type.Literal("refresh"), id, revision, title: Type.Optional(label()), data: Type.Optional(localFile), notes: Type.Optional(label(16000)) }, closed),
    Type.Object({ action: Type.Literal("preview"), destination, title: label(), text: label(32000) }, closed),
    Type.Object({ action: Type.Literal("confirm"), ticket: Type.String({ pattern: "^[a-f0-9]{64}$" }), confirmed: Type.Literal(true) }, closed),
]);
export type ImportSource = Static<typeof source>;
export type Destination = Static<typeof destination>;
export type Cell = string | number | boolean | null;
type SourceRow = Record<string, Cell>;
export type SourceData = { columns: string[]; rows: SourceRow[]; selection: string };
export type SourceSummary = {
    id: string;
    project_id: string;
    title: string;
    kind: ImportSource["kind"];
    url: string | null;
    selection: string;
    revision: number;
    created_at: string;
    updated_at: string;
    row_count: number;
    columns: string[];
};
export type SourceSnapshot = SourceSummary & { rows: SourceRow[] };
export class IntegrationError extends Error {
    constructor(readonly status: number, message: string) { super(message); }
}
