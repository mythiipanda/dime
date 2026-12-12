import type { Metadata } from "next";
import { DimeShell } from "@/components/shell/DimeShell";

export const metadata: Metadata = {
  title: "Dime · NBA analyst workbench",
  description: "Ask NBA roster, matchup and player questions. Inspect cited analysis over the warehouse.",
};

export default function DimePage() {
  return (
    <DimeShell />
  );
}
