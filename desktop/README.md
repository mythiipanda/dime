# Dime for Mac

Run the [Dime workspace](../README.md) in a Mac window. The app includes the web client, agent host, Node.js, Python and the analysis tools. Once installed, you can close Terminal and work with local files without a server to manage.

**Apple silicon · macOS 15 or later · local build**

The build produces an ad hoc signed app and a disk image. There is no notarized public download. For other platforms, use the [web quickstart](../README.md#quickstart).

## Build and install

Use a logged-in Mac session. The build opens a private WebKit window for its smoke test. Allow several GB of free space for the build, dependencies and disk image. The installed app is about 1.1 GB before you add data.

1. Install Xcode Command Line Tools with Swift 6 and the macOS 15 SDK or newer. Check with `xcrun swiftc --version` and `xcrun --show-sdk-version`.
2. Install [uv](https://docs.astral.sh/uv/) and a standalone **arm64** distribution of Node.js with npm. A current Node 22 LTS patch works. With nvm, run `nvm install 22` and `nvm use 22`. The build copies the executable and its distribution license. A binary linked against external package-manager libraries cannot run independently.
3. From the repository root, run the following. The first build needs internet access for packages.

```sh
uv python install 3.11
uv run --no-project --python 3.11 python desktop/build.py
cd desktop/dist
shasum -a 256 -c Dime-*-arm64.dmg.sha256
```

Open the disk image, drag **Dime** to **Applications**, eject the image and open the installed app. The checksum checks the local image against the build output. It does not establish the publisher’s identity.

For development, add `--app-only` to produce `Dime.app` without the disk image. Use `--output <directory>` for a later build so an existing app or image stays intact. Quit Dime before replacing the installed app.

## First session

- **Research** opens a spreadsheet. Choose **Use Finals box score**, then rank players by points or assists.
- **Scouting** opens Film notes. Choose **Preview Finals plays** to review three linked plays, or open your own video. The file stays on your Mac.
- **Roster moves** opens Payroll. Choose **Use Boston contracts** to build a plan, or choose **Try Boston payroll** on an empty project to start with the example dashboard.

These workflows work with **No model** selected. Use **Dime → Settings** to change either of the following independently.

| Setting | What changes |
| --- | --- |
| Ask Dime | Choose Gemini, NVIDIA NIM or OpenRouter and supply a key, or choose **Ollama on this Mac** and select an installed model that supports tools. Model quality varies. A hosted model may receive relevant material from any project in the open workspace and may charge for requests. |
| Basketball data | Turn on **Use an NBA warehouse** and select a compatible `.duckdb` file. Dime checks it and saves a copy. Choose a newer file to refresh the data. The [maintained warehouse](../README.md#run-against-the-warehouse) requires separate access. |

**Dime → Connections** manages read and write credentials separately for Sheets, Drive, Slack and Notion. Dime asks you to review the destination and contents before it writes to another app. See [Integrations](../INTEGRATIONS.md).

Model keys and connection tokens are stored in Keychain and shared across Dime workspaces on this Mac. Removing a credential affects all of them. A workspace can still open with saved results when its model is unavailable.

## Find and move work

| Shortcut | Action |
| --- | --- |
| ⌘K · ⌘N | Open the command menu · start a chat |
| ⌘1–5 | Project, Notebooks, Dashboards, Sources, Library |
| ⌘6–8 | Research, Film Notes, Payroll with local files. Compare, Scout, Cap with a warehouse. |
| ⌘F · ⌘G · ⇧⌘G | Find on this page · next match · previous match |
| ⌘[ · ⌘] | Back · forward |
| ⌘+ · ⌘− · ⌘0 | Zoom in · zoom out · actual size |
| ⌘, · ⌘P | Settings · print |

Use **Export** on a notebook or dashboard for a standalone HTML snapshot, Excel workbook or Markdown file. Pick the snapshot if the recipient only needs to read the work. The local app address belongs to the running session.

For an editable copy on another Mac, choose **File → Export Saved Work** and review the summary before saving. The `.dimework` file includes saved text, source rows and version history. It is unencrypted and limited to 64 MB. Store it privately.

- Chats, drafts, watchlists, keys, settings, original files, video and the NBA warehouse stay behind. Keep the originals separately.
- Some player board values live only in the current workspace. Use **Board actions → Compile report** to capture them before export. For larger boards, download HTML.
- Open a trusted file from Finder or **File → Import Saved Work** (⌘O). Review the counts, then choose **Import and Open**. Dime opens a separate copy with its model and warehouse off. The copy can still use your configured connections.
- Use **File → Reopen Workspace** to return to the original. **File → Show Workspace in Finder** locates the active files under `~/Library/Application Support/Dime`. The web quickstart has its own storage.

## Build checks

[build.py](build.py) runs the session and profile tests, builds the client and host, checks the bundle, exercises the workspace in WebKit, verifies saved-work transfer and checks the signature. Disk-image builds also run `hdiutil verify`. Third-party notices are in `Dime.app/Contents/Resources/Notices.txt`.

This build is for local use. A public binary release needs a separate dependency and license review, Developer ID signing and [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution).
