import test from "node:test";
import assert from "node:assert/strict";
import {
  legsLegal,
  parsePickId,
  pickIdLabel,
  pickKey,
} from "./components/dime/views/TradesView";

test("pick identity preserves protection through evaluation serialization", () => {
  const pick = {
    year: 2028,
    round: 1,
    orig: "LAC",
    protection: "Top-16 protected",
    conditional: false,
    summary: "LA Clippers' 2028 first",
  };
  const id = pickKey(pick);
  assert.notEqual(
    id,
    "2028-1-LAC",
    "the identity cannot collapse protected and unprotected picks",
  );
  assert.deepEqual(parsePickId(id), {
    year: 2028,
    round: 1,
    protection: "Top-16 protected",
  });
  assert.match(pickIdLabel(id), /2028 R1 \(via LAC\) · top-16 protected/, "the display label normalizes protection casing while the identity keeps the raw string");
});

test("legacy saved pick identities still evaluate without inventing protection", () => {
  assert.deepEqual(parsePickId("2029-2-BOS"), { year: 2029, round: 2 });
  assert.equal(pickIdLabel("2029-2-BOS"), "2029 R2 (via BOS)");
});

test("trade legality remains tri-state when any side is unknown", () => {
  assert.equal(
    legsLegal([
      { team: "BOS", matching_ok: true },
      { team: "LAL", matching_ok: true },
    ]),
    true,
  );
  assert.equal(
    legsLegal([
      { team: "BOS", matching_ok: false },
      { team: "LAL", matching_ok: true },
    ]),
    false,
  );
  assert.equal(
    legsLegal([{ team: "BOS", matching_ok: true }, { team: "LAL" }]),
    null,
    "missing matching state is unresolved, never a pass",
  );
});
