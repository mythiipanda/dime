import { DataState } from "@/components/ds/DataState";
import type { MatchupDossierData } from "@/lib/matchup-dossier";
import type { SharedMatchupDossierObject } from "@/lib/shared";
import { captureDisclosureText } from "@/lib/shared";
import { MatchupDossierSections } from "./MatchupDossierSections";
import { SharedFrame } from "./SharedScenarioView";
import { sharedDate } from "@/lib/shared-date";

function disclosure(object: SharedMatchupDossierObject) {
  const text = captureDisclosureText(object);
  return text ? <span className="w-full text-meta leading-[1.5] text-ink-3">{text}</span> : null;
}

export function SharedMatchupDossierView({ object, data, token }: { object: SharedMatchupDossierObject; data: MatchupDossierData | null; token: string }) {
  return (
    <SharedFrame label="shared matchup" fork={{ readToken: token, kind: "matchup_dossier", payload: object.payload as unknown as Record<string, unknown> }} disclosure={disclosure(object)}>
      <div className="mt-6">
        <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">{object.title}</h1>
        <p className="mt-1 text-ui text-ink-3">{object.payload.team_a} vs {object.payload.team_b} · {object.payload.season} · shared {sharedDate(object.updated_at)}</p>
        <p className="mt-3 max-w-2xl text-meta leading-relaxed text-ink-3">This read-only matchup uses current scouting, rotation, lineup, and shot-zone evidence.</p>
      </div>
      <div className="mt-6">
        {data ? <MatchupDossierSections payload={object.payload} data={data} /> : (
          <DataState tone="error" label="This matchup cannot be loaded right now." detail="The saved matchup is intact, but its scouting data is unavailable." />
        )}
      </div>
    </SharedFrame>
  );
}
