import { bostonTax } from "./boston-tax";
import { importSource, type SourceSnapshot } from "./integrations";

export const bostonContractsTitle = `Boston contracts · ${bostonTax.date}`;
export const finalsTitle = "2024 Finals · Game 5 starters";
export const finalsReport = "https://statsdmz.nba.com/pdfs/20240617/20240617_DALBOS_book.pdf";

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
