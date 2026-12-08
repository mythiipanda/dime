import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const corpusPath = fileURLToPath(new URL("../../tests/fixtures/contract_corpus_cap_trade_scenario.json", import.meta.url));
export const corpus = JSON.parse(readFileSync(corpusPath, "utf8"));
export { corpusPath };

const MISSING = Symbol("missing");

export { MISSING };


export function resolvePath(value, path) {
  if (!path) return value;
  let current = [value];
  for (const rawToken of String(path).split(".")) {
    if (!rawToken) continue;
    const expand = rawToken.endsWith("[*]");
    const token = expand ? rawToken.slice(0, -3) : rawToken;
    if (token) {
      const stepped = [];
      for (const item of current) {
        if (item === MISSING || item === null || item === undefined) continue;
        if (typeof item === "object" && !Array.isArray(item) && token in item) stepped.push(item[token]);
        else if (Array.isArray(item) && /^\d+$/.test(token) && Number(token) < item.length) stepped.push(item[Number(token)]);
      }
      current = stepped;
    }
    if (expand || rawToken === "[*]") {
      const following = [];
      for (const item of current) {
        if (Array.isArray(item)) following.push(...item);
        else if (item && typeof item === "object") following.push(...Object.values(item));
      }
      current = following;
    }
  }
  if (!current.length) return MISSING;
  if (current.length === 1) return current[0];
  return current;
}

export function scopedPath(scope, root, path) {
  if (String(path).startsWith("root.")) return resolvePath(root, String(path).slice(5));
  return resolvePath(scope, path);
}

export function whenMatches(cond, scope, root) {
  if (!cond) return true;
  const target = String(cond.path).startsWith("root.") ? resolvePath(root, cond.path.slice(5)) : resolvePath(scope, cond.path);
  if (target === MISSING) return false;
  return target === cond.eq;
}

export function foreachScopes(result, foreach) {
  const scopes = [];
  for (const path of String(foreach).split(",")) {
    const resolved = resolvePath(result, path.trim());
    if (resolved === MISSING) continue;
    if (Array.isArray(resolved)) scopes.push(...resolved.filter(item => item && typeof item === "object" && !Array.isArray(item)));
    else if (resolved && typeof resolved === "object") scopes.push(resolved);
  }
  return scopes;
}

export function checkLinear(result, relation, errors) {
  const scopes = relation.foreach ? foreachScopes(result, relation.foreach).map(scope => [scope, result]) : [[result, result]];
  for (const [scope, root] of scopes) {
    if (!whenMatches(relation.when, scope, root)) continue;
    const target = scopedPath(scope, root, relation.target);
    if (target === MISSING || target === null) {
      errors.push(`${relation.id}: target ${relation.target} missing or null`);
      continue;
    }
    let total = 0;
    let missingTerm = false;
    for (const term of relation.terms) {
      const value = scopedPath(scope, root, term.path);
      if (value === MISSING || value === null) {
        missingTerm = true;
        errors.push(`${relation.id}: term ${term.path} missing or null`);
        break;
      }
      total += term.coeff * value;
    }
    if (missingTerm) continue;
    if (target !== total) errors.push(`${relation.id}: ${relation.target}=${target} but terms sum to ${total}`);
  }
}

