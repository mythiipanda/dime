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
        <p id="walkthrough-summary">Watch the 41-second walkthrough. Include Walsh’s $2,406,205 option, check the new payroll and export the dashboard to Excel.</p>
      </div>
      <Recording name="payroll-workspace" label="walkthrough" backdrop="harbor" />
    </section>
  );
}

export function Research() {
  return (
    <section id="research" className="chapter" aria-labelledby="research-title">
      <h2 id="research-title">Keep the evidence with the answer</h2>
      <div className="research-pair">
        <article>
          <ProductView view="crop-data" backdrop="harbor" alt="2024 Finals Game 5 comparison showing 11 assists for Jayson Tatum and five for Luka Dončić" />
          <h3>Compare two players</h3>
          <p>Jayson Tatum had six more assists than Luka Dončić in Game 5 of the 2024 Finals. Compare the starters in the included box score or rank players from your own spreadsheet.</p>
        </article>
        <article>
          <ProductView view="crop-notebooks" alt="A Boston payroll notebook with the largest contracts, salary amounts and source versions" />
          <h3>Revisit a calculation</h3>
          <p>Open a dashboard in its notebook to see the query and source version. After a contract changes, compare the new results with the saved ones before you update the dashboard.</p>
        </article>
      </div>
    </section>
  );
}
