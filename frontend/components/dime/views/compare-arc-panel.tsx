import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ComparePlayer } from "./compare-types";
import { playerSlotColor } from "./compare-slots";

export function CompareArcPanel({ players }: { players: ComparePlayer[] }) {
  const ageLabels = useMemo(() => {
    const ages = new Set<number>();
    for (const player of players) for (const row of player.arc.rows ?? []) if (row.age != null) ages.add(row.age);
    return [...ages].sort((a, b) => a - b);
  }, [players]);

  const arcSeries = players.map((player, index) => {
    const byAge = new Map((player.arc.rows ?? []).filter(row => row.age != null).map(row => [row.age as number, row.pts]));
    return { key: `${player.player_id}-${player.season}-${index}`, name: player.name, values: ageLabels.map(age => byAge.get(age) ?? null) };
  });

  if (!arcSeries.some(series => series.values.some(value => value != null))) {
    return <p className="py-6 text-center text-meta text-ink-3">No career data for these players.</p>;
  }

  return (
    <div className="min-w-0">
      <span className="sr-only">Points per game by age</span>
      <div className="mb-2 flex flex-wrap gap-x-5 gap-y-1.5 text-meta">
        {arcSeries.map((series, index) => (
          <span key={series.key} className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-[3px] w-4 shrink-0" style={{ backgroundColor: playerSlotColor(index) }} />
            <span className="min-w-0 truncate font-bold text-ink">{series.name}</span>
          </span>
        ))}
      </div>
      <div className="h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={ageLabels.map((age, ageIndex) => Object.fromEntries([["age", age], ...arcSeries.map((series, index) => [`p${index}`, series.values[ageIndex]])]))} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--line-soft)" />
            <XAxis dataKey="age" tickLine={false} axisLine={false} tick={{ fill: "var(--ink-3)", fontSize: 12 }} tickMargin={6} />
            <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--ink-3)", fontSize: 12 }} width={40} />
            <Tooltip
              cursor={{ stroke: "var(--line-strong)" }}
              contentStyle={{ background: "var(--surface)", borderColor: "var(--line)", borderRadius: 8, fontSize: 12, color: "var(--ink)" }}
              formatter={(value: unknown, name: unknown) => [`${typeof value === "number" ? value.toFixed(1) : value} pts`, arcSeries[Number(String(name).slice(1))]?.name ?? String(name)]}
              labelFormatter={label => `Age ${label}`}
            />
            {arcSeries.map((series, index) => (
              <Line key={series.key} type="linear" dataKey={`p${index}`} name={series.name} stroke={playerSlotColor(index)} strokeWidth={2} dot={{ r: 2.5, strokeWidth: 0, fill: playerSlotColor(index) }} activeDot={{ r: 3.5 }} connectNulls={false} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
