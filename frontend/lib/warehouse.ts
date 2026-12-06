import { BACKEND } from "./chat";

export type WarehouseColumn = { name: string; type: string; unit: string | null; note: string | null; nullable: boolean | null };
export type WarehouseFreshness = { state: "recorded" | "partial" | "not_recorded"; last_fetch: string | null; data_through: string | null; sources: string[]; metadata_columns: { fetched_at: boolean; source: boolean; season: boolean } };
export type WarehouseCoverage = { season_count: number; season_min: string | null; season_max: string | null; data_through: string | null };
export type WarehouseTableSummary = { name: string; layer: "silver" | "gold"; row_count: number; column_count: number; columns: WarehouseColumn[]; freshness: WarehouseFreshness; coverage: WarehouseCoverage };
export type WarehouseCatalog = { ok: true; warehouse: { warehouse_id?: string; sha256?: string }; layers: Record<string, { available: boolean; table_count: number }>; tables: WarehouseTableSummary[]; metadata_scope: { kind: string; prefixes: string[]; excludes: string; units: string; freshness: string } };
export type TableDetail = { ok: true; table: string; layer: "silver" | "gold"; count: number; columns: WarehouseColumn[]; rows: Record<string, unknown>[]; seasons: string[]; last_fetch: string | null; data_through: string | null; sources: string[]; freshness: WarehouseFreshness; coverage: WarehouseCoverage; limit: number; offset: number; returned: number };
export type HomeSnapshot = { date: string; schedule: { available: boolean; table: string; games: Record<string, unknown>[]; next_date: string | null; seasons: string[]; last_fetch: string | null }; snapshot: { table: string; season: string | null; rows: { TEAM_NAME: string; GP: number; NET_RATING: number | null }[]; last_fetch: string | null } };

async function read<T>(path: string): Promise<T> {
  const response = await fetch(`${BACKEND}${path}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Could not read warehouse data");
  const result = await response.json();
  if (result.ok === false) throw new Error(result.error || "Warehouse data unavailable");
  return result as T;
}

export const getWarehouseCatalog = () => read<WarehouseCatalog>("/api/warehouse/tables");
export const getTableDetail = (table: string, season = "", offset = 0, limit = 50) => read<TableDetail>(`/api/warehouse/tables/${encodeURIComponent(table)}?season=${encodeURIComponent(season)}&offset=${offset}&limit=${limit}`);
export const getHomeSnapshot = () => read<HomeSnapshot>("/api/home");
