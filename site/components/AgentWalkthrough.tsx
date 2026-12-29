import { ArrowUpRightIcon } from "@phosphor-icons/react/dist/ssr";
import { docs } from "@/lib/links";
import { ProductView } from "@/components/ProductView";

export function AgentWalkthrough() {
  return (
    <section id="harness" className="chapter" aria-labelledby="agent-title">
      <div className="agent-heading">
        <h2 id="agent-title">How Dime checks an answer</h2>
        <p>Dime draws on 18 basketball skills and 114 Python tools. Follow one question through the agent, from the first lookup to a cited answer.</p>
      </div>
      <div className="agent-story">
        <ProductView view="crop-agent" alt="Dime checks two data sources and shows Nikola Jokić leading the NBA with 10.7 assists per game in 2025–26" />
        <div className="agent-copy">
          <div>
            <h3>Who led the NBA in assists per game?</h3>
            <p>For the 2025–26 season, Dime ranks players who logged at least 500 minutes. The result shows that cutoff alongside the leader.</p>
          </div>
          <div>
            <h3>Check the leaderboard</h3>
            <p>Dime queries the player and season tables in DuckDB. It checks the figures in its draft against the returned rows before sending the answer.</p>
          </div>
          <div>
            <h3>Inspect the evidence</h3>
            <p>In the app, select 10.7 to see the source row for Nikola Jokić. Expand the two lookups to see which tables the agent used.</p>
          </div>
          <a href={docs.architecture} className="text-link">
            Read the agent architecture <ArrowUpRightIcon aria-hidden="true" className="size-4" />
          </a>
        </div>
      </div>
    </section>
  );
}

export function Research() {
  return (
    <section id="research" className="chapter" aria-labelledby="research-title">
      <h2 id="research-title">Keep the query with the answer</h2>
      <div className="research-pair">
        <article>
          <ProductView view="crop-data" backdrop="harbor" alt="Player impact data with a minutes filter and the source visible" />
          <h3>Explore the source data</h3>
          <p>Compare player seasons back to 1946–47. For newer metrics, check coverage and filter by minutes before ranking players.</p>
        </article>
        <article>
          <ProductView view="crop-notebooks" alt="A SQL notebook listing scoring leaders for the 2025–26 season" />
          <h3>Run the analysis again</h3>
          <p>Ask the agent for a notebook, then edit the SQL and rerun it for a different season. Your notes stay with the results.</p>
        </article>
      </div>
    </section>
  );
}
