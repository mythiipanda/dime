import Foundation
import Security

enum Provider: String, CaseIterable, Codable, Identifiable {
    case none, gemini, nvidia, openrouter, local

    var id: Self { self }
    var name: String {
        switch self {
        case .none: "No model"
        case .gemini: "Google Gemini"
        case .nvidia: "NVIDIA NIM"
        case .openrouter: "OpenRouter"
        case .local: "Ollama on this Mac"
        }
    }

    var needsKey: Bool { self != .none && self != .local }
}

struct Warehouse: Codable, Equatable {
    let id: UUID
    let fileName: String
    let imported: Date

    func file(in directory: URL) -> URL {
        directory.appending(path: "Warehouse/\(id.uuidString)/warehouse.duckdb")
    }

    func removeCopy(in directory: URL) {
        let database = file(in: directory)
        let folder = database.deletingLastPathComponent()
        // Never follow a substituted directory or recursively remove user files.
        for path in [directory.appending(path: "Warehouse"), folder] {
            guard let attrs = try? FileManager.default.attributesOfItem(atPath: path.path),
                  attrs[.type] as? FileAttributeType == .typeDirectory else { return }
        }
        guard !FileManager.default.fileExists(atPath: database.path + ".wal") else { return }
        unlink(database.path)
        unlink(folder.appending(path: "warehouse-inventory.json").path)
        rmdir(folder.path)
    }
}

struct Preferences: Codable, Equatable {
    var provider = Provider.none
    var model = ""
    var warehouse: Warehouse?
    var useWarehouse = false
    var zoomPercent: Int?

    static let zoomLevels = [75] + Array(stride(from: 80, through: 200, by: 10))
    var zoom: Int {
        guard let zoomPercent, Self.zoomLevels.contains(zoomPercent) else { return 100 }
        return zoomPercent
    }
}

struct WorkspaceEntry: Codable, Identifiable, Equatable {
    let id: UUID
    let importedName: String?
    let port: UInt16?
    let preferences: Preferences
    let lastUsed: Date

    func directory(in root: URL) -> URL {
        importedName == nil ? root : root.appending(path: "Work-\(id.uuidString)")
    }

    // The service creates missing databases. Never turn a damaged copy into an empty workspace.
    func checkCopy(in root: URL) throws {
        guard importedName != nil else { return }
        let folder = directory(in: root)
        guard let attrs = try? folder.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]),
              attrs.isDirectory == true, attrs.isSymbolicLink == false else { throw WorkspaceError.missingCopy }
        for name in ["objects", "workspaces", "sources"] {
            let file = folder.appending(path: "\(name).sqlite3")
            guard let db = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
                  db.isRegularFile == true, db.isSymbolicLink == false, (db.fileSize ?? 0) > 0 else {
                throw WorkspaceError.missingCopy
            }
        }
    }
}

struct Profile: Codable, Equatable {
    private static let primary = "profile.json"
    private static let recovery = "profile.recovery.json"

    var client = UUID()
    var port: UInt16?
    var preferences = Preferences()
    var importedName: String?
    var previous: [WorkspaceEntry]?

    var current: WorkspaceEntry {
        WorkspaceEntry(id: client, importedName: importedName, port: port,
                       preferences: preferences, lastUsed: Date())
    }

    static func load(from directory: URL) throws -> Profile {
        let entries = Set(try FileManager.default.contentsOfDirectory(atPath: directory.path))
        func read(_ name: String) throws -> Profile? {
            guard entries.contains(name) else { return nil }
            let file = directory.appending(path: name)
            let attributes = try FileManager.default.attributesOfItem(atPath: file.path)
            guard attributes[.type] as? FileAttributeType == .typeRegular else { throw WorkspaceError.missingProfile }
            return try? JSONDecoder().decode(Profile.self, from: Data(contentsOf: file))
        }

        let saved = try read(primary)
        let backup = try read(recovery)
        if let profile = saved ?? backup {
            if saved == nil { try profile.write(to: directory.appending(path: primary)) }
            if backup != profile { try profile.write(to: directory.appending(path: recovery)) }
            return profile
        }

        // Only a new folder can be assigned a new owner. A different UUID hides all prior work.
        guard entries.isSubset(of: ["workspace.lock", ".DS_Store"]) else { throw WorkspaceError.missingProfile }
        let profile = Profile()
        try profile.write(to: directory.appending(path: recovery))
        try profile.write(to: directory.appending(path: primary))
        return profile
    }

