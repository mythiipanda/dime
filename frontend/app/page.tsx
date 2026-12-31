import type { Metadata } from "next";
import { DimeShell } from "@/components/shell/DimeShell";

export const metadata: Metadata = {
  title: "Dime · NBA analyst workspace",
  description: "Research players, scout matchups and test roster moves. Keep chats, sources, notebooks and dashboards together in a project.",
};

export default function DimePage() {
  return (
    <DimeShell />
  );
}
