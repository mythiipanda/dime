import { BottomCta } from "@/components/BottomCta";
import { HeroActions } from "@/components/HeroActions";
import { HeroStage } from "@/components/HeroStage";
import { SiteNav } from "@/components/SiteNav";
import { WarehouseSection } from "@/components/WarehouseSection";
import { WorkspacesShowcase } from "@/components/WorkspacesShowcase";
import { publicAsset } from "@/lib/public-asset";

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
        <section className="pt-10 pb-16 sm:pt-16 sm:pb-24">
          <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
            <div className="grid items-end gap-6 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <h1 className="max-w-[650px] font-serif text-[46px] font-normal leading-[1.02] tracking-[-0.025em] text-ink sm:text-[72px]">
                  The agent for NBA front offices
                </h1>
              </div>
              <div className="lg:col-span-5 lg:pb-1">
                <p className="max-w-md text-[16px] leading-relaxed text-ink-2">
                  Ask the basketball question. Dime runs the analysis, checks
                  the CBA, and brings back an answer you can trace to the data.
                </p>
                <HeroActions />
              </div>
            </div>

            <div className="mt-8 sm:mt-10">
              <HeroStage />
            </div>
          </div>
        </section>

        <section
          id="capabilities"
          className="border-t border-line py-20 sm:py-24"
        >
          <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
            <div className="max-w-2xl">
              <h2 className="font-serif text-[34px] font-normal leading-[1.08] tracking-[-0.02em] text-ink sm:text-[46px]">
                Built for every desk in the front office
              </h2>
              <p className="mt-4 text-base leading-relaxed text-ink-2">
                Check the trade, inspect the cap sheet, and bring the numbers
                back to the same conversation.
              </p>
            </div>

            <div className="mt-12 grid gap-6 lg:grid-cols-2">
              <article className="editorial-backdrop-slate group flex flex-col justify-between rounded-2xl p-6 pb-0 transition-[border-color] duration-300 hover:border-white/20 sm:p-8 sm:pb-0">
                <div className="relative z-10">
                  <h3 className="font-serif text-[28px] font-normal leading-tight tracking-[-0.015em] text-ink sm:text-[32px]">
                    CBA &amp; trade engine
                  </h3>
                  <p className="mt-3 max-w-md text-base leading-relaxed text-ink-2">
                    Check salary matching and apron limits across multi-team
                    trades. DAL–NYK estimate shown; exceptions need review.
                  </p>
                </div>
                <div className="product-window relative mt-8 aspect-[16/10] w-full overflow-hidden rounded-t-xl border-b-0 bg-inset">
                  <picture>
                    <source media="(max-width: 639px)" srcSet={publicAsset("/media/crop-trades-mobile.png")} />
                    <img
                      src={publicAsset("/media/crop-trades.png")}
                      alt="Dime DAL–NYK trade estimate showing selected salaries and salary matching; the example is not legal"
                      width={1856}
                      height={1160}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover object-top"
                    />
                  </picture>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-[#0d0e0e] via-[#0d0e0e]/20 to-transparent"
                  />
                </div>
              </article>

              <article className="editorial-backdrop-bronze group flex flex-col justify-between rounded-2xl p-6 pb-0 transition-[border-color] duration-300 hover:border-white/20 sm:p-8 sm:pb-0">
                <div className="relative z-10">
                  <h3 className="font-serif text-[28px] font-normal leading-tight tracking-[-0.015em] text-ink sm:text-[32px]">
                    Cap &amp; roster intelligence
                  </h3>
                  <p className="mt-3 max-w-md text-base leading-relaxed text-ink-2">
                    Audit six years of payroll, options, and tax exposure across
                    all 30 teams. Dallas example shown; future seasons are projections.
                  </p>
                </div>
                <div className="product-window relative mt-8 aspect-[16/10] w-full overflow-hidden rounded-t-xl border-b-0 bg-inset">
                  <picture>
                    <source media="(max-width: 639px)" srcSet={publicAsset("/media/crop-cap-mobile.png")} />
                    <img
                      src={publicAsset("/media/crop-cap.png")}
                      alt="Dime Dallas cap sheet showing a $161.8M estimated payroll and $47.2M first-apron room; future contracts are projected"
                      width={1856}
                      height={1160}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover object-top"
                    />
                  </picture>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-[#0e0d0c] via-[#0e0d0c]/20 to-transparent"
                  />
                </div>
              </article>
            </div>
          </div>
        </section>

        <section
          id="agent"
          className="border-t border-line py-20 sm:py-24"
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
          className="border-t border-line py-20 sm:py-24"
        >
          <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
            <div className="max-w-2xl">
              <h2 className="font-serif text-[34px] font-normal leading-[1.08] tracking-[-0.02em] text-ink sm:text-[46px]">
                One local warehouse behind every answer
              </h2>
              <p className="mt-4 text-base leading-relaxed text-ink-2">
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
