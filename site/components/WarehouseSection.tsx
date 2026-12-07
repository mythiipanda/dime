"use client";

import { useState } from "react";
import { MotionConfig } from "motion/react";
import { CodeBlock } from "@/components/agents/code-block";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { Table, type TableColumn } from "@/components/motion/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/motion/tabs";

const QUERIES = [
  {
    id: "scoring",
    filename: "scoring_leaders.sql",
    meta: "10 rows · 6.4 ms · local DuckDB",
    sql: `SELECT
  p.player_name,
  p.team_abbr,
  ROUND(AVG(g.pts), 1) AS ppg,
  ROUND(AVG(g.ast), 1) AS apg,
  ROUND(
    SUM(g.pts) * 100.0
    / (2 * (SUM(g.fga) + 0.44 * SUM(g.fta))), 1
  ) AS ts_pct
FROM silver_boxscores g
JOIN silver_players p USING (player_id)
WHERE g.season = '2026-27'
GROUP BY 1, 2
HAVING COUNT(*) >= 15
ORDER BY ppg DESC
LIMIT 10;`,
  },
  {
    id: "apron",
    filename: "apron_exposure.sql",
    meta: "30 teams · 4.1 ms · local DuckDB",
    sql: `SELECT
  team_abbr,
  ROUND(SUM(cap_hit) / 1e6, 1) AS payroll_m,
  ROUND((207.8e6 - SUM(cap_hit)) / 1e6, 1)
    AS second_apron_room_m,
  COUNT(*) AS roster_count
FROM silver_contracts
WHERE season = '2026-27'
  AND is_active = TRUE
GROUP BY 1
ORDER BY payroll_m DESC
LIMIT 10;`,
  },
  {
    id: "wowy",
    filename: "wowy_splits.sql",
    meta: "5-man lineups · 8.2 ms · local DuckDB",
    sql: `SELECT
  lineup_label,
  team_abbr,
  ROUND(SUM(possessions), 0) AS poss,
  ROUND(
    (SUM(pts_for) - SUM(pts_against))
    * 100.0 / SUM(possessions), 1
  ) AS net_rtg
FROM silver_lineup_stints
WHERE season = '2026-27'
GROUP BY 1, 2
HAVING SUM(possessions) >= 250
ORDER BY net_rtg DESC
LIMIT 10;`,
  },
] as const;

type DatasetRow = {
  id: string;
  dataset: string;
  coverage: string;
  detail: string;
};

const DATASET_ROWS: DatasetRow[] = [
  {
    id: "pbp",
    dataset: "Play-by-play & possessions",
    coverage: "2016–27",
    detail: "live",
  },
  {
    id: "adv",
    dataset: "Advanced & efficiency",
    coverage: "84 cols",
    detail: "19 units",
  },
  {
    id: "cba",
    dataset: "CBA salary & apron ledger",
    coverage: "2026–32",
    detail: "30 teams",
  },
  {
    id: "shots",
    dataset: "Shot charts & play types",
    coverage: "2.4M shots",
    detail: "xy coords",
  },
  {
    id: "draft",
    dataset: "2027 NBA draft class",
    coverage: "60 prospects",
    detail: "college stats",
  },
  {
    id: "lineups",
    dataset: "Lineups & WOWY splits",
    coverage: "5-man",
    detail: "on/off",
  },
  {
    id: "awards",
    dataset: "Awards & All-NBA history",
    coverage: "7,362 rows",
    detail: "1955–26",
  },
];

const COLUMNS: TableColumn<DatasetRow>[] = [
  {
    key: "dataset",
    header: "Dataset",
    cell: (row) => (
      <span className="text-[13.5px] text-ink">{row.dataset}</span>
    ),
  },
  {
    key: "coverage",
    header: "Coverage",
    align: "right",
    cell: (row) => (
      <span className="inline-flex items-center justify-end gap-2 font-mono text-[12px] tabular-nums text-ink">
        <span>{row.coverage}</span>
        <span className="text-ink-3">· {row.detail}</span>
      </span>
    ),
  },
];

