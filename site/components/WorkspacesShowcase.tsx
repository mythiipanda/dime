"use client";

import { useState } from "react";
import { PlusIcon, MinusIcon } from "@phosphor-icons/react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { ProductView } from "@/components/ProductView";

const workspaces = [
  {
    id: "trades",
    label: "Trade builder",
    description: "Swap Jalen Brunson for Kyrie Irving and New York takes back too much salary. Check the first-apron rule and see how much the Knicks need to send out.",
    alt: "Dallas and New York trade builder showing the first-apron rule that blocks the deal",
  },
  {
    id: "cap",
    label: "Cap sheets",
    description: "See how far Dallas sits below the tax line and the first apron. Follow each contract through future seasons and see where projections begin.",
    alt: "Dallas payroll, salary thresholds and projected player contracts through 2029–30",
  },
  {
    id: "scenarios",
    label: "Roster scenarios",
    description: "Test a Derrick White trade, then add a signing or a waiver. Follow the changes to Boston’s payroll after each move.",
    alt: "Boston’s projected 2026–27 payroll in a hypothetical trade with Denver",
  },
  {
    id: "scout",
    label: "Opponent scouting",
    description: "Compare Boston and New York by net rating. Check which players share the court and where the Knicks get their shots.",
    alt: "Boston and New York team ratings, lineup minutes and the Knicks’ rotation",
  },
];

export function WorkspacesShowcase() {
  const [active, setActive] = useState(workspaces[0].id);

  return (
    <section id="capabilities" className="chapter" aria-labelledby="workspaces-title">
      <h2 id="workspaces-title">Check a trade before you make it</h2>
      <Tabs value={active} onValueChange={setActive} variant="underline" className="workspaces">
        <TabsList aria-label="Workspaces" aria-orientation="vertical" className="workspace-list">
          {workspaces.map(({ id, label, description }) => (
            <TabsTrigger key={id} value={id} className="workspace-tab" indicatorClassName="top-0 bottom-auto h-px">
              <span className="workspace-label">
                {label}
                {active === id ? <MinusIcon size={18} aria-hidden="true" /> : <PlusIcon size={18} aria-hidden="true" />}
              </span>
              {active === id && <span className="workspace-detail">{description}</span>}
            </TabsTrigger>
          ))}
        </TabsList>
        {workspaces.map(({ id, alt }) => (
          <TabsContent key={id} value={id} className="workspace-image">
            <ProductView view={"crop-" + id} backdrop="harbor" alt={alt} />
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
