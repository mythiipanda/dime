import { ArrowUpRightIcon } from "@phosphor-icons/react/dist/ssr";
import { publicAsset } from "@/lib/public-asset";
import { docs } from "@/lib/links";
import { ProductView } from "@/components/ProductView";

function Recording({ name, label, backdrop }: {
  name: "boston-options" | "payroll-workspace";
  label: string;
  backdrop: "clay" | "harbor";
}) {
  const base = publicAsset(`/media/${name}`);
  return (
    <div className="product-view" style={{ backgroundImage: `url(${publicAsset(`/media/${backdrop}.webp`)})` }}>
      <video controls muted playsInline preload="none" width={1920} height={1200}
        aria-labelledby={label + "-title"} aria-describedby={label + "-summary"}
        poster={base + ".png"} src={base + ".mp4"}>
        <track kind="captions" label="English" srcLang="en" src={base + ".vtt"} />
        <a href={base + ".mp4"}>Download the recording</a>
      </video>
    </div>
  );
}

export function AgentWalkthrough() {
  return (
    <section id="harness" className="chapter" aria-labelledby="agent-title">
      <div className="agent-heading">
        <h2 id="agent-title">What would all three team options cost Boston?</h2>
        <p>Dime queries the contracts in your project. Select a figure in the answer to see the file version and the exact row behind it.</p>
      </div>
      <div className="agent-story">
        <Recording name="boston-options" label="agent" backdrop="clay" />
        <div className="agent-copy">
          <table className="w-full text-right text-sm tabular-nums">
            <caption className="pb-3 text-left text-base font-medium">Boston contracts · Dec 2, 2026</caption>
            <thead className="text-ink-2">
              <tr>
                <th scope="col" className="py-2 text-left font-normal">Player</th>
                <th scope="col" className="font-normal">Team option</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["Baylor Scheierman", "$2,744,040"],
                ["Neemias Queta", "$2,667,944"],
                ["Jordan Walsh", "$2,406,205"],
              ].map(([player, salary]) => (
                <tr key={player} className="border-t border-line">
                  <th scope="row" className="py-2 pr-2 text-left font-normal">{player}</th>
                  <td>{salary}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-line font-semibold">
              <tr>
                <th scope="row" className="py-3 text-left">Total</th>
                <td>$7,818,189</td>
              </tr>
            </tfoot>
          </table>
          <p id="agent-summary">Gemini 3.8 Flash answered in 59 seconds. This 25-second recording skips the wait and reopens the saved answer.</p>
          <a href={docs.architecture} className="text-link">
            How the agent works <ArrowUpRightIcon aria-hidden="true" className="size-4" />
          </a>
        </div>
      </div>
    </section>
  );
}

export function ProjectWalkthrough() {
  return (
    <section id="walkthrough" className="chapter" aria-labelledby="walkthrough-title">
      <div className="agent-heading">
        <h2 id="walkthrough-title">What if Boston picks up Jordan Walsh’s option?</h2>
        <p id="walkthrough-summary">In this 42-second example, one contract changes. Review the $2,406,205 increase in payroll, save the new dashboard and export a copy that opens offline.</p>
      </div>
      <Recording name="payroll-workspace" label="walkthrough" backdrop="harbor" />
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