export function WarehouseSection() {
  const [queryId, setQueryId] = useState<(typeof QUERIES)[number]["id"]>("scoring");
  const activeQuery = QUERIES.find((q) => q.id === queryId) ?? QUERIES[0];

  return (
    <MotionConfig reducedMotion="user">
      <dl className="mt-12 grid grid-cols-2 border-y border-line sm:grid-cols-4 sm:divide-x sm:divide-line">
        <div className="py-6 pr-4 sm:px-6 sm:first:pl-0">
          <dt className="text-[12.5px] text-ink-2">Local DuckDB tables</dt>
          <dd className="mt-2 font-serif text-4xl font-normal tracking-[-0.025em] tabular-nums text-ink sm:text-[44px]">
            <AnimatedNumber value={79} duration={0.6} />
          </dd>
        </div>
        <div className="border-l border-line py-6 pl-5 sm:border-l-0 sm:px-6">
          <dt className="text-[12.5px] text-ink-2">Verified box-score rows</dt>
          <dd className="mt-2 font-serif text-4xl font-normal tracking-[-0.025em] tabular-nums text-ink sm:text-[44px]">
            <AnimatedNumber value={373093} duration={0.75} />
          </dd>
        </div>
        <div className="border-t border-line py-6 pr-4 sm:border-t-0 sm:px-6">
          <dt className="text-[12.5px] text-ink-2">Six-year NBA cap sheets</dt>
          <dd className="mt-2 font-serif text-4xl font-normal tracking-[-0.025em] tabular-nums text-ink sm:text-[44px]">
            <AnimatedNumber value={30} duration={0.55} />
          </dd>
        </div>
        <div className="border-t border-l border-line py-6 pl-5 sm:border-t-0 sm:border-l-0 sm:px-6 sm:pr-0">
          <dt className="text-[12.5px] text-ink-2">Median local SQL query</dt>
          <dd className="mt-2 font-serif text-4xl font-normal tracking-[-0.025em] tabular-nums text-ink sm:text-[44px]">
            <AnimatedNumber value={7} duration={0.5} />
            <span className="ml-1 font-sans text-[18px] font-normal text-ink-2">
              ms
            </span>
          </dd>
        </div>
      </dl>

      <div className="mt-10 grid items-stretch gap-6 lg:grid-cols-12">
        <div className="dime-sql flex min-w-0 lg:col-span-7">
          <div className="editorial-backdrop-slate flex h-full w-full flex-col overflow-hidden rounded-2xl">
            <div className="relative z-10 flex items-center justify-between gap-2 border-b border-line bg-black/25 px-3 py-2">
              <Tabs
                value={queryId}
                onValueChange={(v) => setQueryId(v as (typeof QUERIES)[number]["id"])}
                variant="pill"
              >
                <TabsList
                  aria-label="Sample DuckDB warehouse queries"
                  className="bg-transparent p-0"
                >
                  {QUERIES.map((q) => (
                    <TabsTrigger
                      key={q.id}
                      value={q.id}
                      className="min-h-[30px] rounded-md px-2.5 font-mono text-[11.5px] text-ink-2 data-[state=active]:text-ink"
                    >
                      {q.filename}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>
            <CodeBlock
              code={activeQuery.sql}
              language="sql"
              showLineNumbers
              maxHeight={390}
              wrap
              className="relative z-10 flex-1 rounded-none border-0 bg-transparent"
            />
            <div className="relative z-10 flex items-center justify-between border-t border-line bg-black/25 px-4 py-2.5 font-mono text-[11.5px] text-ink-2">
              <span>read-only · zero cloud lock-in</span>
              <span className="tabular-nums text-ink">{activeQuery.meta}</span>
            </div>
          </div>
        </div>

        <div className="flex min-w-0 lg:col-span-5">
          <div className="editorial-backdrop-bronze flex h-full w-full flex-col overflow-hidden rounded-2xl">
            <Table
              data={DATASET_ROWS}
              columns={COLUMNS}
              getRowId={(row) => row.id}
              height={468}
              className="relative z-10 flex-1 rounded-none border-0 bg-transparent"
            />
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