export function checkRelation(result, relation, errors) {
  const kind = relation.kind;
  if (kind === "linear") return checkLinear(result, relation, errors);
  if (kind === "legal_iff_no_issues") {
    const legal = resolvePath(result, relation.legal_path);
    const issues = resolvePath(result, relation.issues_path);
    if (legal === MISSING || issues === MISSING) {
      errors.push(`${relation.id}: legal or issues path missing`);
      return;
    }
    if (legal !== (issues.length === 0)) errors.push(`${relation.id}: legal=${legal} but issues=${JSON.stringify(issues)}`);
    return;
  }
  if (kind === "step_chain") {
    const rows = resolvePath(result, relation.rows_path);
    const before = resolvePath(result, relation.payroll_before_path);
    const after = resolvePath(result, relation.payroll_after_path);
    if (!Array.isArray(rows) || !rows.length) {
      errors.push(`${relation.id}: no rows`);
      return;
    }
    if (rows[0].payroll !== before) errors.push(`${relation.id}: first row payroll ${rows[0].payroll} != payroll_before ${before}`);
    for (let index = 1; index < rows.length; index++) {
      const expected = (rows[index - 1].payroll ?? 0) + (rows[index].delta ?? 0);
      if (rows[index].payroll !== expected) errors.push(`${relation.id}: step ${rows[index].step} payroll ${rows[index].payroll} != ${expected}`);
    }
    if (rows[rows.length - 1].payroll !== after) errors.push(`${relation.id}: final row payroll ${rows[rows.length - 1].payroll} != payroll_after ${after}`);
    return;
  }
  if (kind === "constant_eq") {
    const value = resolvePath(result, relation.path);
    if (value !== relation.value) errors.push(`${relation.id}: ${relation.path}=${JSON.stringify(value)} != ${JSON.stringify(relation.value)}`);
    return;
  }
  if (kind === "sorted_desc") {
    const rows = resolvePath(result, relation.path);
    if (!Array.isArray(rows)) {
      errors.push(`${relation.id}: not a list`);
      return;
    }
    const values = rows.map(row => row[relation.key]);
    const sorted = [...values].sort((a, b) => b - a);
    if (JSON.stringify(values) !== JSON.stringify(sorted)) errors.push(`${relation.id}: rows not sorted desc by ${relation.key}`);
    return;
  }
  if (kind === "row_count") {
    const rows = resolvePath(result, relation.path);
    if (!Array.isArray(rows) || rows.length !== relation.count) errors.push(`${relation.id}: row count ${Array.isArray(rows) ? rows.length : "n/a"} != ${relation.count}`);
    return;
  }
  if (kind === "conditional_null" || kind === "conditional_non_null") {
    const scopes = relation.foreach ? foreachScopes(result, relation.foreach).map(scope => [scope, result]) : [[result, result]];
    for (const [scope, root] of scopes) {
      if (!whenMatches(relation.when, scope, root)) continue;
      if (kind === "conditional_null") {
        for (const path of relation.null_paths) {
          const value = scopedPath(scope, root, path);
          if (value !== null && value !== MISSING && value !== undefined) errors.push(`${relation.id}: ${path}=${JSON.stringify(value)} must be null under partial payroll`);
        }
        for (const path of relation.bound_paths ?? []) {
          const value = scopedPath(scope, root, path);
          if (value === null || value === MISSING || value === undefined) errors.push(`${relation.id}: ${path} missing upper bound under partial payroll`);
        }
      } else {
        for (const path of relation.paths) {
          const value = scopedPath(scope, root, path);
          if (value === null || value === MISSING || value === undefined) errors.push(`${relation.id}: ${path} must be non-null when payroll complete`);
        }
      }
    }
    return;
  }
  if (kind === "years_remaining_schedule") {
    for (const scope of foreachScopes(result, relation.foreach)) {
      const available = scope[relation.available_path];
      const tied = (relation.tied_paths ?? []).map(path => scope[path]);
      const years = scope[relation.years_path];
      if (available) {
        if (!Number.isInteger(years) || years < 1) {
          errors.push(`${relation.id}: available schedule but years_remaining=${years}`);
          continue;
        }
        const source = scope[relation.positive_source] ?? {};
        const positive = Object.values(source).filter(value => typeof value === "number" && value > 0).length;
        if (years !== positive) errors.push(`${relation.id}: years_remaining=${years} != positive salary seasons ${positive}`);
        if (tied.some(value => value === null || value === undefined)) errors.push(`${relation.id}: available schedule but a tied path is null`);
      } else if (years !== null && years !== undefined || tied.some(value => value !== null && value !== undefined)) {
        errors.push(`${relation.id}: unavailable schedule must null years_remaining and tied paths`);
      }
    }
    return;
  }
  if (kind === "mirror_player_rows") {
    for (const [playersPath, rowsPath] of relation.pairs) {
      const players = resolvePath(result, playersPath);
      const rows = resolvePath(result, rowsPath);
      if (players === MISSING || rows === MISSING) {
        errors.push(`${relation.id}: ${playersPath} or ${rowsPath} missing`);
        continue;
      }
      const names = players.map(String).sort();
      const rowNames = rows.filter(row => row && typeof row === "object").map(row => String(row.player)).sort();
      if (JSON.stringify(names) !== JSON.stringify(rowNames)) errors.push(`${relation.id}: ${playersPath}=${names} but ${rowsPath} players=${rowNames}`);
    }
    return;
  }
  if (kind === "hard_cap_violations_subset") {
    for (const scope of foreachScopes(result, relation.foreach)) {
      const violations = scope.hard_cap_violations ?? [];
      const hardCap = String(scope.hard_cap ?? "");
      for (const violation of violations) {
        if (violation !== "first apron" && violation !== "second apron") errors.push(`${relation.id}: unknown violation ${violation}`);
        if (!hardCap.includes(violation)) errors.push(`${relation.id}: violation ${violation} absent from hard_cap ${hardCap}`);
      }
    }
    return;
  }
  if (kind === "checks_have_rules") {
    const checks = resolvePath(result, relation.path);
    if (!Array.isArray(checks) || !checks.length) {
      errors.push(`${relation.id}: checks missing or empty`);
      return;
    }
    for (const check of checks) {
      if (!check || typeof check !== "object" || !String(check.rule ?? "").trim()) errors.push(`${relation.id}: check without a rule name`);
    }
    return;
  }
  if (kind === "bounded") {
    for (const scope of foreachScopes(result, relation.foreach)) {
      const value = scope[relation.path];
      const ceiling = scope[relation.max_path];
      if (value === null || value === undefined || ceiling === null || ceiling === undefined) continue;
      if (value > ceiling) errors.push(`${relation.id}: ${relation.path}=${value} > ${relation.max_path}=${ceiling}`);
    }
    return;
  }
  if (kind === "flow_conservation") {
    const rows = resolvePath(result, relation.rows_path);
    if (!Array.isArray(rows)) {
      errors.push(`${relation.id}: rows missing`);
      return;
    }
    const outgoing = rows.flatMap(row => row[relation.out_key] ?? []).map(String).sort();
    const incoming = rows.flatMap(row => row[relation.in_key] ?? []).map(String).sort();
    if (JSON.stringify(outgoing) !== JSON.stringify(incoming)) errors.push(`${relation.id}: players out ${outgoing} != players in ${incoming}`);
    return;
  }
  if (kind === "paired_payroll_arithmetic") {
    const rows = resolvePath(result, relation.rows_path);
    if (!Array.isArray(rows)) {
      errors.push(`${relation.id}: rows missing`);
      return;
    }
    const bySide = new Map(rows.filter(row => row && typeof row === "object").map(row => [row.side, row]));
    const sides = [...bySide.keys()].sort();
    if (sides.length !== 2) {
      errors.push(`${relation.id}: need exactly two side-tagged rows, got ${sides}`);
      return;
    }
    for (const [own, partner] of [[bySide.get(sides[0]), bySide.get(sides[1])], [bySide.get(sides[1]), bySide.get(sides[0])]]) {
      const expected = (own.payroll ?? 0) - (own.outgoing ?? 0) + (partner.outgoing ?? 0);
      if (own.payroll_after !== expected) errors.push(`${relation.id}: ${own.team} payroll_after ${own.payroll_after} != ${expected}`);
    }
    return;
  }
  if (kind === "side_mirror_player_rows") {
    const rows = resolvePath(result, relation.rows_path);
    if (!Array.isArray(rows)) {
      errors.push(`${relation.id}: rows missing`);
      return;
    }
    const bySide = new Map(rows.filter(row => row && typeof row === "object").map(row => [row.side, row]));
    const sides = [...bySide.keys()].sort();
    if (sides.length !== 2) {
      errors.push(`${relation.id}: need exactly two side-tagged rows, got ${sides}`);
      return;
    }
    for (const [own, partner] of [[bySide.get(sides[0]), bySide.get(sides[1])], [bySide.get(sides[1]), bySide.get(sides[0])]]) {
      const ownNames = (own.players ?? []).map(String).sort();
      const partnerIncoming = (partner.incoming_player_rows ?? []).filter(row => row && typeof row === "object").map(row => String(row.player)).sort();
      if (JSON.stringify(ownNames) !== JSON.stringify(partnerIncoming)) errors.push(`${relation.id}: ${own.team} players ${ownNames} != partner incoming rows ${partnerIncoming}`);
      const ownOutgoing = (own.outgoing_player_rows ?? []).filter(row => row && typeof row === "object").map(row => String(row.player)).sort();
      if (JSON.stringify(ownNames) !== JSON.stringify(ownOutgoing)) errors.push(`${relation.id}: ${own.team} players ${ownNames} != own outgoing rows ${ownOutgoing}`);
    }
    return;
  }
  if (kind === "side_tags") {
    const rows = resolvePath(result, relation.rows_path);
    if (!Array.isArray(rows)) {
      errors.push(`${relation.id}: rows missing`);
      return;
    }
    const tags = rows.filter(row => row && typeof row === "object").map(row => row.side).sort();
    if (JSON.stringify(tags) !== JSON.stringify(["team_a", "team_b"])) errors.push(`${relation.id}: side tags ${tags} != team_a/team_b`);
    return;
  }
  if (kind === "non_negative_int") {
    for (const path of relation.paths) {
      const value = resolvePath(result, path);
      if (!Number.isInteger(value) || value < 0) errors.push(`${relation.id}: ${path}=${value} not a non-negative int`);
    }
    return;
  }
  errors.push(`unknown relation kind ${kind}`);
}

