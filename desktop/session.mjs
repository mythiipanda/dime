import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { dirname, join } from "node:path";

const loopback = "127.0.0.1";
const apiPrefix = "/_dime/";

function accept(req, host, credential) {
  if (req.headers.host !== host) return false;
  if (req.headers.origin && req.headers.origin !== "http://" + host) return false;
  return req.headers.cookie?.split(";").some(value => value.trim() === "dime_session=" + credential);
}

export async function startSession(preferredPort, load) {
  const credential = randomBytes(32).toString("hex");
  let routes;
  const server = createServer((req, res) => {
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("cross-origin-resource-policy", "same-origin");
    if (!routes || !accept(req, host, credential)) {
      res.writeHead(403, { "cache-control": "no-store" }).end();
      return;
    }
    if (req.url.startsWith(apiPrefix)) {
      req.url = req.url.slice(apiPrefix.length - 1);
      delete req.headers.cookie;
      routes.api(req, res);
      return;
    }
    res.setHeader("content-security-policy", [
      "default-src 'self'", "frame-ancestors 'none'", "frame-src 'none'", "base-uri 'self'",
      "form-action 'self'", "object-src 'none'", "connect-src 'self'", "img-src 'self' data: blob: https:",
      "font-src 'self' data:", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
      "worker-src 'self' blob:", "media-src 'self' blob:",
    ].join("; "));
    routes.page(req, res);
  });

  const listen = async port => {
    server.listen({ port, host: loopback });
    await once(server, "listening");
  };
  try {
    await listen(preferredPort || 0);
  } catch (error) {
    if (!preferredPort || error.code !== "EADDRINUSE") throw error;
    await listen(0);
  }
  const { port } = server.address();
  const host = loopback + ":" + port;
  const origin = "http://" + host;
  try {
    routes = await load(origin);
  } catch (error) {
    server.close();
    server.closeAllConnections();
    throw error;
  }
  return {
    port, credential,
    async close() {
      server.close();
      server.closeAllConnections();
      await routes.close();
    },
  };
}

export function dataPaths(directory, warehouse) {
  return {
    DIME_IMPORTS_ONLY: warehouse ? "0" : "1",
    DIME_WAREHOUSE: warehouse || "",
    DIME_WAREHOUSE_INVENTORY: join(warehouse ? dirname(warehouse) : directory, "warehouse-inventory.json"),
    DIME_STATE_DB: join(directory, "state.duckdb"),
    DIME_PROJECT_STORE: join(directory, "projects.sqlite3"),
    DIME_WORKSPACE_STORE: join(directory, "workspaces.sqlite3"),
    DIME_OBJECT_STORE: join(directory, "objects.sqlite3"),
    DIME_INTEGRATION_STORE: join(directory, "sources.sqlite3"),
    DIME_CONVERSATION_STORE: join(directory, "conversations.sqlite3"),
    DIME_EVIDENCE_CACHE_STORE: join(directory, "evidence-cache.sqlite3"),
    DIME_RUN_JOURNAL_DIR: join(directory, "run-journal"),
    DIME_PI_PRIVATE_DIR: join(directory, "private"),
    DIME_PI_SOURCES_DIR: join(directory, "results"),
  };
}

export function connectionSettings(tokens = {}) {
  const env = {};
  for (const key of ["google", "slack", "notion"]) {
    for (const write of [false, true]) {
      const token = tokens[key + (write ? "Write" : "")];
      if (typeof token === "string" && token.trim())
        env[`DIME_${key.toUpperCase()}_${write ? "WRITE_" : ""}TOKEN`] = token.trim();
    }
  }
  return env;
}

export function modelSettings({ provider, key, model }) {
  if (provider === "local" && model?.trim()) {
    return { DIME_CUSTOM_ENDPOINTS: JSON.stringify([{
      label: "Ollama", base_url: "http://127.0.0.1:11434/v1", api_key: "ollama", model: model.trim(),
    }]) };
  }
  if (!key) return {};
  switch (provider) {
    case "gemini": return { GEMINI_API_KEY: key, GEMINI_MODEL: "gemini-3.5-flash-lite" };
    case "nvidia": return { NVIDIA_NIM_API_KEY: key };
    case "openrouter": return { OPENROUTER_API_KEY: key };
    default: throw new Error("Unsupported provider");
  }
}
