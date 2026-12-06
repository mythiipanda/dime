"use client";

import { useEffect, useState } from "react";
import { Check, ChevronDown, Database, Pause, Play, Scale, Target, Users } from "lucide-react";

type DemoTabId = "lineups" | "trade" | "shots";

interface SourceRow {
  id: string;
  label: string;
  cols: string[];
}

const LINEUP_ROWS: SourceRow[] = [
  {
    id: "1",
    label: "White, Holiday, Brown, Tatum, Porzingis",
    cols: ["412", "124.2", "112.4", "+11.8"],
  },
  {
    id: "2",
    label: "White, Holiday, Brown, Tatum, Horford",
    cols: ["538", "118.9", "112.5", "+6.4"],
  },
  {
    id: "3",
    label: "Pritchard, White, Brown, Tatum, Kornet",
    cols: ["286", "116.3", "112.2", "+4.1"],
  },
];

const SHOT_ROWS: SourceRow[] = [
  { id: "1", label: "Restricted area", cols: ["29.4%", "69.8%", "+4.2%"] },
  { id: "2", label: "Short midrange (4-14 ft)", cols: ["31.2%", "54.6%", "+9.1%"] },
  { id: "3", label: "Long midrange (14-22 ft)", cols: ["17.8%", "48.3%", "+6.4%"] },
  { id: "4", label: "Above-the-break 3", cols: ["16.9%", "36.8%", "+1.1%"] },
];

const TABS: { id: DemoTabId; label: string; icon: typeof Users }[] = [
  { id: "lineups", label: "Lineups & On/Off", icon: Users },
  { id: "trade", label: "2026-27 Trade Check", icon: Scale },
  { id: "shots", label: "Shot Zones", icon: Target },
];

