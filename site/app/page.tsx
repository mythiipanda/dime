import { BottomCta } from "@/components/BottomCta";
import { HeroActions } from "@/components/HeroActions";
import { HeroStage } from "@/components/HeroStage";
import { SiteNav } from "@/components/SiteNav";
import { WorkspacesShowcase } from "@/components/WorkspacesShowcase";

export default function HomePage() {
  return (
    <div id="top" className="min-h-screen bg-page text-ink">
      <a
        href="#main"
        className="fixed top-3 left-3 z-50 inline-flex min-h-11 -translate-y-24 items-center rounded-full bg-ink px-4 text-sm font-medium text-page focus:translate-y-0 focus:outline-2 focus:outline-offset-2 focus:outline-ink"
      >
        Skip to content
      </a>

      <SiteNav />

      <main id="main" tabIndex={-1} className="pt-16 focus:outline-none">
        <section className="pt-6 pb-16 sm:pt-16 sm:pb-24">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
            <div className="grid items-end gap-4 sm:gap-6 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <h1 className="max-w-[640px] text-[38px] font-bold leading-[1.06] tracking-[-0.045em] sm:text-[68px]">
                  Ask an NBA question. Check the numbers.
                </h1>
              </div>
              <div className="lg:col-span-5 lg:pb-1">
                <p className="max-w-md text-[16px] leading-relaxed text-ink-2">
                  Dime connects answers to the contracts, box scores and play-by-play behind them. Compare players or test a trade on your own machine.
                </p>
                <HeroActions />
              </div>
            </div>

            <div className="mt-6 sm:mt-10">
              <HeroStage />
            </div>
          </div>
        </section>

        <section
          id="agent"
          className="scroll-mt-16 border-t border-line py-20 sm:py-24"
        >
          <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
            <h2 className="mb-12 max-w-2xl font-display text-[34px] font-bold leading-[1.08] tracking-[-0.02em] text-ink sm:text-[46px]">
              Keep working from the same data
            </h2>
            <WorkspacesShowcase />
          </div>
        </section>

        <BottomCta />
      </main>
    </div>
  );
}
