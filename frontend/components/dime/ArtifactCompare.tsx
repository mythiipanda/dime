"use client";

import { DataBarScale } from "@/components/ds/DataBar";

export type CompareRow = {
  label: string;
  a: number;
  b: number;
  fmt: (v: number) => string;
};

export default function ArtifactCompare({
  rows,
  aName,
  bName,
}: {
  rows: CompareRow[];
  aName: string;
  bName: string;
}) {
  return (
    <div className="px-3 py-1">
      <div>
        {rows.map((r) => {
          const max = Math.max(r.a, r.b) || 1;
          const aLead = r.a >= r.b;
          return (
            <div key={r.label} className="py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-ui">
                <span className="min-w-0 flex-1 break-words text-ink-2">{r.label}</span>
                <span className="inline-flex min-w-0 max-w-full flex-wrap items-baseline justify-end gap-x-3 gap-y-1 text-right tabular-nums [overflow-wrap:anywhere]">
                  <span className={aLead ? "font-bold text-ink" : "text-ink-3"}>{r.fmt(r.a)}</span>
                  <span className="sr-only">versus</span>
                  <span className={!aLead ? "font-bold text-ink" : "text-ink-3"}>{r.fmt(r.b)}</span>
                </span>
              </div>
              {r.a < 0 || r.b < 0 ? (
                <div className="relative mt-1.5 h-2 overflow-hidden bg-field" aria-hidden>
                  {(() => {
                    const lo = Math.min(0, r.a, r.b);
                    const hi = Math.max(0, r.a, r.b);
                    const span = hi - lo || 1;
                    const zero = (-lo / span) * 100;
                    return (
                      <>
                        <div className="absolute inset-y-0 w-px bg-ink-3" style={{ left: `${zero}%` }} />
                        {[
                          { v: r.a, tone: "bg-ink", player: "a" as const },
                          { v: r.b, tone: "bg-ink-3", player: "b" as const },
                        ].map((bar) => {
                          const magnitude = (Math.abs(bar.v) / span) * 100;
                          const left = bar.v >= 0 ? zero : zero - magnitude;
                          return (
                            <div
                              key={bar.player}
                              className={`absolute inset-y-0 rounded-sm ${bar.tone}`}
                              style={{ left: `${left}%`, width: `${magnitude}%`, borderRadius: 0 }}
                            />
                          );
                        })}
                      </>
                    );
                  })()}
                </div>
              ) : (
                <div className="relative mt-1.5 h-2 overflow-hidden border-l border-line-strong bg-field" aria-hidden>
                  {[
                    { v: r.a, tone: "bg-ink", player: "a" as const },
                    { v: r.b, tone: "bg-ink-3", player: "b" as const },
                  ]
                    .sort((x, y) => y.v - x.v || (x.player === "a" ? -1 : 1))
                    .map((bar) => (
                      <div
                        key={bar.player}
                        className={`absolute inset-y-0 left-0 rounded-sm ${bar.tone}`}
                        style={{ width: `${(Math.max(bar.v, 0) / max) * 100}%`, borderRadius: 0 }}
                      />
                    ))}
                </div>
              )}
              {(() => {
                const signed = r.a < 0 || r.b < 0;
                const lo = signed ? Math.min(0, r.a, r.b) : 0;
                const hi = signed ? Math.max(0, r.a, r.b) : Math.max(r.a, r.b);
                return hi > lo ? <DataBarScale domain={[lo, hi]} signed={signed} format={r.fmt} showMidpoint={false} staggerZero={signed} className="mt-0.5" /> : null;
              })()}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 py-2.5 text-meta text-ink-3">
        <span className="flex min-w-0 items-center gap-1.5"><span className="inline-block size-2 shrink-0 bg-ink" /><span className="min-w-0 break-words">{aName}</span></span>
        <span className="flex min-w-0 items-center gap-1.5"><span className="inline-block size-2 shrink-0 bg-ink-3" /><span className="min-w-0 break-words">{bName}</span></span>
        <span className="min-w-0 flex-1 basis-48 break-words">{rows.some((r) => r.a < 0 || r.b < 0) ? "signed rows diverge from the zero line; elsewhere bars share one baseline; the protruding tip is the gap" : "bars share one baseline; the protruding tip is the gap"}</span>
      </div>
    </div>
  );
}
