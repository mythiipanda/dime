import AppKit
import SwiftUI
import WebKit

private struct LaunchView: View {
    let issue: String?
    let interrupted: Bool
    let retry: () -> Void
    let settings: (() -> Void)?
    let reopen: (() -> Void)?
    let showFolder: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            if let issue {
                Image(systemName: "exclamationmark.triangle").font(.title).foregroundStyle(.secondary)
                Text(interrupted ? "Your workspace closed unexpectedly" : "Couldn’t open Dime").font(.title2.bold())
                Text(interrupted ? "Choose Try Again to restart the local service and reopen your work." : issue)
                    .foregroundStyle(.secondary).frame(maxWidth: 360).multilineTextAlignment(.center)
                HStack {
                    Button("Show in Finder", action: showFolder)
                    if let reopen { Button("Reopen Workspace…", action: reopen) }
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
    private var retryPath = "/project"
    private var finder: PageFindBar?
    private var terminating = false
    private var opening = false
    private var pendingImport: URL?

    var usesWarehouse: Bool { workspace?.profile.preferences.useWarehouse == true }
    var canImportWork: Bool { workspace != nil && !opening && !terminating }
    var canReopenWork: Bool { canImportWork && workspace?.profile.previous?.isEmpty == false }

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
        let interrupted = issue != nil && browser?.view.window === window
        if issue != nil, let browser { retryPath = browser.workspacePath ?? "/project" }
        finder?.dismiss()
        finder = nil
        browser = nil
        opening = issue == nil
        let settings: (() -> Void)? = workspace == nil ? nil : { [weak self] in self?.settings() }
        let reopen: (() -> Void)? = canReopenWork ? { [weak self] in self?.reopenWorkspace() } : nil
        let state = LaunchView(issue: issue, interrupted: interrupted,
                               retry: { [weak self, retryPath] in self?.open(retryPath) },
                               settings: settings, reopen: reopen, showFolder: { [weak self] in self?.showFolder() })
        window.contentView = NSHostingView(rootView: state)
        reviewPendingImport()
    }

    private func open(_ path: String = "/project") {
        let id = UUID()
        launchID = id
        retryPath = path
        showStatus()
        Task {
            await service?.stop()
            guard launchID == id else { return }
            let next = Service()
            service = next
            next.onDisconnect = { [weak self] in
                guard let self, self.launchID == id else { return }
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
                page.view.pageZoom = CGFloat(workspace.profile.preferences.zoom) / 100
                browser = page
                page.onSettings = { [weak self] in self?.settings() }
                page.onConnections = { [weak self] provider in self?.connections(provider) }
                page.onReady = { [weak self, weak page] in
                    guard let self, let page, self.browser === page else { return }
                    page.onReady = nil
                    self.opening = false
                    self.window.contentView = page.view
                    self.window.title = workspace.profile.importedName.map { "\($0) — Dime" } ?? "Dime"
                    self.window.makeFirstResponder(page.view)
                    self.reviewPendingImport()
                }
                page.onError = { [weak self] in
                    guard let self, self.launchID == id else { return }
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
        NSWorkspace.shared.open(workspace?.directory ?? directory)
    }

    func findInPage(_ action: PageFindBar.Action) {
        guard let view = browser?.view else { return }
        if finder == nil { finder = PageFindBar(page: view) }
        finder?.perform(action)
    }

    func zoom(_ action: String) {
        guard let workspace, let view = browser?.view else { return }
        let current = workspace.profile.preferences.zoom
        let next: Int?
        switch action {
        case "in": next = Preferences.zoomLevels.first { $0 > current }
        case "out": next = Preferences.zoomLevels.last { $0 < current }
        default: next = 100
        }
        guard let next, next != current else { return }
        do {
            try workspace.update { $0.preferences.zoomPercent = next == 100 ? nil : next }
            view.pageZoom = CGFloat(next) / 100
        } catch {
            window.presentError(error)
        }
    }

    @objc func settings() {
        guard let workspace, window.attachedSheet == nil else { return }
        let editor = SettingsView(
            change: SettingsChange(preferences: workspace.profile.preferences),
            directory: workspace.directory, hasKey: credentials.contains,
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
        if prefs.provider != .local && prefs == workspace.profile.preferences && key.isEmpty && !change.forgetKey
            && change.warehouseFile == nil && browser != nil {
            dismissSettings()
            return
        }
        if let browser, !(await browser.readyToLeave()) { throw WorkspaceError.unsaved }
        if let file = change.warehouseFile, prefs.useWarehouse {
            prefs.warehouse = try await Task.detached(priority: .userInitiated) { [directory = workspace.directory, resources] in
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
        let route = browser?.workspacePath ?? retryPath
        dismissSettings()
        open(route)
    }
}

extension App {
    func exportSavedWork() {
        guard canImportWork, let workspace, let browser, window.attachedSheet == nil else { return }
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).dimework")
        let transfer = SavedWork(resources: resources, file: file)
        let close = { [weak self] in
            try? FileManager.default.removeItem(at: file)
            self?.dismissSettings()
        }
        present(SavedWorkSheet(
            importing: false, name: workspace.profile.importedName ?? "Current workspace",
            prepare: {
                guard await browser.readyToLeave() else { throw WorkspaceError.unsaved }
                return try await transfer.export(from: workspace.directory, client: workspace.profile.client)
            }, confirm: { [weak self] summary in
                guard let sheet = self?.window.attachedSheet else { return }
                let panel = NSSavePanel()
                panel.allowedContentTypes = [SavedWork.fileType]
                panel.canCreateDirectories = true
                let timestamp = DateFormatter()
                timestamp.locale = Locale(identifier: "en_US_POSIX")
                timestamp.dateFormat = "yyyy-MM-dd HH.mm.ss"
                panel.nameFieldStringValue = "Dime \(timestamp.string(from: summary.created)).dimework"
                guard await panel.beginSheetModal(for: sheet) == .OK, let destination = panel.url else { return }
                try await transfer.save(to: destination, outside: workspace.root)
                close()
            }, close: close
        ))
    }

    func application(_ sender: NSApplication, openFile filename: String) -> Bool {
        let file = URL(fileURLWithPath: filename)
        guard file.pathExtension.lowercased() == "dimework", !terminating,
              pendingImport == nil, window.attachedSheet == nil else { return false }
        // Finder may ask us to open a file before applicationDidFinishLaunching.
        pendingImport = file
        reviewPendingImport()
        return true
    }

    private func reviewPendingImport() {
        guard canImportWork, let file = pendingImport else { return }
        pendingImport = nil
        window.makeKeyAndOrderFront(nil)
        reviewSavedWork(file)
    }

    func chooseSavedWork() {
        guard canImportWork, window.attachedSheet == nil else { return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [SavedWork.fileType]
        panel.canChooseDirectories = false
        panel.prompt = "Review"
        panel.beginSheetModal(for: window) { [weak self] result in
            if result == .OK, let file = panel.url { self?.reviewSavedWork(file) }
        }
    }

    private func reviewSavedWork(_ file: URL) {
        guard let workspace else { return }
        let transfer = SavedWork(resources: resources, file: file)
        present(SavedWorkSheet(
            importing: true, name: file.lastPathComponent,
            prepare: { try await transfer.inspect() },
            confirm: { [weak self] summary in
                guard let self else { return }
                if let browser, !(await browser.readyToLeave()) { throw WorkspaceError.unsaved }
                try await transfer.openCopy(in: workspace, preview: summary)
                dismissSettings()
                open()
            }, close: { [weak self] in self?.dismissSettings() }
        ))
    }

    func reopenWorkspace() {
        guard canReopenWork, let workspace, let choices = workspace.profile.previous,
              window.attachedSheet == nil else { return }
        let alert = NSAlert()
        alert.messageText = "Reopen a workspace"
        let current = workspace.profile.importedName ?? "Original workspace"
        alert.informativeText = "“\(current)” is open. You can return to it here after switching."
        let picker = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 340, height: 26))
        picker.setAccessibilityLabel("Previous workspace")
        for choice in choices {
            let date = choice.lastUsed.formatted(date: .abbreviated, time: .shortened)
            picker.menu?.addItem(withTitle: "\(choice.importedName ?? "Original workspace") · \(date)",
                                 action: nil, keyEquivalent: "")
        }
        picker.selectItem(at: 0)
        alert.accessoryView = picker
        alert.addButton(withTitle: "Reopen")
        alert.addButton(withTitle: "Cancel")
        Task {
            guard await alert.beginSheetModal(for: window) == .alertFirstButtonReturn,
                  choices.indices.contains(picker.indexOfSelectedItem) else { return }
            do {
                let id = launchID
                if let browser, !(await browser.readyToLeave()) { throw WorkspaceError.unsaved }
                guard launchID == id, canReopenWork, window.attachedSheet == nil else { return }
                try workspace.activate(choices[picker.indexOfSelectedItem])
                open()
            } catch {
                _ = await NSAlert(error: error).beginSheetModal(for: window)
            }
        }
    }
}
