import { ArrowUpRightIcon } from "@phosphor-icons/react/dist/ssr";
import { ButtonLink } from "@/components/motion/button/base";
import { docs, repository } from "@/lib/links";

const columns = [
  { heading: "Product", links: [
    ["Examples", "#agent"], ["Agent", "#harness"], ["Workspaces", "#capabilities"], ["Walkthrough", "#walkthrough"], ["Research", "#research"],
  ] },
  { heading: "Documentation", links: [
    ["Overview", docs.guide], ["Setup guide", docs.setup], ["Data coverage", docs.data], ["Integrations", docs.integrations], ["Architecture", docs.architecture],
  ] },
  { heading: "Project", links: [
    ["GitHub", repository], ["Contributing", docs.contributing], ["MIT license", docs.license],
  ] },
];

export function BottomCta() {
  return (
    <footer id="docs" className="closing">
      <div className="site-width">
        <section id="quickstart" className="closing-action" aria-labelledby="closing-title">
          <h2 id="closing-title">Build with Dime</h2>
          <ButtonLink href={repository} size="lg">
            View on GitHub <ArrowUpRightIcon className="size-4" aria-hidden="true" />
          </ButtonLink>
        </section>
        <div className="footer-links">
          <a href="#top" aria-label="Dime, back to top" className="wordmark">dime</a>
          {columns.map(({ heading, links }) => (
            <nav key={heading} aria-label={heading}>
              <h3>{heading}</h3>
              {links.map(([label, href]) => <a key={href} href={href}>{label}</a>)}
            </nav>
          ))}
        </div>
        <p className="data-access">Dime is open source. Run it locally with your own files. The maintained NBA warehouse is private.</p>
      </div>
    </footer>
  );
}
