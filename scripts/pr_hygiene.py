import subprocess
import sys


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def main():
    try:
        base = git("merge-base", "origin/dev", "HEAD")
    except subprocess.CalledProcessError:
        print("pr hygiene skipped: origin/dev is unavailable in this checkout")
        return 0
    diff = subprocess.check_output(["git", "diff", "--name-status", base, "HEAD"], text=True)
    failures = []
    for line in diff.splitlines():
        parts = line.split("\t")
        if len(parts) < 2 or parts[0] != "D":
            continue
        path = parts[-1]
        exists = subprocess.run(["git", "cat-file", "-e", f"origin/dev:{path}"]).returncode == 0
        if not exists:
            failures.append(f"{path}: this PR deletes a path already absent on origin/dev; close or rebase the stale cleanup instead of repeating merged work")
    if failures:
        print("pr hygiene failed:")
        for failure in failures:
            print(" -", failure)
        return 1
    print("pr hygiene passed: no repeated deletions of paths already absent on dev")
    return 0


if __name__ == "__main__":
    sys.exit(main())