export function HeroWorkbench() {
  const [activeTab, setActiveTab] = useState<DemoTabId>("lineups");
  const [activeCitation, setActiveCitation] = useState<string>("1");
  const [showQuery, setShowQuery] = useState(false);
  const [singlePlayerMatch, setSinglePlayerMatch] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setIsPlaying(false);
      return;
    }
    if (!isPlaying) {
      return;
    }
    const order: DemoTabId[] = ["lineups", "trade", "shots"];
    const timer = window.setInterval(() => {
      setActiveTab((prev) => {
        const next = order[(order.indexOf(prev) + 1) % order.length];
        return next;
      });
      setActiveCitation("1");
      setShowQuery(false);
    }, 7500);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  function selectTab(id: DemoTabId) {
    setActiveTab(id);
    setActiveCitation("1");
    setShowQuery(false);
    setIsPlaying(false);
  }

  return (
    <div className="mt-10 sm:mt-12">
      <div
        className="stage-surface stage-court-grid p-3 sm:p-6 lg:p-8"
        style={{ backgroundColor: "var(--stage-warm)" }}
      >
        <div className="stage-window overflow-hidden border border-line">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-inset/70 px-4 py-3 sm:px-5">
            <div
              role="tablist"
              aria-label="Dime workbench examples"
              className="flex items-center gap-1 overflow-x-auto"
            >
              {TABS.map((tab) => {
                const Icon = tab.icon;
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => selectTab(tab.id)}
                    className={`press-scale inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-semibold ${
                      selected
                        ? "bg-ink text-page"
                        : "text-ink-2 hover:bg-hover hover:text-ink"
                    }`}
                  >
                    <Icon className="size-3.5" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2 text-xs text-ink-3 tabular-nums">
              <Database className="size-3.5" aria-hidden="true" />
              <span>Local DuckDB warehouse · 121 tools</span>
            </div>
          </div>

          {activeTab === "lineups" && (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)]">
              <div className="p-5 sm:p-6">
                <div className="rounded-2xl bg-inset px-4 py-3 text-sm font-semibold text-ink">
                  Compare Celtics 5-man lineups with Kristaps Porzingis on vs off in 2024-25
                </div>

                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setShowQuery((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold text-ink-2 hover:bg-hover hover:text-ink"
                  >
                    <span>Used 2 warehouse tables · 380ms</span>
                    <ChevronDown
                      className={`size-3.5 transition-transform duration-150 ${
                        showQuery ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {showQuery && (
                    <div className="mt-2 rounded-xl border border-line bg-inset px-3.5 py-2.5 text-xs text-ink-2 tabular-nums">
                      get_lineup_splits(team=&quot;BOS&quot;, season=&quot;2024-25&quot;, min_poss=200) → silver_lineup_stints (3 rows)
                    </div>
                  )}
                </div>

                <p className="mt-4 text-sm leading-relaxed text-ink">
                  Boston outscores opponents by <strong className="font-semibold tabular-nums">+11.8</strong> per 100 possessions with its starting five including Porzingis{" "}
                  <button
                    type="button"
                    onClick={() => setActiveCitation("1")}
                    className={`inline-flex h-5 items-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
                      activeCitation === "1"
                        ? "bg-accent text-page"
                        : "bg-accent-tint text-accent-ink hover:bg-accent hover:text-page"
                    }`}
                  >
                    1
                  </button>
                  , driven by a <strong className="font-semibold tabular-nums">124.2</strong> offensive rating. Swapping Porzingis for Al Horford holds defense steady at <strong className="font-semibold tabular-nums">112.5</strong> while offense drops <strong className="font-semibold tabular-nums">5.3</strong> points per 100{" "}
                  <button
                    type="button"
                    onClick={() => setActiveCitation("2")}
                    className={`inline-flex h-5 items-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
                      activeCitation === "2"
                        ? "bg-accent text-page"
                        : "bg-accent-tint text-accent-ink hover:bg-accent hover:text-page"
                    }`}
                  >
                    2
                  </button>
                  .
                </p>

                <div className="mt-5 overflow-x-auto rounded-xl border border-line">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-line bg-inset text-ink-2">
                        <th className="px-3.5 py-2.5 font-semibold">5-man unit</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Poss</th>
                        <th className="px-3 py-2.5 text-right font-semibold">ORtg</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Net</th>
                        <th className="hidden px-3.5 py-2.5 font-semibold sm:table-cell">
                          Net rating (0 to +14)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {[
                        { id: "1", name: "White · Holiday · Brown · Tatum · Porzingis", poss: "412", ortg: "124.2", net: "+11.8", pct: 84 },
                        { id: "2", name: "White · Holiday · Brown · Tatum · Horford", poss: "538", ortg: "118.9", net: "+6.4", pct: 46 },
                        { id: "3", name: "Pritchard · White · Brown · Tatum · Kornet", poss: "286", ortg: "116.3", net: "+4.1", pct: 29 },
                      ].map((row) => (
                        <tr
                          key={row.id}
                          onClick={() => setActiveCitation(row.id)}
                          className={`cursor-pointer transition-colors ${
                            activeCitation === row.id ? "bg-accent-tint/70" : "hover:bg-hover"
                          }`}
                        >
                          <td className="px-3.5 py-2.5 font-semibold text-ink">{row.name}</td>
                          <td className="px-3 py-2.5 text-right text-ink-2">{row.poss}</td>
                          <td className="px-3 py-2.5 text-right text-ink-2">{row.ortg}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-ink">{row.net}</td>
                          <td className="hidden px-3.5 py-2.5 sm:table-cell">
                            <div className="h-2 w-28 overflow-hidden rounded-full bg-inset">
                              <div
                                className="h-full rounded-full bg-accent"
                                style={{ width: `${row.pct}%` }}
                              />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="border-t border-line bg-inset/50 p-5 sm:p-6 lg:border-t-0 lg:border-l">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink">Source rows</span>
                  <span className="text-xs text-ink-3 tabular-nums">silver_lineup_stints</span>
                </div>
                <p className="mt-1 text-xs text-ink-2">
                  Click any citation or table row to inspect the underlying warehouse record.
                </p>
                <div className="mt-4 space-y-2.5">
                  {LINEUP_ROWS.map((row) => {
                    const selected = activeCitation === row.id;
                    return (
                      <button
                        key={row.id}
                        type="button"
                        onClick={() => setActiveCitation(row.id)}
                        className={`w-full rounded-xl border p-3 text-left transition-colors ${
                          selected
                            ? "border-accent bg-surface"
                            : "border-line bg-surface/70 hover:border-line-strong"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-ink">
                            Row [{row.id}]
                          </span>
                          <span className="text-xs font-semibold text-accent-ink tabular-nums">
                            Net {row.cols[3]}
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-ink-2">{row.label}</div>
                        <div className="mt-2 flex items-center gap-3 text-xs text-ink-3 tabular-nums">
                          <span>Poss {row.cols[0]}</span>
                          <span>ORtg {row.cols[1]}</span>
                          <span>DRtg {row.cols[2]}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {activeTab === "trade" && (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)]">
              <div className="p-5 sm:p-6">
                <div className="rounded-2xl bg-inset px-4 py-3 text-sm font-semibold text-ink">
                  Check a 2026-27 trade: Boston sends Jrue Holiday ($34.8M) and Payton Pritchard ($7.8M) for Cam Johnson ($23.0M) and Nic Claxton ($23.1M)
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-block size-2 rounded-full ${
                          singlePlayerMatch ? "bg-green" : "bg-red"
                        }`}
                      />
                      <span className="text-sm font-semibold text-ink">
                        {singlePlayerMatch
                          ? "Trade passes 2026-27 CBA rules"
                          : "Blocked by second-apron aggregation rule"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-ink-2">
                      {singlePlayerMatch
                        ? "Single-player outgoing ($34.8M) exceeds incoming ($23.0M). No aggregation and zero net salary increase."
                        : "Boston sits $4.8M above the $207.8M second apron and cannot aggregate two outgoing salaries or take back more than 100%."}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSinglePlayerMatch((v) => !v)}
                    className="press-scale inline-flex h-8 items-center rounded-full border border-line-strong bg-inset px-3 text-xs font-semibold text-ink hover:bg-hover"
                  >
                    {singlePlayerMatch ? "Restore 2-for-2 trade" : "Remove aggregation"}
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: "BOS outgoing", value: singlePlayerMatch ? "$34.8M" : "$42.6M" },
                    { label: "BOS incoming", value: singlePlayerMatch ? "$23.0M" : "$46.1M" },
                    { label: "Net payroll delta", value: singlePlayerMatch ? "-$11.8M" : "+$3.5M" },
                    { label: "2026-27 apron", value: singlePlayerMatch ? "Under 2nd" : "Over 2nd" },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-xl border border-line bg-inset/60 p-3"
                    >
                      <div className="text-xs text-ink-3">{stat.label}</div>
                      <div className="mt-1 text-sm font-semibold text-ink tabular-nums">
                        {stat.value}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="border-t border-line bg-inset/50 p-5 sm:p-6 lg:border-t-0 lg:border-l">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink">CBA rule checks</span>
                  <span className="text-xs text-ink-3 tabular-nums">cba_2026_27</span>
                </div>
                <div className="mt-4 space-y-2.5 text-xs">
                  {[
                    {
                      rule: "Second-apron aggregation ban",
                      pass: singlePlayerMatch,
                      detail: singlePlayerMatch ? "1 outgoing contract" : "2 contracts aggregated",
                    },
                    {
                      rule: "100% salary matching ceiling",
                      pass: singlePlayerMatch,
                      detail: singlePlayerMatch ? "$23.0M <= $34.8M" : "$46.1M > $42.6M",
                    },
                    {
                      rule: "Stepien future pick rule",
                      pass: true,
                      detail: "No consecutive 1sts traded",
                    },
                  ].map((check) => (
                    <div
                      key={check.rule}
                      className="rounded-xl border border-line bg-surface p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-ink">{check.rule}</span>
                        <span
                          className={`font-semibold ${
                            check.pass ? "text-green" : "text-red"
                          }`}
                        >
                          {check.pass ? "Pass" : "Fail"}
                        </span>
                      </div>
                      <div className="mt-1 text-ink-2 tabular-nums">{check.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === "shots" && (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)]">
              <div className="p-5 sm:p-6">
                <div className="rounded-2xl bg-inset px-4 py-3 text-sm font-semibold text-ink">
                  Where does Shai Gilgeous-Alexander generate his efficiency edge vs league average?
                </div>

                <div className="mt-4 grid grid-cols-1 items-center gap-5 sm:grid-cols-[190px_minmax(0,1fr)]">
                  <div className="rounded-xl border border-line bg-inset/60 p-3">
                    <svg
                      viewBox="0 0 200 160"
                      className="w-full text-ink-3"
                      aria-label="Half-court shot zone diagram highlighting restricted area and short midrange efficiency"
                    >
                      <rect
                        x="6"
                        y="6"
                        width="188"
                        height="148"
                        rx="6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        opacity="0.45"
                      />
                      <rect
                        x="68"
                        y="6"
                        width="64"
                        height="76"
                        fill="var(--accent-tint)"
                        stroke="var(--accent)"
                        strokeWidth="1.2"
                      />
                      <path
                        d="M 22 6 L 22 52 A 78 78 0 0 0 178 52 L 178 6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        opacity="0.55"
                      />
                      <circle
                        cx="100"
                        cy="26"
                        r="14"
                        fill="var(--accent)"
                        fillOpacity="0.22"
                        stroke="var(--accent)"
                        strokeWidth="1.4"
                      />
                      <circle cx="100" cy="24" r="3.5" fill="var(--accent)" />
                      <text
                        x="100"
                        y="56"
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="600"
                        fill="var(--accent-ink)"
                      >
                        54.6% (+9.1%)
                      </text>
                      <text
                        x="100"
                        y="112"
                        textAnchor="middle"
                        fontSize="9.5"
                        fill="currentColor"
                      >
                        36.8% above break
                      </text>
                    </svg>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-line">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-line bg-inset text-ink-2">
                          <th className="px-3 py-2 font-semibold">Zone</th>
                          <th className="px-3 py-2 text-right font-semibold">Freq</th>
                          <th className="px-3 py-2 text-right font-semibold">FG%</th>
                          <th className="px-3 py-2 text-right font-semibold">vs Lg</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line tabular-nums">
                        {SHOT_ROWS.map((row) => (
                          <tr
                            key={row.id}
                            onClick={() => setActiveCitation(row.id)}
                            className={`cursor-pointer transition-colors ${
                              activeCitation === row.id ? "bg-accent-tint/70" : "hover:bg-hover"
                            }`}
                          >
                            <td className="px-3 py-2 font-semibold text-ink">{row.label}</td>
                            <td className="px-3 py-2 text-right text-ink-2">{row.cols[0]}</td>
                            <td className="px-3 py-2 text-right font-semibold text-ink">{row.cols[1]}</td>
                            <td className="px-3 py-2 text-right font-semibold text-green">{row.cols[2]}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className="border-t border-line bg-inset/50 p-5 sm:p-6 lg:border-t-0 lg:border-l">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink">Zone provenance</span>
                  <span className="text-xs text-ink-3 tabular-nums">silver_shots</span>
                </div>
                <p className="mt-1 text-xs text-ink-2">
                  Every shot chart queries coordinate-binned field goal attempts from the local DuckDB shot table.
                </p>
                <div className="mt-4 rounded-xl border border-line bg-surface p-3.5 text-xs">
                  <div className="font-semibold text-ink">Primary edge: paint touch to 14 ft</div>
                  <p className="mt-1.5 leading-relaxed text-ink-2">
                    60.6% of attempts occur inside 14 feet, converting at 61.9% combined eFG compared to a 54.4% league baseline on matching shot diet.
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-inset/50 px-5 py-2.5 text-xs text-ink-3">
            <span>Interactive preview with representative warehouse rows.</span>
            <span className="inline-flex items-center gap-1.5">
              <Check className="size-3.5 text-green" aria-hidden="true" />
              <span>Zero cloud lock-in · Read-only SQL at answer time</span>
            </span>
          </div>
        </div>
      </div>

      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={() => setIsPlaying((v) => !v)}
          className="press-scale inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink-2 hover:border-line-strong hover:text-ink"
        >
          {isPlaying ? (
            <>
              <Pause className="size-3" aria-hidden="true" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="size-3" aria-hidden="true" />
              <span>Play</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
