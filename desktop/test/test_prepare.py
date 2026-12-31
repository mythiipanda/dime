import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from desktop import prepare


class RuntimeFiles(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.cache = Path(work.name) / 'Build "Dime" – 50% #1'
        self.cache.mkdir()
        self.out = self.cache / "Resources"
        # Supply build outputs locally without running npm or a networked install.
        for name, fn in [("run", None), ("trace_web", None), ("node_modules", self.stage)]:
            mock = patch.object(prepare, name, side_effect=fn)
            mock.start()
            self.addCleanup(mock.stop)

    @staticmethod
    def stage(source, cache):
        shutil.copytree(source / "built", cache, dirs_exist_ok=True)

    @staticmethod
    def files(root, *names):
        for name in names:
            file = root / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(name)

    def test_web_relocates_quoted_paths_and_keeps_public_assets(self):
        source = self.cache / "frontend"
        self.files(source, "app/page.tsx", "components/example.ts", "lib/example.ts", "public/example.js.map",
                   "postcss.config.mjs", "next.config.ts", "tsconfig.json", "built/package.json")
        build = source / "built/.next"
        self.files(build, "BUILD_ID", "server/page.js", "server/page.js.map", "static/main.js.map")
        root = str(self.cache / "web")
        (build / "required-server-files.json").write_text(json.dumps(
            {"appDir": root, "config": {"repoRoot": root}, "file": root + "/public/example.js.map"},
            ensure_ascii=False,
        ))
        with patch.object(prepare, "WEB", source):
            prepare.prepare_web(self.cache, self.out)
        output = self.out / ".next"
        self.assertEqual(json.loads((output / "required-server-files.json").read_text()),
                         {"appDir": ".", "config": {"repoRoot": "."}, "file": "./public/example.js.map"})
        self.assertFalse((output / "server/page.js.map").exists())
        for name in [".next/server/page.js", ".next/static/main.js.map", "public/example.js.map"]:
            self.assertTrue((self.out / name).is_file(), name)

    def test_analyst_keeps_manifest_inputs_executable_files_and_notices(self):
        api = self.cache / "backend"
        self.files(api, "shared/example.py", "scripts/build_warehouse_inventory.py")
        self.files(api / "analyst", "tsconfig.json", "gen-manifest.mjs", "tools/example.py", "skills/SKILL.md",
                   "http-assets/docs.html", "package.json", "package-lock.json", "routing-catalog.json",
                   "artifact-catalog.json", "built/dist/host.js", "built/dist/host.d.ts")
        runtime = {"index.js", "shim.mjs", "loader.cjs", "code.ts", "LICENSE", "NOTICE", "data.map", "package.json"}
        self.files(api / "analyst/built/node_modules/demo", *runtime, "index.d.ts", "index.d.ts.map", "index.js.map",
                   "shim.d.mts", "shim.d.mts.map", "shim.mjs.map", "loader.d.cts", "loader.d.cts.map", "loader.cjs.map")
        with patch.object(prepare, "API", api):
            prepare.prepare_analyst(self.cache, self.out)
        package = self.out / "analyst/node_modules/demo"
        self.assertEqual({p.name for p in package.iterdir()}, runtime)
        self.assertTrue((self.out / "analyst/dist/host.d.ts").is_file())

    def test_notices_include_vendored_code_without_crossing_package_boundaries(self):
        root = self.cache / "next"
        self.files(root, "license.md", "dist/compiled/zod/LICENSE", "vendor/LICENCE.txt",
                   "vendor/CopyrightNotice.txt", "vendor/NOTICE", "icons/Copyright.es.js",
                   "node_modules/elsewhere/LICENSE")
        (root / "redirected").symlink_to(root / "node_modules/elsewhere", target_is_directory=True)
        (root / "LICENSE.txt").symlink_to(root / "node_modules/elsewhere/LICENSE")
        documents = list(prepare.notice_texts(root))
        self.assertEqual([doc.splitlines()[0] for doc in documents], [
            "license.md", "dist/compiled/zod/LICENSE", "vendor/CopyrightNotice.txt",
            "vendor/LICENCE.txt", "vendor/NOTICE",
        ])
        self.assertIn("dist/compiled/zod/LICENSE\n", documents[1])
        self.assertNotIn("elsewhere", "\n".join(documents))

    def test_missing_managed_python_names_the_install_command(self):
        with patch.object(prepare, "run", side_effect=subprocess.CalledProcessError(2, "uv")):
            with self.assertRaisesRegex(RuntimeError, r"uv python install 3\.11"):
                prepare.prepare_python(self.out, self.cache)