    func save(in directory: URL) throws -> Bool {
        try write(to: directory.appending(path: Self.primary))
        // A committed import must never be rolled back because its mirror could not be updated.
        // On the next launch the primary wins and repairs a stale mirror.
        return (try? write(to: directory.appending(path: Self.recovery))) != nil
    }

    private func write(to file: URL) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let temporary = file.appendingPathExtension(UUID().uuidString)
        try encoder.encode(self).write(to: temporary, options: .withoutOverwriting)
        defer { unlink(temporary.path) }
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: temporary.path)
        guard rename(temporary.path, file.path) == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
    }
}

enum WorkspaceError: LocalizedError {
    case inUse
    case missingData
    case invalidWarehouse
    case warehouseInUse
    case missingCopy
    case missingProfile
    case keychain(OSStatus)
    case missingKey
    case portInUse(UInt16)
    case launch
    case unsaved
    case timedOut

    var errorDescription: String? {
        switch self {
        case .inUse: "This workspace is already open. Switch to the other Dime window or quit it first."
        case .missingData: "Choose a Dime warehouse file or switch back to imported sources in Settings."
        case .invalidWarehouse: "Dime couldn’t read NBA team ratings. Choose a complete Dime .duckdb file."
        case .warehouseInUse: "Close the app writing to this warehouse, then try again."
        case .missingCopy: "This workspace is missing data. Reopen another workspace or import a saved copy."
        case .missingProfile: "Dime can’t identify this workspace. Restore this folder’s profile.json from a Mac backup, then choose Try Again. Your saved work hasn’t been changed."
        case .keychain(let status):
            "Dime couldn’t access the saved key. \(SecCopyErrorMessageString(status, nil) as String? ?? "Check Keychain Access.")"
        case .missingKey: "Your model key is missing. Add it in Settings or choose No model."
        case .portInUse(let port):
            "Dime needs local port \(port) to reopen your drafts. Close the app using that port, then choose Try Again. If the port stays busy, restart your Mac."
        case .launch: "The local service stopped. Try again or review your settings."
        case .unsaved: "Finish the current edit, analysis or download before continuing."
        case .timedOut: "The local service took too long to start. Check the available disk space and try again."
        }
    }
}

struct Keychain {
    private let service: String

    init(service: String = "io.github.mythiipanda.dime.models") {
        self.service = service
    }

    private func query(_ account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
    }

    func contains(_ provider: Provider) -> Bool {
        provider.needsKey && SecItemCopyMatching(query(provider.rawValue) as CFDictionary, nil) == errSecSuccess
    }

    func read(_ provider: Provider) throws -> String? {
        guard provider.needsKey else { return nil }
        guard let data = try readData(provider.rawValue) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func connections() throws -> [String: String] {
        guard let data = try readData("connections") else { return [:] }
        return try JSONDecoder().decode([String: String].self, from: data)
    }

    func saveConnections(_ values: [String: String]) throws {
        if values.isEmpty {
            try remove("connections")
        } else {
            try store(JSONEncoder().encode(values), account: "connections", label: "Connected apps")
        }
    }

    private func readData(_ account: String) throws -> Data? {
        var request = query(account)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let result = SecItemCopyMatching(request as CFDictionary, &item)
        if result == errSecItemNotFound { return nil }
        guard result == errSecSuccess, let data = item as? Data else { throw WorkspaceError.keychain(result) }
        return data
    }

    func save(_ key: String, for provider: Provider) throws {
        try store(Data(key.utf8), account: provider.rawValue, label: provider.name)
    }

    private func store(_ data: Data, account: String, label: String) throws {
        let request = query(account)
        let attributes = [kSecValueData as String: data, kSecAttrLabel as String: "Dime · \(label)"] as [String: Any]
        var result = SecItemUpdate(request as CFDictionary, attributes as CFDictionary)
        if result == errSecItemNotFound {
            result = SecItemAdd(request.merging(attributes) { _, new in new } as CFDictionary, nil)
        }
        guard result == errSecSuccess else { throw WorkspaceError.keychain(result) }
    }

    func remove(_ provider: Provider) throws {
        try remove(provider.rawValue)
    }

    private func remove(_ account: String) throws {
        let result = SecItemDelete(query(account) as CFDictionary)
        guard result == errSecSuccess || result == errSecItemNotFound else { throw WorkspaceError.keychain(result) }
    }
}

final class Workspace {
    let root: URL
    var directory: URL { profile.current.directory(in: root) }
    private let lock: Int32
    private(set) var profile: Profile

