import type { Message } from "@earendil-works/pi-ai";

export interface CompactionOptions {
    keepRecentResults?: number;
    minChars?: number;
    headChars?: number;
}

const NEVER_COMPACT_TOOLS = new Set([
    "load_skill",
    "warehouse_schema",
    "submit_answer",
    "verify_answer_numbers",
    "run_status",
]);

function textOf(message: { content?: unknown }): string {
    const content = Array.isArray(message.content) ? message.content : [];
    return content
        .map((block) => (block && typeof block === "object" && (block as { type?: string }).type === "text"
            ? String((block as { text?: string }).text ?? "")
            : ""))
        .join("");
}

function hasImage(message: { content?: unknown }): boolean {
    const content = Array.isArray(message.content) ? message.content : [];
    return content.some((block) => block && typeof block === "object" && (block as { type?: string }).type === "image");
}

export function compactedResultText(toolName: string, originalText: string, headChars: number): string {
    const head = originalText.slice(0, headChars);
    return `[compacted tool result — ${toolName}, ${originalText.length} chars; re-issue the same call to re-fetch in full] head: ${head}`;
}

export function compactAgedToolResults(messages: Message[], options: CompactionOptions = {}): Message[] {
    const keepRecent = options.keepRecentResults ?? 3;
    const minChars = options.minChars ?? 1200;
    const headChars = options.headChars ?? 160;
    const resultIndexes: number[] = [];
    messages.forEach((message, index) => {
        if ((message as { role?: string }).role === "toolResult")
            resultIndexes.push(index);
    });
    const fresh = new Set(resultIndexes.slice(-keepRecent));
    let changed = false;
    const out = messages.map((message, index) => {
        if ((message as { role?: string }).role !== "toolResult")
            return message;
        if (fresh.has(index))
            return message;
        const toolName = String((message as { toolName?: string }).toolName ?? "");
        if (NEVER_COMPACT_TOOLS.has(toolName))
            return message;
        if (hasImage(message))
            return message;
        const text = textOf(message);
        if (text.length < minChars)
            return message;
        if (text.startsWith("[compacted tool result"))
            return message;
        changed = true;
        const compacted = compactedResultText(toolName, text, headChars);
        const content = [{ type: "text", text: compacted }];
        return { ...message, content } as Message;
    });
    return changed ? out : messages;
}
