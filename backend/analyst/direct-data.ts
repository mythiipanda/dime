import type { SourceData } from "./integration-schema.js";
import { McpClient, StdioTransport } from "@earendil-works/pi-mcp";
import { fileURLToPath } from "node:url";
import { closeBridgeProcess } from "./pi-terminal.js";
import { objectValue, type PythonToolsOptions } from "./python-tools.js";
export type DirectOperations = {
    product_board_metrics: Record<string, never>;
    product_board_fill: { payload: Record<string, unknown> };
    product_board_seed: { payload: Record<string, unknown> };
    product_comparison_board_evaluate: { payload: Record<string, unknown> };
    product_lineup_search: { query: string; season: string; team: string; limit: number };
    product_table_detail: { table: string; season: string; offset: number; limit: number };
    product_warehouse_catalog: Record<string, never>;
    product_home: Record<string, never>;
    product_save_chat: {
        thread: string;
        role: string;
        content: string;
        owner: string;
    };
    product_save_run: {
        thread: string;
        question: string;
        answer: string;
        owner: string;
        run_id: string;
        duration_ms?: number;
        reasoning?: string;
    };
    product_threads: {
        owner: string;
        query?: string;
        archived?: string;
        width?: number;
    };
    product_thread_detail: {
        thread: string;
        owner: string;
    };
    product_archive_thread: {
        thread: string;
        owner: string;
        archived: boolean;
    };
    product_rename_thread: {
        thread: string;
        title: string;
        owner: string;
    };
    product_runs: {
        thread: string;
        owner: string;
    };
    product_warehouse_identity: Record<string, never>;
    product_warehouse_health: Record<string, never>;
    product_dataset: {
        name: string;
        season: string;
        player_id: number;
        team_id: number;
        game_id: string;
        game_date: string;
        stat: string;
        ids: string;
        player_a: string;
        player_b: string;
        fmt: string;
    };
    product_freshness: Record<string, never>;
    product_rerun: {
        sql: string;
        inspect_sources?: boolean;
        source_tables?: Record<string, Pick<SourceData, "columns" | "rows">>;
        offset?: number;
        limit?: number;
    };
    product_resolve: {
        query: string;
    };
    product_trade: {
        team_a: string;
        players_a: string;
        team_b: string;
        players_b: string;
        season: string;
        evaluation_date: string;
    };
    product_trade_partners: {
        player: string;
        season: string;
        teams: string;
        max_packages: number;
        evaluation_date: string;
    };
    product_trade_assets: {
        team: string;
        season: string;
    };
    product_morning: {
        team: string;
        season: string;
    };
    product_draft: {
        team: string;
        season: string;
    };
    product_prospect_compare: {
        prospect_names: string;
        draft_year: string;
    };
    product_debate: {
        a: string;
        b: string;
        season: string;
    };
    product_today: {
        season: string;
    };
    product_matchups: {
        season: string;
    };
    product_awards: {
        season: string;
    };
    product_cap_sheet: {
        team: string;
        season: string;
    };
    product_league_cap_explorer: {
        season: string;
    };
    product_cap_scenario_eval: {
        payload: Record<string, unknown>;
    };
    product_cap_projection: {
        payload: Record<string, unknown>;
    };
    product_scout_dossier: {
        team: string;
        opponent: string;
        season: string;
    };
    product_trade_legs: {
        legs: string;
        season: string;
        tpes: string;
        evaluation_date: string;
    };
    product_history_career: {
        player: string;
    };
    product_history_era_comps: {
        player_id: number;
        season: string;
        k: number;
        start_season: string;
        end_season: string;
        player: string;
    };
    product_history_leaders: {
        season: string;
        category: string;
    };
    product_briefing: {
        season: string;
    };
    product_watchlist: {
        season: string;
    };
    product_watchlist_add: {
        entity_type: string;
        entity_id: string;
        season: string;
    };
    product_watchlist_remove: {
        entity_type: string;
        entity_id: string;
    };
    product_movers: {
        season: string;
        days: number;
    };
    product_compare: {
        players: string;
        season: string;
    };
    product_shot_chart: {
        player: string;
        team: string;
        season: string;
        playoffs: boolean;
        opponent: string;
    };
};
async function connectBridgeOnce(options: PythonToolsOptions) {
    const transport = new StdioTransport({ command: options.python, args: ["-B", fileURLToPath(new URL("../python_tools.py", import.meta.url))], cwd: options.cwd, env: options.env, inheritEnv: false, maxStderrBytes: 65536 });
    const client = new McpClient({ name: "dime-product", version: "1", requestTimeoutMs: 360000 });
    try {
        await client.connect(transport);
    }
    catch (error) {
        await client.close();
        throw error;
    }
    return {
        async call<N extends keyof DirectOperations>(name: N, args: DirectOperations[N], signal?: AbortSignal) {
            const result = await client.callTool(name, args, signal === undefined ? {} : { signal });
            if (result.isError)
                throw new Error("Data operation failed: " + result.content.flatMap(item => item.type === "text" ? [item.text] : []).join("\n").slice(0, 400));
            const text = result.content.flatMap(item => item.type === "text" ? [item.text] : []).join("\n");
            const value: unknown = result.structuredContent ?? JSON.parse(text);
            const object = objectValue(value);
            if (!object)
                throw new Error("Invalid data operation result");
            return object;
        },
        close: () => client.close(),
        pid: transport.pid,
    };
}
function isBridgeDeath(error: unknown): boolean {
    if (!(error instanceof Error))
        return false;
    if (error.constructor.name === "McpConnectionClosedError")
        return true;
    const message = error.message.toLowerCase();
    return message.includes("mcp client is closed") || message.includes("connection closed") || message.includes("channel closed");
}
export async function connectDirectData(options: PythonToolsOptions) {
    let bridge = await connectBridgeOnce(options);
    let reconnecting: Promise<void> | null = null;
    const reconnect = () => {
        if (!reconnecting) {
            reconnecting = (async () => {
                const stale = bridge;
                await closeBridgeProcess(stale.pid === undefined ? { close: () => stale.close() } : { close: () => stale.close(), pid: stale.pid });
                bridge = await connectBridgeOnce(options);
            })().finally(() => {
                reconnecting = null;
            });
        }
        return reconnecting;
    };
    return {
        async call<N extends keyof DirectOperations>(name: N, args: DirectOperations[N], signal?: AbortSignal) {
            try {
                return await bridge.call(name, args, signal);
            }
            catch (error) {
                if (!isBridgeDeath(error))
                    throw error;
                await reconnect();
                return await bridge.call(name, args, signal);
            }
        },
        close: async () => {
            await bridge.close();
        },
    };
}
export type DirectData = Awaited<ReturnType<typeof connectDirectData>>;
