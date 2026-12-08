import json

import duckdb
import pytest

from contract_corpus_checker import (
    CORPUS_PATH,
    canonical_corpus_bytes,
    check_bridge_contract,
    check_invalid_input,
    check_surface_contract,
    load_corpus,
    resolve_path,
)
from shared import store
from shared.tools import league


@pytest.fixture
def corpus_warehouse(tmp_path, monkeypatch):
    path = tmp_path / 'corpus.duckdb'
    monkeypatch.setattr(store, 'DB_PATH', path)
    monkeypatch.setattr(store, 'LOCK_PATH', tmp_path / '.write.lock')
    monkeypatch.setattr(league, 'last_completed_season', lambda: '2025-26')
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    from cap_line_fixtures import seed_cap_history

    con = duckdb.connect(str(path))
    con.execute('CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, SALARY BIGINT, BREF_SLUG VARCHAR, GUARANTEED BIGINT, SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT, OPTION_2026_27 VARCHAR, OPTION_2027_28 VARCHAR, _season VARCHAR)')
    con.execute("INSERT INTO silver_salaries VALUES ('Jayson Tatum', 'BOS', 1628369, 10000000, 'tatum01', 9000000, 10000000, 11000000, NULL, 'player', '2026-27'), ('Jalen Brunson', 'NYK', 1628973, 20000000, 'bruns01', 20000000, 20000000, NULL, NULL, NULL, '2026-27')")
    con.execute('CREATE TABLE silver_leaders_pts (PLAYER VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, GP INTEGER, PTS INTEGER, REB INTEGER, AST INTEGER, STL INTEGER, BLK INTEGER, TOV INTEGER, FG3M INTEGER, FG3_PCT DOUBLE, _season VARCHAR)')
    con.execute("INSERT INTO silver_leaders_pts VALUES ('Jayson Tatum', 'BOS', 1628369, 40, 800, 100, 100, 20, 10, 20, 10, .4, '2025-26'), ('Jalen Brunson', 'NYK', 1628973, 40, 1200, 100, 100, 20, 10, 20, 10, .4, '2025-26')")
    seed_cap_history(con)
    con.close()
    yield path
    store.warehouse_pool_clear()
    store.warehouse_tables_cache_clear()


def test_corpus_file_is_canonical_serialization():
    corpus = load_corpus()
    assert CORPUS_PATH.read_bytes() == canonical_corpus_bytes(corpus)


def test_corpus_surfaces_cover_cap_trade_scenario_tools():
    corpus = load_corpus()
    assert sorted(corpus['surfaces']) == [
        'get_cap_ledger', 'get_cap_scenario', 'get_cap_table', 'get_trade_check', 'get_trade_legality']
    assert corpus['money']['unit'] == 'usd_dollars'
    for surface, spec in corpus['surfaces'].items():
        assert spec['rows_shape'] in ('object', 'list', 'team_payload'), surface
        assert spec['required_on_success'], surface
        assert spec['relations'], surface
        assert spec['money_paths'], surface
        relation_ids = [relation['id'] for relation in spec['relations']]
        assert len(relation_ids) == len(set(relation_ids)), surface


def test_corpus_invalid_inputs_reference_declared_surfaces():
    corpus = load_corpus()
    for example in corpus['invalid_inputs']:
        assert example['surface'] in corpus['surfaces'], example['name']
        assert example['error_contains'].strip(), example['name']
        json.dumps(example['args'])


def test_corpus_every_cross_language_difference_is_approved():
    corpus = load_corpus()
    differences = corpus['approved_differences']
    assert len(differences) >= 3
    for entry in differences:
        assert entry['difference'].strip()
        assert entry['justification'].strip()
        assert len(entry['justification']) > 40, entry['surface']


def test_corpus_verdict_examples_well_formed():
    corpus = load_corpus()
    assert len(corpus['verdict_examples']) >= 3
    for example in corpus['verdict_examples']:
        assert example['tool'] in ('get_trade_check', 'get_trade_legality'), example['name']
        assert example['result']['ok'] is True, example['name']
        assert example['result']['tool'] == example['tool'], example['name']
        assert example['expect']['evaluation_tool'] == example['tool'], example['name']
        for team_abbr, expected in example['expect']['teams'].items():
            assert expected['team'] == team_abbr, example['name']
            for key in expected:
                assert '_' not in key, f'{example["name"]}: snake_case key {key} leaked into verdict expectations'
    for example in corpus['verdict_error_examples']:
        assert example['error_contains'].strip(), example['name']


