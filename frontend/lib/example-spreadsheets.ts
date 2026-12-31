import { bostonTax } from "./boston-tax";
import { importSource, type SourceSnapshot } from "./integrations";

export const bostonContractsTitle = `Boston contracts · ${bostonTax.date}`;
export const finalsTitle = "2024 Finals · Game 5 starters";
export const finalsReport = "https://statsdmz.nba.com/pdfs/20240617/20240617_DALBOS_book.pdf";

export const finalsPlays = [
  {
    Title: "Q2 0:00 · Pritchard beats the buzzer",
    Notes: "Horford grabbed the rebound with 2.1 seconds left and assisted Pritchard’s three for a 67–46 halftime lead. How quickly does Boston get the ball up the floor?",
    Timecode: "00:00",
    Video: "https://www.nba.com/watch/video/payton-pritchard-beats-the-buzzer-2",
  },
  {
    Title: "Q4 11:21 · White blocks Lively",
    Notes: "White blocked Lively’s putback. Porziņģis secured the rebound two seconds later. Where is White when Lively grabs the offensive rebound?",
    Timecode: "00:00",
    Video: "https://www.nba.com/watch/video/derrick-white-with-a-phenomenal-block",
  },
  {
    Title: "Q4 9:09 · Porziņģis cuts for a dunk",
    Notes: "Brown found Porziņģis for a dunk to put Boston up 88–67. When does Porziņģis start his cut relative to Brown’s pass?",
    Timecode: "00:00",
    Video: "https://www.nba.com/watch/video/kristaps-porzingis-with-the-slam-3",
  },
];

function saveCsv(projectId: string, title: string, lines: string[], url?: string) {
  const data = btoa(String.fromCharCode(...new TextEncoder().encode(lines.join("\r\n"))));
  return importSource(projectId, title, { kind: "csv", data, url });
}

export function isBostonExample(snapshot: SourceSnapshot) {
  return snapshot.columns.join(",") === "Player,Salary,Status" && snapshot.rows.length === bostonTax.rows.length &&
    bostonTax.rows.every(({ player, amount, option }, i) => {
      const row = snapshot.rows[i];
      return row.Player === player && row.Salary === amount && row.Status === (option ? "Option" : "Signed");
    });
}

export function importBostonContracts(projectId: string) {
  const rows = bostonTax.rows.map(row => `"${row.player.replaceAll('"', '""')}",${row.amount},${row.option ? "Option" : "Signed"}`);
  return saveCsv(projectId, bostonContractsTitle, ["Player,Salary,Status", ...rows]);
}

export function importFinalsStarters(projectId: string) {
  return saveCsv(projectId, finalsTitle, [
    "Player,Team,Points,Rebounds,Assists,Turnovers,Plus/minus",
    "Jayson Tatum,BOS,31,8,11,2,18",
    "Jaylen Brown,BOS,21,8,6,1,20",
    "Jrue Holiday,BOS,15,11,4,2,21",
    "Derrick White,BOS,14,8,1,2,1",
    "Al Horford,BOS,9,9,2,0,20",
    "Luka Dončić,DAL,28,12,5,7,-19",
    "Kyrie Irving,DAL,15,3,9,1,-11",
    "Derrick Jones Jr.,DAL,10,0,0,0,-8",
    "Daniel Gafford,DAL,6,3,0,0,-7",
    "P.J. Washington,DAL,4,6,3,4,-26",
  ], finalsReport);
}
