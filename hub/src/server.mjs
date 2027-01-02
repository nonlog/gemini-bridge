// Gemini & AI Studio Remote Bridge - Hub HTTP + WebSocket Server v3.0.0
// - Dynamic SQLite-backed MCP Server Management (CRUD + OAuth 2.1 PKCE + Bearer + Custom Headers)
// - Multi-Account Chrome Google Account Discovery, Switching & Default Account Sync
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { upgradeToWebSocket } from "./ws.mjs";
import { BridgeDb, isConcreteAiStudioSessionUrl } from "./db.mjs";
import { McpPool, importLocalMcpCredentials } from "./mcp-client.mjs";
import { PushNotificationManager } from "./push.mjs";
import { listInstalledSkills, installSkillFromUrl, saveInstalledSkill, updateInstalledSkill, deleteInstalledSkill } from "./skills-store.mjs";
import {
  BridgeOrchestrator,
  buildNativeSystemInstructions,
  DEFAULT_RECONNECT_GRACE_MS,
  normalizeExtractedDomTurns,
  estimateActiveContextTokens,
} from "./orchestrator.mjs";
import {
  putStageBuffer,
  consumeStageBuffer,
  stageWorkspaceBundle,
  applyStagedPushToWorkspace,
  stageSingleRemoteFile,
  buildWsyncCliScript,
} from "./sandbox-sync.mjs";
import { transcribeVoiceBuffer } from "./audio-transcribe.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HUB_ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(HUB_ROOT, "public");
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(HUB_ROOT, "data"));
export const HUB_VERSION = "3.20.29";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function escapeHtmlBasic(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderOAuthCallbackPage({ ok, serverName = "", toolCount = 0, error = "" }) {
  const payloadJson = JSON.stringify({
    type: "mcp_oauth_complete",
    ok: Boolean(ok),
    serverName,
    toolCount,
    error,
  });
  const title = ok ? `Authorization complete · ${escapeHtmlBasic(serverName)}` : "OAuth authorization failed";
  const subtitle = ok
    ? `Connected to MCP server "${escapeHtmlBasic(serverName)}" with ${Number(toolCount)} tools ready.`
    : escapeHtmlBasic(error || "An error occurred during OAuth authorization. Please return and try again.");
  const badgeBg = ok ? "#d3e3fd" : "#fce8e6";
  const badgeFg = ok ? "#0b57d0" : "#c5221f";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${title}</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 24px;
      font-family: "Google Sans Text", Inter, -apple-system, BlinkMacSystemFont, sans-serif;
      background: #f0f4f9; color: #1f1f1f;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #131314; color: #e3e3e3; }
      .card { background: #1e1f20 !important; border-color: #333537 !important; }
      .sub { color: #c4c7c5 !important; }
      .btn { background: #a8c7fa !important; color: #062e6f !important; }
    }
    .card {
      max-width: 420px; width: 100%; background: #ffffff; border: 1px solid #dde3ea;
      border-radius: 24px; padding: 28px 24px; text-align: center;
      box-shadow: 0 12px 36px rgba(0,0,0,0.12);
    }
    .pill {
      display: inline-flex; align-items: center; justify-content: center;
      width: 48px; height: 48px; border-radius: 999px; font-size: 22px; font-weight: 700;
      background: ${badgeBg}; color: ${badgeFg}; margin-bottom: 14px;
    }
    h1 { margin: 0 0 8px; font-size: 19px; font-weight: 600; }
    .sub { margin: 0 0 22px; font-size: 14px; line-height: 1.6; color: #444746; word-break: break-word; }
    .btn {
      display: inline-flex; align-items: center; justify-content: center;
      height: 40px; padding: 0 22px; border-radius: 999px; border: none;
      background: #0b57d0; color: #ffffff; font-size: 14px; font-weight: 500;
      text-decoration: none; cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="pill">${ok ? "✓" : "!"}</div>
    <h1>${title}</h1>
    <p class="sub">${subtitle}</p>
    <a class="btn" href="/" id="backBtn">Return to workspace</a>
  </div>
  <script>
    const payload = ${payloadJson};
    try {
      if (navigator.vibrate) navigator.vibrate(payload.ok ? [12, 40, 12] : [25, 45, 25]);
    } catch (_) {}
    try {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage(payload, "*");
        if (payload.ok) {
          setTimeout(() => window.close(), 900);
        }
      }
    } catch (_) {}
    document.getElementById("backBtn").addEventListener("click", (e) => {
      if (window.opener && !window.opener.closed) {
        e.preventDefault();
        window.close();
      }
    });
  </script>
</body>
</html>`;
}

function createDisconnectedExtensionState() {
  return {
    connected: false,
    reconnecting: false,
    provider: "aistudio",
    activeProvider: "aistudio",
    accounts: [],
    providers: {
      aistudio: {
        provider: "aistudio",
        tabId: null,
        url: "",
        ready: false,
        busy: false,
        mode: "none",
        model: "",
        subMode: "",
        accountPrefix: "",
        accountEmail: "",
        accountName: "",
        accountAvatar: "",
        accountTier: "",
      },
      gemini: {
        provider: "gemini",
        tabId: null,
        url: "",
        ready: false,
        busy: false,
        mode: "chat",
        model: "",
        subMode: "",
        accountPrefix: "",
        accountEmail: "",
        accountName: "",
        accountAvatar: "",
        accountTier: "",
      },
    },
    tabId: null,
    url: "",
    title: "",
    accountPrefix: "",
    accountEmail: "",
    accountName: "",
    accountAvatar: "",
    accountTier: "",
    mode: "none",
    model: "",
    availableModels: [],
    subMode: "",
    availableSubModes: [],
    nativeTools: {
      googleSearch: false,
      urlContext: false,
      codeExecution: false,
    },
    temporaryChat: false,
    legacyMcpDetected: false,
    tokenCount: 0,
    tokenText: "",
    turnCount: 0,
    directIntercept: false,
    ready: false,
    busy: false,
  };
}

export async function createHubServer(options = {}) {
  const host = options.host || process.env.HOST || "0.0.0.0";
  const port = Number(options.port ?? process.env.PORT ?? 8787);
  const bridgeToken = (options.bridgeToken ?? process.env.BRIDGE_TOKEN ?? "").trim();
  const reconnectGraceMs = Number(
    options.reconnectGraceMs ?? process.env.RECONNECT_GRACE_MS ?? DEFAULT_RECONNECT_GRACE_MS
  );
  const dataDir = path.resolve(options.dataDir || process.env.DATA_DIR || DATA_DIR);
  const uploadsDir = path.join(dataDir, "uploads");
  fs.mkdirSync(uploadsDir, { recursive: true });
  const dbPath = options.dbPath || process.env.DB_PATH || path.join(dataDir, "bridge.sqlite");
  const tokenStoreFile = options.tokenStoreFile || process.env.TOKEN_STORE_FILE || path.join(dataDir, "mcp-tokens.json");

  // Optional initial MCP seeds from environment variables (empty by default; add any remote MCP server in the UI)
  const defaultMcpSeeds = [];
  if (process.env.DEFAULT_MCP_SERVERS) {
    try {
      const parsedSeeds = JSON.parse(process.env.DEFAULT_MCP_SERVERS);
      if (Array.isArray(parsedSeeds)) {
        for (const item of parsedSeeds) {
          if (item && item.name && item.url) defaultMcpSeeds.push(item);
        }
      }
    } catch (_) {}
  }
  if (process.env.EXECUTOR_MCP_URL) {
    defaultMcpSeeds.push({
      name: "executor",
      url: process.env.EXECUTOR_MCP_URL.trim(),
      authType: "oauth2",
    });
  }
  if (process.env.GEMINI_WORKSPACE_MCP_URL) {
    defaultMcpSeeds.push({
      name: "gemini-workspace",
      url: process.env.GEMINI_WORKSPACE_MCP_URL.trim(),
      authType: "auto",
    });
  }

  const db = new BridgeDb(dbPath);
  try {
    if (!db.getSetting("prunedEmptyGemini_v3180", false)) {
      db.pruneJunkConversations({ removeEmptyGemini: true });
      db.setSetting("prunedEmptyGemini_v3180", true);
    } else {
      db.pruneJunkConversations({ removeEmptyGemini: false });
    }
  } catch (_) {}
  const pushManager = new PushNotificationManager(path.dirname(dbPath));
  const mcpConfigs = options.mcpServers || db.seedDefaultMcpServers(defaultMcpSeeds);
  const mcpPool = new McpPool(mcpConfigs, tokenStoreFile);

  let extensionConn = null;
  let extensionState = createDisconnectedExtensionState();

  const clientConns = new Set();

  function broadcastToClients(payload) {
    for (const c of clientConns) {
      if (c.isOpen) c.sendJson(payload);
    }
  }

  function sendToExtension(payload) {
    if (payload && payload.type === "run_finished_notify") {
      try {
        pushManager.notifyRunFinished(payload);
      } catch (_) {}
    }
    if (extensionConn && extensionConn.isOpen) {
      return extensionConn.sendJson(payload);
    }
    return false;
  }

  function syncAccountPrefsToExtension() {
    const hs = db.getHubSettings();
    sendToExtension({
      type: "sync_account_prefs",
      defaultAccountEmail: hs.defaultAccountEmail || "",
      defaultAccountByProvider: hs.defaultAccountByProvider || {},
    });
  }

  function syncRunStateToExtension() {
    sendToExtension({
      type: "hub_run_state",
      activeRun: orchestrator.getActiveRun(),
      activeRuns: orchestrator.getActiveRuns(),
      quotaReset: orchestrator.getQuotaReset(),
      queue: orchestrator.getQueueSnapshot(),
    });
  }

  setTimeout(() => {
    orchestrator.autoRenameMessyBuildConversations?.().catch(() => {});
  }, 3500);

  function applyExtensionStatusMsg(msg) {
    const nextProvider =
      msg.provider === "gemini" || msg.provider === "aistudio"
        ? msg.provider
        : extensionState.provider || "aistudio";
    const nextActiveProvider =
      msg.activeProvider === "gemini" || msg.activeProvider === "aistudio"
        ? msg.activeProvider
        : nextProvider;
    extensionState = {
      connected: true,
      reconnecting: false,
      provider: nextProvider,
      activeProvider: nextActiveProvider,
      accounts: Array.isArray(msg.accounts) ? msg.accounts : extensionState.accounts || [],
      providers:
        msg.providers && typeof msg.providers === "object"
          ? {
              aistudio: { ...(extensionState.providers?.aistudio || {}), ...(msg.providers.aistudio || {}) },
              gemini: { ...(extensionState.providers?.gemini || {}), ...(msg.providers.gemini || {}) },
            }
          : extensionState.providers,
      tabId: msg.tabId ?? extensionState.tabId ?? null,
      url: msg.url ?? extensionState.url ?? "",
      title: msg.title ?? extensionState.title ?? "",
      accountPrefix: msg.accountPrefix ?? extensionState.accountPrefix ?? "",
      accountEmail: msg.accountEmail !== undefined ? msg.accountEmail : extensionState.accountEmail || "",
      accountName: msg.accountName !== undefined ? msg.accountName : extensionState.accountName || "",
      accountAvatar: msg.accountAvatar !== undefined ? msg.accountAvatar : extensionState.accountAvatar || "",
      accountTier: msg.accountTier !== undefined ? msg.accountTier : extensionState.accountTier || "",
      mode: msg.mode || extensionState.mode || "unknown",
      model: msg.model !== undefined ? msg.model : extensionState.model,
      availableModels:
        Array.isArray(msg.availableModels) && msg.availableModels.length > 0
          ? msg.availableModels
          : extensionState.availableModels,
      subMode: msg.subMode !== undefined ? msg.subMode : extensionState.subMode,
      availableSubModes: Array.isArray(msg.availableSubModes)
        ? msg.availableSubModes
        : extensionState.availableSubModes,
      nativeTools:
        msg.nativeTools && typeof msg.nativeTools === "object"
          ? { ...extensionState.nativeTools, ...msg.nativeTools }
          : extensionState.nativeTools,
      temporaryChat:
        msg.temporaryChat !== undefined ? Boolean(msg.temporaryChat) : Boolean(extensionState.temporaryChat),
      legacyMcpDetected:
        msg.legacyMcpDetected !== undefined
          ? Boolean(msg.legacyMcpDetected)
          : Boolean(extensionState.legacyMcpDetected),
      tokenCount: typeof msg.tokenCount === "number" ? msg.tokenCount : extensionState.tokenCount || 0,
      tokenText: msg.tokenText !== undefined ? String(msg.tokenText) : extensionState.tokenText || "",
      turnCount: typeof msg.turnCount === "number" ? msg.turnCount : extensionState.turnCount,
      directIntercept: msg.directIntercept !== undefined ? Boolean(msg.directIntercept) : extensionState.directIntercept,
      isTaskSession: msg.isTaskSession !== undefined ? Boolean(msg.isTaskSession) : Boolean(extensionState.isTaskSession),
      ready: Boolean(msg.ready),
      busy: Boolean(msg.busy),
    };

    // Opportunistically upgrade active conversation title when AI Studio / Gemini finishes asynchronous auto-naming!
    const liveUrl = extensionState.url || "";
    const rawPageTitle = String(msg.title || "")
      .replace(/\s*[-|·]\s*Google\s+(?:AI\s+Studio|Gemini).*$/i, "")
      .replace(/\b(?:edit|more_vert|lock|share|check)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    const isUsableTitle =
      rawPageTitle &&
      !/^(?:new\s+chat|untitled(?:\s+prompt|\s+app)?|google\s+ai\s+studio|ai\s+studio|google\s+gemini|gemini|build|playground)$/i.test(
        rawPageTitle
      ) &&
      !/^mcp\s+bridge\b/i.test(rawPageTitle);
    if (isUsableTitle && isConcreteAiStudioSessionUrl(liveUrl)) {
      const matched = db.findConversationByAiStudioUrl(liveUrl);
      if (matched) {
        const curT = String(matched.title || "").trim();
        const shouldReplace =
          !curT ||
          /^(?:new\s+chat|新对话|untitled(?:\s+prompt|\s+app)?|gemini(?:\s+chat)?|ai\s+studio(?:\s+chat)?)$/i.test(curT) ||
          curT.endsWith("…") ||
          curT.length >= 36;
        if (shouldReplace && curT !== rawPageTitle) {
          const updated = db.updateConversation(matched.id, { title: rawPageTitle.slice(0, 80), touch: false });
          if (updated) broadcastToClients({ type: "conversation_updated", conversation: updated });
        }
      }
    }
  }

  const orchestrator = new BridgeOrchestrator({
    db,
    mcpPool,
    sendToExtension,
    broadcastToClients,
    getExtensionState: () => extensionState,
    reconnectGraceMs,
    dataDir,
    uploadsDir,
  });

  function getBridgeStatePayload() {
    return {
      type: "bridge_state",
      version: HUB_VERSION,
      extension: extensionState,
      mcp: mcpPool.getSummaries(),
      mcpServers: mcpPool.getAllToolsByServer(),
      mentions: mcpPool.getMentionCatalog(),
      hubSettings: db.getHubSettings(),
      activeRun: orchestrator.getActiveRun(),
      activeRuns: orchestrator.getActiveRuns(),
      quotaReset: orchestrator.getQuotaReset(),
      queue: orchestrator.getQueueSnapshot(),
    };
  }

  function buildMcpAdminSnapshot() {
    return {
      mcp: mcpPool.getSummaries(),
      mcpServers: mcpPool.getAllToolsByServer(),
      hubSettings: db.getHubSettings(),
    };
  }

  function broadcastBridgeState() {
    broadcastToClients(getBridgeStatePayload());
  }

  function isAuthorizedRequest(req, parsedUrl) {
    if (!bridgeToken) return true;
    const authHeader = req.headers.authorization || "";
    if (authHeader === `Bearer ${bridgeToken}`) return true;
    if (parsedUrl.searchParams.get("token") === bridgeToken) return true;
    return false;
  }

  function isAuthorizedSandboxRequest(req, parsedUrl) {
    const sbTok = orchestrator.sandboxToken;
    const authHeader = String(req.headers.authorization || "");
    if (sbTok && (authHeader === `Bearer ${sbTok}` || parsedUrl.searchParams.get("t") === sbTok)) {
      return true;
    }
    return isAuthorizedRequest(req, parsedUrl);
  }

  async function readRawBody(req, maxBytes = 32 * 1024 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBytes) {
        throw new Error(`Request body too large (max ${Math.round(maxBytes / (1024 * 1024))} MB)`);
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  function getPublicOrigin(req) {
    const xfProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
    const xfHost = String(req.headers["x-forwarded-host"] || req.headers.host || `localhost:${port}`)
      .split(",")[0]
      .trim();
    const proto = xfProto || (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(xfHost) ? "http" : "https");
    return `${proto}://${xfHost}`;
  }

  async function readJsonBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 45 * 1024 * 1024) throw new Error("Request body too large (max 45 MB)");
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    return raw ? JSON.parse(raw) : {};
  }

  function sendJson(res, status, obj) {
    const raw = JSON.stringify(obj);
    const acceptEnc = String(res.req?.headers?.["accept-encoding"] || "");
    if (raw.length > 2048 && /\bgzip\b/i.test(acceptEnc)) {
      const compressed = zlib.gzipSync(Buffer.from(raw, "utf8"), { level: 6 });
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Encoding": "gzip",
        Vary: "Accept-Encoding",
        "Cache-Control": "no-store",
      });
      res.end(compressed);
      return;
    }
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(raw);
  }

  function sendHtml(res, status, html) {
    res.writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(html);
  }

  const server = http.createServer(async (req, res) => {
    const httpBase = "http:" + "//" + (req.headers.host || "0.0.0.0");
    const parsedUrl = new URL(req.url || "/", httpBase);
    const pathname = parsedUrl.pathname;

    try {
      if (pathname === "/api/health" && req.method === "GET") {
        return sendJson(res, 200, {
          ok: true,
          service: "gemini-aistudio-bridge-hub",
          version: HUB_VERSION,
          reconnectGraceMs,
        });
      }

      // Public OAuth 2.1 browser redirect callback (protected by one-time cryptographic `state`)
      if (pathname === "/api/mcp/oauth/callback" && req.method === "GET") {
        const state = parsedUrl.searchParams.get("state") || "";
        const code = parsedUrl.searchParams.get("code") || "";
        const error = parsedUrl.searchParams.get("error") || "";
        const errorDescription = parsedUrl.searchParams.get("error_description") || "";

        try {
          const out = await mcpPool.completeOAuthFlow({ state, code, error, errorDescription });
          broadcastBridgeState();
          if (extensionConn) {
            extensionConn.sendJson({
              type: "mcp_state_push",
              ...buildMcpAdminSnapshot(),
            });
          }
          return sendHtml(
            res,
            200,
            renderOAuthCallbackPage({
              ok: out.summary.connected,
              serverName: out.serverName,
              toolCount: out.summary.toolCount,
              error: out.summary.error || "",
            })
          );
        } catch (oauthErr) {
          const msg = oauthErr instanceof Error ? oauthErr.message : String(oauthErr);
          return sendHtml(res, 400, renderOAuthCallbackPage({ ok: false, error: msg }));
        }
      }

      // Ephemeral one-time binary staging slots for out-of-band workspace sync (authorized by 24-byte cryptographic stageId)
      const stageMatch = pathname.match(/^\/api\/sandbox\/stage\/([A-Za-z0-9_-]{16,80})$/);
      if (stageMatch) {
        const stageId = stageMatch[1];
        if (req.method === "PUT") {
          const rawBuf = await readRawBody(req, 32 * 1024 * 1024);
          const ok = putStageBuffer(stageId, rawBuf, req.headers["content-type"] || "application/octet-stream");
          if (!ok) return sendJson(res, 404, { ok: false, error: "Expired or invalid stage slot" });
          return sendJson(res, 200, { ok: true, bytes: rawBuf.length });
        }
        if (req.method === "GET") {
          const slot = consumeStageBuffer(stageId, true);
          if (!slot || !slot.buf) return sendJson(res, 404, { ok: false, error: "Expired or empty stage slot" });
          res.writeHead(200, {
            "Content-Type": slot.contentType || "application/octet-stream",
            "Content-Length": String(slot.buf.length),
            "Cache-Control": "no-store",
          });
          res.end(slot.buf);
          return;
        }
      }

      // Out-of-Band AI Studio Build (/app/applet) <-> Workspace & MCP Tunnel (/tmp/wsync.cjs)
      if (pathname.startsWith("/api/sandbox/")) {
        if (!isAuthorizedSandboxRequest(req, parsedUrl)) {
          return sendJson(res, 401, { ok: false, error: "Unauthorized sandbox tunnel token" });
        }
        const publicOrigin = getPublicOrigin(req);
        const convHeader = String(req.headers["x-bridge-conv"] || parsedUrl.searchParams.get("c") || "").trim();

        if (pathname === "/api/sandbox/wsync.cjs" && req.method === "GET") {
          const script = buildWsyncCliScript({
            hubOrigin: publicOrigin,
            sandboxToken: orchestrator.sandboxToken,
            convId: convHeader,
          });
          res.writeHead(200, {
            "Content-Type": "text/javascript; charset=utf-8",
            "Cache-Control": "no-store",
          });
          res.end(script);
          return;
        }

        if (pathname === "/api/sandbox/pull" && req.method === "POST") {
          const body = await readJsonBody(req);
          const startedAt = Date.now();
          const convId = orchestrator.resolveSandboxTargetConvId(body?.convId || convHeader);
          const run = convId ? orchestrator._getRun(convId) : null;
          const { serverName, gzBuffer, meta } = await stageWorkspaceBundle({
            mcpPool,
            hubSettings: db.getHubSettings(),
            publicHubUrl: publicOrigin,
            turnForcedServers: run?.turnForcedServers || null,
            args: body || {},
          });
          orchestrator.recordSandboxActivity({
            convId,
            server: "sandbox",
            tool: "pull",
            args: {
              toolSummary: `Mount ${meta.repoSlug || body?.workdir} (${meta.fileCount || 0} files) -> /app/applet/ws/`,
              workdir: body?.workdir,
              ...(Array.isArray(body?.paths) && body.paths.length ? { paths: body.paths } : {}),
            },
            ok: true,
            text: `Mounted ${meta.fileCount || 0} files (${Math.round((meta.totalBytes || 0) / 1024)} KB, gzip ${Math.round(gzBuffer.length / 1024)} KB) from ${body?.workdir} via ${serverName}`,
            durationMs: Date.now() - startedAt,
          });
          res.writeHead(200, {
            "Content-Type": "application/gzip",
            "Content-Length": String(gzBuffer.length),
            "Cache-Control": "no-store",
          });
          res.end(gzBuffer);
          return;
        }

        if (pathname === "/api/sandbox/push" && req.method === "POST") {
          const body = await readJsonBody(req);
          const startedAt = Date.now();
          const convId = orchestrator.resolveSandboxTargetConvId(body?.convId || convHeader);
          const run = convId ? orchestrator._getRun(convId) : null;
          const out = await applyStagedPushToWorkspace({
            mcpPool,
            hubSettings: db.getHubSettings(),
            publicHubUrl: publicOrigin,
            turnForcedServers: run?.turnForcedServers || null,
            payload: body || {},
          });
          orchestrator.recordSandboxActivity({
            convId,
            server: "sandbox",
            tool: "push",
            args: {
              toolSummary: `Push ${(out.written || []).length} edited, ${(out.deleted || []).length} deleted -> ${body?.workdir}`,
              workdir: body?.workdir,
              files: [...(out.written || []), ...(out.deleted || []).map((d) => `-${d}`)],
            },
            ok: Boolean(out.ok),
            text: `Synced to ${body?.workdir} via ${out.serverName}\nWritten: ${(out.written || []).join(", ") || "(none)"}\nDeleted: ${(out.deleted || []).join(", ") || "(none)"}\n${out.verifyOutput || ""}`.trim(),
            durationMs: Date.now() - startedAt,
          });
          const steered = orchestrator.consumePendingSteersForSandbox(convId, publicOrigin);
          if (steered) {
            out.verifyOutput = out.verifyOutput
              ? `${out.verifyOutput}\n\n${steered.steerNoticeText}`
              : steered.steerNoticeText;
            out.steerText = steered.steerNoticeText;
            out.steerFiles = steered.steerFiles;
          }
          return sendJson(res, out.ok ? 200 : 422, out);
        }

        if (pathname === "/api/sandbox/pull-file" && req.method === "POST") {
          const body = await readJsonBody(req);
          const startedAt = Date.now();
          const convId = orchestrator.resolveSandboxTargetConvId(body?.convId || convHeader);
          const run = convId ? orchestrator._getRun(convId) : null;
          const { serverName, buffer } = await stageSingleRemoteFile({
            mcpPool,
            hubSettings: db.getHubSettings(),
            publicHubUrl: publicOrigin,
            turnForcedServers: run?.turnForcedServers || null,
            filePath: body?.filePath,
            host: body?.host || "",
          });
          orchestrator.recordSandboxActivity({
            convId,
            server: "sandbox",
            tool: "pull_file",
            args: {
              toolSummary: `Pull file ${path.basename(String(body?.filePath || "").replace(/\\/g, "/"))}`,
              Path: body?.filePath,
            },
            ok: true,
            text: `Fetched ${buffer.length} bytes from ${body?.filePath} via ${serverName}`,
            durationMs: Date.now() - startedAt,
          });
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(buffer.length),
            "Cache-Control": "no-store",
          });
          res.end(buffer);
          return;
        }

        if (pathname === "/api/sandbox/mcp" && req.method === "POST") {
          const body = await readJsonBody(req);
          const out = await orchestrator.executeOutOfBandSandboxMcp({
            convId: body?.convId || convHeader,
            server: body?.server,
            tool: body?.tool,
            arguments: body?.arguments || {},
          });
          return sendJson(res, out.ok ? 200 : 400, out);
        }

        if (pathname === "/api/sandbox/progress" && req.method === "POST") {
          const body = await readJsonBody(req);
          const convId = orchestrator.resolveSandboxTargetConvId(body?.convId || convHeader);
          orchestrator.postSandboxProgress({
            convId,
            summary: body?.summary || "",
          });
          const steered = body?.acceptSteer
            ? orchestrator.consumePendingSteersForSandbox(convId, publicOrigin)
            : null;
          return sendJson(res, 200, {
            ok: true,
            ...(steered ? { steerText: steered.steerNoticeText, steerFiles: steered.steerFiles } : {}),
          });
        }

        return sendJson(res, 404, { ok: false, error: "Unknown sandbox endpoint" });
      }

      if (pathname.startsWith("/api/")) {
        if (!isAuthorizedRequest(req, parsedUrl)) {
          return sendJson(res, 401, { ok: false, error: "Unauthorized (BRIDGE_TOKEN mismatch)" });
        }

        const uploadMatch = pathname.match(/^\/api\/uploads\/([A-Za-z0-9._-]+)$/);
        if (uploadMatch && req.method === "GET") {
          const safeName = path.basename(uploadMatch[1]);
          const filePath = path.resolve(uploadsDir, safeName);
          if (!filePath.startsWith(uploadsDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
            return sendJson(res, 404, { ok: false, error: "Attachment not found" });
          }
          const ext = path.extname(filePath).toLowerCase();
          res.writeHead(200, {
            "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
            "Cache-Control": "private, max-age=86400",
          });
          fs.createReadStream(filePath).pipe(res);
          return;
        }

        if (req.method === "GET" && pathname === "/api/state") {
          return sendJson(res, 200, {
            ok: true,
            ...getBridgeStatePayload(),
            conversations: db.listConversations(),
          });
        }

        if (req.method === "DELETE" && pathname === "/api/quota-reset") {
          orchestrator.clearQuotaReset();
          return sendJson(res, 200, { ok: true, quotaReset: null });
        }

        if (req.method === "POST" && pathname === "/api/audio/transcribe") {
          const audioBuf = await readRawBody(req, 16 * 1024 * 1024);
          const mimeType = String(req.headers["content-type"] || "audio/webm").split(";")[0].trim();
          const promptHint = String(parsedUrl.searchParams.get("hint") || "").trim();
          try {
            const out = await transcribeVoiceBuffer({ audioBuffer: audioBuf, mimeType, promptHint });
            return sendJson(res, 200, out);
          } catch (sttErr) {
            const msg = sttErr instanceof Error ? sttErr.message : String(sttErr);
            return sendJson(res, 502, { ok: false, error: msg });
          }
        }

        if (req.method === "PUT" && pathname === "/api/settings") {
          const body = await readJsonBody(req);
          const hubSettings = db.updateHubSettings(body);
          if (body.defaultAccountEmail !== undefined || body.defaultAccountByProvider !== undefined) {
            syncAccountPrefsToExtension();
          }
          broadcastToClients({ type: "hub_settings_updated", hubSettings });
          return sendJson(res, 200, { ok: true, hubSettings });
        }

        if (req.method === "GET" && pathname === "/api/push/vapid-public-key") {
          return sendJson(res, 200, {
            ok: true,
            publicKey: pushManager.getPublicKey(),
            subscriptionCount: pushManager.getSubscriptionCount(),
          });
        }

        if (req.method === "POST" && pathname === "/api/push/subscribe") {
          const body = await readJsonBody(req);
          const result = pushManager.subscribe(body?.subscription || body, req.headers["user-agent"] || "");
          return sendJson(res, 200, result);
        }

        if (req.method === "POST" && pathname === "/api/push/unsubscribe") {
          const body = await readJsonBody(req);
          const result = pushManager.unsubscribe(body?.endpoint || "");
          return sendJson(res, 200, result);
        }

        if (req.method === "POST" && pathname === "/api/push/test") {
          const stats = await pushManager.sendToAll({
            title: "Gemini Bridge",
            body: "Push notifications are active on this device.",
            tag: "gemini-bridge-test",
            url: "/",
          });
          return sendJson(res, 200, { ok: true, ...stats });
        }

        // --- Hub Installed Skills Management API ---
        if (req.method === "GET" && pathname === "/api/skills") {
          return sendJson(res, 200, { ok: true, skills: listInstalledSkills(DATA_DIR) });
        }
        if (req.method === "POST" && pathname === "/api/skills/install") {
          const body = await readJsonBody(req);
          const skill = body.url
            ? await installSkillFromUrl(DATA_DIR, body.url, body.slug || "")
            : saveInstalledSkill(DATA_DIR, { slug: body.slug || body.name, name: body.name || body.slug, description: body.description || "", content: body.content || "", enabled: body.enabled !== false });
          broadcastBridgeState();
          return sendJson(res, 201, { ok: true, skill, skills: listInstalledSkills(DATA_DIR), mentions: mcpPool.getMentionCatalog() });
        }
        const skillSlugMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
        if (skillSlugMatch && req.method === "PATCH") {
          const slug = decodeURIComponent(skillSlugMatch[1]);
          const body = await readJsonBody(req);
          const skill = updateInstalledSkill(DATA_DIR, slug, body || {});
          broadcastBridgeState();
          return sendJson(res, 200, { ok: true, skill, skills: listInstalledSkills(DATA_DIR), mentions: mcpPool.getMentionCatalog() });
        }
        if (skillSlugMatch && req.method === "DELETE") {
          const slug = decodeURIComponent(skillSlugMatch[1]);
          deleteInstalledSkill(DATA_DIR, slug);
          broadcastBridgeState();
          return sendJson(res, 200, { ok: true, skills: listInstalledSkills(DATA_DIR), mentions: mcpPool.getMentionCatalog() });
        }

        const goalPatchMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/goal$/);
        if (goalPatchMatch && req.method === "PATCH") {
          const id = decodeURIComponent(goalPatchMatch[1]);
          const body = await readJsonBody(req);
          const conv = db.updateConversation(id, { goal: String(body?.goal || "").trim(), touch: false });
          if (!conv) return sendJson(res, 404, { ok: false, error: "Conversation not found" });
          broadcastToClients({ type: "conversation_updated", conversation: conv });
          return sendJson(res, 200, { ok: true, conversation: conv });
        }

        if (req.method === "GET" && pathname === "/api/mentions") {
          return sendJson(res, 200, {
            ok: true,
            mentions: mcpPool.getMentionCatalog(),
          });
        }

        if (req.method === "GET" && pathname === "/api/mcp/tools") {
          return sendJson(res, 200, {
            ok: true,
            servers: mcpPool.getAllToolsByServer(),
            mentions: mcpPool.getMentionCatalog(),
            hubSettings: db.getHubSettings(),
          });
        }

        if (req.method === "POST" && pathname === "/api/mcp/reload") {
          const summaries = await mcpPool.refreshAll();
          broadcastBridgeState();
          return sendJson(res, 200, {
            ok: true,
            mcp: summaries,
            mcpServers: mcpPool.getAllToolsByServer(),
            mentions: mcpPool.getMentionCatalog(),
          });
        }

        // --- Dynamic MCP Server Management & Web OAuth API ---
        if (pathname === "/api/mcp/servers" && req.method === "GET") {
          return sendJson(res, 200, {
            ok: true,
            mcp: mcpPool.getSummaries(),
            mcpServers: mcpPool.getAllToolsByServer(),
          });
        }

        if (pathname === "/api/mcp/servers" && req.method === "POST") {
          const body = await readJsonBody(req);
          if (!options.mcpServers && db.getMcpServer(body.name)) {
            return sendJson(res, 409, { ok: false, error: `MCP server "${body.name}" already exists` });
          }
          const saved = options.mcpServers
            ? {
                name: String(body.name || "").trim(),
                url: String(body.url || "").trim(),
                authType: body.authType || "auto",
                bearerToken: body.bearerToken || "",
                headers: body.headers || {},
                oauthScopes: body.oauthScopes || "",
              }
            : db.upsertMcpServer(body);
          const summary = await mcpPool.upsertServer(saved);
          broadcastBridgeState();
          return sendJson(res, 201, {
            ok: true,
            server: summary,
            mcp: mcpPool.getSummaries(),
            mcpServers: mcpPool.getAllToolsByServer(),
          });
        }

        const mcpActionMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/(reload|oauth\/start)$/);
        if (mcpActionMatch && req.method === "POST") {
          const srvName = decodeURIComponent(mcpActionMatch[1]);
          const subAction = mcpActionMatch[2];

          if (subAction === "reload") {
            const summary = await mcpPool.refreshServer(srvName);
            broadcastBridgeState();
            return sendJson(res, 200, {
              ok: true,
              server: summary,
              mcp: mcpPool.getSummaries(),
              mcpServers: mcpPool.getAllToolsByServer(),
            });
          }

          if (subAction === "oauth/start") {
            const body = await readJsonBody(req).catch(() => ({}));
            const callbackUrl =
              typeof body.callbackUrl === "string" && body.callbackUrl
                ? body.callbackUrl
                : `${getPublicOrigin(req)}/api/mcp/oauth/callback`;
            const flow = await mcpPool.startOAuthFlow(srvName, callbackUrl);
            return sendJson(res, 200, { ok: true, ...flow, callbackUrl });
          }
        }

        const mcpItemMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)$/);
        if (mcpItemMatch) {
          const srvName = decodeURIComponent(mcpItemMatch[1]);
          if (req.method === "PATCH") {
            const body = await readJsonBody(req);
            const saved = options.mcpServers
              ? {
                  name: String(body.name || srvName).trim(),
                  url: String(body.url || "").trim(),
                  authType: body.authType || "auto",
                  bearerToken: body.bearerToken || "",
                  headers: body.headers || {},
                  oauthScopes: body.oauthScopes || "",
                }
              : db.upsertMcpServer(body, srvName);
            const summary = await mcpPool.upsertServer(saved, srvName);
            broadcastBridgeState();
            return sendJson(res, 200, {
              ok: true,
              server: summary,
              mcp: mcpPool.getSummaries(),
              mcpServers: mcpPool.getAllToolsByServer(),
            });
          }

          if (req.method === "DELETE") {
            if (!options.mcpServers) {
              db.deleteMcpServer(srvName);
            }
            mcpPool.removeServer(srvName, true);
            broadcastBridgeState();
            return sendJson(res, 200, {
              ok: true,
              mcp: mcpPool.getSummaries(),
              mcpServers: mcpPool.getAllToolsByServer(),
              hubSettings: db.getHubSettings(),
            });
          }
        }

        if (req.method === "POST" && pathname === "/api/control") {
          const body = await readJsonBody(req);
          const action = String(body.action || "");
          if (!action) return sendJson(res, 400, { ok: false, error: "Missing control action" });
          if (action === "switch_account" && body.setAsDefault && body.email) {
            const hs = db.updateHubSettings({ defaultAccountEmail: String(body.email).trim() });
            broadcastToClients({ type: "hub_settings_updated", hubSettings: hs });
          }
          if (action === "select_model" && body.conversationId && body.model) {
            const convId = String(body.conversationId);
            const targetModel = String(body.model).trim();
            const conv = db.getConversation(convId);
            if (conv && targetModel) {
              const updatedConv = db.updateConversation(convId, { model: targetModel });
              broadcastToClients({ type: "conversation_updated", conversation: updatedConv });
              const boundTabId =
                orchestrator.getActiveRun(convId)?.targetTabId ||
                orchestrator.conversationTabIds?.get(convId) ||
                null;
              if (typeof boundTabId === "number" && typeof body.targetTabId !== "number") {
                body.targetTabId = boundTabId;
              }
              if (updatedConv.aistudio_url && !body.url) {
                body.url = updatedConv.aistudio_url;
              }
            }
          }
          if (
            (action === "switch_workspace_mode" || action === "new_aistudio_session") &&
            orchestrator.getActiveRun() &&
            (orchestrator.getActiveRun().provider || "aistudio") !== "gemini"
          ) {
            return sendJson(res, 409, {
              ok: false,
              error: "AI Studio task is running — wait or Stop before switching Playground / Build.",
            });
          }
          if (
            (action === "select_submode" || action === "set_native_tool" || action === "disable_temporary_chat") &&
            extensionState.connected
          ) {
            const targetProv = body.provider === "gemini" || body.provider === "aistudio"
              ? body.provider
              : extensionState.provider || "aistudio";
            if (targetProv === "aistudio") {
              let desiredMode = body.targetMode === "chat" || body.targetMode === "apps" ? body.targetMode : "";
              if (!desiredMode && (action === "set_native_tool" || action === "disable_temporary_chat")) {
                desiredMode = "chat";
              } else if (!desiredMode && action === "select_submode") {
                const sm = String(body.subMode || "").trim();
                if (/^(?:default|plan|max)(?:\s+mode)?$/i.test(sm)) desiredMode = "apps";
                else if (/^(?:extra\s*high|x-?high|high|medium|low|minimal)$/i.test(sm)) desiredMode = "chat";
              }
              const liveStudioMode = extensionState.providers?.aistudio?.mode || extensionState.mode;
              if (desiredMode && liveStudioMode && liveStudioMode !== desiredMode) {
                const swRes = await orchestrator.sendControlCommand(
                  { action: "switch_workspace_mode", provider: "aistudio", targetMode: desiredMode },
                  22000
                );
                if (swRes && swRes.state) {
                  applyExtensionStatusMsg(swRes.state);
                  broadcastBridgeState();
                }
              }
            }
          }
          const timeoutMs =
            action === "discover_official_sessions"
              ? 42000
              : action === "discover_accounts" || action === "extract_session_history"
              ? 32000
              : 22000;
          const result = await orchestrator.sendControlCommand(body, timeoutMs);
          if (result && result.state) {
            applyExtensionStatusMsg(result.state);
            broadcastBridgeState();
          }
          return sendJson(res, 200, {
            ok: true,
            result,
            extension: extensionState,
            hubSettings: db.getHubSettings(),
          });
        }

        if (req.method === "POST" && pathname === "/api/conversations") {
          const body = await readJsonBody(req);
          const preferredProvider =
            body.provider === "gemini" || body.provider === "aistudio"
              ? body.provider
              : extensionState.provider === "gemini"
              ? "gemini"
              : "aistudio";
          const preferredMode =
            preferredProvider === "gemini"
              ? "chat"
              : body.mode === "chat" || body.mode === "apps"
              ? body.mode
              : extensionState.mode === "chat"
              ? "chat"
              : "apps";
          const conv = db.createConversation({
            title: body.title || "New chat",
            provider: preferredProvider,
            mode: preferredMode,
            model: extensionState.model || "",
          });
          broadcastToClients({ type: "conversation_updated", conversation: conv });

          if (body.openFreshTab !== false && extensionState.connected) {
            const hs = db.getHubSettings();
            const preferredEmail =
              body.accountEmail ||
              hs.defaultAccountByProvider?.[preferredProvider] ||
              hs.defaultAccountEmail ||
              "";
            orchestrator
              .sendControlCommand(
                {
                  action: "new_session",
                  provider: preferredProvider,
                  targetMode: preferredMode,
                  accountEmail: preferredEmail,
                },
                20000
              )
              .then((resState) => {
                if (resState?.state) {
                  applyExtensionStatusMsg(resState.state);
                  broadcastBridgeState();
                }
              })
              .catch(() => {});
          }

          return sendJson(res, 201, { ok: true, conversation: conv });
        }

        const convMatch = pathname.match(/^\/api\/conversations\/([^/]+)$/);
        if (convMatch) {
          const id = decodeURIComponent(convMatch[1]);
          if (req.method === "GET") {
            const conv = db.getConversation(id);
            if (!conv) return sendJson(res, 404, { ok: false, error: "Not found" });
            const sp = new URL(req.url || "/", "http://bridge.local").searchParams;
            const wantAll = sp.get("all") === "1";
            const rawLimit = Number(sp.get("limit"));
            const effectiveLimit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(4000, Math.max(60, rawLimit)) : 260;
            const slice =
              wantAll || typeof db.getMessagesTail !== "function"
                ? (() => {
                    const all = db.getMessages(id);
                    return { messages: all, totalCount: all.length, hasOlder: false };
                  })()
                : db.getMessagesTail(id, effectiveLimit);
            return sendJson(res, 200, {
              ok: true,
              conversation: conv,
              messages: slice.messages,
              totalMessageCount: slice.totalCount,
              hasOlderMessages: slice.hasOlder,
              contextStats: estimateActiveContextTokens(slice.messages),
            });
          }
          if (req.method === "PATCH") {
            const body = await readJsonBody(req);
            const updated = db.updateConversation(id, {
              title: body.title,
              provider: body.provider,
              mode: body.mode,
              touch: false,
            });
            if (!updated) return sendJson(res, 404, { ok: false, error: "Not found" });
            broadcastToClients({ type: "conversation_updated", conversation: updated });
            return sendJson(res, 200, { ok: true, conversation: updated });
          }
          if (req.method === "DELETE") {
            const targetConv = db.getConversation(id);
            db.deleteConversation(id);
            orchestrator.releaseConversationTab?.(id, targetConv?.provider || "aistudio");
            broadcastToClients({ type: "conversation_deleted", conversationId: id });
            return sendJson(res, 200, { ok: true });
          }
        }

        if (req.method === "POST" && pathname === "/api/sessions/sync") {
          const body = await readJsonBody(req).catch(() => ({}));
          const includeGemini = Boolean(body?.includeGemini);
          const includePlayground = Boolean(body?.includePlayground);
          db.pruneJunkConversations({ removeEmptyGemini: false });
          const result = await orchestrator.sendControlCommand(
            {
              action: "discover_official_sessions",
              includeGemini,
              includePlayground,
            },
            42000
          );
          if (result?.state) {
            applyExtensionStatusMsg(result.state);
          }
          const synced = db.syncDiscoveredSessions(result?.sessions || [], { includeGemini });
          broadcastBridgeState();
          return sendJson(res, 200, {
            ok: true,
            addedCount: synced.addedCount,
            updatedCount: synced.updatedCount,
            discoveredCount: Array.isArray(result?.sessions) ? result.sessions.length : 0,
            debug: result?.debug || null,
            conversations: synced.conversations,
          });
        }

        if (req.method === "POST" && pathname === "/api/sessions/cleanup-build") {
          const body = await readJsonBody(req).catch(() => ({}));
          const prunedHub = db.pruneJunkConversations({ removeEmptyGemini: Boolean(body?.removeEmptyGemini) });
          const allConvs = db.listConversations();
          const protectedUrls = allConvs.map((c) => c.aistudio_url).filter(Boolean);
          const archivedSet = new Set(Array.isArray(body?.extraUrls) ? body.extraUrls.filter(Boolean) : []);
          for (const c of allConvs) {
            for (const u of c.archived_urls || []) {
              if (/\/apps\/(?:drive\/)?[A-Za-z0-9_.-]{12,}/i.test(u) && !protectedUrls.includes(u)) {
                archivedSet.add(u);
              }
            }
          }
          const orphanDuplicateTitles =
            body?.purgeOrphanDuplicates === false
              ? []
              : Array.from(
                  new Set(
                    allConvs
                      .filter((c) => c.mode === "apps" && Number(c.message_count || 0) > 0 && c.title)
                      .map((c) => String(c.title).trim())
                      .filter(Boolean)
                  )
                );
          let studioRes = null;
          if (orchestrator.getExtensionState()?.connected) {
            studioRes = await orchestrator
              .sendControlCommand(
                {
                  action: "delete_studio_apps",
                  urls: Array.from(archivedSet),
                  purgeUntitled: body?.purgeUntitled !== false,
                  orphanDuplicateTitles,
                  protectedUrls,
                },
                195000
              )
              .catch((e) => ({ ok: false, error: e.message }));
          }
          if (studioRes?.ok && Array.isArray(studioRes.deletedKeys) && studioRes.deletedKeys.length > 0) {
            const delSet = new Set(studioRes.deletedKeys);
            for (const c of allConvs) {
              if (Array.isArray(c.archived_urls) && c.archived_urls.length > 0) {
                const kept = c.archived_urls.filter((u) => {
                  const m = String(u).match(/\/apps\/([0-9a-f-]{20,})/i);
                  return !(m && delSet.has(m[1].toLowerCase()));
                });
                if (kept.length !== c.archived_urls.length) {
                  db.updateConversation(c.id, { archived_urls: kept, touch: false });
                }
              }
            }
          }
          const renamed = body?.autoRename !== false ? await orchestrator.autoRenameMessyBuildConversations().catch(() => []) : [];
          broadcastBridgeState();
          return sendJson(res, 200, {
            ok: true,
            deletedInHub: prunedHub.deletedCount,
            deletedInStudio: Number(studioRes?.deletedCount || 0),
            studioResult: studioRes,
            renamed,
            conversations: db.listConversations(),
          });
        }

        const refreshTabMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/refresh-tab$/);
        if (refreshTabMatch && req.method === "POST") {
          const id = decodeURIComponent(refreshTabMatch[1]);
          const out = await orchestrator.bounceConversationTab(id);
          return sendJson(res, out.ok ? 200 : 400, out);
        }

        const hydrateMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/hydrate$/);
        if (hydrateMatch && req.method === "POST") {
          const id = decodeURIComponent(hydrateMatch[1]);
          const conv = db.getConversation(id);
          if (!conv) return sendJson(res, 404, { ok: false, error: "Conversation not found" });
          if (!conv.aistudio_url || !isConcreteAiStudioSessionUrl(conv.aistudio_url)) {
            return sendJson(res, 200, {
              ok: true,
              conversation: conv,
              messages: db.getMessages(id),
              insertedCount: 0,
            });
          }
          if (orchestrator.getActiveRun(id)) {
            return sendJson(res, 409, {
              ok: false,
              error: "A run is currently in progress for this conversation. Wait for it to finish before syncing history.",
            });
          }

          const extRes = await orchestrator.sendControlCommand(
            {
              action: "extract_session_history",
              provider: conv.provider || "aistudio",
              url: conv.aistudio_url,
            },
            34000
          );
          if (extRes?.state) {
            applyExtensionStatusMsg(extRes.state);
          }
          const normalized = normalizeExtractedDomTurns(extRes?.turns || []);
          const hydrated = db.hydrateConversationMessages(id, normalized.messages, {
            title: extRes?.title || "",
            model: extRes?.model || "",
            mode: extRes?.mode || "",
            tools_injected: normalized.toolsInjectedDetected,
          });
          if (hydrated?.conversation) {
            broadcastToClients({ type: "conversation_updated", conversation: hydrated.conversation });
          }
          broadcastBridgeState();
          return sendJson(res, 200, {
            ok: true,
            conversation: hydrated?.conversation || conv,
            messages: hydrated?.messages || db.getMessages(id),
            insertedCount: hydrated?.insertedCount || 0,
            hasBuildWorkspace: Boolean(extRes?.hasBuildWorkspace),
            isTaskSession: Boolean(extRes?.isTaskSession),
          });
        }

        const compactMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/compact$/);
        if (compactMatch && req.method === "POST") {
          const id = decodeURIComponent(compactMatch[1]);
          const conv = db.getConversation(id);
          if (!conv) return sendJson(res, 404, { ok: false, error: "Conversation not found" });
          if (orchestrator.getActiveRun(id)) {
            return sendJson(res, 409, {
              ok: false,
              error: "A run is currently in progress for this conversation. Wait or Stop before compacting.",
            });
          }
          const body = await readJsonBody(req).catch(() => ({}));
          const focusHint = String(body?.focusHint || "").trim();
          const targetSubMode = String(body?.targetSubMode || "").trim();
          orchestrator
            .compactConversation(id, { focusHint, targetSubMode, autoTriggered: false })
            .catch(() => {});
          return sendJson(res, 202, { ok: true, compacting: true });
        }

        const sendMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/send$/);
        if (sendMatch && req.method === "POST") {
          const id = decodeURIComponent(sendMatch[1]);
          const body = await readJsonBody(req);
          const text = String(body.text || "").trim();
          const rawAtts = Array.isArray(body.attachments) ? body.attachments.slice(0, 10) : [];
          const requestedMode =
            body.mode === "steer" || body.mode === "queue" || body.mode === "interrupt" ? body.mode : "normal";
          if (!text && rawAtts.length === 0) {
            return sendJson(res, 400, { ok: false, error: "Prompt or attachment required" });
          }

          const activeSameConv = orchestrator.getActiveRun(id);
          const activeConflict = activeSameConv || orchestrator.getConflictingActiveRun(id);
          if (activeSameConv && requestedMode === "normal") {
            return sendJson(res, 409, { ok: false, error: "A run is already in progress for this conversation. Use Steer, Queue, or Run Now." });
          }

          const dispatchAttachments = [];
          const storedAttachmentMetas = [];
          for (const att of rawAtts) {
            if (!att || typeof att.dataUrl !== "string" || !att.dataUrl.startsWith("data:")) continue;
            const m = att.dataUrl.match(/^data:([^;,]+)?(?:;base64)?,([\s\S]+)$/);
            if (!m) continue;
            const mimeType = String(att.mimeType || m[1] || "application/octet-stream").trim();
            const b64 = m[2].replace(/\s+/g, "");
            const buf = Buffer.from(b64, "base64");
            const origName = String(att.name || "attachment").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64) || "file";
            let ext = path.extname(origName);
            if (!ext) {
              if (mimeType === "image/png") ext = ".png";
              else if (mimeType === "image/jpeg") ext = ".jpg";
              else if (mimeType === "image/webp") ext = ".webp";
              else if (mimeType === "image/gif") ext = ".gif";
              else if (mimeType === "application/pdf") ext = ".pdf";
              else ext = ".bin";
            }
            const baseNoExt = ext ? origName.slice(0, origName.length - path.extname(origName).length) || "file" : origName;
            const storedFile = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${baseNoExt}${ext}`;
            fs.writeFileSync(path.join(uploadsDir, storedFile), buf);
            dispatchAttachments.push({
              name: origName.endsWith(ext) ? origName : origName + ext,
              mimeType,
              size: buf.length,
              dataUrl: att.dataUrl,
            });
            storedAttachmentMetas.push({
              name: String(att.name || origName),
              mimeType,
              size: buf.length,
              url: `/api/uploads/${storedFile}`,
            });
          }

          if (activeConflict) {
            const enqMode =
              !activeSameConv && requestedMode === "normal"
                ? "queue"
                : requestedMode === "interrupt"
                ? "queue"
                : requestedMode;
            const enq = orchestrator.enqueueMidRunMessage(id, text, enqMode, {
              attachments: dispatchAttachments,
              attachmentMetas: storedAttachmentMetas,
            });
            if (requestedMode === "interrupt") {
              if (activeConflict.conversationId && activeConflict.conversationId !== id) {
                orchestrator.cancelActiveRun(activeConflict.conversationId);
              } else {
                orchestrator.interruptWithPendingItem(enq.id);
              }
              broadcastBridgeState();
              return sendJson(res, 202, { ok: true, interrupted: true, itemId: enq.id });
            }
            broadcastBridgeState();
            return sendJson(res, 202, {
              ok: true,
              enqueued: true,
              queuedBehindOtherConv: !activeSameConv,
              ...enq,
            });
          }

          orchestrator
            .runUserMessage(id, text, {
              attachments: dispatchAttachments,
              attachmentMetas: storedAttachmentMetas,
            })
            .catch(() => {});
          return sendJson(res, 202, { ok: true });
        }

        const queueInterruptMatch = pathname.match(/^\/api\/queue\/([A-Za-z0-9._-]+)\/interrupt$/);
        if (queueInterruptMatch && req.method === "POST") {
          const itemId = decodeURIComponent(queueInterruptMatch[1]);
          const resInt = orchestrator.interruptWithPendingItem(itemId);
          if (!resInt) {
            return sendJson(res, 404, { ok: false, error: "Pending item not found" });
          }
          broadcastBridgeState();
          return sendJson(res, 200, {
            ok: true,
            interrupted: true,
            itemId,
            queue: orchestrator.getQueueSnapshot(),
          });
        }

        const queueDeleteMatch = pathname.match(/^\/api\/queue\/([A-Za-z0-9._-]+)$/);
        if (queueDeleteMatch && req.method === "DELETE") {
          const itemId = decodeURIComponent(queueDeleteMatch[1]);
          const removed = orchestrator.removePendingItem(itemId);
          broadcastBridgeState();
          return sendJson(res, 200, {
            ok: true,
            removed: removed
              ? {
                  id: removed.id,
                  mode: removed.mode,
                  conversationId: removed.conversationId,
                  text: removed.text || "",
                }
              : null,
            queue: orchestrator.getQueueSnapshot(),
          });
        }

        if (req.method === "POST" && pathname === "/api/cancel") {
          const body = await readJsonBody(req).catch(() => ({}));
          const targetConvId = body && typeof body.conversationId === "string" && body.conversationId.trim()
            ? body.conversationId.trim()
            : null;
          const stopped = orchestrator.cancelActiveRun(targetConvId);
          return sendJson(res, 200, { ok: true, stopped });
        }

        return sendJson(res, 404, { ok: false, error: "Unknown API endpoint" });
      }

      if (pathname === "/manifest.webmanifest" && (req.method === "GET" || req.method === "HEAD")) {
        const queryScheme = String(parsedUrl.searchParams.get("scheme") || "").toLowerCase();
        const cookieHdr = String(req.headers.cookie || "");
        const cookieScheme = cookieHdr.match(/(?:^|;\s*)gb_scheme=(dark|light)(?:;|$)/)?.[1] || "";
        const chScheme = String(req.headers["sec-ch-prefers-color-scheme"] || "").toLowerCase();
        const resolvedScheme =
          queryScheme === "dark" || queryScheme === "light"
            ? queryScheme
            : cookieScheme || (chScheme === "dark" ? "dark" : "light");
        const isDarkManifest = resolvedScheme === "dark";
        const activeHex = isDarkManifest ? "#131314" : "#ffffff";
        const manifestBody = JSON.stringify(
          {
            id: "/",
            name: "Gemini Bridge",
            short_name: "Gemini Bridge",
            description: "Remote MCP Hub & M3 Workspace for Google AI Studio and Gemini",
            start_url: "/",
            scope: "/",
            display: "standalone",
            theme_color: activeHex,
            background_color: activeHex,
            color_scheme_dark: {
              theme_color: "#131314",
              background_color: "#131314",
            },
            icons: [
              { src: `/icon.svg?v=${HUB_VERSION}`, sizes: "any", type: "image/svg+xml", purpose: "any" },
              { src: `/icon-192.png?v=${HUB_VERSION}`, sizes: "192x192", type: "image/png", purpose: "any" },
              { src: `/icon-512.png?v=${HUB_VERSION}`, sizes: "512x512", type: "image/png", purpose: "any" },
              { src: `/icon-maskable-192.png?v=${HUB_VERSION}`, sizes: "192x192", type: "image/png", purpose: "maskable" },
              { src: `/icon-maskable-512.png?v=${HUB_VERSION}`, sizes: "512x512", type: "image/png", purpose: "maskable" },
            ],
          },
          null,
          2
        );
        res.writeHead(200, {
          "Content-Type": "application/manifest+json; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
          "CDN-Cache-Control": "no-store",
        });
        res.end(req.method === "HEAD" ? undefined : manifestBody);
        return;
      }

      const isSpaRoute = pathname === "/" || /^\/(?:build|playground|gemini)(?:\/[^/]+)?\/?$/i.test(pathname);
      const relPath = isSpaRoute ? "index.html" : pathname.slice(1);
      const safeFile = path.resolve(PUBLIC_DIR, relPath);
      if (!safeFile.startsWith(PUBLIC_DIR) || !fs.existsSync(safeFile) || fs.statSync(safeFile).isDirectory()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const ext = path.extname(safeFile).toLowerCase();
      const headers = {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        "CDN-Cache-Control": "no-store",
      };
      if (relPath === "index.html") {
        headers["Accept-CH"] = "Sec-CH-Prefers-Color-Scheme";
        headers["Vary"] = "Sec-CH-Prefers-Color-Scheme";
      }
      if (relPath === "sw.js") {
        headers["Service-Worker-Allowed"] = "/";
      }
      res.writeHead(200, headers);
      fs.createReadStream(safeFile).pipe(res);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  server.on("upgrade", (req, socket, head) => {
    const httpBase = "http:" + "//" + (req.headers.host || "0.0.0.0");
    const parsedUrl = new URL(req.url || "/", httpBase);
    if (!isAuthorizedRequest(req, parsedUrl)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    if (parsedUrl.pathname === "/ws/extension") {
      const conn = upgradeToWebSocket(req, socket, head);
      if (!conn) return;

      const prevConn = extensionConn;
      const wasDisconnectedOrActive =
        Boolean(extensionState.reconnecting) || Boolean(orchestrator.getActiveRun());
      let connHandshakeReconciled = false;
      extensionConn = conn;
      if (prevConn && prevConn !== conn) {
        prevConn.close(1000, "Replaced by newer extension connection");
      }
      extensionState = { ...extensionState, connected: true };
      orchestrator.pauseDisconnectTimerOnUpgrade();
      syncAccountPrefsToExtension();
      syncRunStateToExtension();
      broadcastBridgeState();

      conn.on("json", (msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "ping") {
          conn.sendJson({ type: "pong", ts: msg.ts || Date.now() });
          return;
        }
        if (msg.type === "hello" || msg.type === "bridge_status") {
          applyExtensionStatusMsg(msg);
          if (!connHandshakeReconciled) {
            connHandshakeReconciled = true;
            syncAccountPrefsToExtension();
            syncRunStateToExtension();
            if (wasDisconnectedOrActive || orchestrator.pendingRequests.size > 0 || orchestrator.pendingControls.size > 0) {
              orchestrator.onExtensionReconnected(extensionState);
            }
          }
          broadcastBridgeState();
          return;
        }
        if (msg.type === "reconcile_missing") {
          orchestrator.onReconcileMissing(msg);
          return;
        }
        if (msg.type === "control_result") {
          if (msg.state) {
            applyExtensionStatusMsg(msg.state);
            broadcastBridgeState();
          }
          orchestrator.onControlResult(msg);
          return;
        }
        if (msg.type === "manage_pending_queue") {
          const reqId = msg.requestId || "";
          const itemId = String(msg.itemId || "");
          let result = null;
          if (msg.action === "remove") {
            result = orchestrator.removePendingItem(itemId);
          } else if (msg.action === "toggle_mode") {
            result = orchestrator.togglePendingItemMode(itemId);
          } else if (msg.action === "interrupt_now") {
            result = orchestrator.interruptWithPendingItem(itemId);
          }
          syncRunStateToExtension();
          broadcastBridgeState();
          if (reqId) {
            conn.sendJson({
              type: "manage_pending_queue_ack",
              requestId: reqId,
              ok: Boolean(result),
              result,
            });
          }
          return;
        }
        if (msg.type === "mcp_admin") {
          const reqId = msg.requestId || "";
          const action = String(msg.action || "get_state");
          const payload = msg.payload && typeof msg.payload === "object" ? msg.payload : {};
          (async () => {
            try {
              if (action === "get_state") {
                if (reqId) {
                  conn.sendJson({
                    type: "mcp_admin_ack",
                    requestId: reqId,
                    ok: true,
                    ...buildMcpAdminSnapshot(),
                  });
                }
                return;
              }
              if (action === "reload_all") {
                await mcpPool.refreshAll();
                broadcastBridgeState();
                if (reqId) {
                  conn.sendJson({
                    type: "mcp_admin_ack",
                    requestId: reqId,
                    ok: true,
                    ...buildMcpAdminSnapshot(),
                  });
                }
                return;
              }
              if (action === "reload_server") {
                const srvName = String(payload.name || "").trim();
                if (!srvName) throw new Error("Missing MCP server name.");
                const serverSummary = await mcpPool.refreshServer(srvName);
                broadcastBridgeState();
                if (reqId) {
                  conn.sendJson({
                    type: "mcp_admin_ack",
                    requestId: reqId,
                    ok: true,
                    server: serverSummary,
                    ...buildMcpAdminSnapshot(),
                  });
                }
                return;
              }
              if (action === "create_server") {
                if (!options.mcpServers && db.getMcpServer(payload.name)) {
                  throw new Error(`MCP server "${payload.name}" already exists`);
                }
                const saved = options.mcpServers
                  ? {
                      name: String(payload.name || "").trim(),
                      url: String(payload.url || "").trim(),
                      authType: payload.authType || "auto",
                      bearerToken: payload.bearerToken || "",
                      headers: payload.headers || {},
                      oauthScopes: payload.oauthScopes || "",
                    }
                  : db.upsertMcpServer(payload);
                const serverSummary = await mcpPool.upsertServer(saved);
                broadcastBridgeState();
                if (reqId) {
                  conn.sendJson({
                    type: "mcp_admin_ack",
                    requestId: reqId,
                    ok: true,
                    server: serverSummary,
                    ...buildMcpAdminSnapshot(),
                  });
                }
                return;
              }
              if (action === "update_server") {
                const existingName = String(payload.existingName || payload.name || "").trim();
                if (!existingName) throw new Error("Missing target MCP server name.");
                const saved = options.mcpServers
                  ? {
                      name: String(payload.name || existingName).trim(),
                      url: String(payload.url || "").trim(),
                      authType: payload.authType || "auto",
                      bearerToken: payload.bearerToken || "",
                      headers: payload.headers || {},
                      oauthScopes: payload.oauthScopes || "",
                    }
                  : db.upsertMcpServer(payload, existingName);
                const serverSummary = await mcpPool.upsertServer(saved, existingName);
                broadcastBridgeState();
                if (reqId) {
                  conn.sendJson({
                    type: "mcp_admin_ack",
                    requestId: reqId,
                    ok: true,
                    server: serverSummary,
                    ...buildMcpAdminSnapshot(),
                  });
                }
                return;
              }
              if (action === "delete_server") {
                const srvName = String(payload.name || "").trim();
                if (!srvName) throw new Error("Missing MCP server name.");
                if (!options.mcpServers) {
                  db.deleteMcpServer(srvName);
                }
                mcpPool.removeServer(srvName, true);
                broadcastBridgeState();
                if (reqId) {
                  conn.sendJson({
                    type: "mcp_admin_ack",
                    requestId: reqId,
                    ok: true,
                    ...buildMcpAdminSnapshot(),
                  });
                }
                return;
              }
              if (action === "start_oauth") {
                const srvName = String(payload.name || "").trim();
                if (!srvName) throw new Error("Missing MCP server name.");
                const callbackUrl =
                  typeof payload.callbackUrl === "string" && payload.callbackUrl
                    ? payload.callbackUrl
                    : `${getPublicOrigin(req)}/api/mcp/oauth/callback`;
                const flow = await mcpPool.startOAuthFlow(srvName, callbackUrl);
                if (reqId) {
                  conn.sendJson({
                    type: "mcp_admin_ack",
                    requestId: reqId,
                    ok: true,
                    ...flow,
                    callbackUrl,
                  });
                }
                return;
              }
              if (action === "update_settings") {
                const hubSettings = db.updateHubSettings(payload);
                if (payload.defaultAccountEmail !== undefined || payload.defaultAccountByProvider !== undefined) {
                  syncAccountPrefsToExtension();
                }
                broadcastToClients({ type: "hub_settings_updated", hubSettings });
                broadcastBridgeState();
                if (reqId) {
                  conn.sendJson({
                    type: "mcp_admin_ack",
                    requestId: reqId,
                    ok: true,
                    ...buildMcpAdminSnapshot(),
                  });
                }
                return;
              }
              throw new Error(`Unknown mcp_admin action: ${action}`);
            } catch (err) {
              if (reqId) {
                conn.sendJson({
                  type: "mcp_admin_ack",
                  requestId: reqId,
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                });
              }
            }
          })();
          return;
        }
        if (msg.type === "native_user_submit") {
          const text = String(msg.text || "").trim();
          const reqId = msg.requestId || "";
          if (!text) {
            if (reqId) conn.sendJson({ type: "native_submit_ack", requestId: reqId, ok: false, error: "Prompt is empty." });
            return;
          }
          const submitProv = msg.provider === "gemini" ? "gemini" : "aistudio";
          const convForUrl = msg.url ? db.findConversationByAiStudioUrl(msg.url) : null;
          const isConcreteUrl = isConcreteAiStudioSessionUrl(msg.url);
          const allActiveRuns = orchestrator.getActiveRuns();
          const normSessionUrl = (u) => String(u || "").split("?")[0].replace(/\/u\/\d+(?=\/|$)/, "").replace(/\/+$/, "");
          const activeForThisConv =
            (convForUrl ? orchestrator.getActiveRun(convForUrl.id) : null) ||
            allActiveRuns.find(
              (r) =>
                typeof msg.tabId === "number" &&
                typeof r.targetTabId === "number" &&
                msg.tabId === r.targetTabId &&
                (!isConcreteUrl || !r.aistudioUrl || normSessionUrl(r.aistudioUrl) === normSessionUrl(msg.url))
            ) ||
            null;
          if (activeForThisConv) {
            syncRunStateToExtension();
            if (!/^\/compact(?:\s|$)/i.test(text)) {
              const targetConvId = activeForThisConv.conversationId;
              const requestedMode = msg.queueMode === "queue" ? "queue" : "steer";
              const enq = orchestrator.enqueueMidRunMessage(targetConvId, text, requestedMode, {
                fromNativeTab: true,
                targetTabId: typeof msg.tabId === "number" ? msg.tabId : null,
              });
              if (msg.queueMode === "interrupt") {
                orchestrator.interruptWithPendingItem(enq.id);
              }
              broadcastBridgeState();
              if (reqId) {
                conn.sendJson({
                  type: "native_submit_ack",
                  requestId: reqId,
                  ok: true,
                  conversationId: targetConvId,
                  itemId: enq.id,
                  steered: enq.mode === "steer" && msg.queueMode !== "interrupt",
                  queued: enq.mode === "queue" && msg.queueMode !== "interrupt",
                  otherRunBusy: false,
                  interrupted: msg.queueMode === "interrupt",
                });
              }
              return;
            }
            if (reqId) {
              const busyMsg =
                activeForThisConv.phase === "tool"
                  ? "MCP Bridge Hub is currently executing MCP tools for this run — please wait for tool results."
                  : "This conversation already has an active run in progress.";
              conn.sendJson({
                type: "native_submit_ack",
                requestId: reqId,
                ok: false,
                error: busyMsg,
              });
            }
            return;
          }
          let conv = convForUrl;
          if (!conv) {
            const cleanPageTitle = String(msg.title || "")
              .replace(/\s*[-|·]\s*Google\s+(?:Gemini|AI\s+Studio).*$/i, "")
              .trim();
            const useTitle =
              cleanPageTitle && !/^(?:gemini|google\s+gemini|google\s+ai\s+studio|new\s+chat|untitled)$/i.test(cleanPageTitle)
                ? cleanPageTitle.slice(0, 80)
                : text.replace(/\s+/g, " ").slice(0, 42) || (submitProv === "gemini" ? "Gemini chat" : "AI Studio chat");
            conv = db.createConversation({
              title: useTitle,
              provider: submitProv,
              mode: submitProv === "gemini" ? "chat" : msg.mode === "chat" ? "chat" : "apps",
              model: msg.model || extensionState.model || "",
              aistudio_url: isConcreteAiStudioSessionUrl(msg.url) ? msg.url : "",
            });
            broadcastToClients({ type: "conversation_updated", conversation: conv });
          }
          if (reqId) {
            conn.sendJson({
              type: "native_submit_ack",
              requestId: reqId,
              ok: true,
              conversationId: conv.id,
            });
          }
          orchestrator
            .runUserMessage(conv.id, text, {
              fromNativeTab: true,
              targetTabId: typeof msg.tabId === "number" ? msg.tabId : null,
            })
            .catch(() => {});
          return;
        }
        if (msg.type === "turn_stream") {
          extensionState.busy = true;
          if (typeof msg.tokenCount === "number") extensionState.tokenCount = msg.tokenCount;
          if (msg.tokenText !== undefined) extensionState.tokenText = String(msg.tokenText);
          orchestrator.onExtensionStream(msg);
          return;
        }
        if (msg.type === "turn_complete") {
          extensionState.busy = false;
          if (msg.provider) extensionState.provider = msg.provider;
          if (msg.url) extensionState.url = msg.url;
          if (msg.model) extensionState.model = msg.model;
          if (msg.subMode) extensionState.subMode = msg.subMode;
          if (msg.accountEmail) extensionState.accountEmail = msg.accountEmail;
          if (msg.accountName) extensionState.accountName = msg.accountName;
          if (msg.accountAvatar) extensionState.accountAvatar = msg.accountAvatar;
          if (msg.accountTier) extensionState.accountTier = msg.accountTier;
          if (msg.nativeTools) extensionState.nativeTools = msg.nativeTools;
          if (msg.temporaryChat !== undefined) extensionState.temporaryChat = Boolean(msg.temporaryChat);
          if (msg.legacyMcpDetected !== undefined) extensionState.legacyMcpDetected = Boolean(msg.legacyMcpDetected);
          if (typeof msg.tokenCount === "number") extensionState.tokenCount = msg.tokenCount;
          if (msg.tokenText !== undefined) extensionState.tokenText = String(msg.tokenText);
          if (typeof msg.turnCount === "number") extensionState.turnCount = msg.turnCount;
          orchestrator.onExtensionComplete(msg);
          broadcastBridgeState();
          return;
        }
        if (msg.type === "turn_error") {
          extensionState.busy = false;
          orchestrator.onExtensionError(msg);
          broadcastBridgeState();
        }
      });

      conn.on("close", () => {
        if (extensionConn === conn) {
          extensionConn = null;
          const hasActiveRun = Boolean(orchestrator.getActiveRun());
          if (hasActiveRun) {
            extensionState = {
              ...extensionState,
              connected: false,
              reconnecting: true,
            };
            orchestrator.onExtensionSocketClosed(reconnectGraceMs);
          } else {
            extensionState = {
              ...createDisconnectedExtensionState(),
              accounts: extensionState.accounts || [],
            };
          }
          broadcastBridgeState();
        }
      });
      return;
    }

    if (parsedUrl.pathname === "/ws/client") {
      const conn = upgradeToWebSocket(req, socket, head);
      if (!conn) return;
      clientConns.add(conn);
      conn.sendJson(getBridgeStatePayload());
      conn.on("json", (msg) => {
        if (msg && msg.type === "ping") conn.sendJson({ type: "pong", ts: Date.now() });
      });
      conn.on("close", () => {
        clientConns.delete(conn);
      });
      return;
    }

    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
  });

  let mcpHealTimer = null;
  if (options.autoRefreshMcp !== false) {
    mcpPool.refreshAll().then(() => broadcastBridgeState());
    mcpHealTimer = setInterval(() => {
      mcpPool
        .healDisconnectedServers()
        .then((changed) => {
          if (changed) broadcastBridgeState();
        })
        .catch(() => {});
    }, 20_000);
    mcpHealTimer.unref?.();
  }

  await new Promise((resolve) => server.listen(port, host, resolve));
  const actualPort = server.address().port;

  return {
    server,
    port: actualPort,
    db,
    mcpPool,
    orchestrator,
    close: async (gracefulRestart = false) => {
      if (mcpHealTimer) {
        clearInterval(mcpHealTimer);
        mcpHealTimer = null;
      }
      if (gracefulRestart) {
        orchestrator.prepareForGracefulRestart();
      } else {
        orchestrator.onExtensionDisconnected();
      }
      for (const c of clientConns) c.close();
      if (extensionConn) extensionConn.close();
      const closePromise = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections?.();
      await closePromise;
      db.close();
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createHubServer().then((hub) => {
    console.log(`[Gemini Bridge Hub v${HUB_VERSION}] Listening on port ${hub.port}`);
    let shuttingDown = false;
    const onSignal = (sig) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`[Gemini Bridge Hub] Received ${sig} — saving run checkpoint for zero-drop restart...`);
      const forceExit = setTimeout(() => process.exit(0), 650);
      forceExit.unref?.();
      hub.close(true).finally(() => process.exit(0));
    };
    process.on("SIGTERM", () => onSignal("SIGTERM"));
    process.on("SIGINT", () => onSignal("SIGINT"));
  });
}
