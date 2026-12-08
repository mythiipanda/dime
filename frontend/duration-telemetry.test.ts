import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createDurationTelemetry, playwrightFileRecords } from "./e2e/duration-telemetry.mjs";

async function tempDir() {
  return mkdtemp(path.join(tmpdir(), "dime-duration-telemetry-"));
}

test("duration telemetry writes exact phase schema and ordering", async () => {
  const dir = await tempDir();
  try {
    const artifactPath = path.join(dir, "duration-telemetry.json");
    const clockValues = [0, 1250, 2000, 2100];
    const telemetry = createDurationTelemetry({
      artifactPath,
      runner: "browser-e2e",
      suite: "integration",
      clock: () => clockValues.shift() ?? 0,
      wallClock: () => 1700000000000,
    });

    await telemetry.measure("phase", "backend-start", async () => undefined);
    await assert.rejects(
      telemetry.measure("phase", "playwright", async () => {
        const error = new Error("playwright exited");
        Object.assign(error, { exitCode: 4 });
        throw error;
      }),
      (error: unknown) => error instanceof Error && error.message === "playwright exited",
    );
    await telemetry.flush();

    assert.deepEqual(JSON.parse(await readFile(artifactPath, "utf8")), {
      schema_version: 1,
      records: [
        {
          runner: "browser-e2e",
          kind: "phase",
          suite: "integration",
          subject: "backend-start",
          status: "passed",
          exit_code: 0,
          started_at: "2023-11-14T22:13:20.000Z",
          duration_ms: 1250,
        },
        {
          runner: "browser-e2e",
          kind: "phase",
          suite: "integration",
          subject: "playwright",
          status: "failed",
          exit_code: 4,
          started_at: "2023-11-14T22:13:20.000Z",
          duration_ms: 100,
        },
      ],
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("playwright results aggregate exact sorted per-file durations and statuses", async () => {
  const dir = await tempDir();
  try {
    const resultsPath = path.join(dir, "results.json");
    await writeFile(resultsPath, JSON.stringify({
      stats: { startTime: "2025-01-02T03:04:05.000Z" },
      suites: [
        {
          title: "b file",
          file: "e2e/tests/integration/b.spec.ts",
          specs: [
            {
              file: "e2e/tests/integration/b.spec.ts",
              ok: true,
              tests: [
                { results: [{ status: "passed", duration: 100.4, startTime: "2025-01-02T03:04:07.000Z" }] },
                { results: [{ status: "skipped", duration: 0, startTime: "2025-01-02T03:04:07.100Z" }] },
              ],
            },
          ],
          suites: [],
        },
        {
          title: "group",
          file: "",
          specs: [],
          suites: [
            {
              title: "a file",
              file: "e2e/tests/integration/a.spec.ts",
              specs: [
                {
                  file: "e2e/tests/integration/a.spec.ts",
                  ok: true,
                  tests: [{ results: [
                    { status: "passed", duration: 20, startTime: "2025-01-02T03:04:06.200Z" },
                    { status: "passed", duration: 30.2, startTime: "2025-01-02T03:04:06.300Z" },
                  ] }],
                },
              ],
              suites: [],
            },
            {
              title: "c file",
              file: "e2e/tests/integration/c.spec.ts",
              specs: [
                {
                  file: "e2e/tests/integration/c.spec.ts",
                  ok: false,
                  tests: [{ results: [{ status: "timedOut", duration: 45.6, startTime: "2025-01-02T03:04:08.000Z" }] }],
                },
              ],
              suites: [],
            },
          ],
        },
      ],
    }), "utf8");

    assert.deepEqual(await playwrightFileRecords(resultsPath, "browser-e2e", "integration"), [
      {
        runner: "browser-e2e",
        kind: "test_file",
        suite: "integration",
        subject: "e2e/tests/integration/a.spec.ts",
        status: "passed",
        exit_code: null,
        started_at: "2025-01-02T03:04:06.200Z",
        duration_ms: 50,
      },
      {
        runner: "browser-e2e",
        kind: "test_file",
        suite: "integration",
        subject: "e2e/tests/integration/b.spec.ts",
        status: "passed",
        exit_code: null,
        started_at: "2025-01-02T03:04:07.000Z",
        duration_ms: 100,
      },
      {
        runner: "browser-e2e",
        kind: "test_file",
        suite: "integration",
        subject: "e2e/tests/integration/c.spec.ts",
        status: "failed",
        exit_code: null,
        started_at: "2025-01-02T03:04:08.000Z",
        duration_ms: 46,
      },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
