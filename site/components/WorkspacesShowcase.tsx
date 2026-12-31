"use client";

import { useEffect, useState } from "react";
import { PlusIcon, MinusIcon } from "@phosphor-icons/react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { ProductView } from "@/components/ProductView";

const workspaces = [
  {
    id: "trades",
    label: "Trade builder", compact: "Trade",
    description: "Swapping Jalen Brunson for Kyrie Irving leaves New York $1,751,761 short. See why the deal fails, then compare packages that match salaries.",
    alt: "New York needs to send $1,751,761 more to match salaries in the proposed trade with Dallas",
  },
  {
    id: "cap",
    label: "Cap sheets", compact: "Cap",
    description: "Check Dallas’s payroll against the tax line and both aprons. Follow each contract into future seasons and see where projections begin.",
    alt: "Dallas payroll floor and the 2026–27 tax and apron thresholds",
  },
  {
    id: "scenarios",
    label: "Roster scenarios", compact: "Roster",
    description: "Trade Derrick White for Aaron Gordon, then add a signing or a waiver. Track Boston’s payroll after each move and see which missing salaries could change the verdict.",
    alt: "Boston’s projected payroll and an unresolved salary check for a White–Gordon trade",
  },
  {
    id: "scout",
    label: "Opponent scouting", compact: "Scout",
    description: "Boston leads New York by 1.9 points per 100 possessions. Compare their most-used lineups, check the Knicks’ rotation and start a game plan.",
    alt: "Boston and New York net ratings and the minutes played by their most-used lineups",
  },
];

export function WorkspacesShowcase() {
  const [active, setActive] = useState(workspaces[0].id);
  const [horizontal, setHorizontal] = useState(false);

  useEffect(() => {
    const compact = matchMedia("(max-width: 52rem)");
    const sync = () => setHorizontal(compact.matches);
    sync();
    compact.addEventListener("change", sync);
    return () => compact.removeEventListener("change", sync);
  }, []);

  return (
    <section id="capabilities" className="chapter" aria-labelledby="workspaces-title">
      <div className="agent-heading">
        <h2 id="workspaces-title">Test a move before you make it</h2>
        <p>With an NBA warehouse connected, Dime can check salary rules, project team payroll and compare opponents.</p>
      </div>
      <Tabs value={active} onValueChange={setActive} variant="underline" className="workspaces">
        <TabsList aria-label="Workspaces" aria-orientation={horizontal ? "horizontal" : "vertical"} className="workspace-list">
          {workspaces.map(({ id, label, compact, description }) => (
            <TabsTrigger key={id} value={id} aria-label={label} className="workspace-tab"
              indicatorClassName={horizontal ? "h-px" : "top-0 bottom-auto h-px"}>
              <span className="workspace-short">{compact}</span>
              <span className="workspace-label">
                {label}
                {active === id ? <MinusIcon size={18} aria-hidden="true" /> : <PlusIcon size={18} aria-hidden="true" />}
              </span>
              {active === id && <span className="workspace-detail">{description}</span>}
            </TabsTrigger>
          ))}
        </TabsList>
        {workspaces.map(({ id, alt, description }) => (
          <TabsContent key={id} value={id} className="workspace-image">
            <ProductView view={"crop-" + id} backdrop="harbor" alt={alt} />
            <p className="workspace-caption">{description}</p>
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
