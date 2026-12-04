import type { MatchupDossierData } from "@/lib/matchup-dossier";
import type { SharedMatchupDossierObject } from "@/lib/shared";
import { captureDisclosureText } from "@/lib/shared";
import { MatchupDossierSections } from "./MatchupDossierSections";
import { SharedFrame } from "./SharedScenarioView";

function sharedDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

function disclosure(object: SharedMatchupDossierObject) {
  const text = captureDisclosureText(object);
  return text ? <span className="w-full text-meta leading-[1.5] text-ink-3">{text}</span> : null;
}

export function SharedMatchupDossierView({ object, data, token }: { object: SharedMatchupDossierObject; data: MatchupDossierData | null; token: string }) {
  return (
    <SharedFrame label="shared matchup dossier" fork={{ readToken: token, kind: "matchup_dossier", payload: object.payload as unknown as Record<string, unknown> }} disclosure={disclosure(object)}>
      <div className="mt-6">
        <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">{object.title}</h1>
        <p className="mt-1 text-ui text-ink-3">{object.payload.team_a} vs {object.payload.team_b} · {object.payload.season} · shared {sharedDate(object.updated_at)}</p>
        <p className="mt-3 max-w-2xl text-meta leading-relaxed text-ink-3">This read-only dossier is composed live from the warehouse scouting, rotation, lineup and shot-zone sources. Missing warehouse sections remain empty rather than zero-filled.</p>
      </div>
      <div className="mt-6">
        {data ? <MatchupDossierSections payload={object.payload} data={data} /> : (
          <div className="rounded-xl border border-line bg-surface p-8">
            <p className="text-ui font-bold text-ink">This matchup cannot be assembled right now</p>
            <p className="mt-2 text-meta leading-relaxed text-ink-3">The durable workspace is intact, but the warehouse or scouting service is unavailable. No substitute values are shown.</p>
          </div>
        )}
      </div>
    </SharedFrame>
  );
}
