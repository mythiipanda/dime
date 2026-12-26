import { ArrowUpRightIcon } from "@phosphor-icons/react/dist/ssr";
import { docs } from "@/lib/links";
import { ProductView } from "@/components/ProductView";

export function AgentWalkthrough() {
  return (
    <section id="harness" className="chapter" aria-labelledby="agent-title">
      <div className="agent-heading">
        <h2 id="agent-title">How Dime checks an answer</h2>
        <p>Choose a model from Gemini or Mistral, or connect an OpenAI-compatible endpoint. Each model gets the same basketball tools and checks.</p>
      </div>
      <div className="agent-story">
        <ProductView view="crop-agent" alt="Dime checks two data sources and shows Nikola Jokić leading the NBA with 10.7 assists per game in 2025–26" />
        <div className="agent-copy">
          <div>
            <h3>Apply the right salary rules</h3>
            <p>Dime has 18 on-demand skills. For a trade, it checks both teams’ payrolls to determine which salary matching rules apply to each side.</p>
          </div>
          <div>
            <h3>Check the numbers</h3>
            <p>The agent can call 114 Python tools through MCP and query a read-only DuckDB warehouse. Before submitting an answer, it checks the figures against the tool results.</p>
          </div>
          <div>
            <h3>Trace a figure to its source</h3>
            <p>Open the tool history to inspect the underlying rows. Dime supports 12 output formats, including shot charts, trade verdicts and cap summaries.</p>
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
