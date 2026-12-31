import { NBA_TEAM_ABBRS } from "@/lib/open-in-view";
import { isTradeExceptions } from "@/lib/trade-terms";
import { parsePickId } from "./pick-utils";
import type { TradeDraft } from "./trade-decision";

export type TradeSession = {
  team: string;
  slot: "A" | "B";
  kept: TradeDraft;
  current: TradeDraft;
  notes: [string, string];
};

function validTerms(value: { players: string[]; picks: string[] }) {
  return Array.isArray(value?.players) && value.players.every(player => typeof player === "string")
    && Array.isArray(value.picks) && value.picks.every(id => typeof id === "string" && Number.isInteger(parsePickId(id).year));
}

function validDraft(draft: TradeDraft, team: string) {
  const teams = draft?.teams;
  return Array.isArray(teams) && teams.length >= 2 && teams.length <= 4 && new Set(teams).size === teams.length
    && teams.includes(team) && teams.every(abbr => (NBA_TEAM_ABBRS as readonly string[]).includes(abbr))
    && /^\d{4}-\d{2}$/.test(draft.season) && isTradeExceptions(draft.inventory)
    && Array.isArray(draft.pkgs) && draft.pkgs.length === teams.length
    && draft.pkgs.every(pkg => validTerms(pkg) && (!pkg.destinations || (Array.isArray(pkg.destinations)
      && pkg.destinations.every(leg => typeof leg.to === "string" && validTerms(leg)))));
}

const sessionKey = (scope: string) => "dime_trade_comparison" + scope;

export function readTradeSession(scope: string | null, team: string | null): TradeSession | null {
  if (!scope) return null;
  try {
    const data: TradeSession = JSON.parse(window.sessionStorage.getItem(sessionKey(scope)) ?? "null");
    if (!data || (data.slot !== "A" && data.slot !== "B")
      || !validDraft(data.kept, data.team) || !validDraft(data.current, data.team)
      || data.kept.season !== data.current.season || (team && team !== data.current.teams[0])
      || !Array.isArray(data.notes) || data.notes.length !== 2
      || !data.notes.every(note => typeof note === "string" && note.length <= 240)) return null;
    return data;
  } catch {
    return null;
  }
}

export function writeTradeSession(scope: string | null, session: TradeSession | null) {
  if (!scope) return false;
  try {
    if (!session) window.sessionStorage.removeItem(sessionKey(scope));
    else window.sessionStorage.setItem(sessionKey(scope), JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

export function updateTradeSession(session: TradeSession, current: TradeDraft): TradeSession | null {
  if (session.kept.season !== current.season || !current.teams.includes(session.team)) return null;
  if (JSON.stringify(session.current) === JSON.stringify(current)) return session;
  const [a, b] = session.notes;
  return { ...session, current, notes: session.slot === "A" ? [a, ""] : ["", b] };
}
