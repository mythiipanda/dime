import AppKit
import SwiftUI
import WebKit

private struct LaunchView: View {
    let issue: String?
    let retry: () -> Void
    let settings: (() -> Void)?
    let showFolder: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            if let issue {
                Image(systemName: "exclamationmark.triangle").font(.title).foregroundStyle(.secondary)
                Text("Couldn’t open Dime").font(.title2.bold())
                Text(issue).foregroundStyle(.secondary).frame(maxWidth: 360).multilineTextAlignment(.center)
                HStack {
                    Button("Show in Finder", action: showFolder)
                    if let settings { Button("Settings…", action: settings) }
                    Button("Try Again", action: retry).keyboardShortcut(.defaultAction)
                }
            } else {
                ProgressView().controlSize(.small)
                Text("Opening your workspace…").foregroundStyle(.secondary)
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

@MainActor
final class App: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 1280, height: 816),
        styleMask: [.titled, .closable, .miniaturizable, .resizable],
        backing: .buffered, defer: false
    )
    let directory: URL
    private let resources: URL
    private let credentials: Keychain
    private var workspace: Workspace?
    private var service: Service?
    private(set) var browser: Browser?
    private var launchID = UUID()
    private var terminating = false

    init(directory: URL, resources: URL, credentials: Keychain = Keychain()) {
        self.credentials = credentials
        self.directory = directory
        self.resources = resources
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        startWorkspace()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    func startWorkspace() {
        NSApp.mainMenu = makeMenu()
        window.title = "Dime"
        window.delegate = self
        window.minSize = NSSize(width: 800, height: 560)
        window.tabbingMode = .disallowed
        window.isReleasedWhenClosed = false
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.center()
        window.setFrameAutosaveName("DimeWorkspace")
        open()
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard window.attachedSheet == nil, !terminating else { return .terminateCancel }
        terminating = true
        Task {
            if let browser, !(await browser.readyToLeave()) {
                let alert = NSAlert()
                alert.messageText = "Quit before your work finishes?"
                alert.informativeText = "An edit, analysis or download hasn’t finished. Quitting now can lose that work."
                alert.addButton(withTitle: "Keep Working")
                alert.addButton(withTitle: "Quit Dime").hasDestructiveAction = true
                if await alert.beginSheetModal(for: window) != .alertSecondButtonReturn {
                    terminating = false
                    sender.reply(toApplicationShouldTerminate: false)
                    return
                }
            }
            launchID = UUID()
            await service?.stop()
            sender.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    private func showStatus(_ issue: String? = nil) {
        let settings: (() -> Void)? = workspace == nil ? nil : { [weak self] in self?.settings() }
        let state = LaunchView(issue: issue, retry: { [weak self] in self?.open() },
                               settings: settings, showFolder: { [weak self] in self?.showFolder() })
        window.contentView = NSHostingView(rootView: state)
    }

    private func open(_ path: String = "/project") {
        let id = UUID()
        launchID = id
        browser = nil
        showStatus()
        Task {
            await service?.stop()
            guard launchID == id else { return }
            let next = Service()
            service = next
            next.onDisconnect = { [weak self] in
                guard let self, self.launchID == id else { return }
                self.browser = nil
                self.showStatus(WorkspaceError.launch.localizedDescription)
            }
            do {
                if workspace == nil { workspace = try Workspace(directory: directory) }
                guard let workspace else { return }
                let key = try credentials.read(workspace.profile.preferences.provider)
                let tokens = (try? credentials.connections()) ?? [:]
                let session = try await next.start(in: workspace, resources: resources, key: key, connections: tokens)
                guard launchID == id else { return }
                let page = Browser(session: session, client: workspace.profile.client)
                browser = page
                page.onSettings = { [weak self] in self?.settings() }
                page.onConnections = { [weak self] provider in self?.connections(provider) }
                page.onReady = { [weak self, weak page] in
                    guard let self, let page, self.browser === page else { return }
                    page.onReady = nil
                    self.window.contentView = page.view
                    self.window.makeFirstResponder(page.view)
                }
                page.onError = { [weak self] in
                    guard let self, self.launchID == id else { return }
                    self.browser = nil
                    self.showStatus("The workspace stopped responding. Reopen it to load your saved work.")
                }
                try await page.load(path)
            } catch {
                await next.stop()
                guard launchID == id else { return }
                showStatus(error.localizedDescription)
            }
        }
    }

    @objc func showFolder() {
        NSWorkspace.shared.open(directory)
    }

    @objc func settings() {
        guard let workspace, window.attachedSheet == nil else { return }
        let editor = SettingsView(
            change: SettingsChange(preferences: workspace.profile.preferences),
            directory: directory, hasKey: credentials.contains,
            apply: { [weak self] change in try await self?.save(change, in: workspace) },
            close: { [weak self] in self?.dismissSettings() }
        )
        present(editor)
    }

    func connections(_ provider: ConnectionProvider) {
        guard let service, browser != nil, window.attachedSheet == nil else { return }
        do {
            let saved = Set(try credentials.connections().keys)
            present(ConnectionsView(
                provider: provider, saved: saved,
                apply: { [weak self] changes in
                    guard let self else { return }
                    let next = changes.applied(to: try self.credentials.connections())
                    try self.credentials.saveConnections(next)
                    try await service.updateConnections(next)
                    self.browser?.command("connectionsUpdated")
                    self.dismissSettings()
                },
                close: { [weak self] in self?.dismissSettings() }
            ))
        } catch {
            NSAlert(error: error).beginSheetModal(for: window)
        }
    }

    private func present(_ editor: some View) {
        let sheet = NSWindow(contentViewController: NSHostingController(rootView: editor))
        sheet.styleMask = [.titled, .fullSizeContentView]
        sheet.titleVisibility = .hidden
        sheet.titlebarAppearsTransparent = true
        sheet.isReleasedWhenClosed = false
        window.beginSheet(sheet)
    }

    private func dismissSettings() {
        if let sheet = window.attachedSheet { window.endSheet(sheet) }
    }

    private func save(_ change: SettingsChange, in workspace: Workspace) async throws {
        var prefs = change.preferences
        let key = change.key.trimmingCharacters(in: .whitespacesAndNewlines)
        prefs.model = prefs.model.trimmingCharacters(in: .whitespacesAndNewlines)
        if prefs == workspace.profile.preferences && key.isEmpty && !change.forgetKey
            && change.warehouseFile == nil && browser != nil {
            dismissSettings()
            return
        }
        if let browser, !(await browser.readyToLeave()) { throw WorkspaceError.unsaved }
        if let file = change.warehouseFile, prefs.useWarehouse {
            prefs.warehouse = try await Task.detached(priority: .userInitiated) { [directory, resources] in
                try Workspace.importWarehouse(file, into: directory, resources: resources)
            }.value
        }
        if change.forgetKey {
            try credentials.remove(prefs.provider)
            prefs.provider = .none
        } else if prefs.provider.needsKey && !key.isEmpty {
            try credentials.save(key, for: prefs.provider)
        }
        try workspace.update { $0.preferences = prefs }
        let route = browser?.view.url.map { $0.path + ($0.query.map { "?" + $0 } ?? "") } ?? "/project"
        dismissSettings()
        open(route)
    }
}
