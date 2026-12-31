"use client";

import { useId, useState } from "react";
import { bostonTax } from "@/lib/boston-tax";
import type { PiSource } from "@/lib/evidence";
import { bostonContractsTitle } from "@/lib/example-spreadsheets";
import { TeamMark } from "../dime/TeamDot";
import { Button } from "../ds/Button";
import { QuietDetails } from "../ds/QuietDetails";
import { RecordsTable } from "../ds/RecordsTable";
import { PayrollNotebook } from "./PayrollNotebook";
import { EvidenceBlockMarkdown } from "./PiAnswer";

// The run shown in site/public/media/boston-options.mp4, with the local table ID shortened to contracts.
const question = "How much would it cost Boston to pick up all three team options? Show each salary and the total.";
const answer = "Exercising all three team options would cost Boston a total of $7,818,189 according to the team's contract ledger (version 1). The three options are Baylor Scheierman at $2,744,040, Neemias Queta at $2,667,944, and Jordan Walsh at $2,406,205.";
const sql = `SELECT Player, Salary, Status FROM contracts WHERE Status = 'Option'
UNION ALL
SELECT 'Total' AS Player, SUM(Salary) AS Salary, '3 Options' AS Status
FROM contracts WHERE Status = 'Option'`;
const ref = "contracts";
const rows = [
  ...bostonTax.rows.filter(row => row.option).map(row => ({ Player: row.player, Salary: row.amount, Status: "Option" })),
  { Player: "Total", Salary: bostonTax.optionDollars, Status: "3 Options" },
];
const anchors = [3, 0, 1, 2].map(row => ({ ref, row, columns: row === 3 ? ["Salary"] : ["Player", "Salary"] }));
const sources = new Map<string, PiSource>([[ref, {
  ref, tool: "query_project_source", label: "Boston Celtics Team Options", rows, units: { Salary: "USD" }, args: { sql },
  data: { sql, season: bostonTax.season, sources: [{ title: bostonContractsTitle, revision: 1 }] },
}]]);

export function BostonExample({ projectId }: { projectId: string }) {
  const [show, setShow] = useState(false);
  const id = useId();
  return <>
    <div className="project-section-title">
      <h2>Example analysis</h2>
      <span className="text-meta text-ink-3">{bostonTax.date}</span>
    </div>
    <div className="grid grid-cols-1 gap-4 pt-6">
      <div className="flex items-start gap-3">
        <TeamMark team="BOS" className="size-9 shrink-0" />
        <h3 className="max-w-xl text-body font-medium text-pretty">{question}</h3>
      </div>
      <div className="grid grid-cols-2 items-center gap-2 max-sm:[&>button]:px-2! max-sm:[&>button]:text-meta! sm:flex sm:pl-12">
        <Button variant="accent" size="sm" aria-controls={id} aria-expanded={show} onClick={() => setShow(!show)}>
          {show ? "Hide agent answer" : "View agent answer"}
        </Button>
        <PayrollNotebook projectId={projectId} startWithExample="signed" trigger={
          <Button size="sm" variant="secondary">Try Boston payroll</Button>
        } />
      </div>
      <div hidden={!show} id={id} className="min-w-0">
        {show && <>
          <p className="mb-2 text-meta text-ink-2">Recorded answer · Gemini 3.8 Flash · 59 seconds</p>
          <EvidenceBlockMarkdown text={answer} anchors={anchors} sources={sources} animating={false} keyPrefix={id} />
          <div className="mt-4">
            <RecordsTable title="Boston Celtics Team Options" rows={rows.map(row => ({
              ...row, Salary: `$${row.Salary.toLocaleString("en-US")}`,
            }))} source={bostonContractsTitle} />
          </div>
          <QuietDetails label="View the calculation" subtle>
            <p className="mb-2 text-meta text-ink-2">The final query uses “contracts” for the local table name.</p>
            <pre className="whitespace-pre-wrap rounded-control bg-inset p-3 font-mono text-meta">{sql}</pre>
          </QuietDetails>
        </>}
      </div>
    </div>
  </>;
}
