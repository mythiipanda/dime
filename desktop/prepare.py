from __future__ import annotations

import json
import os
import platform
import shutil
import subprocess
import tempfile
from pathlib import Path


DESKTOP = Path(__file__).resolve().parent
ROOT = DESKTOP.parent
WEB = ROOT / "frontend"
API = ROOT / "backend"
SKIP = ("__pycache__", "*.pyc", ".DS_Store", ".env*", ".git", "*.test.*")
SERVER_MAPS = ("*.js.map", "*.mjs.map", "*.cjs.map")
DECLARATIONS = ("*.d.ts", "*.d.mts", "*.d.cts")
NPM_METADATA = SERVER_MAPS + DECLARATIONS + tuple(name + ".map" for name in DECLARATIONS)


def run(*args, cwd=ROOT, env=None, output=False):
    result = subprocess.run(
        list(map(str, args)), cwd=cwd, env=env, check=True,
        stdout=subprocess.PIPE if output else None, text=True,
    )
    return result.stdout.strip() if output else None


def copy(source, destination, names, *, omit=()):
    destination.mkdir(exist_ok=True, parents=True)
    ignore = shutil.ignore_patterns(*SKIP, *omit)
    for name in names:
        entry = source / name
        if entry.is_dir():
            shutil.copytree(entry, destination / name, ignore=ignore, symlinks=True)
        else:
            shutil.copy2(entry, destination / name)


def clean_environment():
    return {key: os.environ[key] for key in ("HOME", "PATH", "LANG", "TMPDIR",
            "UV_OFFLINE", "UV_CACHE_DIR", "npm_config_offline") if key in os.environ}


def node_modules(root, cache):
    for file in ("package.json", "package-lock.json"):
        shutil.copy2(root / file, cache)
    run("npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline",
        cwd=cache, env=clean_environment())


def notice_texts(root):
    # Next and other packages vendor code below the package root. Nested npm
    # packages have their own lockfile entries and are collected separately.
    for folder, children, files in os.walk(root):
        children[:] = sorted(child for child in children if child != "node_modules")
        for name in sorted(files):
            item = Path(folder) / name
            if not name.lower().startswith(("license", "licence", "copying", "notice", "copyright")):
                continue
            if item.suffix.lower() not in ("", ".md", ".txt", ".rst") or item.is_symlink() or not item.is_file():
                continue
            yield f"{item.relative_to(root)}\n{item.read_text(encoding='utf-8', errors='replace')}"


def prepare_web(cache, destination):
    root = cache / "web"
    root.mkdir()
    node_modules(WEB, root)
    copy(WEB, root, ["app", "public", "components", "lib", "postcss.config.mjs", "next.config.ts", "tsconfig.json"])
    env = {**clean_environment(), "NEXT_PUBLIC_BACKEND_URL": "/_dime", "NEXT_TELEMETRY_DISABLED": "1"}
    run("npm", "run", "build", cwd=root, env=env)
    build = root / ".next"
    copy(root, destination, ["public", "package.json"])
    (destination / "next.config.mjs").write_text("export default { experimental: { isrFlushToDisk: false } };\n")
    copy(build, destination / ".next", ["server"], omit=SERVER_MAPS)
    copy(build, destination / ".next", ["static", "BUILD_ID",
         *(f.name for f in build.glob("*.json") if not f.name.endswith(".nft.json"))])
    manifest = destination / ".next/required-server-files.json"
    # Next serializes the absolute build directory, including any escaped quotes.
    prefix = json.dumps(str(root), ensure_ascii=False)[1:-1]
    manifest.write_text(manifest.read_text().replace(prefix, "."))
    trace_web(root, destination)
    return root


def trace_web(root, destination):
    build = root / ".next"
    custom = json.loads(run("node", DESKTOP / "trace.cjs", cwd=root, output=True, env=clean_environment()))
    dependencies = {(root / entry).resolve() for entry in custom}
    for file in [build / "next-server.js.nft.json", *(build / "server").rglob("*.nft.json")]:
        dependencies.update((file.parent / entry).resolve() for entry in json.loads(file.read_text())["files"])
    compiled = root / "node_modules/next/dist/compiled"
    for alias in ("webpack", "@babel/runtime"):
        dependencies.update((compiled / alias).rglob("*"))
    for dependency in sorted(dependencies):
        if not dependency.is_relative_to(root / "node_modules") or not dependency.is_file():
            continue
        target = destination / dependency.relative_to(root)
        target.parent.mkdir(exist_ok=True, parents=True)
        shutil.copy2(dependency, target)


def prepare_analyst(cache, destination):
    root = cache / "analyst"
    root.mkdir()
    node_modules(API / "analyst", root)
    copy(API / "analyst", root, ["tsconfig.json", "gen-manifest.mjs", "tools",
         *(file.name for file in (API / "analyst").glob("*.ts"))])
    run("npm", "run", "build", cwd=root, env=clean_environment())
    run("npm", "prune", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund",
        cwd=root, env=clean_environment())
    target = destination / "analyst"
    copy(API, destination, ["shared"])
    copy(API / "scripts", destination / "scripts", ["build_warehouse_inventory.py"])
    copy(API / "analyst", target, ["tools", "skills", "http-assets", "package.json", "package-lock.json",
         "routing-catalog.json", "artifact-catalog.json",
         *(p.name for p in (API / "analyst").glob("*.py") if "fixture" not in p.name and p.name != "verify.py")])
    # The analyst asset manifest hashes its own declarations, but excludes npm packages.
    copy(root, target, ["dist"])
    copy(root, target, ["node_modules"], omit=NPM_METADATA)
    copy(DESKTOP, target, ["saved-work.mjs"])
    return root


