import assert from "node:assert/strict";
import { test } from "node:test";
import { auditSurrenderClaims } from "./dist/verify-answer.js";

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSourceRecord(ref, { rows = [], isError = false, error } = {}) {
  const result = error !== undefined ? { rows, error } : { rows };
  return {
    ref,
    callId: "call-" + ref,
    tool: "sql_exec",
    response: {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result,
      isError,
    },
  };
}

const SURRENDER_TEMPLATES = [
  "I was unable to retrieve the {data} from the warehouse tools.",
  "I could not retrieve the {data} from the warehouse.",
  "I was not able to fetch the {data} for this season.",
  "The data cannot be fetched from the warehouse tools available.",
  "The warehouse appears to have limited coverage for this historical season.",
  "The following sub-questions remain uncovered.",
  "Unable to access the {data} in this environment.",
  "Could not pull the {data} — retrieval failed.",
];
const DATA_NOUNS = ["lineup data", "2024-25 five-man lineup data", "WOWY splits", "draft board rows", "possession data"];
const FILLERS = [
  "Multiple tool calls returned validation errors.",
  "I tried several approaches without success.",
  "",
  "The environment seems restricted.",
  "After several attempts, no rows came back.",
];
const HEDGE_TEMPLATES = [
  "I was unable to retrieve the full data, but the small sample limits confidence anyway.",
  "Unable to retrieve everything; this is a small sample so treat it carefully.",
  "Could not retrieve the complete set — sample size is a concern here.",
];
const PROXY_TEMPLATES = [
  "Unable to retrieve tracking data; using shot-level data as a proxy instead.",
  "The data cannot be fetched, so a fallback metric is used.",
];
const META_TEMPLATES = [
  "I was unable to retrieve the data because of timeout and retries.",
  "Could not fetch rows — the provider hit rate limit backoff repeatedly.",
];
const ANSWERED_TEMPLATES = [
  "The worst five-man lineup was WAS at -33.5 net over 207.7 minutes.",
  "Gobert anchored the best defensive unit at 93.2 defensive rating.",
  "Denver's pair posted a +12.2 net rating across 1569 possessions.",
];

function pick(rand, arr) {
  return arr[Math.floor(rand() * arr.length)];
}
function noisy(rand, text) {
  let out = text;
  if (rand() < 0.5) out = out[0].toLowerCase() + out.slice(1);
  if (rand() < 0.3) out = "  " + out + "  ";
  if (rand() < 0.4) out += " " + pick(rand, FILLERS);
  if (rand() < 0.3) out = pick(rand, FILLERS) + " " + out;
  return out;
}
function evidenceSources(rand) {
  const n = 1 + Math.floor(rand() * 3);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(makeSourceRecord("src-" + i, {
      rows: [{ team: "WAS", net: -33.5 - i, min: 207.7 + i * 10 }],
    }));
  }
  return out;
}

test("property: surrender claims with in-hand evidence always bounce (400 seeds)", () => {
  for (let seed = 0; seed < 400; seed++) {
    const rand = mulberry32(seed);
    const template = pick(rand, SURRENDER_TEMPLATES);
    const sentence = noisy(rand, template.replace("{data}", pick(rand, DATA_NOUNS)));
    const submission = { blocks: [{ text: sentence }] };
    const flags = auditSurrenderClaims(submission, evidenceSources(rand));
    assert.equal(flags.length, 1,
      `seed ${seed} must bounce: ${JSON.stringify(sentence)}`);
  }
});

test("property: identical surrender claims with no evidence never fire (200 seeds)", () => {
  for (let seed = 0; seed < 200; seed++) {
    const rand = mulberry32(seed + 10000);
    const template = pick(rand, SURRENDER_TEMPLATES);
    const sentence = noisy(rand, template.replace("{data}", pick(rand, DATA_NOUNS)));
    const submission = { blocks: [{ text: sentence }] };
    assert.equal(auditSurrenderClaims(submission, []).length, 0,
      `seed ${seed} empty-sources must stay silent`);
    const errored = [makeSourceRecord("e", { rows: [], isError: true, error: "boom" })];
    assert.equal(auditSurrenderClaims(submission, errored).length, 0,
      `seed ${seed} errored-sources must stay silent`);
    const emptyRows = [makeSourceRecord("e2", { rows: [] })];
    assert.equal(auditSurrenderClaims(submission, emptyRows).length, 0,
      `seed ${seed} empty-rows must stay silent`);
  }
});

