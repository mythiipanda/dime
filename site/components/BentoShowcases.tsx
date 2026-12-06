"use client";

import { useState } from "react";
import { Check, Copy, Pin } from "lucide-react";

type TradeScenarioId = "apron" | "mle" | "tpe";

const SCENARIOS: Record<
  TradeScenarioId,
  {
    label: string;
    team: string;
    status: "pass" | "fail";
    verdict: string;
    detail: string;
    payroll: string;
    threshold: string;
    fillPct: number;
  }
> = {
  apron: {
    label: "2nd apron",
    team: "Boston Celtics",
    status: "fail",
    verdict: "Aggregation blocked above second apron",
    detail: "Payroll sits $4.8M over the $207.8M second apron. Outgoing contracts cannot be combined.",
    payroll: "$212.6M",
    threshold: "$207.8M",
    fillPct: 96,
  },
  mle: {
    label: "Hard cap",
    team: "Orlando Magic",
    status: "pass",
    verdict: "Legal, triggers first-apron hard cap",
    detail: "Using the $14.1M Non-Taxpayer MLE caps team payroll at $195.9M for the remainder of 2026-27.",
    payroll: "$186.2M",
    threshold: "$195.9M",
    fillPct: 82,
  },
  tpe: {
    label: "TPE absorb",
    team: "Brooklyn Nets",
    status: "pass",
    verdict: "Absorbed into $12.4M Traded Player Exception",
    detail: "Incoming $11.2M contract fits cleanly with $1.2M remaining on the exception before expiry.",
    payroll: "$151.4M",
    threshold: "$154.6M cap",
    fillPct: 68,
  },
};

export function BentoShowcases() {
  const [scenario, setScenario] = useState<TradeScenarioId>("apron");
  const [copiedShare, setCopiedShare] = useState(false);

  const active = SCENARIOS[scenario];

  function copyShareLink() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText("https://dime-fawn.vercel.app/s/2026-deadline-board").catch(() => {});
    }
    setCopiedShare(true);
    window.setTimeout(() => setCopiedShare(false), 2000);
  }

  return (
    <section id="capabilities" className="py-12 sm:py-20">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-8">
        <div>
          <div
            className="stage-surface stage-court-grid p-4 sm:p-6"
            style={{ backgroundColor: "var(--stage-sage)" }}
          >
            <div className="stage-window border border-line p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">2026-27 CBA Trade Checker</span>
                <div className="flex items-center gap-1 rounded-full bg-inset p-1">
                  {(Object.keys(SCENARIOS) as TradeScenarioId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setScenario(id)}
                      className={`press-scale rounded-full px-2.5 py-1 text-xs font-semibold ${
                        scenario === id
                          ? "bg-surface text-ink shadow-xs"
                          : "text-ink-2 hover:text-ink"
                      }`}
                    >
                      {SCENARIOS[id].label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-line bg-inset/60 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">{active.team}</span>
                  <span
                    className={`text-xs font-semibold ${
                      active.status === "pass" ? "text-green" : "text-red"
                    }`}
                  >
                    {active.status === "pass" ? "Legal" : "Illegal"}
                  </span>
                </div>
                <div className="mt-1.5 text-sm font-semibold text-ink">{active.verdict}</div>
                <p className="mt-1 text-xs leading-relaxed text-ink-2">{active.detail}</p>

                <div className="mt-4">
                  <div className="flex items-center justify-between text-xs text-ink-3 tabular-nums">
                    <span>Team payroll {active.payroll}</span>
                    <span>Threshold {active.threshold}</span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${
                        active.status === "pass" ? "bg-accent" : "bg-red"
                      }`}
                      style={{ width: `${active.fillPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-7">
            <h3 className="text-2xl font-semibold tracking-tight text-ink">
              Real CBA legality,{" "}
              <span className="text-accent-ink">not a salary guess.</span>
            </h3>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
              Build multi-team trades and walk any franchise cap sheet year by year. Salary matching bands, first and second apron restrictions, exceptions, and hard-cap triggers run against the 2026-27 rules.
            </p>
          </div>
        </div>

        <div>
          <div
            className="stage-surface stage-court-grid p-4 sm:p-6"
            style={{ backgroundColor: "var(--stage-slate)" }}
          >
            <div className="stage-window border border-line p-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-ink">2026-27 Deadline Targets</div>
                  <div className="text-xs text-ink-3 tabular-nums">3 pinned artifacts · Read-only share</div>
                </div>
                <button
                  type="button"
                  onClick={copyShareLink}
                  className="press-scale inline-flex h-8 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-xs font-semibold text-ink hover:bg-hover"
                >
                  {copiedShare ? (
                    <>
                      <Check className="size-3.5 text-green" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" aria-hidden="true" />
                      <span>Copy share link</span>
                    </>
                  )}
                </button>
              </div>

              <div className="mt-4 space-y-2.5">
                {[
                  {
                    title: "Wing defense + corner 3% shortlist",
                    meta: "Table · 14 players · silver_shots",
                  },
                  {
                    title: "BOS / BKN matching band check",
                    meta: "Trade verdict · 2026-27 second apron",
                  },
                  {
                    title: "Non-starter rim protection splits",
                    meta: "Notebook SQL · 420ms · 2024-25",
                  },
                ].map((item) => (
                  <div
                    key={item.title}
                    className="flex items-start justify-between gap-3 rounded-xl border border-line bg-inset/60 px-3.5 py-2.5"
                  >
                    <div>
                      <div className="text-xs font-semibold text-ink">{item.title}</div>
                      <div className="mt-0.5 text-xs text-ink-3 tabular-nums">{item.meta}</div>
                    </div>
                    <Pin className="mt-0.5 size-3.5 shrink-0 text-ink-3" aria-hidden="true" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-7">
            <h3 className="text-2xl font-semibold tracking-tight text-ink">
              Pin evidence,{" "}
              <span className="text-accent-ink">share the work.</span>
            </h3>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
              Save tables, shot charts, and trade verdicts to boards, turn any chat thread into an editable SQL notebook, and publish read-only share links that preserve the captured rows.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
