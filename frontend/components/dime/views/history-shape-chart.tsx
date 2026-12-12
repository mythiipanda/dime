"use client";

const FRACTION_STAT = /efficiency|rate|true shooting/i;

export function compactSeasonLabel(season: string): string {
  return season.length === 7 ? season.slice(2) : season;
}

export function fmtDriver(stat: string, value: number | null): string {
  if (value == null) return "-";
  if (FRACTION_STAT.test(stat)) return `${(value * 100).toFixed(1)}%`;
  return String(value);
}


export function ShapeChart({ target, comp, features, labels, compName, targetName, mode }: {
  target: Record<string, number>;
  comp: Record<string, number>;
  features: string[];
  labels: Record<string, string>;
  compName: string;
  targetName: string;
  mode?: string;
}) {
  const CLAMP = 3;
  const width = (z: number) => `${Math.min(Math.abs(z), CLAMP) / CLAMP * 50}%`;
  return (
    <div data-testid="shape-chart" data-mode={mode ?? "comp"} className="border-y border-line/60 py-3">
      <p className="text-meta font-medium text-ink-2">{`Shape vs ${compName}`}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-ink-3">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-[8px] w-4 bg-ink-3/50" />
          {targetName}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-[8px] w-4 bg-ink opacity-75" />
          {compName}
        </span>
      </div>
      <div className="mt-2 grid grid-cols-[128px_minmax(0,1fr)] gap-2 text-meta tabular-nums leading-none text-ink-3 sm:grid-cols-[170px_minmax(0,1fr)]">
        <span className="text-right">z-score</span>
        <span className="relative block h-3">
          <span className="absolute left-0">-3</span>
          <span className="absolute left-1/2 -translate-x-1/2">0</span>
          <span className="absolute right-0">+3</span>
        </span>
      </div>
      <div className="mt-1 space-y-1">
        {features.map((feat) => {
          const tz = target[feat] ?? 0;
          const cz = comp[feat] ?? 0;
          return (
            <div key={feat} className="grid grid-cols-[128px_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[170px_minmax(0,1fr)]">
              <span className="min-w-0 break-words text-right text-meta leading-tight text-ink-3 sm:truncate">{labels[feat] ?? feat}</span>
              <div className="relative h-[10px]">
                <div className="absolute left-1/2 top-0 h-full w-px bg-line" />
                <div
                  data-z={tz.toFixed(1)}
                  data-side="target"
                  className="absolute top-[1px] h-[8px] bg-ink-3/50"
                  style={{ width: width(tz), ...(tz >= 0 ? { left: "50%" } : { right: "50%" }) }}
                  title={`target z ${tz.toFixed(1)}`}
                />
                <div
                  data-z={cz.toFixed(1)}
                  data-side="comp"
                  className="absolute top-[1px] h-[8px] bg-ink"
                  style={{ width: width(cz), ...(cz >= 0 ? { left: "50%" } : { right: "50%" }), opacity: 0.75 }}
                  title={`comp z ${cz.toFixed(1)}`}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
