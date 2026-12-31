import Foundation

@main
private enum ProfileTests {
    static func main() {
        do { try run() }
        catch { print(error); exit(EXIT_FAILURE) }
    }

    private static func run() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appending(path: "DimeProfiles-\(UUID().uuidString)")
        try fm.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: root) }

        func folder(_ name: String) throws -> URL {
            let dir = root.appending(path: name)
            try fm.createDirectory(at: dir, withIntermediateDirectories: false)
            return dir
        }
        func check(_ condition: @autoclosure () throws -> Bool, _ message: String) throws {
            if try !condition() { throw Failure(message: message) }
        }
        func expectRecoveryError(_ dir: URL) throws {
            do { _ = try Workspace(directory: dir) }
            catch let error as WorkspaceError where error.localizedDescription.contains("profile.json") { return }
            throw Failure(message: "A populated workspace opened without a valid profile.")
        }

        let decoder = JSONDecoder()
        let catalog = try decoder.decode(Ollama.Catalog.self, from: Data("""
            {"models":[{"name":"analyst:12b"},{"name":"analyst:2b"},{"name":"analyst:2b"},
                       {"name":"remote:cloud"},{"name":"hosted:40b-cloud"},{"name":"alias","remote_host":"remote"},
                       {"name":"proxy","remote_model":"upstream"},{"name":""}]}
            """.utf8))
        try check(catalog.installed == ["analyst:2b", "analyst:12b"], "Model list includes remote or duplicate entries.")
        let models = ["a/draft:2b", "b/draft:2b", "org/bench:9b", "bench:9b", "local/research:7b"]
        try check(Ollama.label("local/research:7b", among: models) == "research:7b", "The model selector lost its tag.")
        for name in models.dropLast() {
            try check(Ollama.label(name, among: models) == name, "The model selector hid an ambiguous name.")
        }
        func canAsk(_ response: String) throws -> Bool {
            try decoder.decode(Ollama.Features.self, from: Data(response.utf8)).supportsAsk
        }
        try check(try canAsk(#"{"capabilities":["completion","tools"]}"#), "Installed tool model was rejected.")
        for response in [#"{}"#, #"{"capabilities":["completion"]}"#,
                         #"{"capabilities":["tools"],"remote_host":"remote"}"#,
                         #"{"capabilities":["tools"],"remote_model":"upstream"}"#] {
            try check(try !canAsk(response), "Ollama must provide local tool support before enabling Ask.")
        }

        let dir = try folder("Analyst")
        let main = dir.appending(path: "profile.json")
        let mirror = dir.appending(path: "profile.recovery.json")
        let malformed = Data("{".utf8)
        let original: UUID
        let copy = WorkspaceEntry(id: UUID(), importedName: "Scouting", port: 47867,
                                  preferences: Preferences(), lastUsed: Date())
        for value in [0, 74, 123, 201] {
            try check(Preferences(zoomPercent: value).zoom == 100, "Invalid page zoom was applied.")
        }
        do {
            let workspace = try Workspace(directory: dir)
            original = workspace.profile.client
            for file in [main, mirror] {
                let attributes = try fm.attributesOfItem(atPath: file.path)
                try check(attributes[.posixPermissions] as? Int == 0o600, "The profile must be private.")
            }
            do {
                _ = try Workspace(directory: dir)
                throw Failure(message: "A concurrent launch obtained the workspace lock.")
            } catch WorkspaceError.inUse {}
            try workspace.update {
                $0.port = 47866
                $0.preferences.model = "local-model"
                $0.preferences.zoomPercent = 120
            }
            let imported = copy.directory(in: dir)
            try fm.createDirectory(at: imported, withIntermediateDirectories: false)
            for name in ["objects", "workspaces", "sources"] {
                // Identity recovery must not read or infer an owner from store contents.
                try Data("opaque".utf8).write(to: imported.appending(path: "\(name).sqlite3"))
            }
            try workspace.activate(copy)
            try check(workspace.profile.client == copy.id, "Import did not switch profiles.")
            try check(workspace.profile.preferences.zoom == 100, "The imported workspace inherited the page zoom.")
        }

        try fm.removeItem(at: main)
        do {
            let restored = try Workspace(directory: dir)
            try check(restored.profile.client == copy.id && restored.directory == copy.directory(in: dir),
                      "A missing primary profile lost the active import.")
            try check(try Data(contentsOf: main) == Data(contentsOf: mirror), "Primary repair failed.")
            guard let previous = restored.profile.previous?.first, previous.id == original else {
                throw Failure(message: "The original workspace is missing.")
            }
            try restored.activate(previous)
        }

        try malformed.write(to: main)
        do {
            let restored = try Workspace(directory: dir)
            try check(restored.profile.client == original && restored.profile.port == 47866 &&
                      restored.profile.preferences.model == "local-model" && restored.profile.preferences.zoom == 120 &&
                      restored.profile.previous?.first?.id == copy.id,
                      "Malformed profile recovery lost the identity, settings or prior workspace.")
            let saved = try Data(contentsOf: mirror)
            try fm.moveItem(at: main, to: dir.appending(path: "hold"))
            try fm.createDirectory(at: main, withIntermediateDirectories: false)
            try check((try? restored.activate(copy)) == nil, "Switched workspaces despite a failed write.")
            try check(restored.profile.client == original, "A failed write changed the active identity.")
            try check(try Data(contentsOf: mirror) == saved, "A failed write replaced the last recoverable profile.")
        }

        let legacy = try folder("Legacy")
        let legacyFile = legacy.appending(path: "profile.json")
        let legacyCopy = legacy.appending(path: "profile.recovery.json")
        let bytes = Data("""
            {"client":"\(original.uuidString)","preferences":{"provider":"none","model":"","useWarehouse":false}}
            """.utf8)
        try bytes.write(to: legacyFile)
        try check(try Workspace(directory: legacy).profile.client == original, "Legacy identity changed.")
        try check(try Workspace(directory: legacy).profile.preferences.zoom == 100, "Legacy page zoom was not 100%.")
        try check(try Data(contentsOf: legacyFile) == bytes, "Opening a legacy workspace rewrote its profile.")
        try check(fm.fileExists(atPath: legacyCopy.path), "A legacy profile was not protected.")
        try malformed.write(to: legacyCopy)
        try check(try Workspace(directory: legacy).profile.client == original, "A bad recovery file overrode a valid profile.")
        try fm.removeItem(at: legacyFile)
        try check(try Workspace(directory: legacy).profile.client == original, "A damaged recovery file was not repaired.")
        try JSONEncoder().encode(Profile()).write(to: legacyCopy)
        try check(try Workspace(directory: legacy).profile.client == original, "A stale mirror overrode the primary.")
        try check(try Data(contentsOf: legacyFile) == Data(contentsOf: legacyCopy), "A stale mirror was not repaired.")

        try malformed.write(to: legacyFile)
        try malformed.write(to: legacyCopy)
        try expectRecoveryError(legacy)
        try check(try Data(contentsOf: legacyFile) == malformed && Data(contentsOf: legacyCopy) == malformed,
                  "Unrecoverable files were overwritten.")
        let missing = try folder("Missing")
        try Data("old work".utf8).write(to: missing.appending(path: "workspaces.sqlite3"))
        try expectRecoveryError(missing)
        try check(!fm.fileExists(atPath: missing.appending(path: "profile.json").path), "Minted a new owner over old data.")

        print("Profile recovery, page zoom, imported identities, failed writes and concurrent launch checks passed.")
    }

    private struct Failure: Error { let message: String }
}