def test_corpus_verdict_example_inputs_conform_to_surface_contracts():
    corpus = load_corpus()
    for example in corpus['verdict_examples']:
        if example.get('shape') == 'bridge':
            errors = check_bridge_contract(example['result'], example['tool'], corpus)
            assert not errors, f"{example['name']}: bridge-shape example violates the bridge contract: {errors}"
        else:
            errors = check_surface_contract(example['result'], example['tool'], corpus)
            assert not errors, f"{example['name']}: verdict example input violates its own surface contract: {errors}"


def test_mcp_roundtrip_probe_paths_resolve_in_verdict_examples():
    corpus = load_corpus()
    probes = corpus['mcp_roundtrip']['probe_paths']
    for example in corpus['verdict_examples']:
        for path in probes.get(example['tool'], []):
            value = resolve_path(example['result'], path)
            assert value is not None or path.endswith('tpe_creation'), f"{example['name']}: probe {path} unresolvable"


def _live_results():
    legs = json.dumps([
        {"from": "BOS", "to": "NYK", "players": ["Jayson Tatum"], "picks": []},
        {"from": "NYK", "to": "BOS", "players": ["Jalen Brunson"], "picks": []},
    ])
    return {
        'get_cap_ledger': league.get_cap_ledger.invoke({'team': 'BOS'}),
        'get_cap_table': league.get_cap_table.invoke({}),
        'get_trade_check': league.get_trade_check.invoke({
            'team_a': 'BOS', 'players_a': 'Jayson Tatum',
            'team_b': 'NYK', 'players_b': 'Jalen Brunson', 'season': '2026-27'}),
        'get_trade_legality': league.get_trade_legality.invoke({'legs': legs, 'season': '2026-27'}),
        'get_cap_scenario': league.get_cap_scenario.invoke({
            'team': 'BOS', 'signings': 'Gamma Example=5M', 'season': '2026-27'}),
    }


@pytest.mark.parametrize('surface', ['get_cap_ledger', 'get_cap_table', 'get_trade_check', 'get_trade_legality', 'get_cap_scenario'])
def test_live_surface_conforms_to_corpus_contract(corpus_warehouse, surface):
    corpus = load_corpus()
    result = _live_results()[surface]
    errors = check_surface_contract(result, surface, corpus)
    assert not errors, f"{surface} contract drift:\n" + "\n".join(errors)


def test_live_results_key_style_is_snake_case(corpus_warehouse):
    import re
    camel = re.compile(r'[a-z][A-Z]')

    def walk(value, path, out):
        if isinstance(value, dict):
            for key, item in value.items():
                if camel.search(str(key)):
                    out.append(f"{path}.{key}")
                walk(item, f"{path}.{key}", out)
        elif isinstance(value, list):
            for index, item in enumerate(value[:40]):
                walk(item, f"{path}[{index}]", out)

    for surface, result in _live_results().items():
        offenders = []
        walk(result, surface, offenders)
        assert not offenders, f"cross-language key style drift: {offenders[:8]}"


@pytest.mark.parametrize('index', range(11))
def test_live_invalid_inputs_fail_closed_per_corpus(corpus_warehouse, index):
    corpus = load_corpus()
    examples = corpus['invalid_inputs']
    if index >= len(examples):
        pytest.skip('fewer corpus examples than parametrized slots')
    example = examples[index]
    tool = getattr(league, example['surface'])
    result = tool.invoke(dict(example['args']))
    errors = check_invalid_input(result, example)
    assert not errors, "\n".join(errors)


def test_invalid_input_corpus_count_matches_parametrization():
    corpus = load_corpus()
    assert len(corpus['invalid_inputs']) == 11


