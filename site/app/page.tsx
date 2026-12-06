import { ArrowUpRight } from "lucide-react";
import { DimeMark } from "@/components/DimeMark";
import { ThemeToggle } from "@/components/ThemeToggle";
import { HeroActions } from "@/components/HeroActions";
import { HeroWorkbench } from "@/components/HeroWorkbench";
import { CitedEvidenceShowcase } from "@/components/CitedEvidenceShowcase";
import { BentoShowcases } from "@/components/BentoShowcases";
import { WarehouseCoverage } from "@/components/WarehouseCoverage";
import { QuickstartSection } from "@/components/QuickstartSection";

const METRICS = [
  {
    value: "121",
    title: "Tools in the analyst manifest",
    detail:
      "Named basketball tools for lineups, shots, cap, trades, and draft, plus read-only SQL and Python for everything else.",
  },
  {
    value: "1946",
    title: "Season history from the first tip",
    detail:
      "Player and team seasons back to 1946-47, salaries to 1984-85, RAPTOR to 1976-77, and shots and lineups through 2025-26.",
  },
  {
    value: "2026-27",
    title: "CBA rules engine",
    detail:
      "Salary matching bands, first and second apron hard caps, traded player exceptions, and Stepien pick checks.",
  },
  {
    value: "0",
    title: "Accounts or cloud lock-in",
    detail:
      "Runs on your machine against a local DuckDB file. No telemetry, no account wall, and nothing leaves except the model calls you configure.",
  },
];

const BOUNDARIES = [
  {
    title: "Not a betting product",
    detail:
      "Numbers are descriptive warehouse reads, not a model tuned for spreads, props, or wagers.",
  },
  {
    title: "Not a hosted SaaS",
    detail:
      "You run the analyst host and DuckDB file locally. There is no account system and no cloud sync.",
  },
  {
    title: "Not a live box-score feed",
    detail:
      "Data updates when a new warehouse revision is published rather than streaming play-by-play live during games.",
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-page text-ink">
      <header className="sticky top-0 z-30 border-b border-line/80 bg-page/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between gap-4 px-5 sm:px-8">
          <a href="#" className="inline-flex items-center gap-2 text-base font-semibold tracking-tight text-ink">
            <DimeMark className="size-5 text-ink" />
            <span className="font-display">dime</span>
          </a>

          <nav aria-label="Primary" className="hidden items-center gap-7 text-sm text-ink-2 md:flex">
            <a href="#citations" className="hover:text-ink">
              Citations
            </a>
            <a href="#capabilities" className="hover:text-ink">
              Capabilities
            </a>
            <a href="#warehouse" className="hover:text-ink">
              Warehouse
            </a>
            <a href="#quickstart" className="hover:text-ink">
              Quickstart
            </a>
            <a
              href="https://github.com/mythiipanda/dime"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:text-ink"
            >
              <span>GitHub</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <a
              href="https://dime-fawn.vercel.app"
              target="_blank"
              rel="noreferrer"
              className="press-scale inline-flex h-9 items-center rounded-full bg-ink px-4 text-xs font-semibold text-page hover:opacity-90"
            >
              Open demo
            </a>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-[1120px] px-5 sm:px-8">
        <section className="pt-14 pb-12 sm:pt-20 sm:pb-16">
          <h1 className="max-w-4xl text-4xl font-semibold tracking-[-0.035em] text-ink sm:text-6xl sm:leading-[1.04] lg:text-[68px]">
            The NBA analyst that shows its rows.
          </h1>
          <p className="mt-6 max-w-[58ch] text-base leading-relaxed text-ink-2 sm:text-[18px] sm:leading-[1.55]">
            <strong className="font-semibold text-ink">
              Dime is an open-source NBA analyst workbench.
            </strong>{" "}
            Ask roster, lineup, shot, and trade questions in plain English. Every figure is computed live from your local DuckDB warehouse, cited to source rows, and checked against 2026-27 CBA rules.
          </p>

          <HeroActions />
          <HeroWorkbench />
        </section>

        <section className="border-t border-line py-16 sm:py-24">
          <h2 className="max-w-3xl text-3xl font-semibold tracking-tight text-ink sm:text-4xl sm:leading-[1.12]">
            One warehouse under every answer.{" "}
            <span className="text-ink-2">
              Everything Dime computes builds on inspectable rows.
            </span>
          </h2>

          <div className="mt-12 grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8">
            {METRICS.map((metric) => (
              <div key={metric.title}>
                <div className="font-display text-4xl font-semibold tracking-tight text-ink tabular-nums sm:text-[42px]">
                  {metric.value}
                </div>
                <div className="mt-3 text-sm font-semibold text-ink">{metric.title}</div>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{metric.detail}</p>
              </div>
            ))}
          </div>
        </section>

        <CitedEvidenceShowcase />
        <BentoShowcases />
        <WarehouseCoverage />
        <QuickstartSection />

        <section className="border-t border-line py-16 sm:py-20">
          <h2 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            What Dime is not.
          </h2>
          <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-3">
            {BOUNDARIES.map((item) => (
              <div key={item.title}>
                <h3 className="text-sm font-semibold text-ink">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-2">{item.detail}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-line py-10">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4 px-5 text-xs text-ink-3 sm:px-8">
          <div className="inline-flex items-center gap-2 text-ink">
            <DimeMark className="size-4" />
            <span className="font-display font-semibold">dime</span>
            <span className="text-ink-3">· MIT License</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <a
              href="https://dime-fawn.vercel.app"
              target="_blank"
              rel="noreferrer"
              className="hover:text-ink"
            >
              Live demo
            </a>
            <a
              href="https://github.com/mythiipanda/dime"
              target="_blank"
              rel="noreferrer"
              className="hover:text-ink"
            >
              GitHub
            </a>
            <a
              href="https://github.com/mythiipanda/dime/blob/main/README.md"
              target="_blank"
              rel="noreferrer"
              className="hover:text-ink"
            >
              README
            </a>
            <a
              href="https://github.com/mythiipanda/dime/blob/main/DESIGN.md"
              target="_blank"
              rel="noreferrer"
              className="hover:text-ink"
            >
              DESIGN.md
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
