import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const schemaVersion = 1;
const kinds = new Set(["suite", "test_file", "phase"]);
const statuses = new Set(["passed", "failed"]);

function isoTimestamp(epochMs) {
  return new Date(epochMs).toISOString();
}

function durationRecord({ runner, kind, suite, subject, status, exitCode, startedAt, durationMs }) {
  if (!kinds.has(kind)) throw new Error(`unknown duration telemetry kind ${kind}`);
  if (!statuses.has(status)) throw new Error(`unknown duration telemetry status ${status}`);
  if (!Number.isInteger(durationMs) || durationMs < 0) throw new Error("durationMs must be a non-negative integer");
  if (exitCode !== null && !Number.isInteger(exitCode)) throw new Error("exitCode must be an integer or null");
  for (const [label, value] of [["runner", runner], ["suite", suite], ["startedAt", startedAt]]) {
    if (typeof value !== "string" || value.length === 0) throw new Error(`${label} must be a non-empty string`);
  }
  if (subject !== null && typeof subject !== "string") throw new Error("subject must be a string or null");
  return {
    runner,
    kind,
    suite,
    subject,
    status,
    exit_code: exitCode,
    started_at: startedAt,
    duration_ms: durationMs,
  };
}

export function createDurationTelemetry({ artifactPath, runner, suite, clock = () => performance.now(), wallClock = () => Date.now() }) {
  const records = [];
  async function measure(kind, subject, operation) {
    const startedAt = isoTimestamp(wallClock());
    const started = clock();
    let status = "passed";
    let exitCode = 0;
    try {
      return await operation();
    } catch (error) {
      status = "failed";
      exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : null;
      throw error;
    } finally {
      const durationMs = Math.max(0, Math.round(clock() - started));
      records.push(durationRecord({ runner, kind, suite, subject, status, exitCode, startedAt, durationMs }));
    }
  }
  function addRecords(rows) {
    records.push(...rows);
  }
  async function flush() {
    await mkdir(path.dirname(artifactPath), { recursive: true });
    await writeFile(artifactPath, `${JSON.stringify({ schema_version: schemaVersion, records }, null, 2)}\n`, "utf8");
  }
  return { measure, addRecords, flush };
}

function eachSuite(suite, visit) {
  visit(suite);
  for (const child of Array.isArray(suite?.suites) ? suite.suites : []) eachSuite(child, visit);
}

function resultFailed(status) {
  return status === "failed" || status === "timedOut" || status === "interrupted";
}

export async function playwrightFileRecords(resultsPath, runner, suite) {
  const report = JSON.parse(await readFile(resultsPath, "utf8"));
  if (!Array.isArray(report.suites)) throw new Error("playwright results JSON did not contain a suites array");
  const fallbackStartedAt = Date.parse(report.stats?.startTime ?? "");
  const files = new Map();
  const visit = node => {
    for (const spec of Array.isArray(node?.specs) ? node.specs : []) {
      const file = spec.file ?? spec.location?.file ?? node.file;
      if (typeof file !== "string" || file.length === 0) continue;
      if (!files.has(file)) files.set(file, { durationMs: 0, startedMs: Infinity, failed: false });
      const row = files.get(file);
      if (spec.ok === false) row.failed = true;
      for (const test of Array.isArray(spec.tests) ? spec.tests : []) {
        for (const result of Array.isArray(test.results) ? test.results : []) {
          if (Number.isFinite(result.duration)) row.durationMs += Math.max(0, result.duration);
          if (resultFailed(result.status)) row.failed = true;
          const startedMs = Date.parse(result.startTime ?? "");
          if (Number.isFinite(startedMs)) row.startedMs = Math.min(row.startedMs, startedMs);
        }
      }
    }
  };
  for (const node of report.suites) eachSuite(node, visit);
  return [...files.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([file, row]) => {
    const startedMs = Number.isFinite(row.startedMs) ? row.startedMs : fallbackStartedAt;
    if (!Number.isFinite(startedMs)) throw new Error(`playwright results for ${file} did not contain a start time`);
    return durationRecord({
      runner,
      kind: "test_file",
      suite,
      subject: file,
      status: row.failed ? "failed" : "passed",
      exitCode: null,
      startedAt: isoTimestamp(startedMs),
      durationMs: Math.round(row.durationMs),
    });
  });
}
