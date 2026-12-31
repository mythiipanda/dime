import Foundation

struct Session: Decodable {
    let port: UInt16
    let credential: String

    var host: String { "127.0.0.1" }
    var origin: String { "http://\(host):\(port)" }

    func owns(_ url: URL) -> Bool {
        url.scheme == "http" && url.host == host && url.port == Int(port) && url.user == nil && url.password == nil
    }
}

private struct Startup: Encodable {
    let port: UInt16?
    let warehouse: UUID?
    let provider: Provider
    let model: String
    let key: String?
    let connections: [String: String]
}

@MainActor
final class Service {
    private let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private var stopping = false
    private var started = false
    private var timedOut = false
    var onDisconnect: (() -> Void)?

    func start(in workspace: Workspace, resources: URL, key: String?, connections: [String: String] = [:]) async throws -> Session {
        let profile = workspace.profile
        try profile.current.checkCopy(in: workspace.root)
        let prefs = profile.preferences
        let data = prefs.useWarehouse ? prefs.warehouse?.id : nil
        if prefs.useWarehouse {
            guard let data, FileManager.default.fileExists(atPath:
                    workspace.directory.appending(path: "Warehouse/\(data.uuidString)/warehouse.duckdb").path)
            else { throw WorkspaceError.missingData }
        }
        if prefs.provider.needsKey && key == nil { throw WorkspaceError.missingKey }
        var provider = prefs.provider
        if provider == .local, !(await Ollama.canReconnect(prefs.model)) {
            provider = .none
        }
        guard !stopping else { throw CancellationError() }
        let options = Startup(port: profile.port, warehouse: data, provider: provider, model: prefs.model,
                              key: key, connections: connections)
        let node = resources.deletingLastPathComponent().appending(path: "MacOS/node")
        process.executableURL = node
        process.arguments = [resources.appendingPathComponent("server.mjs").path, workspace.directory.path]
        process.currentDirectoryURL = workspace.directory
        process.environment = [
            "HOME": workspace.directory.path,
            "PATH": "/usr/bin:/bin",
            "LANG": "en_US.UTF-8",
            "TMPDIR": FileManager.default.temporaryDirectory.path,
        ]
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { [weak self] _ in
            Task { @MainActor in
                if let self, self.started && !self.stopping { self.onDisconnect?() }
            }
        }
        try process.run()
        try input.fileHandleForWriting.write(contentsOf: JSONEncoder().encode(options) + Data([10]))
        let timeout = Task { [weak self] in
            try await Task.sleep(for: .seconds(120))
            if let self, !self.started && self.process.isRunning {
                self.timedOut = true
                await self.stop()
            }
        }
        defer { timeout.cancel() }
        for try await line in output.fileHandleForReading.bytes.lines {
            if let session = try? JSONDecoder().decode(Session.self, from: Data(line.utf8)) {
                guard !stopping, process.isRunning else { throw WorkspaceError.launch }
                // WebKit scopes drafts and local settings to the full origin, including the port.
                if let port = profile.port, port != session.port {
                    await stop()
                    throw WorkspaceError.portInUse(port)
                }
                if profile.port == nil { try workspace.update { $0.port = session.port } }
                started = true
                return session
            }
        }
        throw timedOut ? WorkspaceError.timedOut : WorkspaceError.launch
    }

    func updateConnections(_ connections: [String: String]) async throws {
        guard started, !stopping, process.isRunning else { throw WorkspaceError.launch }
        let message = try JSONEncoder().encode(["connections": connections])
        try input.fileHandleForWriting.write(contentsOf: message + Data([10]))
        for try await line in output.fileHandleForReading.bytes.lines {
            if line == "connectionsUpdated" { return }
            if line == "connectionsRejected" { break }
        }
        throw WorkspaceError.launch
    }

    func stop() async {
        if stopping { return }
        stopping = true
        try? input.fileHandleForWriting.close()
        guard process.isRunning else { return }
        let deadline = ContinuousClock.now + .seconds(5)
        while process.isRunning && ContinuousClock.now < deadline {
            try? await Task.sleep(for: .milliseconds(50))
        }
        if process.isRunning {
            process.terminate()
            try? await Task.sleep(for: .milliseconds(500))
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
        }
    }
}
