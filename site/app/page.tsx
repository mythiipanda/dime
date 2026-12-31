import { ArrowDownIcon } from "@phosphor-icons/react/dist/ssr";
import { AgentWalkthrough, ProjectWalkthrough, Research } from "@/components/AgentWalkthrough";
import { BottomCta } from "@/components/BottomCta";
import { HeroStage } from "@/components/HeroStage";
import { LeagueCoverage } from "@/components/LeagueCoverage";
import { SiteNav } from "@/components/SiteNav";
import { WorkspacesShowcase } from "@/components/WorkspacesShowcase";
import { ButtonLink } from "@/components/motion/button/base";

export default function HomePage() {
  return (
    <div id="top">
      <a href="#main" className="fixed top-3 left-3 z-50 -translate-y-24 rounded-full bg-primary px-5 py-3 font-medium text-primary-foreground focus:translate-y-0">
        Skip to content
      </a>
      <SiteNav />
      <main id="main" tabIndex={-1} className="site-width focus:outline-none">
        <section aria-labelledby="title" className="intro">
          <h1 id="title">An AI workspace <span className="inline-block">for NBA analysts</span></h1>
          <div className="intro-copy">
            <p>Ask Dime to compare players, scout a matchup or test a trade. Follow the numbers to their sources and keep the results in a project.</p>
            <ButtonLink href="#agent" size="lg">
              Explore examples <ArrowDownIcon className="size-4" aria-hidden="true" />
            </ButtonLink>
          </div>
        </section>
        <HeroStage />
        <LeagueCoverage />
        <AgentWalkthrough />
        <WorkspacesShowcase />
        <ProjectWalkthrough />
        <Research />
      </main>
      <BottomCta />
    </div>
  );
}
