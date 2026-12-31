import AppKit
import WebKit

extension Session {
    // Keep only local workspace destinations and document identifiers in memory for a retry.
    func workspacePath(for url: URL?) -> String? {
        guard let url, owns(url), let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              ["/project", "/ask", "/notebooks", "/dashboards", "/sources", "/boards", "/library",
               "/compare", "/scout", "/cap", "/trades", "/draft", "/workflows", "/league", "/planner",
               "/scenarios", "/matchups", "/history", "/awards", "/data", "/today", "/board", "/compose"]
                .contains(parts.path) else { return nil }
        let items = parts.queryItems ?? []
        guard !items.contains(where: { ["replay", "fixture"].contains($0.name) }) else { return nil }
        let keys = ["project", "thread", "nb", "source", "sourceRevision", "analysis", "board", "artifact", "id",
                    "object", "md", "team", "opponent", "season", "pin_season"]
        let retained = items.filter { item in
            guard let value = item.value, (1...80).contains(value.count) else { return false }
            switch item.name {
            case "files": return value == "1"
            case "player", "pin_player": return value.wholeMatch(of: /[\p{L}\p{M}0-9 .'+’-]+/) != nil
            case "window": return value.wholeMatch(of: /[0-9-]*\.\.[0-9-]*/) != nil
            case "players": return value.wholeMatch(of: /[0-9:,-]+/) != nil
            default: return keys.contains(item.name) && value.wholeMatch(of: /[a-zA-Z0-9_-]+/) != nil
            }
        }
        var route = URLComponents()
        route.path = parts.path
        if !retained.isEmpty { route.queryItems = retained }
        return route.string
    }
}

@MainActor
private final class AppCommands: NSObject, WKScriptMessageHandler {
    let session: Session
    let handle: (String) -> Void

    init(session: Session, handle: @escaping (String) -> Void) {
        self.session = session
        self.handle = handle
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "http", origin.host == session.host,
              origin.port == Int(session.port), let command = message.body as? String else { return }
        handle(command)
    }
}

@MainActor
final class Browser: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let view: WKWebView
    let session: Session
    var onReady: (() -> Void)?
    var onError: (() -> Void)?
    var onSettings: (() -> Void)?
    var onConnections: ((ConnectionProvider) -> Void)?
    var saveDestination: @MainActor (NSWindow, String) async -> URL? = { window, name in
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        guard await panel.beginSheetModal(for: window) == .OK else { return nil }
        return panel.url
    }
    private var downloads: [ObjectIdentifier: (staging: URL, destination: URL)] = [:]

    var workspacePath: String? { session.workspacePath(for: view.url) }

    init(session: Session, client: UUID) {
        self.session = session
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: client)
        let script = """
        if (location.origin === '\(session.origin)') {
          localStorage.setItem('dime_client', 'anon:\(client.uuidString.lowercased())')
          if (!localStorage.getItem('bui-theme')) {
            localStorage.setItem('bui-theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
          }
          document.documentElement.dataset.desktop = 'mac'
          window.print = () => window.webkit.messageHandlers.dime.postMessage('print')
        }
        """
        configuration.userContentController.addUserScript(WKUserScript(
            source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        view = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        let handler = AppCommands(session: session) { [weak self] command in
            switch command {
            case "settings": self?.onSettings?()
            case "connections:google": self?.onConnections?(.google)
            case "connections:slack": self?.onConnections?(.slack)
            case "connections:notion": self?.onConnections?(.notion)
            case "print": self?.printPage()
            default: break
            }
        }
        configuration.userContentController.add(handler, name: "dime")
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        view.underPageBackgroundColor = .windowBackgroundColor
    }

    func load(_ path: String = "/project") async throws {
        guard let url = URL(string: session.origin + path), session.owns(url) else { throw WorkspaceError.launch }
        let header = "dime_session=\(session.credential); Path=/; HttpOnly; SameSite=Strict"
        guard let cookie = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: url).first
        else { throw WorkspaceError.launch }
        await view.configuration.websiteDataStore.httpCookieStore.setCookie(cookie)
        view.load(URLRequest(url: url))
    }

    func command(_ name: String) {
        Task {
            _ = try? await view.callAsyncJavaScript(
                "window.dispatchEvent(new CustomEvent('dime:command', {detail: name}))",
                arguments: ["name": name], in: nil, contentWorld: .page
            )
        }
    }

    func readyToLeave() async -> Bool {
        if !downloads.isEmpty { return false }
        let answer = try? await view.callAsyncJavaScript("""
            const pending = []
            window.dispatchEvent(new CustomEvent('dime:prepare-close', {
              detail: { waitUntil: save => pending.push(save) }
            }))
            const saved = await Promise.all(pending)
            return saved.every(Boolean) && window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
            """, arguments: [:], in: nil, contentWorld: .page)
        return (answer as? Bool) ?? false
    }

    func printPage() {
        guard let window = view.window else { return }
        let operation = view.printOperation(with: .shared)
        operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        onReady?()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        onError?()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { onError?() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if action.shouldPerformDownload && (session.owns(url) || url.absoluteString.hasPrefix("blob:\(session.origin)/")) {
            return .download
        }
        if session.owns(url) {
            if action.targetFrame == nil {
                webView.load(action.request)
                return .cancel
            }
            return .allow
        }
        if action.sourceFrame.isMainFrame, action.navigationType == .linkActivated || action.targetFrame == nil,
           ["https", "http", "mailto"].contains(url.scheme?.lowercased() ?? "") {
            NSWorkspace.shared.open(url)
        }
        return .cancel
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        guard let parent = view.window, parent.attachedSheet == nil,
              let destination = await saveDestination(parent, (suggestedFilename as NSString).lastPathComponent)
        else { return nil }
        let staging = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        downloads[ObjectIdentifier(download)] = (staging, destination)
        return staging
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let manager = FileManager.default
        do {
            if manager.fileExists(atPath: file.destination.path) {
                _ = try manager.replaceItemAt(file.destination, withItemAt: file.staging)
            } else {
                try manager.moveItem(at: file.staging, to: file.destination)
            }
        } catch {
            try? manager.removeItem(at: file.staging)
            view.window?.presentError(error)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = downloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.staging)
        }
        if (error as NSError).code != NSURLErrorCancelled { view.window?.presentError(error) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        guard let parent = webView.window, frame.isMainFrame else { return nil }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        return await panel.beginSheetModal(for: parent) == .OK ? panel.urls : nil
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        guard let parent = webView.window, frame.isMainFrame else { return false }
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "Continue")
        alert.addButton(withTitle: "Cancel").keyEquivalent = "\u{1b}"
        return await alert.beginSheetModal(for: parent) == .alertFirstButtonReturn
    }
}
