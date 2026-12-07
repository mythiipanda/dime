import os
import subprocess
import sys


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def main():
    branch = os.environ.get("GITHUB_BASE_REF") or os.environ.get("GITHUB_REF_NAME") or "dev"
    base_ref = f"origin/{branch}"
    try:
        base = git("merge-base", base_ref, "HEAD")
    except subprocess.CalledProcessError:
        print(f"pr hygiene skipped: {base_ref} is unavailable in this checkout")
        return 0
    diff = subprocess.check_output(["git", "diff", "--name-status", base, "HEAD"], text=True)
    failures = []
    for line in diff.splitlines():
        parts = line.split("\t")
        if len(parts) < 2 or parts[0] != "D":
            continue
        path = parts[-1]
        exists = subprocess.run(["git", "cat-file", "-e", f"{base_ref}:{path}"]).returncode == 0
        if not exists:
            failures.append(f"{path}: this PR deletes a path already absent on {base_ref}; close or rebase the stale cleanup instead of repeating merged work")
    if failures:
        print("pr hygiene failed:")
        for failure in failures:
            print(" -", failure)
        return 1
    print(f"pr hygiene passed: no repeated deletions of paths already absent on {base_ref}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
