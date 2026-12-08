import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cliPath = fileURLToPath(new URL("../../scripts/trade_verdict_cli.py", import.meta.url));

function pythonBin() {
  return process.env.DIME_PI_PYTHON || "python3";
}

function verdictFor(tool, rows, meta, legal) {
  const out = execFileSync(pythonBin(), [cliPath], {
    input: JSON.stringify({ tool, rows: rows ?? null, meta: meta ?? null, legal: legal ?? null }),
    maxBuffer: 1 << 24,
  }).toString();
  return JSON.parse(out).verdict;
}

export function attachVerdict(result, tool, legalOverride) {
  const rows = result.rows;
  let legal = legalOverride;
  if (legal === undefined) {
    if (rows && !Array.isArray(rows) && typeof rows === "object") legal = rows.legal;
    if (legal === undefined) legal = result.legal;
    if (legal === undefined && Array.isArray(rows)) legal = rows[0]?.legal;
  }
  const verdict = verdictFor(tool, rows, result.meta ?? null, legal ?? null);
  if (!verdict) throw new Error("python verdict oracle could not resolve this fixture — the evaluator itself would not emit a verdict block");
  return { ...result, verdict };
}
