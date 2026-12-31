import AppKit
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
                          styleMask: [.borderless], backing: .buffered, defer: false)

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
              !exported.contains("original-settings"), !exported.contains("private-draft-fixture") else {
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
              current.preferences.model == "original-settings", current.port == original.port else {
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
                try await click(view, "Try Boston payroll")
                try await wait(view, "Create dashboard")
                try await click(view, "Create dashboard")
                try await wait(view, "Jordan Walsh")
                try await snapshot(view, "dashboard")
                try await downloadDashboard(page)
                guard await page.readyToLeave() else { throw Failure("Pending dashboard edit blocked export.") }
                try workspace.update { $0.preferences.model = "original-settings" }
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
        let file = output.appendingPathComponent("Boston snapshot.html")
        page.saveDestination = { _, name in name.hasSuffix(".html") ? file : nil }
        try await click(page.view, "Dashboard actions")
        try await click(page.view, "Download offline snapshot")
        let deadline = ContinuousClock.now + .seconds(10)
        while ContinuousClock.now < deadline {
            if let html = try? String(contentsOf: file, encoding: .utf8) {
                guard html.contains("Jordan Walsh"), html.contains("Boston payroll"),
                      !html.contains(page.session.credential) else {
                    throw Failure("The exported dashboard did not contain the expected evidence.")
                }
                print("Downloaded a portable HTML snapshot through WebKit.")
                return
            }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw Failure("The dashboard download did not finish.")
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
