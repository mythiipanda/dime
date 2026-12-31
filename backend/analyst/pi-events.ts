import { Type, type Static } from "typebox";
import { sourceRecordSchema, type SourceRecord } from "./python-tools.js";
import { storedAnswerSubmissionSchema, type AnswerSubmission } from "./submit-tool.js";

export const RUN_CANCELLED = Symbol("explicit user stop");

const turnSchema = Type.Object({
    role: Type.Union([Type.Literal("user"), Type.Literal("assistant")]),
    content: Type.String(),
    reasoning: Type.Optional(Type.String())
});

export const analystContextSchema = Type.Object({
    q: Type.String({ minLength: 1 }), prompt: Type.Optional(Type.String({ minLength: 1 })),
    history: Type.Array(turnSchema, { maxItems: 24 }), model: Type.Unknown(), runTimeoutMs: Type.Optional(Type.Number({ minimum: 1 })),
    sources: Type.Optional(Type.Array(sourceRecordSchema)),
    submissions: Type.Optional(Type.Array(Type.Object({ run_id: Type.String(), submission: storedAnswerSubmissionSchema }, { additionalProperties: false }), { maxItems: 8 })),
    memoryDigest: Type.Optional(Type.String({ maxLength: 4000 })),
    evidenceCache: Type.Optional(Type.String()),
    cwd: Type.String(), agentDir: Type.String(),
    bridge: Type.Object({ python: Type.String(), cwd: Type.String(), env: Type.Record(Type.String(), Type.String()) }),
});

export type AnalystContext = Static<typeof analystContextSchema>;

export type AnalystEvent = {
    type: "token";
    text: string;
} | {
    type: "reasoning";
    text: string;
} | {
    type: "status";
    text: string;
} | {
    type: "tool_call";
    name: string;
    args?: unknown;
} | {
    type: "tool_result";
    name: string;
    status: "ok" | "fail";
    error?: string;
    guard?: string;
    rows?: number;
    result?: string;
    result_sha256?: string;
    result_bytes?: number;
    result_truncated?: boolean;
} | {
    type: "source";
    record: SourceRecord;
} | {
    type: "answer";
    text: string;
    submission?: AnswerSubmission;
    reasoning?: string;
    path?: string;
} | {
    type: "suggestions";
    items: string[];
} | {
    type: "custom_data";
    tables?: Array<Record<string, unknown>>;
    artifacts?: Array<Record<string, unknown>>;
    unverified_numbers?: Array<number | string>;
} | {
    type: "failure";
    kind: string;
    message: string;
} | {
    type: "client_abort";
} | {
    type: "usage";
    input: number;
    output: number;
    messages: number;
    generationMs: number;
    inputChars?: number;
    outputChars?: number;
    estInputTokens?: number;
    estOutputTokens?: number;
    usageSource?: string;
} | {
    type: "trace";
    trace: string;
    name?: string;
    input?: unknown;
    output?: unknown;
    status?: "ok" | "fail";
    latency_ms?: number;
    error?: string;
    span_id?: string;
    parent_span_id?: string;
    context?: Record<string, number>;
} | {
    type: "closed";
    pid?: number;
};
