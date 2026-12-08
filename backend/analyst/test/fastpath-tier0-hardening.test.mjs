import test from "node:test";
import assert from "node:assert/strict";
import {
    createCapSheetFastPath,
    composeCapSheetSubmission,
} from "../dist/fastpath.js";

function readCapSheetFacts(toolName, args, domain, ref) {
    const fp = createCapSheetFastPath();
    fp.observe(toolName, args, domain, false, ref);
    return fp.facts();
}

const heatLedgerDomain = {
    tool: "get_cap_ledger",
    ok: true,
    rows: [{
        team: "MIA",
        payroll: 206935956,
        roster_payroll: 201935956,
        dead_money: 5000000,
        amount_unknown: false,
        unknown_amount_count: 0,
        payroll_semantics: "exact",
        room_under_apron1: 2079044,
        room_under_apron2: 14750044,
        over_tax: true,
    }],
    meta: {
        source: "silver_salaries",
        season: "2026-27",
        cap: 164961000,
        tax: 200428000,
        apron1: 209015000,
        apron2: 221686000,
    },
};

function partialLedgerDomain() {
    return {
        ...heatLedgerDomain,
        rows: [{
            ...heatLedgerDomain.rows[0],
            amount_unknown: true,
            unknown_amount_count: 2,
            payroll_semantics: "known_amounts_partial_sum",
            room_under_apron1: null,
            room_under_apron1_upper_bound: 2079044,
            room_under_apron2: null,
            room_under_apron2_upper_bound: 14750044,
        }],
    };
}

test("exact golden payload still resolves through the hardened reader", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, "src-1");
    assert.ok(facts);
    assert.equal(facts.roomUnderApron1, 2079044);
    assert.equal(facts.roomUnderApron2, 14750044);
});

test("partial payroll wire fixture with null room plus upper bound is disqualified", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, partialLedgerDomain(), "src-1");
    assert.equal(facts, undefined);
});

test("null-plus-bound mutation without semantic flags is still disqualified", () => {
    const domain = partialLedgerDomain();
    delete domain.rows[0].amount_unknown;
    delete domain.rows[0].payroll_semantics;
    delete domain.rows[0].unknown_amount_count;
    assert.equal(readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1"), undefined);
});

test("partial semantics string alone disqualifies even with exact-looking room numbers", () => {
    const domain = {
        ...heatLedgerDomain,
        rows: [{ ...heatLedgerDomain.rows[0], payroll_semantics: "known_amounts_partial_sum" }],
    };
    assert.equal(readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1"), undefined);
});

test("amount_unknown true alone disqualifies even with exact-looking room numbers", () => {
    const domain = {
        ...heatLedgerDomain,
        rows: [{ ...heatLedgerDomain.rows[0], amount_unknown: true }],
    };
    assert.equal(readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1"), undefined);
});

test("no exact-room submission is ever composed for a partial payroll", () => {
    const fp = createCapSheetFastPath();
    fp.observe("get_cap_ledger", { team: "MIA" }, partialLedgerDomain(), false, "src-1");
    assert.equal(fp.facts(), undefined);
});

test("plus-minus-one room mutation inconsistent with apron minus payroll is rejected", () => {
    for (const delta of [1, -1]) {
        const domain = {
            ...heatLedgerDomain,
            rows: [{ ...heatLedgerDomain.rows[0], room_under_apron1: 2079044 + delta }],
        };
        assert.equal(readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1"), undefined,
            `room mutated by ${delta} must be rejected`);
    }
});

test("plus-minus-one apron mutation breaking room arithmetic is rejected", () => {
    for (const delta of [1, -1]) {
        const domain = { ...heatLedgerDomain, meta: { ...heatLedgerDomain.meta, apron1: 209015000 + delta } };
        assert.equal(readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1"), undefined,
            `apron1 mutated by ${delta} must be rejected`);
    }
});

test("permuted cap frame mutations are rejected", () => {
    const permutations = [
        { cap: 200428000, tax: 164961000 },
        { cap: 209015000 },
        { tax: 209015000, apron1: 200428000 },
        { apron1: 221686000, apron2: 209015000 },
        { cap: 0 },
        { apron2: -1 },
    ];
    for (const mutation of permutations) {
        const domain = { ...heatLedgerDomain, meta: { ...heatLedgerDomain.meta, ...mutation } };
        assert.equal(readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1"), undefined,
            `permutation ${JSON.stringify(mutation)} must be rejected`);
    }
});

test("mixed cap frames across repeat retrievals disqualify the fast path", () => {
    const fp = createCapSheetFastPath();
    fp.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-1");
    const shifted = { ...heatLedgerDomain, meta: { ...heatLedgerDomain.meta, cap: 164961001 } };
    fp.observe("get_cap_ledger", { team: "MIA" }, shifted, false, "src-2");
    assert.equal(fp.facts(), undefined);
});

test("identical repeat retrievals remain eligible", () => {
    const fp = createCapSheetFastPath();
    fp.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-1");
    fp.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-2");
    assert.ok(fp.facts());
});

test("mixed payroll across repeat retrievals disqualifies the fast path", () => {
    const fp = createCapSheetFastPath();
    fp.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-1");
    const drifted = {
        ...heatLedgerDomain,
        rows: [{
            ...heatLedgerDomain.rows[0],
            payroll: 206935957,
            room_under_apron1: 2079043,
            room_under_apron2: 14750043,
        }],
    };
    fp.observe("get_cap_ledger", { team: "MIA" }, drifted, false, "src-2");
    assert.equal(fp.facts(), undefined);
});

test("composed submission wording stays exact only for exact payroll frames", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, "src-1");
    const submission = composeCapSheetSubmission(facts);
    const text = submission.blocks.map(block => block.text).join(" ");
    assert.ok(!text.includes("upper bound"));
    assert.ok(text.includes("exactly"));
});