test("property: sufficiency hedges never fire even with evidence (100 seeds)", () => {
  for (let seed = 0; seed < 100; seed++) {
    const rand = mulberry32(seed + 20000);
    const sentence = pick(rand, HEDGE_TEMPLATES);
    const submission = { blocks: [{ text: sentence }] };
    assert.equal(auditSurrenderClaims(submission, evidenceSources(rand)).length, 0,
      `seed ${seed} hedge must stay silent: ${sentence}`);
  }
});

test("property: proxy caveats never fire even with evidence (50 seeds)", () => {
  for (let seed = 0; seed < 50; seed++) {
    const rand = mulberry32(seed + 30000);
    const sentence = pick(rand, PROXY_TEMPLATES);
    const submission = { blocks: [{ text: sentence }] };
    assert.equal(auditSurrenderClaims(submission, evidenceSources(rand)).length, 0,
      `seed ${seed} proxy must stay silent: ${sentence}`);
  }
});

test("property: meta-context surrender framing never fires (50 seeds)", () => {
  for (let seed = 0; seed < 50; seed++) {
    const rand = mulberry32(seed + 40000);
    const sentence = pick(rand, META_TEMPLATES);
    const submission = { blocks: [{ text: sentence }] };
    assert.equal(auditSurrenderClaims(submission, evidenceSources(rand)).length, 0,
      `seed ${seed} meta-context must stay silent: ${sentence}`);
  }
});

test("property: answered content never fires regardless of evidence (100 seeds)", () => {
  for (let seed = 0; seed < 100; seed++) {
    const rand = mulberry32(seed + 50000);
    const sentence = noisy(rand, pick(rand, ANSWERED_TEMPLATES));
    const submission = { blocks: [{ text: sentence }] };
    assert.equal(auditSurrenderClaims(submission, evidenceSources(rand)).length, 0,
      `seed ${seed} answered content must stay silent`);
  }
});

test("property: mixed blocks — surrender in one block, answers in others — still bounce when evidence exists (100 seeds)", () => {
  for (let seed = 0; seed < 100; seed++) {
    const rand = mulberry32(seed + 60000);
    const surrender = pick(rand, SURRENDER_TEMPLATES).replace("{data}", pick(rand, DATA_NOUNS));
    const answered = pick(rand, ANSWERED_TEMPLATES);
    const blocks = rand() < 0.5
      ? [{ text: answered }, { text: surrender }]
      : [{ text: surrender }, { text: answered }];
    const flags = auditSurrenderClaims({ blocks }, evidenceSources(rand));
    assert.equal(flags.length, 1,
      `seed ${seed} mixed blocks must bounce`);
  }
});

const NEAR_MISS_TEMPLATES = [
  "I was unable to determine the exact figure from the data.",
  "I could not verify the final number against a second source.",
  "The warehouse does not carry tracking data for that season.",
  "Coverage of the 2005-06 season is not available in the warehouse.",

  "The retrieval of additional context is beyond the scope here.",
  "I cannot confirm the remaining decimals from memory.",
  "Data for the G League stint is genuinely absent everywhere.",
];

test("property: near-miss and out-of-scope phrasings never fire even with evidence (150 seeds)", () => {
  for (let seed = 0; seed < 150; seed++) {
    const rand = mulberry32(seed + 70000);
    const sources = evidenceSources(rand);
    const rows = sources[0].response.structuredContent.rows;
    const substantive = "I was unable to retrieve the full tracking dataset, so the answer uses only verified figures: "
      + `WAS posted ${rows[0].net} net over ${rows[0].min} minutes`
      + (rows.length > 0 ? `, again ${rows[0].net} confirmed, ${rows[0].min} minutes on record` : "") + ".";
    const pool = [...NEAR_MISS_TEMPLATES, substantive];
    const sentence = noisy(rand, pick(rand, pool));
    const submission = { blocks: [{ text: sentence }] };
    assert.equal(auditSurrenderClaims(submission, sources).length, 0,
      `seed ${seed} near-miss must stay silent: ${JSON.stringify(sentence)}`);
  }
});
