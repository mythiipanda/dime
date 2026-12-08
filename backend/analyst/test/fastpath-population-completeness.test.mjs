import test from "node:test";
import assert from "node:assert/strict";
import {
    createCapSheetFastPath,
} from "../dist/fastpath.js";

function readCapSheetFacts(toolName, args, domain, ref) {
    const fp = createCapSheetFastPath();
    fp.observe(toolName, args, domain, false, ref);
    return fp.facts();
}

const baseRow = {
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
};

const baseMeta = {
    source: "silver_salaries",
    season: "2026-27",
    cap: 164961000,
    tax: 200428000,
    apron1: 209015000,
    apron2: 221686000,
};

function ledgerDomain(rowExtra = {}) {
    return {
        tool: "get_cap_ledger",
        ok: true,
        rows: [{ ...baseRow, ...rowExtra }],
        meta: { ...baseMeta },
    };
}

test("complete population resolves through the fastpath", () => {
    const domain = ledgerDomain({
        roster_rows_present: 15,
        roster_rows_expected: 15,
        population_complete: true,
        supports_team_total: true,
    });
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1");
    assert.ok(facts);
    assert.equal(facts.payroll, 206935956);
});

test("explicitly incomplete population refuses exact resolution", () => {
    const domain = ledgerDomain({
        roster_rows_present: 6,
        roster_rows_expected: 15,
        population_complete: false,
        supports_team_total: false,
    });
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1");
    assert.equal(facts, undefined);
});

test("subset counts alone refuse even without the boolean flags", () => {
    const domain = ledgerDomain({
        roster_rows_present: 6,
        roster_rows_expected: 15,
    });
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1");
    assert.equal(facts, undefined);
});

test("supports_team_total false alone refuses exact resolution", () => {
    const domain = ledgerDomain({ supports_team_total: false });
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1");
    assert.equal(facts, undefined);
});

test("equal counts resolve and every smaller present count refuses", () => {
    for (const present of [15, 14, 10, 6, 1]) {
        const domain = ledgerDomain({
            roster_rows_present: present,
            roster_rows_expected: 15,
        });
        const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, domain, "src-1");
        if (present === 15)
            assert.ok(facts, "full population must resolve");
        else
            assert.equal(facts, undefined, `present=${present} of 15 must refuse — a subset ledger cannot be exact`);
    }
});
