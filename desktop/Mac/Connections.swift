import SwiftUI

enum ConnectionProvider: String, CaseIterable {
    case google, slack, notion

    var label: String {
        switch self {
        case .google: "Drive & Sheets"
        case .slack: "Slack"
        case .notion: "Notion"
        }
    }

    var readHelp: String {
        switch self {
        case .google: "Import a Drive file, a Google Doc or a range of cells from a spreadsheet."
        case .slack: "Import the message at a Slack link, including a specific reply."
        case .notion: "Import the text of a page you’ve shared with your connection."
        }
    }

    var writeHelp: String {
        switch self {
        case .google: "Save text in Drive or append a row in Sheets."
        case .slack: "Post a plain text message to a channel."
        case .notion: "Add a paragraph at the end of a page."
        }
    }
}

struct ConnectionChanges {
    var entries: [String: String] = [:]
    var removed: Set<String> = []

    var replacements: [String: String] {
        entries.mapValues { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.value.isEmpty }
    }

    var invalid: Bool {
        replacements.values.contains { token in
            token.utf8.count > 8192 || token.utf8.contains { !(33...126).contains($0) }
        }
    }

    func applied(to saved: [String: String]) -> [String: String] {
        var tokens = saved
        for name in removed { tokens.removeValue(forKey: name) }
        return tokens.merging(replacements) { _, new in new }
    }
}

struct ConnectionsView: View {
    @State var provider: ConnectionProvider
    let saved: Set<String>
    let apply: (ConnectionChanges) async throws -> Void
    let close: () -> Void
    @State private var changes = ConnectionChanges()
    @State private var saving = false
    @State private var issue: String?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Connections").font(.title2.bold())
                Spacer()
                Link("Setup guide", destination: URL(string: "https://github.com/mythiipanda/dime/blob/main/INTEGRATIONS.md#configure-a-provider")!)
            }.padding([.top, .horizontal], 24)
            Picker("Service", selection: $provider) {
                ForEach(ConnectionProvider.allCases, id: \.self) { item in
                    Text(item.label).tag(item)
                }
            }
            .labelsHidden().pickerStyle(.segmented)
            .padding(.top, 16).padding(.horizontal, 24)
            Form {
                credential("Read token", key: provider.rawValue, help: provider.readHelp)
                credential("Write token", key: provider.rawValue + "Write", help: provider.writeHelp + " Dime asks before sending.")
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            Divider()
            HStack(spacing: 12) {
                if saving {
                    ProgressView().controlSize(.small)
                } else if changes.invalid {
                    Text("Paste just the token, without spaces or a Bearer prefix.").foregroundStyle(.red)
                } else if let issue {
                    Text(issue).foregroundStyle(.red).lineLimit(3)
                } else {
                    Text("All workspaces on this Mac share the tokens in Keychain.").foregroundStyle(.secondary)
                }
                Spacer()
                Button("Cancel", action: close).keyboardShortcut(.cancelAction)
                Button("Save") {
                    saving = true
                    Task {
                        defer { saving = false }
                        do { try await apply(changes) }
                        catch { issue = error.localizedDescription }
                    }
                }
                .keyboardShortcut(.defaultAction)
                .disabled(changes.invalid || (changes.removed.isEmpty && changes.replacements.isEmpty))
            }
            .padding(16)
        }
        .frame(width: 536, height: 368)
        .disabled(saving)
    }

    private func credential(_ title: String, key: String, help: String) -> some View {
        Section {
            if changes.removed.contains(key) {
                LabeledContent(title + " will be removed from all workspaces") {
                    Button("Undo") { changes.removed.remove(key) }
                }
            } else {
                HStack {
                    SecureField(title, text: Binding(
                        get: { changes.entries[key, default: ""] },
                        set: {
                            changes.entries[key] = $0
                            issue = nil
                        }
                    ), prompt: Text(saved.contains(key) ? "Saved in Keychain" : "Paste a token"))
                        .id(key)
                    if saved.contains(key) {
                        Button("Remove", role: .destructive) {
                            changes.entries[key] = ""
                            changes.removed.insert(key)
                        }
                    }
                }
            }
        } footer: {
            Text(help)
                .font(.callout).foregroundStyle(.secondary)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 8)
        }
    }
}