def test_contract_checker_is_mutation_sensitive(corpus_warehouse):
    corpus = load_corpus()
    result = _live_results()['get_trade_check']
    baseline = check_surface_contract(result, 'get_trade_check', corpus)
    assert not baseline, f"baseline must be clean first: {baseline}"
    mutated = json.loads(json.dumps(result))
    mutated['rows']['team_a']['payroll_after'] += 1
    errors = check_surface_contract(mutated, 'get_trade_check', corpus)
    assert any('payroll_after_arithmetic' in error for error in errors), errors
    mutated = json.loads(json.dumps(result))
    mutated['rows']['legal'] = not mutated['rows']['legal']
    errors = check_surface_contract(mutated, 'get_trade_check', corpus)
    assert any('legal_iff_no_issues' in error for error in errors), errors
    mutated = json.loads(json.dumps(result))
    mutated['rows']['team_a']['payroll'] = 10000000.5
    errors = check_surface_contract(mutated, 'get_trade_check', corpus)
    assert any('JSON integer' in error for error in errors), errors
    mutated = json.loads(json.dumps(result))
    del mutated['rows']['team_a']['match_rule']
    errors = check_surface_contract(mutated, 'get_trade_check', corpus)
    assert any('match_rule' in error for error in errors), errors
    scenario = _live_results()['get_cap_scenario']
    mutated = json.loads(json.dumps(scenario))
    mutated['rows'][-1]['payroll'] += 5
    errors = check_surface_contract(mutated, 'get_cap_scenario', corpus)
    assert any('step_chain' in error for error in errors), errors
    legality = _live_results()['get_trade_legality']
    mutated = json.loads(json.dumps(legality))
    mutated['rows'][0]['players_in'] = ['Wrong Name']
    errors = check_surface_contract(mutated, 'get_trade_legality', corpus)
    assert any('flow_conservation' in error for error in errors), errors
    table = _live_results()['get_cap_table']
    mutated = json.loads(json.dumps(table))
    mutated['rows'] = list(reversed(mutated['rows']))
    errors = check_surface_contract(mutated, 'get_cap_table', corpus)
    assert any('payroll_ranked_desc' in error for error in errors), errors


def _catalogue_results():
    from analyst.tools import cba
    tools = cba.register()
    legs = json.dumps([
        {"from": "BOS", "to": "NYK", "players": ["Jayson Tatum"], "picks": []},
        {"from": "NYK", "to": "BOS", "players": ["Jalen Brunson"], "picks": []},
    ])
    return {
        'get_cap_ledger': tools['get_cap_ledger'].invoke({'team': 'BOS'}),
        'get_cap_table': tools['get_cap_table'].invoke({}),
        'get_trade_check': tools['get_trade_check'].invoke({
            'team_a': 'BOS', 'players_a': 'Jayson Tatum',
            'team_b': 'NYK', 'players_b': 'Jalen Brunson', 'season': '2026-27'}),
        'get_trade_legality': tools['get_trade_legality'].invoke({'legs': legs, 'season': '2026-27'}),
        'get_cap_scenario': tools['get_cap_scenario'].invoke({
            'team': 'BOS', 'signings': 'Gamma Example=5M', 'season': '2026-27'}),
    }


@pytest.mark.parametrize('surface', ['get_cap_ledger', 'get_cap_table', 'get_trade_check', 'get_trade_legality', 'get_cap_scenario'])
def test_catalogue_bridge_shape_conforms_to_corpus(corpus_warehouse, surface):
    corpus = load_corpus()
    result = _catalogue_results()[surface]
    errors = check_bridge_contract(result, surface, corpus)
    assert not errors, f"bridge/{surface} contract drift:\n" + "\n".join(errors)


def test_bridge_contract_checker_is_mutation_sensitive(corpus_warehouse):
    corpus = load_corpus()
    result = _catalogue_results()['get_trade_check']
    baseline = check_bridge_contract(result, 'get_trade_check', corpus)
    assert not baseline, f"baseline must be clean first: {baseline}"
    assert isinstance(result['rows'], list), 'bridge rows must be the flattened list'
    assert {row['side'] for row in result['rows']} == {'team_a', 'team_b'}
    mutated = json.loads(json.dumps(result))
    mutated['rows'][0]['payroll_after'] += 1
    errors = check_bridge_contract(mutated, 'get_trade_check', corpus)
    assert any('bridge_payroll_after_arithmetic' in error for error in errors), errors
    mutated = json.loads(json.dumps(result))
    mutated['rows'][0]['side'] = 'team_c'
    errors = check_bridge_contract(mutated, 'get_trade_check', corpus)
    assert errors, errors
    mutated = json.loads(json.dumps(result))
    del mutated['columns']
    errors = check_bridge_contract(mutated, 'get_trade_check', corpus)
    assert any('columns' in error for error in errors), errors
    scenario = _catalogue_results()['get_cap_scenario']
    mutated = json.loads(json.dumps(scenario))
    mutated['rows'][1]['delta'] += 1
    errors = check_bridge_contract(mutated, 'get_cap_scenario', corpus)
    assert any('bridge_step_chain' in error for error in errors), errors
