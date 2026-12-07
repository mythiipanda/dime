import { BottomCta } from "@/components/BottomCta";
import { HeroActions } from "@/components/HeroActions";
import { HeroStage } from "@/components/HeroStage";
import { SiteNav } from "@/components/SiteNav";
import { WarehouseSection } from "@/components/WarehouseSection";
import { WorkspacesShowcase } from "@/components/WorkspacesShowcase";

export default function HomePage() {
  return (
    <div className="min-h-screen bg-page text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-page"
      >
        Skip to content
      </a>

      <SiteNav />

      <main id="main" className="pt-16">
        <section className="pt-10 pb-16 sm:pt-14 sm:pb-20">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
            <div className="grid items-end gap-8 lg:grid-cols-12 lg:gap-10">
              <div className="lg:col-span-7">
                <h1 className="font-serif text-[44px] font-normal leading-[1.02] tracking-[-0.025em] text-ink sm:text-[64px]">
                  The agent for NBA front offices
                </h1>
              </div>
              <div className="lg:col-span-5 lg:pb-1">
                <p className="max-w-md text-[15.5px] leading-relaxed text-ink-2 sm:text-[16px]">
                  An open-source basketball analyst agent that writes DuckDB
                  SQL, verifies 2026–27 CBA trades, and cites every row behind
                  its answer.
                </p>
                <HeroActions />
              </div>
            </div>

            <div className="mt-10 sm:mt-12">
              <HeroStage />
            </div>
          </div>
        </section>

        <section
          id="capabilities"
          className="scroll-mt-16 border-t border-line py-20 sm:py-24"
        >
          <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
            <div className="max-w-2xl">
              <h2 className="font-serif text-[34px] font-normal leading-[1.08] tracking-[-0.02em] text-ink sm:text-[46px]">
                Built for every desk in the front office
              </h2>
              <p className="mt-3.5 text-[15.5px] leading-relaxed text-ink-2">
                Move seamlessly between the analyst agent, live 2026–27 CBA
                trade checks, and six-year payroll ledgers from one local
                workspace.
              </p>
            </div>

            <div className="mt-12 grid gap-6 lg:grid-cols-2">
              <article className="editorial-backdrop-slate group flex flex-col justify-between rounded-2xl p-6 pb-0 transition-[border-color] duration-300 hover:border-white/20 sm:p-8 sm:pb-0">
                <div className="relative z-10">
                  <h3 className="font-serif text-[28px] font-normal leading-tight tracking-[-0.015em] text-ink sm:text-[32px]">
                    CBA &amp; Trade Engine
                  </h3>
                  <p className="mt-2.5 max-w-md text-[14.5px] leading-relaxed text-ink-2">
                    Check multi-team salary matching bands, expanded TPEs, and
                    First or Second Apron hard-cap verdicts down to the dollar.
                  </p>
                </div>
                <div className="product-window relative mt-8 aspect-[16/10] w-full overflow-hidden rounded-t-xl border-b-0 bg-[#0d0d0c] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:-translate-y-1 motion-reduce:transform-none">
                  <img
                    src="/media/crop-trades.png"
                    alt="Dime 2026-27 CBA trade builder evaluating DAL and NYK salaries and apron legality"
                    className="h-full w-full object-cover object-top"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#0d0e0e] via-[#0d0e0e]/45 to-transparent"
                  />
                </div>
              </article>

              <article className="editorial-backdrop-bronze group flex flex-col justify-between rounded-2xl p-6 pb-0 transition-[border-color] duration-300 hover:border-white/20 sm:p-8 sm:pb-0">
                <div className="relative z-10">
                  <h3 className="font-serif text-[28px] font-normal leading-tight tracking-[-0.015em] text-ink sm:text-[32px]">
                    Cap &amp; Roster Intelligence
                  </h3>
                  <p className="mt-2.5 max-w-md text-[14.5px] leading-relaxed text-ink-2">
                    Audit six-year payroll commitments, team options, luxury tax
                    exposure, and live apron room across all 30 franchises.
                  </p>
                </div>
                <div className="product-window relative mt-8 aspect-[16/10] w-full overflow-hidden rounded-t-xl border-b-0 bg-[#0d0d0c] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:-translate-y-1 motion-reduce:transform-none">
                  <img
                    src="/media/crop-cap.png"
                    alt="Dime six-year NBA cap sheet displaying Dallas Mavericks payroll, apron room, and future contracts"
                    className="h-full w-full object-cover object-top"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#0e0d0c] via-[#0e0d0c]/45 to-transparent"
                  />
                </div>
              </article>
            </div>
          </div>
        </section>

        <section
          id="agent"
          className="scroll-mt-16 border-t border-line py-20 sm:py-24"
        >
          <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
            <h2 className="mb-12 max-w-2xl font-serif text-[34px] font-normal leading-[1.08] tracking-[-0.02em] text-ink sm:text-[46px]">
              One agent across scouting, notebooks, and SQL
            </h2>
            <WorkspacesShowcase />
          </div>
        </section>

        <section
          id="warehouse"
          className="scroll-mt-16 border-t border-line pt-20 pb-14 sm:pt-24 sm:pb-16"
        >
          <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
            <div className="max-w-2xl">
              <h2 className="font-serif text-[34px] font-normal leading-[1.08] tracking-[-0.02em] text-ink sm:text-[46px]">
                One local warehouse behind every answer
              </h2>
              <p className="mt-3.5 text-[15.5px] leading-relaxed text-ink-2">
                The 2026–27 season as it is played, with the history behind it.
              </p>
            </div>
            <WarehouseSection />
          </div>
        </section>

        <BottomCta />
      </main>
    </div>
  );
}
