export type PlayerRow = {
  name: string; team: string; gp: number; ppg: number; ts: number; usg: number; net: number;
};

export type Game = { away: string; home: string; time: string; line: string; ou: string; note?: string; live?: boolean };

type AwardRow = { rk: number; player: string; team: string; rating: number; trend: number };
export const awards: AwardRow[] = [
  { rk: 1, player: "Nikola Jokić", team: "DEN", rating: 94, trend: 2.0 },
  { rk: 2, player: "Shai Gilgeous-Alexander", team: "OKC", rating: 91, trend: 0.0 },
  { rk: 3, player: "Luka Dončić", team: "DAL", rating: 86, trend: -1.0 },
  { rk: 4, player: "Jayson Tatum", team: "BOS", rating: 82, trend: 1.0 },
  { rk: 5, player: "Giannis Antetokounmpo", team: "MIL", rating: 79, trend: -2.0 },
  { rk: 6, player: "Anthony Edwards", team: "MIN", rating: 74, trend: 3.0 },
];



  "On raw scoring it's closer than the narratives suggest. Gilgeous-Alexander is at 31.2 ppg on 64.1% TS over the last 30; Dončić is at 30.4 ppg on 61.8% TS, about one extra efficient possession per game. The separation shows up in team context: OKC is +11.3 per 100 with SGA on versus +2.1 with him off; Dallas is +7.8 / +1.4 with Dončić. Playmaking load favors Dončić: 38.2% assist rate against SGA's 29.4%, on nearly identical usage.";



export type ShotZone = {
  x: number; y: number; att: number; pct: number;
  label?: string; makes?: number; delta?: number;
};
