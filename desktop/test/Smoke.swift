import AppKit
import Security
import WebKit

private struct Failure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

@main @MainActor
private final class Smoke: NSObject, NSApplicationDelegate {
    let resources = URL(fileURLWithPath: CommandLine.arguments[1])
    let output = URL(fileURLWithPath: CommandLine.arguments[2])
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1360, height: 864),
                          styleMask: [.titled], backing: .buffered, defer: false)

    static func main() {
        let system = NSApplication.shared
        let run = Smoke()
        system.setActivationPolicy(.accessory)
        system.delegate = run
        withExtendedLifetime(run) { system.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window.ignoresMouseEvents = true
        window.alphaValue = 0
        window.orderBack(nil)
        Task {
            do {
                try await run()
                print("Mac smoke passed")
                exit(0)
            } catch {
                print("Mac smoke failed", error.localizedDescription)
                exit(1)
            }
        }
    }

    func run() async throws {
        try await checkWarehouse(in: output, resources: resources)
        let folder = output.appendingPathComponent("Analyst profile")
        guard !FileManager.default.fileExists(atPath: folder.path) else { throw Failure("Use a fresh test folder.") }
        let client: UUID
        do {
            let workspace = try Workspace(directory: folder)
            client = workspace.profile.client
            try await visit(workspace, firstLaunch: true)
        }
        let reopened = try Workspace(directory: folder)
        guard client == reopened.profile.client else { throw Failure("Workspace identity changed.") }
        try await checkOccupiedPort(reopened)
        try await visit(reopened, firstLaunch: false)

        let transfer = SavedWork(resources: resources, file: output.appendingPathComponent("Boston.dimework"))
        let exported = try String(contentsOf: transfer.file, encoding: .utf8)
        guard !exported.localizedCaseInsensitiveContains(client.uuidString),
              !exported.contains("original-settings"), !exported.contains("zoomPercent"),
              !exported.contains("private-draft-fixture") else {
            throw Failure("An export included private profile or draft data.")
        }
        let preview = try await transfer.inspect()
        guard preview.projects > 0, preview.sources > 0, preview.dashboards > 0 else {
            throw Failure("Saved work preview missed the local dashboard.")
        }
        try await transfer.openCopy(in: reopened, preview: preview)
        let copy = try Profile.load(from: folder)
        guard reopened.profile.client != client, reopened.directory != folder, copy.client == reopened.profile.client,
              reopened.profile.preferences == Preferences(),
              let original = copy.previous?.first, original.id == client else {
            throw Failure("Import replaced the current workspace.")
        }
        try await visit(reopened, firstLaunch: false)
        try reopened.activate(original)
        let current = try Profile.load(from: folder)
        guard current.client == client, reopened.directory == folder, current.previous?.count == 1,
              current.preferences.provider == .gemini, current.preferences.model == "original-settings",
              current.preferences.zoom == 120,
              current.port == original.port else {
            throw Failure("Couldn’t recover the original workspace.")
        }
        let missing = WorkspaceEntry(id: UUID(), importedName: "Missing", port: nil,
                                     preferences: Preferences(), lastUsed: Date())
        do {
            try reopened.activate(missing)
            throw Failure("Switched to a missing copy.")
        } catch WorkspaceError.missingCopy {}
        guard try Profile.load(from: folder).client == client else { throw Failure("Original workspace lost.") }
        print("Imported source and dashboard opened under a fresh identity. Original workspace recovered.")
    }

    func checkOccupiedPort(_ workspace: Workspace) async throws {
        let original = workspace.profile
        guard let port = original.port else { throw Failure("First launch did not pin a port.") }
        let listener = socket(AF_INET, SOCK_STREAM, 0)
        guard listener >= 0 else { throw Failure("No test socket.") }
        defer { close(listener) }
        var reuse: Int32 = 1
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let size = socklen_t(address.sin_len)
        guard setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout.size(ofValue: reuse))) == 0,
              withUnsafePointer(to: &address, { pointer in
                  pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(listener, $0, size) }
              }) == 0, listen(listener, 1) == 0 else { throw Failure("Couldn’t reserve the workspace port.") }

        let service = Service()
        do {
            _ = try await service.start(in: workspace, resources: resources, key: nil)
            await service.stop()
            throw Failure("A blocked workspace switched WebKit origins.")
        } catch WorkspaceError.portInUse(let blocked) where blocked == port {}
        var events = pollfd(fd: listener, events: Int16(POLLIN), revents: 0)
        guard poll(&events, 1, 0) == 0, workspace.profile == original,
              try Profile.load(from: workspace.root) == original else {
            throw Failure("Startup contacted a different local listener or changed the workspace profile.")
        }
        print("Occupied port blocked startup without connecting to the listener or changing the profile.")
    }

    func visit(_ workspace: Workspace, firstLaunch: Bool) async throws {
        let service = Service()
        var browser: Browser?
        let start = ContinuousClock.now
        do {
            let initial = firstLaunch ? ["google": "local-read-fixture"] : [:]
            let session = try await service.start(in: workspace, resources: resources, key: nil, connections: initial)
            let page = Browser(session: session, client: workspace.profile.client)
            browser = page
            window.contentView = page.view
            try await page.load()
            let view = page.view
            try await wait(view, firstLaunch ? "Try Boston payroll" : "Boston payroll, 2026")
            if workspace.profile.preferences.provider.needsKey {
                try await wait(view, "Connect model")
                print("Saved work reopened without its former provider key.")
            }
            print("Opened in", start.duration(to: .now))
            let identity = try await view.evaluateJavaScript("localStorage.getItem('dime_client')")
            guard identity as? String == "anon:" + workspace.profile.client.uuidString.lowercased() else {
                throw Failure("Unexpected browser identity.")
            }
            let hidden = try await view.evaluateJavaScript("!document.cookie.includes('dime_session')")
            guard hidden as? Bool == true else { throw Failure("The session cookie is readable.") }
            if firstLaunch {
                try await expectConnections(view, google: true, slack: false)
                try await service.updateConnections(["slackWrite": "local-write-fixture"])
                try await expectConnections(view, google: false, slack: true)
                try await service.updateConnections([:])
                try await expectConnections(view, google: false, slack: false)
                print("Read and write tokens updated without reloading or contacting another service.")
                try await snapshot(view, "home")
                page.command("palette")
                try await wait(view, "Esc")
                page.command("compare")
                try await wait(view, "Add spreadsheet")
                page.command("project")
                try await wait(view, "Try Boston payroll")
                guard try await view.evaluateJavaScript("!document.querySelector('.command-search')") as? Bool == true else {
                    throw Failure("The command menu still covers the new destination.")
                }
                try await click(view, "Try Boston payroll")
                try await wait(view, "Create dashboard")
                try await click(view, "Create dashboard")
                try await wait(view, "Jordan Walsh")
                try await snapshot(view, "dashboard")
                try await downloadDashboard(page)
                try checkRetryPath(page)
                try await checkFind(view)
                guard await page.readyToLeave() else { throw Failure("Pending dashboard edit blocked export.") }
                try workspace.update {
                    $0.preferences.provider = .gemini
                    $0.preferences.model = "original-settings"
                    $0.preferences.zoomPercent = 120
                }
                _ = try await view.evaluateJavaScript("""
                    localStorage.setItem('bui-theme', 'dark')
                    localStorage.setItem('dime.chat-draft:fixture', 'private-draft-fixture')
                    """)
                let temp = SavedWork(resources: resources, file: output.appendingPathComponent("Export.tmp"))
                _ = try await temp.export(from: workspace.directory, client: workspace.profile.client)
                do {
                    try await temp.save(to: workspace.root.appending(path: "Unsafe.dimework"), outside: workspace.root)
                    throw Failure("Export wrote to the active profile.")
                } catch is SavedWork.Issue {}
                try await temp.save(to: output.appendingPathComponent("Boston.dimework"), outside: workspace.root)
                print("Created the Boston dashboard using the bundled host.")
            } else {
                let draft = try await view.evaluateJavaScript("localStorage.getItem('dime.chat-draft:fixture')") as? String
                if workspace.profile.importedName == nil {
                    let theme = try await view.evaluateJavaScript("localStorage.getItem('bui-theme')") as? String
                    guard theme == "dark", draft == "private-draft-fixture" else {
                        throw Failure("The original workspace lost its theme or draft after retrying.")
                    }
                } else if draft != nil {
                    throw Failure("The imported workspace received a private draft.")
                }
                try await snapshot(view, "reopened")
                try await click(view, "Dashboard")
                try await wait(view, "Jordan Walsh")
                try await snapshot(view, workspace.profile.importedName == nil ? "reopened-dashboard" : "imported-dashboard")
                print("Opened the saved dashboard with its original evidence.")
            }
            guard await page.readyToLeave() else { throw Failure("A clean project blocked quit.") }
            _ = try await view.evaluateJavaScript("""
                window.addEventListener('dime:prepare-close', e => e.detail.waitUntil(Promise.resolve(false)), { once: true })
                """)
            if await page.readyToLeave() { throw Failure("A rejected edit did not block quit.") }
        } catch {
            if let view = browser?.view {
                try? await snapshot(view, "problem")
                if let text = try? await view.evaluateJavaScript("document.body.innerText.slice(0, 650)") { print(text) }
            }
            await service.stop()
            throw error
        }
        window.contentView = nil
        browser = nil
        await service.stop()
    }

    func checkRetryPath(_ page: Browser) throws {
        let session = page.session
        func path(_ value: String) -> String? { session.workspacePath(for: URL(string: session.origin + value)) }
        let notebook = "/notebooks?thread=thread-1&project=project_1&nb=obj-abc"
        let source = "/compare?files=1&source=source-1&sourceRevision=2&project=project_1&nb=obj-abc&analysis=group-2"
        guard let current = page.workspacePath, current.hasPrefix("/dashboards?"), current.contains("nb="),
              path(notebook + "&token=discard#private") == notebook, path(source + "&search=discard") == source,
              path("/ask?fixture=example") == nil, path("/ask?replay=example") == nil,
              path("/_dime/api/threads") == nil, path("/s/private") == nil,
              session.workspacePath(for: URL(string: "https://example.invalid/project")) == nil else {
            throw Failure("A service retry lost the document or retained an unsupported URL.")
        }
    }

    func checkFind(_ view: WKWebView) async throws {
        window.makeFirstResponder(view)
        _ = try await view.evaluateJavaScript("""
            (() => {
              const title = document.querySelector('textarea[aria-label="Notebook title"]')
              title.focus()
              title.setSelectionRange(1, 4)
            })()
            """)
        let finder = PageFindBar(page: view)
        for action in [PageFindBar.Action.show, .next, .previous] {
            finder.perform(action)
            guard let editor = window.firstResponder as? NSTextView else { throw Failure("Find did not take focus.") }
            if action == .show {
                editor.insertText("Jordan Walsh", replacementRange: NSRange(location: 0, length: 0))
            }
            let deadline = ContinuousClock.now + .seconds(3)
            while try await view.evaluateJavaScript("document.getSelection()?.toString()") as? String != "Jordan Walsh" {
                guard ContinuousClock.now < deadline else { throw Failure("Find did not select a dashboard row.") }
                try await Task.sleep(for: .milliseconds(50))
            }
            guard window.firstResponder === editor else { throw Failure("Find lost the keyboard after matching.") }
            editor.doCommand(by: #selector(NSResponder.cancelOperation(_:)))
            let restored = try await view.evaluateJavaScript("""
                document.activeElement?.getAttribute("aria-label") === "Notebook title" &&
                  document.activeElement.selectionStart === 1 && document.activeElement.selectionEnd === 4
                """)
            guard window.firstResponder === view, window.titlebarAccessoryViewControllers.isEmpty, restored as? Bool == true
            else { throw Failure("Escape did not return to the notebook title and selected text.") }
        }
        print("Kept the local dashboard route and restored the editor selection after Find.")
    }

    func expectConnections(_ view: WKWebView, google: Bool, slack: Bool) async throws {
        let result = try await view.callAsyncJavaScript("""
            const res = await fetch('/_dime/api/integrations', {
              method: 'POST', headers: { 'X-Dime-Owner': localStorage.getItem('dime_client'), 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'connections' })
            })
            const body = await res.json()
            const c = body.connections
            return res.ok && !JSON.stringify(body).includes('-fixture') &&
              c.drive.read === google && c.sheets.read === google && !c.drive.write && !c.sheets.write &&
              c.slack.write === slack && !c.slack.read && !c.notion.read && !c.notion.write
            """, arguments: ["google": google, "slack": slack], in: nil, contentWorld: .page)
        guard result as? Bool == true else { throw Failure("Incorrect provider configuration in the workspace.") }
    }

    func downloadDashboard(_ page: Browser) async throws {
        func save(_ action: String, as filename: String) async throws -> Data {
            let file = output.appendingPathComponent(filename)
            page.saveDestination = { _, name in name.hasSuffix("." + file.pathExtension) ? file : nil }
            try await click(page.view, action)
            let deadline = ContinuousClock.now + .seconds(10)
            while ContinuousClock.now < deadline {
                if let data = try? Data(contentsOf: file) { return data }
                try await Task.sleep(for: .milliseconds(100))
            }
            throw Failure("\(filename) did not finish downloading.")
        }
        try await click(page.view, "Export")
        let snapshot = try await save("Download snapshot", as: "Boston snapshot.html")
        let html = String(decoding: snapshot, as: UTF8.self)
        guard html.contains("Jordan Walsh"), html.contains("Boston payroll"),
              !html.contains(page.session.credential) else {
            throw Failure("The exported dashboard did not contain the expected evidence.")
        }
        try await click(page.view, "Export")
        try await click(page.view, "Offline snapshot (.html)")
        try await click(page.view, "Excel workbook (.xlsx)")
        let workbook = try await save("Download workbook", as: "Boston options.xlsx")
        guard workbook.starts(with: [0x50, 0x4B, 0x03, 0x04]) else {
            throw Failure("Expected a zipped Excel workbook.")
        }
        print("Downloaded the HTML snapshot and Excel workbook through WebKit.")
    }

    func wait(_ view: WKWebView, _ text: String) async throws {
        let deadline = ContinuousClock.now + .seconds(24)
        while ContinuousClock.now < deadline {
            let result = try? await view.callAsyncJavaScript(
                "return document.body?.innerText.includes(text)", arguments: ["text": text], in: nil, contentWorld: .page
            )
            if result as? Bool == true { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw Failure("Timed out waiting for \(text).")
    }

    func click(_ view: WKWebView, _ label: String) async throws {
        let deadline = ContinuousClock.now + .seconds(8)
        while ContinuousClock.now < deadline {
            let clicked = try await view.callAsyncJavaScript("""
                const button = [...document.querySelectorAll('button')].find(b =>
                  (b.textContent.trim() === label || b.getAttribute("aria-label") === label)
                    && !b.disabled && b.getBoundingClientRect().width)
                button?.click()
                return !!button
                """, arguments: ["label": label], in: nil, contentWorld: .page)
            if clicked as? Bool == true { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw Failure("No enabled button for \(label).")
    }

    func snapshot(_ view: WKWebView, _ name: String) async throws {
        _ = try? await view.callAsyncJavaScript("await document.fonts.ready", arguments: [:], in: nil, contentWorld: .page)
        try await Task.sleep(for: .milliseconds(250))
        let image = try await view.takeSnapshot(configuration: nil)
        guard let data = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: data),
              let png = bitmap.representation(using: .png, properties: [:]) else { throw Failure("Missing snapshot.") }
        try png.write(to: output.appendingPathComponent(name + ".png"))
    }
}

@MainActor
private func checkWarehouse(in output: URL, resources: URL) async throws {
    let fm = FileManager.default
    let root = output.appending(path: "Warehouse checks")
    try fm.createDirectory(at: root, withIntermediateDirectories: false)
    let source = root.appending(path: "Team ratings.duckdb")
    let fixture = Process()
    fixture.executableURL = resources.appending(path: "python/bin/python3.11")
    fixture.environment = ["PATH": "/usr/bin:/bin", "HOME": root.path]
    fixture.arguments = ["-I", "-B", "-c", """
        import duckdb, sys
        with duckdb.connect(sys.argv[1]) as con:
            con.execute("CREATE TABLE silver_team_ratings AS SELECT 1 team_id, '2025-26' _season, 0.0 net_rating")
        """, source.path]
    try fixture.run()
    fixture.waitUntilExit()
    guard fixture.terminationStatus == 0 else { throw Failure("Couldn’t create the synthetic warehouse.") }
    let original = try Data(contentsOf: source)
    let directory = root.appending(path: "Workspace")
    let workspace = try Workspace(directory: directory)
    let copies = directory.appending(path: "Warehouse")
    let primary = directory.appending(path: "profile.json")
    let recovery = directory.appending(path: "profile.recovery.json")
    func save(_ file: URL?, enabled: Bool = true, keys: () throws -> Void = {}) async throws -> Warehouse? {
        var prefs = workspace.profile.preferences
        prefs.useWarehouse = enabled
        return try await workspace.savePreferences(prefs, warehouseFile: file, resources: resources, saveCredentials: keys)
    }

    _ = try await save(source)
    let first = workspace.profile
    guard let stored = first.preferences.warehouse,
          try await save(stored.file(in: directory)) == nil,
          try await save(source, enabled: false) == nil,
          workspace.profile.preferences.warehouse == stored else { throw Failure("The existing copy was discarded.") }
    _ = try await save(nil)
    let broken = root.appending(path: "Broken.duckdb")
    try Data("invalid".utf8).write(to: broken)
    do {
        _ = try await save(broken) { throw Failure("Invalid data reached Keychain.") }
        throw Failure("Imported a broken warehouse.")
    } catch WorkspaceError.invalidWarehouse {}
    do {
        _ = try await save(source) { throw WorkspaceError.keychain(errSecAuthFailed) }
        throw Failure("A failed key update replaced the warehouse.")
    } catch WorkspaceError.keychain {}
    let hold = root.appending(path: "Saved profile")
    try fm.moveItem(at: primary, to: hold)
    try fm.createDirectory(at: primary, withIntermediateDirectories: false)
    do {
        _ = try await save(source)
        throw Failure("A failed profile write replaced the warehouse.")
    } catch is POSIXError {}
    guard workspace.profile == first,
          try fm.contentsOfDirectory(atPath: copies.path) == [stored.id.uuidString],
          try Data(contentsOf: stored.file(in: directory)) == original,
          try Data(contentsOf: hold) == Data(contentsOf: recovery) else { throw Failure("Failed import lost data or leaked a copy.") }
    try fm.removeItem(at: primary)
    try fm.moveItem(at: hold, to: primary)

    for withInventory in [false, true] {
        guard let old = workspace.profile.preferences.warehouse else { throw Failure("Missing prior warehouse.") }
        let folder = old.file(in: directory).deletingLastPathComponent()
        if withInventory {
            let inventory = folder.appending(path: "warehouse-inventory.json")
            try Data("{}".utf8).write(to: inventory)
            try fm.setAttributes([.posixPermissions: 0o400], ofItemAtPath: inventory.path)
        }
        let retired = try await save(source)
        guard retired == old, fm.fileExists(atPath: old.file(in: directory).path),
              try Data(contentsOf: primary) == Data(contentsOf: recovery) else { throw Failure("Removed a warehouse too soon.") }
        retired?.removeCopy(in: directory)
        guard !fm.fileExists(atPath: folder.path), try fm.contentsOfDirectory(atPath: copies.path).count == 1,
              try Data(contentsOf: source) == original else { throw Failure("Warehouse replacement left extra files or changed its source.") }
    }
    let prior = workspace.profile.preferences.warehouse
    try fm.moveItem(at: recovery, to: hold)
    try fm.createDirectory(at: recovery, withIntermediateDirectories: false)
    guard let prior, try await save(source) == nil, workspace.profile.preferences.warehouse != prior,
          fm.fileExists(atPath: prior.file(in: directory).path) else { throw Failure("Lost a warehouse still needed for recovery.") }
    try fm.removeItem(at: recovery)
    try fm.moveItem(at: hold, to: recovery)
    try fm.moveItem(at: primary, to: hold)
    guard try Profile.load(from: directory).preferences.warehouse == prior,
          try Data(contentsOf: prior.file(in: directory)) == original else { throw Failure("Couldn’t recover the prior warehouse.") }
    print("Checked warehouse import, replacement, failed saves and recovery.")
}