export function checkBridgeContract(result, surface) {
  const spec = corpus.bridge[surface];
  const errors = [];
  if (!result || typeof result !== "object") return [`bridge/${surface}: result is not an object`];
  if (result.ok !== true) return [`bridge/${surface}: result not ok`];
  for (const key of spec.top_level_required) {
    if (!(key in result)) errors.push(`bridge/${surface}: missing top-level key ${key}`);
  }
  const rows = result.rows;
  if (spec.rows_shape === "list" && !Array.isArray(rows)) errors.push(`bridge/${surface}: rows must be a list`);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== "object") {
      errors.push(`bridge/${surface}: non-dict row`);
      continue;
    }
    for (const key of spec.row_required_keys ?? []) {
      if (!(key in row)) errors.push(`bridge/${surface}: row missing key ${key}`);
    }
  }
  for (const relation of spec.relations ?? []) checkRelation(result, relation, errors);
  return errors;
}

export function checkSurfaceContract(result, surface) {
  const spec = corpus.surfaces[surface];
  const errors = [];
  if (!result || typeof result !== "object") return [`${surface}: result is not an object`];
  if (result.ok !== true) return [`${surface}: result not ok`];
  for (const key of spec.required_on_success) {
    if (!(key in result)) errors.push(`${surface}: missing required key ${key}`);
  }
  const rows = result.rows;
  const shape = spec.rows_shape;
  if (shape === "object" && (typeof rows !== "object" || Array.isArray(rows) || !rows)) errors.push(`${surface}: rows must be an object`);
  if (shape === "list" && !Array.isArray(rows)) errors.push(`${surface}: rows must be a list`);
  if (shape === "team_payload" && (!rows || typeof rows !== "object" || !Array.isArray(rows.players))) errors.push(`${surface}: rows must be a team payload with players`);
  if (rows && typeof rows === "object" && !Array.isArray(rows)) {
    for (const key of spec.rows_required_keys ?? []) {
      if (!(key in rows)) errors.push(`${surface}: rows missing key ${key}`);
    }
  }
  if (shape === "object" && rows) {
    for (const side of ["team_a", "team_b"]) {
      const sideRows = rows[side] ?? {};
      for (const key of spec.side_required_keys ?? []) {
        if (!(key in sideRows)) errors.push(`${surface}: rows.${side} missing key ${key}`);
      }
    }
  }
  if (shape === "list" && Array.isArray(rows)) {
    for (const row of rows) {
      for (const key of spec.row_required_keys ?? []) {
        if (!(key in row)) errors.push(`${surface}: row ${row.team ?? "?"} missing key ${key}`);
      }
    }
  }
  if (shape === "team_payload" && rows && Array.isArray(rows.players)) {
    for (const player of rows.players) {
      for (const key of spec.player_required_keys ?? []) {
        if (!(key in player)) errors.push(`${surface}: player row missing key ${key}`);
      }
      for (const key of spec.player_nullable_keys ?? []) {
        if (!(key in player)) errors.push(`${surface}: player row missing nullable key ${key} — nullability must be explicit`);
      }
    }
  }
  for (const path of spec.non_null_on_success ?? []) {
    const value = resolvePath(result, path);
    const values = Array.isArray(value) ? value : [value];
    if (value === MISSING || values.some(item => item === null || item === undefined)) errors.push(`${surface}: ${path} must be non-null on success`);
  }
  const moneySpec = corpus.money;
  for (const path of spec.money_paths ?? []) {
    const value = resolvePath(result, path);
    if (value === MISSING) continue;
    const values = Array.isArray(value) ? value : [value];
    for (const item of values) {
      if (item === null || item === undefined) continue;
      if (!Number.isInteger(item)) {
        errors.push(`${surface}: ${path}=${item} is not a JSON integer of ${moneySpec.unit}`);
        continue;
      }
      if (item < moneySpec.min || item > moneySpec.max) errors.push(`${surface}: ${path}=${item} outside declared magnitude`);
    }
  }
  const channel = spec.units_channel;
  const declared = result[channel] ?? {};
  for (const [column, unit] of Object.entries(spec.units ?? {})) {
    if (channel === "units") {
      if (declared[column] !== unit) errors.push(`${surface}: units[${column}]=${declared[column]} != ${unit}`);
    } else {
      const entry = declared[column];
      if (!entry || typeof entry !== "object" || entry.unit !== unit) errors.push(`${surface}: declared_column_semantics[${column}] missing unit ${unit}`);
    }
  }
  for (const relation of spec.relations ?? []) checkRelation(result, relation, errors);
  return errors;
}

