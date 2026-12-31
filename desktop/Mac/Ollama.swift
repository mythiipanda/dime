import Foundation

enum Ollama {
    struct Catalog: Decodable {
        struct Model: Decodable {
            let name: String
            let remote_host: String?
            let remote_model: String?
        }
        let models: [Model]

        var installed: [String] {
            let local = models.filter {
                let name = $0.name.lowercased()
                return !name.isEmpty && $0.remote_host == nil && $0.remote_model == nil
                    && !name.hasSuffix(":cloud") && !name.hasSuffix("-cloud")
            }
            return Set(local.map(\.name)).sorted { $0.localizedStandardCompare($1) == .orderedAscending }
        }
    }

    struct Features: Decodable {
        let capabilities: [String]?
        let remote_host: String?
        let remote_model: String?

        var supportsAsk: Bool {
            remote_host == nil && remote_model == nil && capabilities?.contains("tools") == true
        }
    }

    private final class LocalOnly: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }
    }

    private static let client = URLSession(configuration: .ephemeral, delegate: LocalOnly(), delegateQueue: nil)

    static func label(_ name: String, among models: [String]) -> String {
        guard let part = name.split(separator: "/").last, part != name else { return name }
        let suffix = "/" + part
        return models.contains { $0 != name && ($0 == part || $0.hasSuffix(suffix)) } ? name : String(part)
    }

    static func canReconnect(_ model: String) async -> Bool {
        guard let installed = try? await installedModels(), installed.contains(model) else { return false }
        return (try? await supportsTools(model)) == true
    }

    static func installedModels() async throws -> [String] {
        let catalog: Catalog = try await request("tags")
        return catalog.installed
    }

    static func supportsTools(_ name: String) async throws -> Bool {
        let features: Features = try await request("show", model: name)
        return features.supportsAsk
    }

    private static func request<Response: Decodable>(_ endpoint: String, model: String? = nil) async throws -> Response {
        let url = URL(string: "http://127.0.0.1:11434/api/")!.appending(path: endpoint)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
        if let model {
            request.httpMethod = "POST"
            request.httpBody = try JSONEncoder().encode(["model": model])
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await client.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return try JSONDecoder().decode(Response.self, from: data)
    }
}