    init(directory: URL) throws {
        self.root = directory
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        let fd = open(directory.appendingPathComponent("workspace.lock").path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw CocoaError(.fileWriteNoPermission) }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
            close(fd)
            throw WorkspaceError.inUse
        }
        do {
            profile = try Profile.load(from: directory)
            lock = fd
        } catch {
            close(fd)
            throw error
        }
    }

    deinit { close(lock) }

    @discardableResult
    func update(_ changes: (inout Profile) -> Void) throws -> Bool {
        var next = profile
        changes(&next)
        let mirrored = try next.save(in: root)
        profile = next
        return mirrored
    }

    // Switch the profile atomically. Each workspace keeps its own data, WebKit identity and preferences.
    func activate(_ entry: WorkspaceEntry) throws {
        guard entry.id != profile.client else { return }
        try entry.checkCopy(in: root)
        try update { next in
            next.previous = [next.current] + (next.previous ?? []).filter { $0.id != entry.id }
            next.client = entry.id
            next.preferences = entry.preferences
            next.port = entry.port
            next.importedName = entry.importedName
        }
    }

    // Return the old copy only when neither profile needs it. The caller waits for the service to restart.
    @MainActor
    func savePreferences(_ preferences: Preferences, warehouseFile: URL?, resources: URL,
                         saveCredentials: () throws -> Void) async throws -> Warehouse? {
        let previous = profile.preferences.warehouse
        var next = preferences
        next.warehouse = previous
        if let warehouseFile, next.useWarehouse {
            next.warehouse = try await Task.detached(priority: .userInitiated) { [directory] in
                try Workspace.importWarehouse(warehouseFile, into: directory, resources: resources, previous: previous)
            }.value
        }
        let replaced = next.warehouse?.id != previous?.id
        do {
            try saveCredentials()
            let mirrored = try update { $0.preferences = next }
            return replaced && mirrored ? previous : nil
        } catch {
            if replaced { next.warehouse?.removeCopy(in: directory) }
            throw error
        }
    }

    private static func importWarehouse(_ input: URL, into directory: URL, resources: URL,
                                        previous: Warehouse?) throws -> Warehouse {
        let fm = FileManager.default
        let attributes = try input.resourceValues(forKeys: [
            .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .fileResourceIdentifierKey
        ])
        guard attributes.isRegularFile == true, attributes.isSymbolicLink != true,
              (attributes.fileSize ?? 0) > 0 else { throw WorkspaceError.invalidWarehouse }
        guard !fm.fileExists(atPath: input.path + ".wal") else { throw WorkspaceError.warehouseInUse }
        let parent = directory.appending(path: "Warehouse")
        if !fm.fileExists(atPath: parent.path) {
            try fm.createDirectory(at: parent, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        }
        guard try fm.attributesOfItem(atPath: parent.path)[.type] as? FileAttributeType == .typeDirectory
        else { throw WorkspaceError.invalidWarehouse }
        if let previous {
            let current = previous.file(in: directory)
            let old = try? current.resourceValues(forKeys: [.fileResourceIdentifierKey])
            if input.standardizedFileURL == current.standardizedFileURL ||
                attributes.fileResourceIdentifier?.isEqual(old?.fileResourceIdentifier) == true {
                try validateWarehouse(current, in: directory, resources: resources)
                return previous
            }
        }
        let data = Warehouse(id: UUID(), fileName: input.lastPathComponent, imported: Date())
        let target = data.file(in: directory)
        try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: false,
                               attributes: [.posixPermissions: 0o700])
        do {
            try fm.copyItem(at: input, to: target)
            let copy = try fm.attributesOfItem(atPath: target.path)
            guard copy[.type] as? FileAttributeType == .typeRegular, copy[.size] as? Int == attributes.fileSize
            else { throw WorkspaceError.invalidWarehouse }
            try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: target.path)
            guard !fm.fileExists(atPath: input.path + ".wal") else { throw WorkspaceError.warehouseInUse }
            try validateWarehouse(target, in: directory, resources: resources)
            return data
        } catch {
            data.removeCopy(in: directory)
            throw error
        }
    }

    private static func validateWarehouse(_ file: URL, in directory: URL, resources: URL) throws {
        let validator = Process()
        validator.executableURL = resources.appending(path: "python/bin/python3.11")
        validator.arguments = ["-I", "-B", resources.appendingPathComponent("check_warehouse.py").path, file.path]
        validator.environment = ["PATH": "/usr/bin:/bin", "HOME": directory.path]
        validator.standardError = FileHandle.nullDevice
        try validator.run()
        validator.waitUntilExit()
        guard validator.terminationStatus == 0 else { throw WorkspaceError.invalidWarehouse }
    }
}
