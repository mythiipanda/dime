import random
import sys
import os

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from shared.contracts import RecordMatcher, match_record


def _random_records(rand, n):
    firsts = ['Jayson', 'Jaylen', 'LeBron', 'Stephen', 'Kevin', 'Giannis', 'Luka', 'Joel', 'Nikola', 'Devin']
    lasts = ['Tatum', 'Brown', 'James', 'Curry', 'Durant', 'Antetokounmpo', 'Doncic', 'Embiid', 'Jokic', 'Booker']
    teams = ['BOS', 'LAL', 'GSW', 'PHX', 'MIL', 'DEN', 'WSH', 'BRK', '']
    rows = []
    for _ in range(n):
        name = rand.choice(firsts) + ' ' + rand.choice(lasts)
        if rand.random() < 0.2:
            name += ' Jr.'
        row = {
            'PLAYER_NAME': name,
            'TEAM': rand.choice(teams),
            'PLAYER_ID': rand.choice([None, rand.randint(1, 5000), rand.randint(1, 5000)]),
        }
        if rand.random() < 0.5:
            row['salary'] = rand.choice([None, rand.randint(1_000_000, 50_000_000)])
        rows.append(row)
    return rows


def _random_queries(rand):
    firsts = ['Jayson', 'Jaylen', 'LeBron', 'Stephen', 'Kevin']
    lasts = ['Tatum', 'Brown', 'James', 'Curry', 'Durant']
    queries = []
    for _ in range(12):
        queries.append({
            'name': rand.choice(firsts) + ' ' + rand.choice(lasts),
            'player_id': rand.choice([None, rand.randint(1, 5000)]),
            'team': rand.choice(['BOS', 'LAL', 'GSW', '']),
            'salary': rand.choice([None, rand.randint(1_000_000, 50_000_000)]),
        })
    return queries


def test_record_matcher_matches_linear_scan_across_random_seeds():
    for seed in range(40):
        rand = random.Random(seed)
        records = _random_records(rand, rand.randint(0, 30))
        matcher = RecordMatcher(records)
        for q in _random_queries(rand):
            expected = match_record(records, q['name'], q['player_id'], q['team'], q['salary'])
            actual = matcher.match(q['name'], q['player_id'], q['team'], q['salary'])
            assert actual is expected, (seed, q, expected, actual)


def test_record_matcher_handles_empty_and_duplicate_ids():
    rows = [
        {'PLAYER_NAME': 'A Twin', 'TEAM': 'BOS', 'PLAYER_ID': 7},
        {'PLAYER_NAME': 'B Twin', 'TEAM': 'LAL', 'PLAYER_ID': 7},
    ]
    matcher = RecordMatcher(rows)
    assert matcher.match('A Twin', 7, 'BOS') is rows[0]
    assert matcher.match('B Twin', 7, 'LAL') is rows[1]
    assert matcher.match('Nobody Here', None, '') is None
    assert matcher.match('A Twin', None, '') is rows[0]
