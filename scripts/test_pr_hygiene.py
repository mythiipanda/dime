import os
import subprocess
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).with_name("pr_hygiene.py")


class PromotionHygieneTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.repo = Path(self.directory.name)
        self.env = {
            **os.environ,
            "GIT_AUTHOR_NAME": "Hygiene fixture",
            "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
            "GIT_COMMITTER_NAME": "Hygiene fixture",
            "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
        }
        self.git("init", "-q", "-b", "dev")
        (self.repo / "removed.txt").write_text("old\n")
        (self.repo / "retained.txt").write_text("keep\n")
        self.commit("Initial fixture")
        self.initial = self.git("rev-parse", "HEAD")
        self.git("rm", "-q", "removed.txt")
        self.commit("Dev cleanup")
        self.git("update-ref", "refs/remotes/origin/dev", "HEAD")
        self.git("checkout", "-q", "-b", "main", self.initial)
        self.git("rm", "-q", "removed.txt")
        self.commit("Squash-promoted cleanup")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.git("checkout", "-q", "-b", "landing")
        (self.repo / "landing.txt").write_text("landing\n")
        self.commit("Landing only")

    def git(self, *args):
        return subprocess.check_output(
            ["git", *args], cwd=self.repo, env=self.env, text=True
        ).strip()

    def commit(self, message):
        self.git("add", ".")
        self.git("commit", "-qm", message)

    def check(self, base="", ref=""):
        return subprocess.run(
            ["python3", str(SCRIPT)],
            cwd=self.repo,
            env={**self.env, "GITHUB_BASE_REF": base, "GITHUB_REF_NAME": ref},
            capture_output=True,
            text=True,
        )

    def test_main_promotion_uses_actual_pull_request_base(self):
        result = self.check(base="main", ref="2273/merge")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_main_push_uses_current_branch(self):
        result = self.check(ref="main")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_stale_dev_cleanup_is_still_rejected(self):
        self.git("checkout", "-q", "-b", "stale-cleanup", self.initial)
        self.git("rm", "-q", "removed.txt")
        self.commit("Repeated cleanup")
        result = self.check(base="dev")
        self.assertEqual(result.returncode, 1)
        self.assertIn("removed.txt", result.stdout)
        self.assertIn("already absent on origin/dev", result.stdout)

    def test_new_dev_deletion_is_allowed(self):
        self.git("checkout", "-q", "-b", "new-cleanup", "origin/dev")
        self.git("rm", "-q", "retained.txt")
        self.commit("New deletion")
        result = self.check(base="dev")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
