export type ProvenanceOrigin =
  | "live"
  | "warehouse"
  | "mixed"
  | "partly-undeclared"
  | "undeclared";

export interface ProvenanceEvidence {
  label: string;
  provenance: DimeProvenance;
}

export interface DimeProvenance {
  origin: ProvenanceOrigin;
  capability?: string;
  warehouseId?: string;
  dataset?: string;
  season?: string;
  asOf?: string;
  as_of?: string;
  sql?: string;
  liveSources: string[];
  liveSourceIds?: string[];
  evidence?: ProvenanceEvidence[];
}
