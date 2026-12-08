import type { ServerResponse } from "node:http";
import { encodeEvent, type ProductEvent } from "./analyst.js";

export async function writeChatEventStream(input: {
    res: ServerResponse;
    events: AsyncIterable<ProductEvent>;
    detached: () => boolean;
    resetHeartbeat: () => void;
    aborted: () => boolean;
}): Promise<void> {
    let abnormal = false;
    let terminalOutcomeWritten = false;
    let graphEndWritten = false;
    try {
        for await (const event of input.events) {
            if (event.type === "failure" || event.type === "final_answer")
                terminalOutcomeWritten = true;
            if (event.type === "graph_end")
                graphEndWritten = true;
            if (!input.detached()) {
                input.res.write(encodeEvent(event));
                input.resetHeartbeat();
            }
        }
    }
    catch (streamError) {
        abnormal = true;
        if (!terminalOutcomeWritten && !input.res.destroyed && !input.res.writableEnded) {
            terminalOutcomeWritten = true;
            const message = streamError instanceof Error ? streamError.message.slice(0, 200) : "stream failed";
            input.res.write(encodeEvent({ type: "failure", data: { kind: "stream_error", message } }));
        }
    }
    if (!terminalOutcomeWritten && !input.res.destroyed && !input.res.writableEnded && input.aborted()) {
        abnormal = true;
        terminalOutcomeWritten = true;
        input.res.write(encodeEvent({ type: "failure", data: { kind: "timeout", message: "The run timed out before finishing." } }));
    }
    if (abnormal && !graphEndWritten && !input.res.destroyed && !input.res.writableEnded) {
        graphEndWritten = true;
        input.res.write(encodeEvent({ type: "graph_end", data: {} }));
    }
}
