import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

CAP = "silver_cap_players"
SAL = "silver_salaries"
BOX = "silver_boxscores"


def reconcile(db_path: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if CAP not in present or SAL not in present:
            return {"reassigned": 0, "dead_money": 0, "boxscore": 0,
                    "roster_fallback": 0}
        cap_cols = {r[0] for r in con.execute(f'DESCRIBE "{CAP}"').fetchall()}
        sal_cols = {r[0] for r in con.execute(f'DESCRIBE "{SAL}"').fetchall()}
        need_cap = {"player", "team", "PLAYER_KEY"}
        need_sal = {"PLAYER_KEY", "PLAYER_ID", "TEAM", "ROW_KIND"}
        if not need_cap <= cap_cols or not need_sal <= sal_cols:
            return {"reassigned": 0, "dead_money": 0, "boxscore": 0,
                    "roster_fallback": 0}

        latest_team: dict[int, str] = {}
        if BOX in present:
            box_cols = {r[0] for r in con.execute(f'DESCRIBE "{BOX}"').fetchall()}
            if {"PLAYER_ID", "teamTricode", "GAME_ID", "_season"} <= box_cols:
                seasons = [r[0] for r in con.execute(
                    f'SELECT DISTINCT "_season" FROM "{BOX}"').fetchall()]
                current = sorted(seasons)[-1] if seasons else None
                if current:
                    rows = con.execute(
                        f'SELECT PLAYER_ID, teamTricode, GAME_ID FROM "{BOX}" '
                        f'WHERE "_season" = ?', [current]).fetchall()
                    best: dict[int, tuple[str, str]] = {}
                    for pid, tri, gid in rows:
                        if pid is None or tri is None:
                            continue
                        cur = best.get(int(pid))
                        if cur is None or str(gid) > cur[1]:
                            best[int(pid)] = (tri, str(gid))
                    latest_team = {pid: tri for pid, (tri, _) in best.items()}

        sal_amount_col = "SALARY_2026_27" if "SALARY_2026_27" in sal_cols else "SALARY"
        sal_rows = con.execute(
            f'SELECT PLAYER_KEY, PLAYER_ID, TEAM, ROW_KIND, "'
            f'{sal_amount_col}" FROM "{SAL}"').fetchall()
        by_key: dict[str, list[tuple[int, str, str, object]]] = {}
        for key, pid, team, kind, amount in sal_rows:
            by_key.setdefault(key, []).append((pid, team, kind, amount))

        cap_amount_col = "salary" if "salary" in cap_cols else None
        sel = "player, team, PLAYER_KEY" + (", salary" if cap_amount_col else "")
        cap_rows = con.execute(
            f'SELECT {sel} FROM "{CAP}"').fetchall()
        updates = []
        n_dead = n_box = n_roster = 0
        for row in cap_rows:
            player, team, key = row[0], row[1], row[2]
            cap_amount = row[3] if cap_amount_col else None
            entries = by_key.get(key)
            if not entries:
                continue
            matched = entries
            if cap_amount is not None and len(entries) > 1:
                exact = [e for e in entries
                         if e[3] is not None and abs((e[3] or 0) - cap_amount) < 1]
                if exact:
                    matched = exact
            dead = [(pid, t) for pid, t, kind, _ in matched if kind == "dead_money"]
            if dead:
                target = dead[0][1]
                if target != team:
                    updates.append((target, player, team, cap_amount))
                    n_dead += 1
                continue
            if len(matched) != len(entries) and not any(
                    kind == "roster" for _, _, kind, _ in matched):
                continue
            pid = next((int(p) for p, _, _, _ in matched if p is not None), None)
            target = None
            via_box = False
            if pid is not None and pid in latest_team:
                target = latest_team[pid]
                via_box = True
            else:
                roster = sorted({t for _, t, kind, _ in matched if kind == "roster"})
                if len(roster) == 1:
                    target = roster[0]
            if target is not None and target != team:
                updates.append((target, player, team, cap_amount))
                if via_box:
                    n_box += 1
                else:
                    n_roster += 1
        if not dry_run:
            for target, player, old_team, amount in updates:
                if amount is not None:
                    con.execute(
                        f'UPDATE "{CAP}" SET team = ? WHERE player = ? AND team = ? '
                        f'AND "salary" = ?',
                        [target, player, old_team, amount])
                else:
                    con.execute(
                        f'UPDATE "{CAP}" SET team = ? WHERE player = ? AND team = ?',
                        [target, player, old_team])
        return {"reassigned": len(updates), "dead_money": n_dead,
                "boxscore": n_box, "roster_fallback": n_roster}
    finally:
        con.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    out = reconcile(args.db, dry_run=args.dry_run)
    print(f"reconcile_cap_player_teams: {out['reassigned']} rows reassigned "
          f"(dead-money {out['dead_money']}, boxscore {out['boxscore']}, "
          f"roster-fallback {out['roster_fallback']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
