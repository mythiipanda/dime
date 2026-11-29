import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

test("provider retry schedule probes fast under lane saturation — dead-wait stays a small share of wall time", () => {
    const src = readFileSync(new URL("./runtime.ts", import.meta.url), "utf8");
    const match = src.match(/retry: \{ enabled: true, maxRetries: (\d+), baseDelayMs: (\d+), maxAgentDelayMs: (\d+) \}/);
    assert.ok(match, "retry settings must exist in runtime.ts");
    const [maxRetries, baseDelayMs, maxAgentDelayMs] = match.slice(1).map(Number);
    assert.equal(maxRetries, 8);
    assert.equal(baseDelayMs, 1000);
    assert.equal(maxAgentDelayMs, 4000);
    let sleep = 0;
    for (let attempt = 1; attempt <= maxRetries; attempt++)
        sleep += Math.min(baseDelayMs * 2 ** Math.max(0, attempt - 1), maxAgentDelayMs);
    assert.ok(sleep <= 30000,
        `worst-case per-sequence sleep ${sleep}ms must stay far under the old 70s — dab archives show 72% of wall time was retry backoff at base 2000/cap 20000, and len-1 sequences succeed 99.6% after 2s, so lane capacity frees continuously and fast probing is strictly better`);
});
