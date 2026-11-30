import type { Metadata } from "next";
import { DimeShell } from "@/components/shell/DimeShell";
import styles from "./scrollbars.module.css";

export const metadata: Metadata = {
  title: "Dime — NBA analyst workbench",
  description: "Ask NBA roster, matchup and player questions. Inspect cited analysis over the warehouse.",
};

export default function DimePage() {
  return (
    <div className={styles.scope}>
      <DimeShell />
    </div>
  );
}
