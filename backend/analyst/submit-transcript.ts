import { objectValue } from "./python-tools.js";
import { substantiveSubmissionBlocks, type AnswerSubmission } from "./submit-tool.js";

type TranscriptMessage = {
    role: string;
    content?: unknown;
    toolCallId?: unknown;
    toolName?: unknown;
    name?: unknown;
    isError?: unknown;
};

function transcriptContentText(content: unknown): string {
    if (typeof content === "string")
        return content;
    if (!Array.isArray(content))
        return "";
    return content.map(block => {
        const item = objectValue(block);
        return item?.type === "text" && typeof item.text === "string" ? item.text : "";
    }).join("");
}

function successfulSubmitAnswerPayloads(messages: ReadonlyArray<TranscriptMessage>): unknown[] {
    const calls = new Map<string, unknown>();
    const accepted: unknown[] = [];
    for (const message of messages) {
        if (message.role === "assistant" && Array.isArray(message.content)) {
            for (const rawBlock of message.content) {
                const block = objectValue(rawBlock);
                if (!block || block.type !== "toolCall" || block.name !== "submit_answer")
                    continue;
                const id = typeof block.id === "string" ? block.id : typeof block.toolCallId === "string" ? block.toolCallId : "";
                if (!id)
                    continue;
                let payload = block.arguments ?? block.args ?? block.input;
                if (typeof payload === "string") {
                    try {
                        payload = JSON.parse(payload);
                    }
                    catch {
                        continue;
                    }
                }
                if (payload !== undefined)
                    calls.set(id, payload);
            }
            continue;
        }
        if (message.role !== "toolResult" || message.isError === true)
            continue;
        const resultName = typeof message.toolName === "string" ? message.toolName : typeof message.name === "string" ? message.name : "";
        if (resultName && resultName !== "submit_answer")
            continue;
        const id = typeof message.toolCallId === "string" ? message.toolCallId : "";
        const payload = id ? calls.get(id) : undefined;
        if (payload === undefined)
            continue;
        if (!/^Answer submitted\b/.test(transcriptContentText(message.content).trim()))
            continue;
        accepted.push(payload);
    }
    return accepted.reverse();
}

export function validateSuccessfulTranscriptSubmission(
    messages: ReadonlyArray<TranscriptMessage>,
    validate: (input: unknown) => AnswerSubmission | undefined
): AnswerSubmission | undefined {
    for (const payload of successfulSubmitAnswerPayloads(messages)) {
        const validated = validate(payload);
        if (!validated)
            continue;
        const blocks = substantiveSubmissionBlocks(validated);
        if (blocks.length === 0)
            continue;
        return {
            ...validated,
            blocks,
            host_notes: [...(validated.host_notes ?? []), "submission recovered from the run's successful submit_answer call — later narration was not used as the answer"]
        };
    }
    return undefined;
}
