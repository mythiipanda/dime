from __future__ import annotations

import argparse
import hashlib
import json
import os
import plistlib
import shutil
import tempfile
from pathlib import Path

from prepare import DESKTOP, clean_environment, notice_texts, prepare, run


SWIFT = ["xcrun", "swiftc", "-swift-version", "6", "-warnings-as-errors", "-target", "arm64-apple-macos15.0"]


def validate_resources(resources):
    unexpected = {".env", ".env.local", ".env.production", "profile.json", "profile.recovery.json", "warehouse.duckdb"}
    for item in resources.rglob("*"):
        if item.is_symlink() and (not item.exists() or not item.resolve().is_relative_to(resources)):
            raise RuntimeError(f"Invalid bundle link: {item.relative_to(resources)}")
        if item.name in unexpected or item.suffix in {".sqlite3", ".sqlite", ".duckdb", ".key"}:
            raise RuntimeError(f"Private file in runtime: {item.relative_to(resources)}")


def notices(cache, resources):
    pages = ["Dime for Mac", (resources / "LICENSE").read_text(), "Node.js", (resources / "Node-LICENSE.txt").read_text()]
    pages.append("Frontend components")
    pages.extend(notice_texts(cache / "web/components"))
    seen = set()
    for folder in ["web", "analyst"]:
        modules = cache / folder / "node_modules"
        lock = json.loads((cache / folder / "package-lock.json").read_text())
        for relative, metadata in lock["packages"].items():
            if not relative or metadata.get("dev"):
                continue
            package = cache / folder / relative
            name = relative.split("node_modules/")[-1]
            key = f"{name} {metadata.get('version', '')}"
            if key in seen or not package.is_relative_to(modules) or not package.is_dir():
                continue
            seen.add(key)
            pages.append(f"{key} | {metadata.get('license', 'See package documentation')}")
            pages.extend(notice_texts(package))
            # The libvips binary package lists its bundled libraries in its README.
            if name.startswith("@img/sharp-libvips-") and (package / "README.md").is_file():
                pages.append((package / "README.md").read_text())
    pages.append("Python, package metadata and licenses are included under Resources/python/lib/python3.11.")
    (resources / "Notices.txt").write_text("\n\n".join(pages) + "\n", encoding="utf-8")


def application(app, cache):
    contents = app / "Contents"
    resources = contents / "Resources"
    prepare(contents, cache)
    notices(cache, resources)
    validate_resources(resources)
    shutil.copy2(DESKTOP / "Info.plist", contents)
    icons = cache / "Dime.iconset"
    run("node", DESKTOP / "AppIcon.mjs", cache / "web", icons, env=clean_environment())
    run("iconutil", "-c", "icns", icons, "-o", resources / "Dime.icns")
    run(*SWIFT, "-O", *sorted((DESKTOP / "Mac").glob("*.swift")), "-o", contents / "MacOS/Dime")
    run("codesign", "--sign", "-", "--timestamp=none", app)
    run("codesign", "--verify", "--deep", "--strict", app)


def smoke(app, cache):
    run(app / "Contents/MacOS/node", DESKTOP / "test/SavedWork.mjs", app / "Contents/Resources", cache,
        env=clean_environment())
    target = cache / "TestMac"
    swift = [p for p in sorted((DESKTOP / "Mac").glob("*.swift")) if p.name != "main.swift"]
    run(*SWIFT, "-parse-as-library", *swift, DESKTOP / "test/Smoke.swift", "-o", target)
    run(target, app / "Contents/Resources", cache, env=clean_environment())
    run("codesign", "--verify", "--deep", "--strict", "--verbose=2", app)


def disk_image(app, destination):
    (app.parent / "Applications").symlink_to("/Applications")
    image = app.parent.parent / destination.name
    run("hdiutil", "create", "-srcfolder", app.parent, "-volname", "Dime", "-fs", "APFS",
        "-format", "UDZO", image)
    run("hdiutil", "verify", image)
    checksum = hashlib.sha256()
    with image.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            checksum.update(chunk)
    image.rename(destination)
    destination.with_suffix(".dmg.sha256").write_text(f"{checksum.hexdigest()}  {destination.name}\n")


def main():
    cli = argparse.ArgumentParser(description="Build Dime for Apple silicon from this checkout.")
    cli.add_argument("--output", type=Path, default=DESKTOP / "dist")
    cli.add_argument("--app-only", action="store_true", help="Leave the app in the output directory without creating a disk image.")
    args = cli.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    version = plistlib.loads((DESKTOP / "Info.plist").read_bytes())["CFBundleShortVersionString"]
    destination = out / ("Dime.app" if args.app_only else f"Dime-{version}-arm64.dmg")
    if destination.exists() or os.path.lexists(destination.with_suffix(".dmg.sha256")):
        cli.error(f"Choose an empty output folder. {destination} or its checksum already exists.")
    run("node", "--test", *sorted((DESKTOP / "test").glob("*.test.mjs")))
    with tempfile.TemporaryDirectory(prefix="dime-", dir=out) as work:
        cache = Path(work)
        profiles = cache / "ProfileTests"
        run(*SWIFT, "-parse-as-library", DESKTOP / "Mac/Profile.swift", DESKTOP / "Mac/Ollama.swift",
            DESKTOP / "test/ProfileTests.swift", "-o", profiles)
        run(profiles, env=clean_environment())
        app = cache / "volume/Dime.app"
        application(app, cache)
        smoke(app, cache)
        if args.app_only:
            app.rename(destination)
        else:
            disk_image(app, destination)
    print("Built locally with an ad hoc signature:", destination)


if __name__ == "__main__":
    main()
