"use client";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";

const CITATIONS = [
  {
    id: "1",
    table: "silver_on_off_splits",
    subject: "Nikola Jokic ON (2024-25)",
    poss: "5,312",
    ortg: "123.8",
    drtg: "112.1",
    net: "+11.7",
  },
  {
    id: "2",
    table: "silver_on_off_splits",
    subject: "Nikola Jokic OFF (2024-25)",
    poss: "2,648",
    ortg: "105.4",
    drtg: "115.6",
    net: "-10.2",
  },
  {
    id: "3",
    table: "silver_team_four_factors",
    subject: "DEN half-court eFG% delta",
    poss: "7,960",
    ortg: "58.2%",
    drtg: "49.1%",
    net: "+9.1%",
  },
];

export function CitedEvidenceShowcase() {
  const [selected, setSelected] = useState("1");

  return (
    <section id="citations" className="py-16 sm:py-24">
      <div
        className="stage-surface stage-court-grid p-4 sm:p-7 lg:p-9"
        style={{ backgroundColor: "var(--stage-cool)" }}
      >
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="stage-window flex flex-col justify-between border border-line p-5 sm:p-6">
            <div>
              <div className="flex items-center justify-between text-xs text-ink-3">
                <span className="font-semibold text-ink">Analyst answer</span>
                <span className="tabular-nums">2024-25 regular season</span>
              </div>

              <div className="mt-4 rounded-xl bg-inset px-3.5 py-2.5 text-sm font-semibold text-ink">
                How steep is Denver&apos;s non-Jokic drop-off, and which factor drives it?
              </div>

              <div className="mt-4 space-y-3 text-sm leading-relaxed text-ink">
                <p>
                  Denver posts a <strong className="font-semibold tabular-nums">+11.7</strong> net rating across 5,312 possessions with Nikola Jokic on the floor{" "}
                  <button
                    type="button"
                    onClick={() => setSelected("1")}
                    className={`inline-flex h-5 items-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
                      selected === "1"
                        ? "bg-accent text-page"
                        : "bg-accent-tint text-accent-ink hover:bg-accent hover:text-page"
                    }`}
                  >
                    1
                  </button>
                  , then falls to <strong className="font-semibold tabular-nums">-10.2</strong> when he sits{" "}
                  <button
                    type="button"
                    onClick={() => setSelected("2")}
                    className={`inline-flex h-5 items-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
                      selected === "2"
                        ? "bg-accent text-page"
                        : "bg-accent-tint text-accent-ink hover:bg-accent hover:text-page"
                    }`}
                  >
                    2
                  </button>
                  .
                </p>
                <p>
                  The gap is overwhelmingly offensive: half-court effective field goal percentage drops <strong className="font-semibold tabular-nums">9.1</strong> points without him{" "}
                  <button
                    type="button"
                    onClick={() => setSelected("3")}
                    className={`inline-flex h-5 items-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
                      selected === "3"
                        ? "bg-accent text-page"
                        : "bg-accent-tint text-accent-ink hover:bg-accent hover:text-page"
                    }`}
                  >
                    3
                  </button>
                  .
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-line pt-3 text-xs text-ink-3 tabular-nums">
              <span>3 citations verified against DuckDB</span>
              <span>Click a badge to highlight row</span>
            </div>
          </div>

          <div className="stage-window flex flex-col justify-between border border-line p-5 sm:p-6">
            <div>
              <div className="flex items-center justify-between text-xs text-ink-3">
                <span className="font-semibold text-ink">Evidence drawer</span>
                <span className="tabular-nums">Read-only warehouse rows</span>
              </div>

              <div className="mt-4 space-y-2.5">
                {CITATIONS.map((row) => {
                  const active = selected === row.id;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => setSelected(row.id)}
                      className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                        active
                          ? "border-accent bg-accent-tint/60"
                          : "border-line bg-inset/50 hover:border-line-strong"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-ink">
                          [{row.id}] {row.subject}
                        </span>
                        <span className="text-xs text-ink-3 tabular-nums">{row.table}</span>
                      </div>
                      <div className="mt-2 grid grid-cols-4 gap-2 text-xs tabular-nums">
                        <div>
                          <div className="text-ink-3">Poss</div>
                          <div className="font-semibold text-ink">{row.poss}</div>
                        </div>
                        <div>
                          <div className="text-ink-3">{row.id === "3" ? "ON eFG" : "ORtg"}</div>
                          <div className="font-semibold text-ink">{row.ortg}</div>
                        </div>
                        <div>
                          <div className="text-ink-3">{row.id === "3" ? "OFF eFG" : "DRtg"}</div>
                          <div className="font-semibold text-ink">{row.drtg}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-ink-3">Delta</div>
                          <div className="font-semibold text-accent-ink">{row.net}</div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-line pt-3 text-xs text-ink-3">
              <span>Coverage check passed: 82 of 82 games</span>
              <span className="tabular-nums">0 estimated cells</span>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-14">
        <div>
          <h3 className="text-2xl font-semibold tracking-tight text-ink sm:text-[26px] sm:leading-[1.2]">
            Every claim cited,{" "}
            <span className="text-accent-ink">inspectable to the row.</span>
          </h3>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
            Generic chat models answer basketball questions from training memory. The numbers sound plausible and are frequently wrong, with no way to audit how they were computed.
          </p>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
            Dime computes every figure from its local DuckDB warehouse at answer time. Every number links back to the source rows, and when a question falls outside coverage, the analyst says so instead of guessing.
          </p>
          <a
            href="https://dime-fawn.vercel.app"
            target="_blank"
            rel="noreferrer"
            className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-ink hover:text-accent-ink"
          >
            <span>Inspect a live cited answer</span>
            <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>

        <div>
          <div className="text-sm font-semibold text-ink">Where it helps</div>
          <ul className="mt-3 space-y-3 text-[15px] leading-relaxed text-ink-2">
            <li className="flex gap-2.5">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
              <span>Audit on/off splits, clutch numbers, and four factors before putting a stat in a scouting memo.</span>
            </li>
            <li className="flex gap-2.5">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
              <span>Open the underlying DuckDB table and row count on any claim with one click.</span>
            </li>
            <li className="flex gap-2.5">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
              <span>Drop into read-only SQL or Python when a bespoke question goes past the 121 named tools.</span>
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}
