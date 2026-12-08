// Import existing local MCP OAuth/Bearer tokens into hub/data/mcp-tokens.json (portable to Linux VPS)
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importLocalMcpCredentials } from "../src/mcp-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tokenStoreFile = path.resolve(__dirname, "..", "data", "mcp-tokens.json");

const servers = [];
if (process.env.DEFAULT_MCP_SERVERS) {
  try {
    const parsed = JSON.parse(process.env.DEFAULT_MCP_SERVERS);
    if (Array.isArray(parsed)) {
      for (const s of parsed) {
        if (s?.name && s?.url) servers.push({ name: s.name, url: s.url });
      }
    }
  } catch (_) {}
}
if (process.env.EXECUTOR_MCP_URL) {
  servers.push({ name: "executor", url: process.env.EXECUTOR_MCP_URL });
}
if (process.env.GEMINI_WORKSPACE_MCP_URL) {
  servers.push({ name: "gemini-workspace", url: process.env.GEMINI_WORKSPACE_MCP_URL });
}
if (servers.length === 0) {
  console.log("[import-auth] Set DEFAULT_MCP_SERVERS (JSON) or *_MCP_URL env vars to import local OAuth tokens.");
  process.exit(0);
}

const imported = importLocalMcpCredentials(servers, tokenStoreFile);
for (const [name, info] of Object.entries(imported)) {
  console.log(
    `[import-auth] ${name}: oauth=${Boolean(info.access_token || info.refresh_token)} fallbackBearer=${Boolean(info.fallback_bearer)}`
  );
}
console.log(`[import-auth] Saved credentials to ${tokenStoreFile}`);
