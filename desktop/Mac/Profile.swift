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
}

struct Preferences: Codable, Equatable {
    var provider = Provider.none
    var model = ""
    var warehouse: Warehouse?
    var useWarehouse = false
}

struct Profile: Codable {
    let client: UUID
    var port: UInt16?
    var preferences = Preferences()

    init() {
        client = UUID()
    }

    static func load(from directory: URL) throws -> Profile {
        let file = directory.appendingPathComponent("profile.json")
        if FileManager.default.fileExists(atPath: file.path) {
            return try JSONDecoder().decode(Profile.self, from: Data(contentsOf: file))
        }
        let profile = Profile()
        try profile.save(in: directory)
        return profile
    }

    func save(in directory: URL) throws {
        let file = directory.appendingPathComponent("profile.json")
        try JSONEncoder().encode(self).write(to: file, options: .atomic)
    }
}

enum WorkspaceError: LocalizedError {
    case inUse
    case missingData
    case keychain(OSStatus)
    case missingKey
    case launch
    case unsaved
    case timedOut

    var errorDescription: String? {
        switch self {
        case .inUse: "This workspace is already open. Switch to the other Dime window or quit it first."
        case .missingData: "Choose a Dime warehouse file or switch back to imported sources in Settings."
        case .keychain(let status):
            "Dime couldn’t access the saved key. \(SecCopyErrorMessageString(status, nil) as String? ?? "Check Keychain Access.")"
        case .missingKey: "Your model key is missing. Add it in Settings or choose No model."
        case .launch: "The local service stopped. Try again or check your warehouse in Settings."
        case .unsaved: "Finish the current edit, analysis or download before saving settings."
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
    let directory: URL
    private let lock: Int32
    private(set) var profile: Profile

    init(directory: URL) throws {
        self.directory = directory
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

    func update(_ changes: (inout Profile) -> Void) throws {
        var next = profile
        changes(&next)
        try next.save(in: directory)
        profile = next
    }

    static func importWarehouse(_ input: URL, into directory: URL, resources: URL) throws -> Warehouse {
        let attributes = try input.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard attributes.isRegularFile == true, attributes.isSymbolicLink != true, (attributes.fileSize ?? 0) > 0,
              !FileManager.default.fileExists(atPath: input.path + ".wal") else { throw WorkspaceError.missingData }
        let validator = Process()
        validator.executableURL = resources.appending(path: "python/bin/python3.11")
        validator.arguments = ["-I", "-B", resources.appendingPathComponent("check_warehouse.py").path, input.path]
        validator.environment = ["PATH": "/usr/bin:/bin", "HOME": directory.path]
        validator.standardError = FileHandle.nullDevice
        try validator.run()
        validator.waitUntilExit()
        guard validator.terminationStatus == 0 else { throw WorkspaceError.missingData }
        let data = Warehouse(id: UUID(), fileName: input.lastPathComponent, imported: Date())
        let folder = directory.appending(path: "Warehouse/\(data.id.uuidString)")
        let target = folder.appendingPathComponent("warehouse.duckdb")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        try FileManager.default.copyItem(at: input, to: target)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: target.path)
        return data
    }
}
