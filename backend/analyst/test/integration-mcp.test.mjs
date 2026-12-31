import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { McpClient, StdioTransport } from "@earendil-works/pi-mcp";
import { resolvePython } from "../dist/host.js";

test("external MCP exposes only published reads and rejects direct calls to private tools", async t => {
    const cwd = mkdtempSync(join(tmpdir(), "dime-mcp-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const python = resolvePython(process.env);
    const path = join(cwd, "fixture.duckdb");
    const env = { PATH: process.env.PATH, HOME: cwd, DIME_WAREHOUSE: path, OPENBLAS_NUM_THREADS: "1" };
    execFileSync(python, ["-B", "-c", `
import duckdb, os
with duckdb.connect(os.environ["DIME_WAREHOUSE"]) as db:
    db.execute("""CREATE TABLE silver_boxscores AS SELECT 1610612738 AS TEAM_ID, 'BOS' AS teamTricode,
                '002000001' AS GAME_ID, '' AS comment, '2024-25' AS _season, 27 AS assists""")
`], { cwd, env });
    const original = readFileSync(path);
    const transport = new StdioTransport({
        command: python, args: ["-B", fileURLToPath(new URL("../integration_mcp.py", import.meta.url))],
        cwd, env, inheritEnv: false,
    });
    const client = new McpClient({ name: "dime-test", version: "1" });
    await client.connect(transport);
    try {
        const tools = await client.listTools();
        assert.deepEqual(tools.map(tool => tool.name).sort(), [
            "get_cap_table", "get_historical_leaders", "get_lineup_leaders",
            "get_player_ratings", "get_shot_chart", "get_team_leaders",
        ]);
        assert.ok(tools.every(tool => tool.annotations.readOnlyHint && !tool.inputSchema.additionalProperties));
        for (const name of ["product_save_chat", "product_runs", "sql_exec", "run_python", "web_search", "get_standings"]) {
            assert.equal((await client.callTool(name, {})).isError, true);
        }
        assert.equal((await client.callTool("get_team_leaders", { sql: "SELECT 1" })).isError, true);
        const read = await client.callTool("get_team_leaders", { stat_category: "AST", season: "2024-25" });
        assert.equal(read.isError, false, read.content[0].text);
        assert.equal(read.structuredContent.rows[0].AST, 27);
        assert.equal(read.structuredContent.meta.season, "2024-25");
        assert.deepEqual(JSON.parse(read.content[0].text), read.structuredContent);
    } finally {
        await client.close();
    }
    assert.deepEqual(readFileSync(path), original);
});
