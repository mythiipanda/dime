import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct SettingsChange {
    var preferences: Preferences
    var warehouseFile: URL?
    var key = ""
    var forgetKey = false
}

struct SettingsView: View {
    @State var change: SettingsChange
    let directory: URL
    let hasKey: (Provider) -> Bool
    let apply: (SettingsChange) async throws -> Void
    let close: () -> Void
    @State private var error: String?
    @State private var saving = false
    @State private var storedKey = false
    @State private var installed: [String] = []
    @State private var localStatus = ""
    @State private var verifiedModel: String?
    @State private var refresh = 0
    @State private var checking = false

    private var provider: Provider { change.preferences.provider }
    private var usable: Bool {
        if change.preferences.useWarehouse && change.warehouseFile == nil && change.preferences.warehouse == nil {
            return false
        }
        if provider.needsKey {
            return storedKey || !change.key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        return provider != .local || (!checking && verifiedModel == change.preferences.model)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Settings").font(.title2.bold())
                Spacer()
            }.padding([.top, .horizontal], 24)
            Form {
                modelSection
                warehouseSection
                Section {
                    LabeledContent("Workspace") {
                        Button("Show in Finder") { NSWorkspace.shared.open(directory) }
                    }
                } footer: {
                    note("Dime saves your projects, notebooks and imports in this folder.")
                }
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .onChange(of: provider, initial: true) { _, next in
                storedKey = hasKey(next)
                change.key = ""
                change.forgetKey = false
                verifiedModel = nil
                error = nil
            }
            Divider()
            HStack(spacing: 12) {
                if saving {
                    ProgressView().controlSize(.small)
                    Text(change.warehouseFile == nil ? "Saving…" : "Checking warehouse…")
                        .font(.callout).foregroundStyle(.secondary)
                } else if let error {
                    Text(error).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                } else {
                    Text("Saving will reopen the workspace.").font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                Button("Cancel", action: close).keyboardShortcut(.cancelAction)
                Button("Save") {
                    saving = true
                    Task {
                        defer { saving = false }
                        do { try await apply(change) }
                        catch { self.error = error.localizedDescription }
                    }
                }.keyboardShortcut(.defaultAction).disabled(!usable)
            }
            .padding(16)
        }
        .disabled(saving)
        .frame(width: 536, height: 512)
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.callout)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 8)
    }

    private var modelSection: some View {
        Section {
            Picker("Model provider", selection: $change.preferences.provider) {
                ForEach(Provider.allCases) { option in Text(option.name).tag(option) }
            }
            if provider.needsKey {
                if change.forgetKey {
                    LabeledContent("Remove key from all workspaces on save") {
                        Button("Undo") { change.forgetKey = false }
                    }
                } else {
                    HStack {
                        SecureField("API key", text: $change.key, prompt: Text(storedKey ? "Saved in Keychain" : "Paste a key"))
                        if storedKey {
                            Button("Remove", role: .destructive) {
                                change.key = ""
                                change.forgetKey = true
                            }
                        }
                    }
                }
            } else if provider == .local {
                localPicker
            }
        } header: {
            Text("Ask Dime")
        } footer: {
            switch provider {
            case .none: note("Explore your files, run queries and save dashboards without a model.")
            case .local: note(localStatus)
            default: note("All workspaces on this Mac share this key in Keychain. Ask may send evidence from any project in this workspace to the provider. Charges may apply.")
            }
        }
    }

    private var localPicker: some View {
        HStack {
            if installed.isEmpty {
                LabeledContent("Model", value: checking ? "Checking Ollama…" : "No models available")
            } else {
                let model = change.preferences.model
                let selected = installed.contains(model)
                HStack(spacing: 8) {
                    Text("Model").fixedSize()
                    Spacer(minLength: 0)
                    Menu {
                        Picker("Model", selection: Binding(
                            get: { selected ? model : "" },
                            set: { change.preferences.model = $0; verifiedModel = nil; refresh += 1 }
                        )) {
                            if !selected { Text("Choose a model").tag("") }
                            ForEach(installed, id: \.self) { name in Text(name).tag(name) }
                        }.pickerStyle(.inline)
                    } label: {
                        Text(selected ? Ollama.label(model, among: installed) : "Choose a model")
                            .lineLimit(1).truncationMode(.middle)
                            .frame(maxWidth: .infinity, alignment: .trailing)
                    }
                    .menuStyle(.borderlessButton)
                    .accessibilityLabel("Model")
                    .accessibilityValue(selected ? model : "Choose a model")
                    .help(selected ? model : "Choose an installed model")
                }
            }
            if checking { ProgressView().controlSize(.small) }
            else {
                Button("Refresh models", systemImage: "arrow.clockwise") { refresh += 1 }
                    .labelStyle(.iconOnly).help("Refresh models")
            }
        }
        .task(id: refresh) { await checkLocalModels() }
    }

    private func checkLocalModels() async {
        checking = true
        verifiedModel = nil
        localStatus = "Looking for models on this Mac."
        defer { if !Task.isCancelled { checking = false } }
        do {
            let names = try await Ollama.installedModels()
            try Task.checkCancellation()
            installed = names
            guard !names.isEmpty else {
                localStatus = "Install a local model with tool support in Ollama, then refresh the list."
                return
            }
            if change.preferences.model.isEmpty && names.count == 1 { change.preferences.model = names[0] }
            let selected = change.preferences.model
            guard names.contains(selected) else {
                localStatus = selected.isEmpty ? "Choose an installed model that supports tool calls."
                    : "Your saved model isn’t installed. Choose another or refresh the list."
                return
            }
            let supported = try await Ollama.supportsTools(selected)
            try Task.checkCancellation()
            guard supported else {
                localStatus = "Ollama didn’t report tool support for this model. Choose another model to use Ask."
                return
            }
            verifiedModel = selected
            localStatus = "This model supports tools. Dime sends questions to Ollama on this Mac."
        } catch {
            if Task.isCancelled { return }
            installed = []
            localStatus = "Couldn’t reach Ollama. Open it on this Mac and refresh the list."
        }
    }

    private var warehouseSection: some View {
        Section {
            Toggle("Use an NBA warehouse", isOn: $change.preferences.useWarehouse)
            if change.preferences.useWarehouse {
                LabeledContent {
                    Button("Choose file…", action: chooseWarehouse)
                } label: {
                    Text(change.warehouseFile?.lastPathComponent ?? change.preferences.warehouse?.fileName ?? "No file selected")
                        .lineLimit(1).truncationMode(.middle)
                }
            }
        } header: {
            Text("Basketball data")
        } footer: {
            if !change.preferences.useWarehouse {
                note("Use your own files and film notes. Add a warehouse to access NBA tools.")
            } else if let active = change.preferences.warehouse, change.warehouseFile == nil {
                note("Imported \(active.imported.formatted(date: .abbreviated, time: .shortened)). Choose a newer copy to refresh it.")
            } else {
                note("Choose a Dime .duckdb file. Dime checks it and saves a copy in your workspace.")
            }
        }
    }

    private func chooseWarehouse() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "duckdb") ?? .data]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Use warehouse"
        if panel.runModal() == .OK, let file = panel.url {
            change.warehouseFile = file
            error = nil
        }
    }
}
