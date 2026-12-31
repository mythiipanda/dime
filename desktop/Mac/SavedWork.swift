import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct SavedWork: Sendable {
    static let fileType = UTType(filenameExtension: "dimework", conformingTo: .data) ?? .data

    struct Summary: Decodable, Sendable {
        let created: Date
        let bytes, projects, sources, sourceVersions, items, versions: Int
        let notebooks, dashboards, boards, reports: Int
        let digest: String
    }

    struct Issue: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    let resources: URL
    let file: URL

    func inspect() async throws -> Summary {
        try await run("inspect")
    }

    func export(from directory: URL, client: UUID) async throws -> Summary {
        try await run("export", [directory.path, client.uuidString.lowercased()])
    }

    func save(to destination: URL, outside root: URL) async throws {
        try await Task.detached(priority: .userInitiated) {
            let path = destination.resolvingSymlinksInPath().standardizedFileURL.path
            let directory = root.resolvingSymlinksInPath().standardizedFileURL.path
            guard !path.hasPrefix(directory + "/") else {
                throw Issue(message: "Choose a location outside Dime’s workspace folder.")
            }
            guard !FileManager.default.fileExists(atPath: path) else {
                throw Issue(message: "Choose a new filename to keep your earlier export.")
            }
            try FileManager.default.copyItem(at: file, to: destination)
        }.value
    }

    @MainActor
    func openCopy(in workspace: Workspace, preview: Summary) async throws {
        let entry = WorkspaceEntry(id: UUID(), importedName: file.deletingPathExtension().lastPathComponent,
                                   port: nil, preferences: Preferences(), lastUsed: Date())
        let folder = entry.directory(in: workspace.root)
        _ = try await run("import", [folder.path, entry.id.uuidString.lowercased(), preview.digest])
        do {
            try workspace.activate(entry)
        } catch {
            // Only the newly created copy can be removed. The prior workspace remains active.
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }

    private func run(_ action: String, _ arguments: [String] = []) async throws -> Summary {
        try await Task.detached(priority: .userInitiated) {
            let process = Process()
            let output = Pipe()
            process.executableURL = resources.deletingLastPathComponent().appending(path: "MacOS/node")
            process.arguments = ["--max-old-space-size=384", resources.appending(path: "backend/analyst/saved-work.mjs").path,
                                 action, file.path] + arguments
            process.currentDirectoryURL = resources
            process.environment = ["PATH": "/usr/bin:/bin"]
            process.standardInput = FileHandle.nullDevice
            process.standardOutput = output
            process.standardError = FileHandle.nullDevice
            try process.run()
            process.waitUntilExit()
            switch process.terminationStatus {
            case 0:
                let decoder = JSONDecoder()
                decoder.dateDecodingStrategy = .millisecondsSince1970
                return try decoder.decode(Summary.self, from: output.fileHandleForReading.readDataToEndOfFile())
            case 3: throw Issue(message: "This file exceeds the 64 MB limit for saved work.")
            case 4: throw Issue(message: "Create a project or save an analysis before exporting.")
            case 5: throw Issue(message: "The file changed after you opened it. Choose it again to review the new contents.")
            default:
                throw Issue(message: action == "export"
                    ? "Dime couldn’t export all your saved work. Check your sources and available storage."
                    : "Dime couldn’t open this file. Choose a valid Dime export and check your available storage.")
            }
        }.value
    }
}

struct SavedWorkSheet: View {
    let importing: Bool
    let name: String
    let prepare: () async throws -> SavedWork.Summary
    let confirm: (SavedWork.Summary) async throws -> Void
    let close: () -> Void
    @State private var summary: SavedWork.Summary?
    @State private var issue: String?
    @State private var busy = true

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(importing ? "Import Saved Work" : "Export Saved Work").font(.title2.bold())
                Text(name).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
            }
            if let summary {
                details(summary)
                Text(importing
                     ? "Only open files you trust. This copy can use your connected apps on this Mac. Its model and warehouse start off. To go back, choose File → Reopen Workspace."
                     : "This file includes saved text, data rows and version history. It isn’t encrypted. Keep it somewhere private.")
                    .fixedSize(horizontal: false, vertical: true)
                Text("The file excludes chats, drafts, watchlists, keys, settings, original files, videos and the NBA warehouse.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            if let issue {
                HStack(alignment: .firstTextBaseline) {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange).accessibilityHidden(true)
                    Text(issue).fixedSize(horizontal: false, vertical: true)
                }
            }
            Divider()
            HStack(spacing: 12) {
                if busy {
                    ProgressView().controlSize(.small)
                    Text(summary == nil ? "Checking saved work…" : importing ? "Opening workspace…" : "Saving…")
                        .font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                Button(summary == nil && !busy ? "Close" : "Cancel", action: close).keyboardShortcut(.cancelAction)
                if let summary {
                    Button(importing ? "Import and Open" : "Save As…") {
                        busy = true
                        issue = nil
                        Task {
                            defer { busy = false }
                            do { try await confirm(summary) }
                            catch { issue = error.localizedDescription }
                        }
                    }.keyboardShortcut(.defaultAction)
                }
            }.disabled(busy)
        }
        .padding(24)
        .frame(width: 480, alignment: .leading)
        .task {
            do { summary = try await prepare() }
            catch { issue = error.localizedDescription }
            busy = false
        }
    }

    private func row(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label)
            Spacer()
            Text(value)
        }.accessibilityElement(children: .combine)
    }

    private func details(_ summary: SavedWork.Summary) -> some View {
        let other = summary.items - summary.notebooks - summary.boards - summary.reports
        return VStack(spacing: 8) {
            row(summary.created.formatted(date: .abbreviated, time: .shortened),
                ByteCountFormatter.string(fromByteCount: Int64(summary.bytes), countStyle: .file))
                .foregroundStyle(.secondary)
            Divider()
            row("Projects", summary.projects.formatted())
            row("Sources", summary.sources.formatted())
            if summary.sourceVersions > summary.sources {
                row("Source versions", summary.sourceVersions.formatted())
            }
            row("Notebooks", summary.notebooks.formatted())
            row("Dashboards", summary.dashboards.formatted())
            row("Boards", summary.boards.formatted())
            row("Reports", summary.reports.formatted())
            if other > 0 { row("Other saved items", other.formatted()) }
        }.monospacedDigit().padding(16).background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
    }
}