def prepare_python(destination, cache):
    try:
        python = Path(run("uv", "python", "find", "--managed-python", "3.11", output=True))
    except (FileNotFoundError, subprocess.CalledProcessError):
        raise RuntimeError("Dime for Mac needs uv-managed Python 3.11. Install uv and run 'uv python install 3.11'.") from None
    home = python.resolve().parents[1]
    lib = destination / "lib/python3.11"
    copy(home / "bin", destination / "bin", ["python3.11"])
    copy(home / "lib", destination / "lib", ["libpython3.11.dylib"])
    shutil.copytree(home / "lib/python3.11", lib, ignore=shutil.ignore_patterns(
        "site-packages", "__pycache__", "*.pyc", "test", "idlelib", "ensurepip",
    ))
    for settings in lib.glob("_sysconfigdata_*.py"):
        text = settings.read_text().replace(str(home), "@DIME_PYTHON@")
        settings.write_text(text + """
import sys
for option, entry in build_time_vars.items():
    if isinstance(entry, str):
        build_time_vars[option] = entry.replace('@DIME_PYTHON@', sys.base_prefix)
""")
    dynamic = destination / "lib/libpython3.11.dylib"
    run("install_name_tool", "-id", "@rpath/libpython3.11.dylib", dynamic)
    run("codesign", "--force", "--sign", "-", dynamic)
    # Pi handles model providers, and the Mac app opens local warehouses.
    # Leave warehouse publishing and Python provider SDKs out of the direct requirements.
    requirements = cache / "desktop-requirements.txt"
    requirements.write_text("".join(
        line for line in (API / "requirements.txt").read_text().splitlines(keepends=True)
        if not line.startswith(("langchain-openai==", "huggingface-hub=="))
    ))
    staged = cache / "wheels"
    run("uv", "pip", "install", "--python", python, "--target", staged, "--link-mode", "copy",
        "-r", requirements, env=clean_environment())
    packages = lib / "site-packages"
    packages.mkdir()
    for item in staged.iterdir():
        if item.name != "bin":
            item.rename(packages / item.name)
    xgboost = packages / "xgboost/lib/libxgboost.dylib"
    if xgboost.exists() and "@rpath/libomp.dylib" in run("otool", "-L", xgboost, output=True):
        if not (packages / "sklearn/.dylibs/libomp.dylib").is_file():
            raise RuntimeError("Cannot locate the bundled OpenMP library")
        run("install_name_tool", "-change", "@rpath/libomp.dylib",
            "@loader_path/../../sklearn/.dylibs/libomp.dylib", xgboost)
        run("codesign", "--force", "--sign", "-", xgboost)


def prepare_node(contents):
    node = Path(run("node", "-p", "process.execPath", output=True))
    linked = run("otool", "-L", node, output=True).splitlines()[1:]
    if any(not entry.strip().startswith(("/usr/lib/", "/System/Library/")) for entry in linked):
        raise RuntimeError("Use the official standalone Node distribution, e.g. nvm install 22.")
    copy(node.parent, contents / "MacOS", ["node"])
    shutil.copy2(node.parent.parent / "LICENSE", contents / "Resources/Node-LICENSE.txt")


def assets(contents, cache):
    resources = contents / "Resources"
    with tempfile.TemporaryDirectory(dir=cache) as temporary:
        env = {
            "DIME_PI_PYTHON": str(resources / "python/bin/python3.11"),
            "DIME_REVISION": run("git", "rev-parse", "HEAD", output=True),
            "DIME_IMPORTS_ONLY": "1",
            "DIME_PI_PRIVATE_DIR": temporary,
            "DIME_STATE_DB": str(Path(temporary) / "state.duckdb"),
            "DIME_INTEGRATION_STORE": str(Path(temporary) / "sources.sqlite3"),
            "DIME_WORKSPACE_STORE": str(Path(temporary) / "workspaces.sqlite3"),
            "DIME_PROJECT_STORE": str(Path(temporary) / "projects.sqlite3"),
            "DIME_CONVERSATION_STORE": str(Path(temporary) / "conversations.sqlite3"),
            "DIME_OBJECT_STORE": str(Path(temporary) / "objects.sqlite3"),
            "DIME_EVIDENCE_CACHE_STORE": str(Path(temporary) / "evidence.sqlite3"),
            "DIME_RUN_JOURNAL_DIR": str(Path(temporary) / "journal"),
            "DIME_PI_SOURCES_DIR": str(Path(temporary) / "results"),
            "PATH": "/usr/bin:/bin", "HOME": temporary, "PYTHONDONTWRITEBYTECODE": "1",
        }
        output = Path(temporary) / "assets.json"
        run(contents / "MacOS/node", "analyst/dist/host.js", "manifest", output, cwd=resources / "backend", env=env)
        manifest = json.loads(output.read_text())
        (resources / "assets.json").write_text(json.dumps({
            key: manifest[key] for key in ("revision", "executable_sha256")
        }) + "\n")


def prepare(contents, cache):
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise RuntimeError("Build this target on an Apple silicon Mac.")
    resources = contents / "Resources"
    copy(DESKTOP, resources, ["server.mjs", "session.mjs", "check_warehouse.py"])
    copy(ROOT, resources, ["LICENSE"])
    prepare_node(contents)
    prepare_python(resources / "python", cache)
    prepare_analyst(cache, resources / "backend")
    assets(contents, cache)
    prepare_web(cache, resources / "web")
