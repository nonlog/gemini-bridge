// Direct MCP Streamable HTTP / SSE Client v3.0.0
// - Dynamic MCP server CRUD (OAuth 2.1 PKCE + Dynamic Client Registration, Bearer, Custom Headers, None)
// - Per-server refresh-token mutex to prevent rotating refresh_token races
// - Full Web OAuth 2.1 re-login & authorization flow (/oauth/start + /oauth/callback)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { listInstalledSkills } from "./skills-store.mjs";

const OAUTH_FLOW_TTL_MS = 15 * 60 * 1000;
const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 530]);

function delayMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isTransientNetworkError(err) {
  const msg = String(err?.cause?.code || err?.code || err?.message || err || "");
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|UND_ERR_|socket hang up|network/i.test(msg);
}

export function importLocalMcpCredentials(servers, tokenStoreFile, overwriteExisting = false) {
  const home = os.homedir();
  const mcpRemoteDir = path.join(home, ".mcp-auth", "mcp-remote-v1");
  const gwAuthPath = path.join(home, ".gemini-workspace", "auth.json");

  let store = {};
  if (fs.existsSync(tokenStoreFile)) {
    try {
      store = JSON.parse(fs.readFileSync(tokenStoreFile, "utf8"));
    } catch (_) {
      store = {};
    }
  }

  let gwOwnerToken = "";
  if (fs.existsSync(gwAuthPath)) {
    try {
      const gw = JSON.parse(fs.readFileSync(gwAuthPath, "utf8"));
      gwOwnerToken = gw.ownerToken || "";
    } catch (_) {}
  }

  let changed = false;
  for (const srv of servers) {
    const existing = store[srv.name] || {};
    // Never clobber an existing dedicated Web OAuth client token unless explicitly requested
    if (!overwriteExisting && existing.web_oauth && existing.refresh_token) {
      continue;
    }

    const md5 = crypto.createHash("md5").update(srv.url).digest("hex");
    const clientFile = path.join(mcpRemoteDir, `${md5}_client_info.json`);
    const tokensFile = path.join(mcpRemoteDir, `${md5}_tokens.json`);

    if (fs.existsSync(clientFile) && fs.existsSync(tokensFile)) {
      if (!overwriteExisting && existing.refresh_token) continue;
      try {
        const clientInfo = JSON.parse(fs.readFileSync(clientFile, "utf8"));
        const tokens = JSON.parse(fs.readFileSync(tokensFile, "utf8"));
        store[srv.name] = {
          ...existing,
          url: srv.url,
          issuer: clientInfo.issuer || new URL(srv.url).origin,
          client_id: clientInfo.client_id,
          client_secret: clientInfo.client_secret || undefined,
          access_token: tokens.access_token || existing.access_token,
          refresh_token: tokens.refresh_token || existing.refresh_token,
          expires_at: normalizeExpiresAt(tokens),
          fallback_bearer: srv.name === "gemini-workspace" && gwOwnerToken ? gwOwnerToken : existing.fallback_bearer,
        };
        changed = true;
        continue;
      } catch (_) {}
    }

    if (srv.name === "gemini-workspace" && gwOwnerToken && !existing.fallback_bearer) {
      store[srv.name] = {
        ...existing,
        url: srv.url,
        fallback_bearer: gwOwnerToken,
      };
      changed = true;
    }
  }

  if (changed || !fs.existsSync(tokenStoreFile)) {
    fs.mkdirSync(path.dirname(tokenStoreFile), { recursive: true });
    fs.writeFileSync(tokenStoreFile, JSON.stringify(store, null, 2), "utf8");
  }
  return store;
}

function normalizeExpiresAt(tokens) {
  if (typeof tokens.expires_at === "number") {
    return tokens.expires_at < 1e11 ? tokens.expires_at * 1000 : tokens.expires_at;
  }
  if (typeof tokens.expires_in === "number") {
    return Date.now() + tokens.expires_in * 1000;
  }
  return 0;
}

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function fetchJsonSafe(url, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options.timeoutMs || 8000);
  try {
    const res = await fetch(url, {
      ...options,
      signal: ctrl.signal,
      headers: {
        Accept: "application/json",
        ...(options.headers || {}),
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverMcpOAuthMetadata(mcpUrl) {
  const parsed = new URL(mcpUrl);
  const origin = parsed.origin;
  const pathname = parsed.pathname.replace(/\/+$/, "");

  let resourceMetaUrl = "";
  try {
    const probeCtrl = new AbortController();
    const probeTimer = setTimeout(() => probeCtrl.abort(), 6000);
    const probeRes = await fetch(mcpUrl, {
      method: "POST",
      signal: probeCtrl.signal,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "bridge-oauth-discovery", version: "3.0.0" },
        },
      }),
    });
    clearTimeout(probeTimer);
    const wwwAuth = probeRes.headers.get("www-authenticate") || "";
    const m = wwwAuth.match(/resource_metadata="([^"]+)"/i) || wwwAuth.match(/resource_metadata=([^\s,]+)/i);
    if (m && m[1]) resourceMetaUrl = m[1].trim();
  } catch (_) {}

  const prCandidates = [];
  if (resourceMetaUrl) prCandidates.push(resourceMetaUrl);
  if (pathname && pathname !== "/") {
    prCandidates.push(`${origin}/.well-known/oauth-protected-resource${pathname}`);
  }
  prCandidates.push(`${origin}/.well-known/oauth-protected-resource`);

  let authServerBase = "";
  let resourceIdentifier = "";
  let resourceScopes = [];
  for (const prUrl of prCandidates) {
    const pr = await fetchJsonSafe(prUrl);
    if (pr && typeof pr === "object") {
      if (typeof pr.resource === "string" && pr.resource) {
        resourceIdentifier = pr.resource;
      }
      if (Array.isArray(pr.scopes_supported) && pr.scopes_supported.length > 0) {
        resourceScopes = pr.scopes_supported;
      }
      if (Array.isArray(pr.authorization_servers) && pr.authorization_servers[0]) {
        authServerBase = String(pr.authorization_servers[0]).replace(/\/+$/, "");
        break;
      }
    }
  }

  const asCandidates = [];
  if (authServerBase) {
    try {
      const asUrl = new URL(authServerBase);
      const asPath = asUrl.pathname.replace(/\/+$/, "");
      if (asPath && asPath !== "/") {
        asCandidates.push(`${asUrl.origin}/.well-known/oauth-authorization-server${asPath}`);
        asCandidates.push(`${asUrl.origin}/.well-known/openid-configuration${asPath}`);
        asCandidates.push(`${authServerBase}/.well-known/oauth-authorization-server`);
        asCandidates.push(`${authServerBase}/.well-known/openid-configuration`);
      } else {
        asCandidates.push(`${asUrl.origin}/.well-known/oauth-authorization-server`);
        asCandidates.push(`${asUrl.origin}/.well-known/openid-configuration`);
      }
    } catch (_) {}
  }
  asCandidates.push(`${origin}/.well-known/oauth-authorization-server`);
  asCandidates.push(`${origin}/.well-known/openid-configuration`);

  for (const metaUrl of Array.from(new Set(asCandidates))) {
    const meta = await fetchJsonSafe(metaUrl);
    if (meta && meta.authorization_endpoint && meta.token_endpoint) {
      return {
        issuer: meta.issuer || authServerBase || origin,
        resource: resourceIdentifier,
        authorizationEndpoint: meta.authorization_endpoint,
        tokenEndpoint: meta.token_endpoint,
        registrationEndpoint: meta.registration_endpoint || "",
        // Prefer resource-specific scopes (RFC 9728) over broad AS scopes
        scopesSupported:
          resourceScopes.length > 0
            ? resourceScopes
            : Array.isArray(meta.scopes_supported)
            ? meta.scopes_supported
            : [],
        tokenAuthMethods: Array.isArray(meta.token_endpoint_auth_methods_supported)
          ? meta.token_endpoint_auth_methods_supported
          : ["none", "client_secret_post"],
      };
    }
  }

  const fallbackBase = authServerBase || origin;
  return {
    issuer: fallbackBase,
    resource: resourceIdentifier,
    authorizationEndpoint: `${fallbackBase}/authorize`,
    tokenEndpoint: `${fallbackBase}/token`,
    registrationEndpoint: `${fallbackBase}/register`,
    scopesSupported: resourceScopes,
    tokenAuthMethods: ["none", "client_secret_post"],
  };
}

class RemoteMcpConnection {
  constructor({ name, url, authType = "auto", bearerToken = "", headers = {}, oauthScopes = "", tokenStoreFile }) {
    this.name = name;
    this.url = url;
    this.authType = authType || "auto";
    this.bearerToken = bearerToken || "";
    this.customHeaders = headers && typeof headers === "object" ? headers : {};
    this.oauthScopes = oauthScopes || "";
    this.tokenStoreFile = tokenStoreFile;
    this.sessionId = null;
    this.initialized = false;
    this.tools = [];
    this.lastError = null;
    this.authRequired = false;
    this.nextId = 1;
    this.tokenEndpointCache = null;
    this._refreshPromise = null;
  }

  updateConfig({ name, url, authType, bearerToken, headers, oauthScopes }) {
    if (name && name !== this.name) {
      const oldCreds = this._readCreds();
      this._deleteCreds();
      this.name = name;
      if (Object.keys(oldCreds).length > 0) this._writeCreds(oldCreds);
    }
    if (url && url !== this.url) {
      this.url = url;
      this.sessionId = null;
      this.initialized = false;
      this.tokenEndpointCache = null;
    }
    if (authType !== undefined) {
      this.authType = authType || "auto";
      this.sessionId = null;
      this.initialized = false;
    }
    if (bearerToken !== undefined) {
      this.bearerToken = bearerToken || "";
    }
    if (headers !== undefined) {
      this.customHeaders = headers && typeof headers === "object" ? headers : {};
    }
    if (oauthScopes !== undefined) {
      this.oauthScopes = oauthScopes || "";
    }
  }

  _readCreds() {
    if (!fs.existsSync(this.tokenStoreFile)) return {};
    try {
      const all = JSON.parse(fs.readFileSync(this.tokenStoreFile, "utf8"));
      return all[this.name] || {};
    } catch (_) {
      return {};
    }
  }

  _writeCreds(creds) {
    let all = {};
    if (fs.existsSync(this.tokenStoreFile)) {
      try {
        all = JSON.parse(fs.readFileSync(this.tokenStoreFile, "utf8"));
      } catch (_) {}
    }
    all[this.name] = creds;
    fs.mkdirSync(path.dirname(this.tokenStoreFile), { recursive: true });
    fs.writeFileSync(this.tokenStoreFile, JSON.stringify(all, null, 2), "utf8");
  }

  _deleteCreds() {
    if (!fs.existsSync(this.tokenStoreFile)) return;
    try {
      const all = JSON.parse(fs.readFileSync(this.tokenStoreFile, "utf8"));
      delete all[this.name];
      fs.writeFileSync(this.tokenStoreFile, JSON.stringify(all, null, 2), "utf8");
    } catch (_) {}
  }

  async _discoverTokenEndpoint(issuerUrl) {
    if (this.tokenEndpointCache) return this.tokenEndpointCache;
    const meta = await discoverMcpOAuthMetadata(this.url);
    if (meta?.tokenEndpoint) {
      this.tokenEndpointCache = meta.tokenEndpoint;
      return meta.tokenEndpoint;
    }
    const base = (issuerUrl || new URL(this.url).origin).replace(/\/+$/, "");
    this.tokenEndpointCache = `${base}/token`;
    return this.tokenEndpointCache;
  }

  async _refreshAccessToken(creds) {
    if (this._refreshPromise) return await this._refreshPromise;
    this._refreshPromise = (async () => {
      try {
        const latest = this._readCreds();
        const activeCreds = latest.refresh_token ? latest : creds;

        if (!activeCreds.refresh_token || !activeCreds.client_id) {
          if (this.bearerToken) return this.bearerToken;
          if (activeCreds.fallback_bearer) return activeCreds.fallback_bearer;
          this.authRequired = true;
          throw new Error(`${this.name} requires OAuth sign-in (missing refresh_token)`);
        }

        const tokenEndpoint = activeCreds.token_endpoint || (await this._discoverTokenEndpoint(activeCreds.issuer));
        const body = new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: activeCreds.refresh_token,
          client_id: activeCreds.client_id,
        });
        if (activeCreds.client_secret) {
          body.set("client_secret", activeCreds.client_secret);
        }
        if (activeCreds.resource) {
          body.set("resource", activeCreds.resource);
        }

        const res = await fetch(tokenEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: body.toString(),
        });

        if (!res.ok) {
          if (this.bearerToken) return this.bearerToken;
          if (activeCreds.fallback_bearer) return activeCreds.fallback_bearer;
          const errTxt = await res.text().catch(() => "");
          this.authRequired = true;
          throw new Error(`${this.name} OAuth session expired (${res.status}). Click "Sign in" to re-authorize: ${errTxt.slice(0, 140)}`);
        }

        const data = await res.json();
        const updated = {
          ...activeCreds,
          access_token: data.access_token,
          refresh_token: data.refresh_token || activeCreds.refresh_token,
          expires_at: normalizeExpiresAt(data) || Date.now() + 3600 * 1000,
        };
        this._writeCreds(updated);
        this.authRequired = false;
        return updated.access_token;
      } finally {
        this._refreshPromise = null;
      }
    })();
    return await this._refreshPromise;
  }

  async _getBearerToken(forceRefresh = false) {
    if (this.authType === "none" || this.authType === "headers") {
      return "";
    }
    if (this.authType === "bearer") {
      const envKey = `${this.name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_BEARER_TOKEN`;
      return this.bearerToken || process.env[envKey] || "";
    }

    const envKey = `${this.name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_BEARER_TOKEN`;
    if (this.authType === "auto" && (this.bearerToken || process.env[envKey])) {
      return this.bearerToken || process.env[envKey];
    }

    const creds = this._readCreds();
    const expiringSoon = creds.expires_at && Date.now() > creds.expires_at - 90_000;

    if (!forceRefresh && creds.access_token && !expiringSoon) {
      return creds.access_token;
    }
    if (creds.refresh_token && creds.client_id) {
      return await this._refreshAccessToken(creds);
    }
    if (creds.access_token && !forceRefresh) return creds.access_token;
    if (this.bearerToken) return this.bearerToken;
    if (creds.fallback_bearer) return creds.fallback_bearer;
    return "";
  }

  async _rpc(method, params = {}, isNotification = false, allowRetry = true, transientAttempt = 0) {
    const reqId = isNotification ? undefined : this.nextId++;
    const rpcBody = isNotification
      ? { jsonrpc: "2.0", method, params }
      : { jsonrpc: "2.0", id: reqId, method, params };

    const token = await this._getBearerToken(false);
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(this.customHeaders || {}),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;

    let res;
    try {
      res = await fetch(this.url, {
        method: "POST",
        headers,
        body: JSON.stringify(rpcBody),
      });
    } catch (err) {
      if (transientAttempt < 2 && isTransientNetworkError(err)) {
        await delayMs(transientAttempt === 0 ? 750 : 1800);
        return await this._rpc(method, params, isNotification, allowRetry, transientAttempt + 1);
      }
      throw err;
    }

    if (TRANSIENT_HTTP_STATUSES.has(res.status) && transientAttempt < 2) {
      await res.text().catch(() => "");
      await delayMs(transientAttempt === 0 ? 750 : 1800);
      return await this._rpc(method, params, isNotification, allowRetry, transientAttempt + 1);
    }

    if (res.status === 401 && allowRetry && this.authType !== "none") {
      const creds = this._readCreds();
      let retryToken = "";
      try {
        retryToken = await this._getBearerToken(true);
      } catch (_) {
        retryToken = this.bearerToken || creds.fallback_bearer || "";
      }
      if (retryToken) {
        headers.Authorization = `Bearer ${retryToken}`;
        res = await fetch(this.url, {
          method: "POST",
          headers,
          body: JSON.stringify(rpcBody),
        });
      }
    }

    if ((res.status === 404 || res.status === 400) && this.sessionId && allowRetry && method !== "initialize") {
      this.sessionId = null;
      this.initialized = false;
      await this.ensureInitialized();
      return await this._rpc(method, params, isNotification, false);
    }

    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;

    if (!res.ok) {
      if (res.status === 401) {
        this.authRequired = true;
        throw new Error(`${this.name} unauthorized (HTTP 401). Click "Sign in" or configure a Bearer token.`);
      }
      const txt = await res.text().catch(() => "");
      throw new Error(`MCP ${this.name}.${method} HTTP ${res.status}: ${txt.slice(0, 220)}`);
    }

    this.authRequired = false;

    if (isNotification || res.status === 202) {
      return null;
    }

    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const rawText = await res.text();
    if (!rawText.trim()) return null;

    let msg;
    if (ct.includes("text/event-stream")) {
      msg = parseSseJsonRpc(rawText, reqId);
    } else {
      msg = JSON.parse(rawText);
    }

    if (msg && msg.error) {
      throw new Error(`MCP ${this.name}.${method} RPC Error: ${msg.error.message || JSON.stringify(msg.error)}`);
    }
    return msg ? msg.result : null;
  }

  async ensureInitialized() {
    if (this.initialized) return;
    await this._rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "gemini-aistudio-bridge-hub", version: "3.1.0" },
    });
    await this._rpc("notifications/initialized", {}, true).catch(() => {});
    this.initialized = true;
  }

  async refreshTools() {
    try {
      this.sessionId = null;
      this.initialized = false;
      await this.ensureInitialized();
      const res = await this._rpc("tools/list", {});
      this.tools = Array.isArray(res?.tools) ? res.tools : [];
      this.lastError = null;
      this.authRequired = false;
      return this.tools;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return this.tools;
    }
  }

  async callTool(toolName, args = {}) {
    await this.ensureInitialized();
    const result = await this._rpc("tools/call", {
      name: toolName,
      arguments: args || {},
    });
    if (this.lastError) {
      this.lastError = null;
      this.authRequired = false;
      if (this.tools.length === 0) {
        this.refreshTools().catch(() => {});
      }
    }
    return result;
  }

  getSummary() {
    const creds = this._readCreds();
    return {
      name: this.name,
      url: this.url,
      authType: this.authType,
      hasBearerToken: Boolean(this.bearerToken),
      hasOAuthToken: Boolean(creds.access_token || creds.refresh_token),
      oauthExpiresAt: creds.expires_at || 0,
      headers: this.customHeaders,
      oauthScopes: this.oauthScopes,
      connected: this.tools.length > 0 && !this.lastError,
      authRequired: Boolean(
        this.authRequired || /401|unauthorized|sign[- ]?in|invalid_grant|refresh_token/i.test(this.lastError || "")
      ),
      toolCount: this.tools.length,
      tools: this.tools.map((t) => t.name),
      error: this.lastError,
    };
  }
}

function parseSseJsonRpc(rawSse, expectedId) {
  const lines = rawSse.split(/\r?\n/);
  let dataLines = [];
  let lastParsed = null;

  const flushEvent = () => {
    if (dataLines.length === 0) return null;
    const joined = dataLines.join("\n").trim();
    dataLines = [];
    if (!joined) return null;
    try {
      const parsed = JSON.parse(joined);
      lastParsed = parsed;
      if (expectedId === undefined || parsed.id === expectedId) {
        return parsed;
      }
    } catch (_) {}
    return null;
  };

  for (const line of lines) {
    if (line === "") {
      const matched = flushEvent();
      if (matched) return matched;
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  const tail = flushEvent();
  return tail || lastParsed;
}

function loadEnvUserSkills() {
  if (!process.env.BRIDGE_USER_SKILLS_JSON) return [];
  try {
    const parsed = JSON.parse(process.env.BRIDGE_USER_SKILLS_JSON);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && s.handle)
      .map((s) => ({
        id: `user-skill:${s.handle}`,
        handle: String(s.handle).trim(),
        label: String(s.label || s.handle).trim(),
        kind: "skill",
        source: "user-skill",
        description: String(s.description || "").trim(),
        instructions: String(s.instructions || "").trim(),
      }));
  } catch (_) {
    return [];
  }
}

const BUILTIN_GEMINI_EXTENSIONS = [
  { handle: "Gmail", label: "Gmail", description: "Search, read, draft & manage emails via native Gemini Workspace connector" },
  { handle: "Google-Drive", label: "Google Drive", description: "Search & read files, Docs, Sheets & PDFs in Google Drive" },
  { handle: "Google-Docs", label: "Google Docs", description: "Create & edit formatted Google Docs natively" },
  { handle: "Google-Calendar", label: "Google Calendar", description: "Check schedule, find free slots & manage Calendar events" },
  { handle: "Google-Tasks", label: "Google Tasks", description: "List, create, update & complete Google Tasks" },
  { handle: "Google-Keep", label: "Google Keep", description: "Read, create & update notes and checklists in Google Keep" },
  { handle: "YouTube", label: "YouTube", description: "Search YouTube videos, metadata & timestamped transcripts" },
  { handle: "Google-Maps", label: "Google Maps", description: "Find places, local details, distances & step-by-step directions" },
];

export class McpPool {
  constructor(serverConfigs, tokenStoreFile) {
    this.tokenStoreFile = tokenStoreFile;
    this.servers = new Map();
    this.pendingOAuthFlows = new Map();
    this.executorCatalog = { apps: [], skills: [], updatedAt: 0 };
    for (const cfg of serverConfigs) {
      this.servers.set(cfg.name, new RemoteMcpConnection({ ...cfg, tokenStoreFile }));
    }
  }

  async _refreshExecutorCatalog() {
    const appMap = new Map();
    const subSkills = [];
    for (const [srvName, conn] of this.servers.entries()) {
      if (!conn || conn.lastError || !conn.tools.some((t) => t.name === "skills")) continue;
      try {
        const raw = await conn.callTool("skills", {});
        let entries = raw?.structuredContent?.result;
        if (!Array.isArray(entries) && Array.isArray(raw?.content)) {
          const txt = raw.content.find((c) => c?.type === "text")?.text;
          if (txt) {
            const parsed = JSON.parse(txt);
            entries = Array.isArray(parsed) ? parsed : parsed?.result;
          }
        }
        if (!Array.isArray(entries) || entries.length === 0) continue;

        for (const item of entries) {
          const app = String(item?.app || "").trim();
          const name = String(item?.name || "").trim();
          const appName = String(item?.appName || app).trim();
          const summary = String(item?.summary || "").replace(/\s+/g, " ").trim();
          if (!app || !name) continue;

          if (app !== srvName && !appMap.has(app)) {
            appMap.set(app, {
              id: `executor-app:${app}`,
              handle: app,
              label: appName || app,
              kind: "connector",
              source: "executor-app",
              server: srvName,
              app,
              description: summary.slice(0, 140),
            });
          } else if (app !== srvName && name === "tools" && summary) {
            const existing = appMap.get(app);
            if (existing) existing.description = summary.slice(0, 140);
          }

          if (name !== "tools" && name !== app) {
            subSkills.push({
              id: `executor-skill:${app}/${name}`,
              handle: `${app}/${name}`,
              label: `${appName || app} · ${name}`,
              kind: "skill",
              source: "executor-skill",
              server: srvName,
              app,
              skillName: name,
              description: summary.slice(0, 140),
            });
          }
        }
      } catch (_) {}
    }
    this.executorCatalog = {
      apps: Array.from(appMap.values()),
      skills: subSkills,
      updatedAt: Date.now(),
    };
  }

  getMentionCatalog() {
    const items = [];
    const seenHandles = new Set();
    const pushUnique = (entry) => {
      const key = String(entry.handle || "").toLowerCase();
      if (!key || seenHandles.has(key)) return;
      seenHandles.add(key);
      items.push(entry);
    };

    // 1. Installed Hub Skills (${DATA_DIR}/skills/*/SKILL.md) + optional BRIDGE_USER_SKILLS_JSON
    if (this.tokenStoreFile) {
      const dataDir = path.dirname(this.tokenStoreFile);
      for (const sk of listInstalledSkills(dataDir)) {
        if (!sk.enabled) continue;
        pushUnique({ id: `user-skill:${sk.slug}`, handle: sk.slug, label: sk.name || sk.slug, kind: "skill", source: "user-skill", description: sk.description || "Installed Hub skill", instructions: sk.instructions, connected: true });
      }
    }
    for (const sk of loadEnvUserSkills()) {
      pushUnique({ ...sk, connected: true });
    }

    // 2. Dynamically configured Remote MCP Servers
    for (const srv of this.servers.values()) {
      const sum = srv.getSummary();
      pushUnique({
        id: `mcp-server:${srv.name}`,
        handle: srv.name,
        label: srv.name,
        kind: "connector",
        source: "mcp-server",
        server: srv.name,
        connected: sum.connected,
        toolCount: sum.toolCount,
        description: `Remote MCP connector · ${sum.toolCount} tools (${srv.url})`,
      });
    }

    // 3. Dynamically discovered sub-apps & skills from connected MCP gateways (e.g. tools exposing `skills()`)
    for (const appEntry of this.executorCatalog.apps) {
      const srv = this.servers.get(appEntry.server);
      const connected = Boolean(srv && srv.tools.length > 0 && !srv.lastError);
      pushUnique({ ...appEntry, connected });
    }
    for (const skEntry of this.executorCatalog.skills) {
      const srv = this.servers.get(skEntry.server);
      const connected = Boolean(srv && srv.tools.length > 0 && !srv.lastError);
      pushUnique({ ...skEntry, connected });
    }

    // 4. Official Gemini Web 1P Extensions (scoped to Gemini Web provider)
    for (const ext of BUILTIN_GEMINI_EXTENSIONS) {
      pushUnique({
        id: `gemini-ext:${ext.handle.toLowerCase()}`,
        handle: ext.handle,
        label: ext.label,
        kind: "connector",
        source: "gemini-extension",
        providerOnly: "gemini",
        connected: true,
        description: ext.description,
      });
    }

    return items;
  }

  _pruneOAuthFlows() {
    const now = Date.now();
    for (const [st, flow] of this.pendingOAuthFlows.entries()) {
      if (now - flow.createdAt > OAUTH_FLOW_TTL_MS) {
        this.pendingOAuthFlows.delete(st);
      }
    }
  }

  async upsertServer(cfg, oldName = null) {
    if (oldName && oldName !== cfg.name && this.servers.has(oldName)) {
      const existing = this.servers.get(oldName);
      this.servers.delete(oldName);
      existing.updateConfig(cfg);
      this.servers.set(cfg.name, existing);
      await existing.refreshTools();
      return existing.getSummary();
    }

    let conn = this.servers.get(cfg.name);
    if (conn) {
      conn.updateConfig(cfg);
    } else {
      conn = new RemoteMcpConnection({ ...cfg, tokenStoreFile: this.tokenStoreFile });
      this.servers.set(cfg.name, conn);
    }
    await conn.refreshTools();
    return conn.getSummary();
  }

  removeServer(name, clearCredentials = true) {
    const conn = this.servers.get(name);
    if (conn) {
      if (clearCredentials) conn._deleteCreds();
      this.servers.delete(name);
      return true;
    }
    return false;
  }

  async refreshServer(name) {
    const conn = this.servers.get(name);
    if (!conn) throw new Error(`Unknown MCP server "${name}"`);
    await conn.refreshTools();
    if (name === "executor") {
      await this._refreshExecutorCatalog();
    }
    return conn.getSummary();
  }

  async refreshAll() {
    await Promise.all(Array.from(this.servers.values()).map((s) => s.refreshTools()));
    await this._refreshExecutorCatalog();
    return this.getSummaries();
  }

  async healDisconnectedServers() {
    const candidates = Array.from(this.servers.values()).filter((conn) => {
      if (!conn.lastError && conn.tools.length > 0) return false;
      const sum = conn.getSummary();
      return !sum.authRequired;
    });
    if (candidates.length === 0) return false;

    let changed = false;
    let recoveredExecutor = false;
    await Promise.all(
      candidates.map(async (conn) => {
        const prevErr = conn.lastError;
        const prevCount = conn.tools.length;
        await conn.refreshTools();
        if (conn.lastError !== prevErr || conn.tools.length !== prevCount) {
          changed = true;
          if (!conn.lastError && conn.tools.some((t) => t.name === "skills")) {
            recoveredExecutor = true;
          }
        }
      })
    );
    if (recoveredExecutor) {
      await this._refreshExecutorCatalog();
    }
    return changed;
  }

  async startOAuthFlow(serverName, callbackUrl) {
    this._pruneOAuthFlows();
    const conn = this.servers.get(serverName);
    if (!conn) throw new Error(`MCP server "${serverName}" not found`);

    const meta = await discoverMcpOAuthMetadata(conn.url);
    if (!meta || !meta.authorizationEndpoint || !meta.tokenEndpoint) {
      throw new Error(`Could not discover OAuth 2.0 endpoints from ${conn.url}`);
    }

    const existingCreds = conn._readCreds();
    let clientId = "";
    let clientSecret = "";

    // Reuse previously registered Web OAuth client ONLY if registered for this exact callbackUrl
    if (existingCreds.web_oauth && existingCreds.redirect_uri === callbackUrl && existingCreds.client_id) {
      clientId = existingCreds.client_id;
      clientSecret = existingCreds.client_secret || "";
    } else {
      if (!meta.registrationEndpoint) {
        throw new Error(`${serverName} does not support dynamic client registration (RFC 7591). Use a Bearer token instead.`);
      }

      const prefersNone = meta.tokenAuthMethods.includes("none");
      const regPayload = {
        client_name: `Gemini & AI Studio Bridge Hub (${serverName})`,
        redirect_uris: [callbackUrl],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: prefersNone ? "none" : "client_secret_post",
      };

      const regRes = await fetch(meta.registrationEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(regPayload),
      });

      if (!regRes.ok) {
        const errBody = await regRes.text().catch(() => "");
        throw new Error(`${serverName} OAuth client registration failed (${regRes.status}): ${errBody.slice(0, 180)}`);
      }

      const regData = await regRes.json();
      clientId = regData.client_id;
      clientSecret = regData.client_secret || "";
      if (!clientId) {
        throw new Error(`${serverName} dynamic client registration did not return a client_id`);
      }
    }

    const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
    const codeChallenge = base64UrlEncode(crypto.createHash("sha256").update(codeVerifier).digest());
    const state = base64UrlEncode(crypto.randomBytes(24));

    const scopeStr =
      conn.oauthScopes ||
      (Array.isArray(meta.scopesSupported) && meta.scopesSupported.length > 0
        ? meta.scopesSupported.join(" ")
        : "");

    const authUrl = new URL(meta.authorizationEndpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", callbackUrl);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", state);
    if (scopeStr) {
      authUrl.searchParams.set("scope", scopeStr);
    }
    if (meta.resource) {
      authUrl.searchParams.set("resource", meta.resource);
    }

    this.pendingOAuthFlows.set(state, {
      serverName,
      mcpUrl: conn.url,
      issuer: meta.issuer,
      resource: meta.resource || "",
      tokenEndpoint: meta.tokenEndpoint,
      redirectUri: callbackUrl,
      clientId,
      clientSecret,
      codeVerifier,
      createdAt: Date.now(),
    });

    return {
      serverName,
      authorizationUrl: authUrl.toString(),
      state,
      issuer: meta.issuer,
    };
  }

  async completeOAuthFlow({ state, code, error, errorDescription }) {
    this._pruneOAuthFlows();
    const flow = this.pendingOAuthFlows.get(String(state || ""));
    if (!flow) {
      throw new Error('OAuth session expired or invalid. Return to workspace and click "Sign in" again.');
    }
    this.pendingOAuthFlows.delete(String(state));

    if (error) {
      throw new Error(`OAuth authorization denied (${error}): ${errorDescription || ""}`.trim());
    }
    if (!code) {
      throw new Error("OAuth callback is missing authorization code");
    }

    const conn = this.servers.get(flow.serverName);
    if (!conn) {
      throw new Error(`MCP server "${flow.serverName}" was removed`);
    }

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: String(code),
      redirect_uri: flow.redirectUri,
      client_id: flow.clientId,
      code_verifier: flow.codeVerifier,
    });
    if (flow.clientSecret) {
      body.set("client_secret", flow.clientSecret);
    }
    if (flow.resource) {
      body.set("resource", flow.resource);
    }

    const tokenRes = await fetch(flow.tokenEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: body.toString(),
    });

    if (!tokenRes.ok) {
      const errTxt = await tokenRes.text().catch(() => "");
      throw new Error(`OAuth token exchange failed (${tokenRes.status}): ${errTxt.slice(0, 200)}`);
    }

    const tokenData = await tokenRes.json();
    const existingCreds = conn._readCreds();
    conn._writeCreds({
      ...existingCreds,
      web_oauth: true,
      url: conn.url,
      issuer: flow.issuer,
      resource: flow.resource || undefined,
      token_endpoint: flow.tokenEndpoint,
      redirect_uri: flow.redirectUri,
      client_id: flow.clientId,
      client_secret: flow.clientSecret || undefined,
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token || existingCreds.refresh_token,
      expires_at: normalizeExpiresAt(tokenData) || Date.now() + 3600 * 1000,
    });

    conn.tokenEndpointCache = flow.tokenEndpoint;
    conn.authRequired = false;
    await conn.refreshTools();

    return {
      serverName: flow.serverName,
      summary: conn.getSummary(),
    };
  }

  getSummaries() {
    return Array.from(this.servers.values()).map((s) => s.getSummary());
  }

  getAllToolsByServer() {
    const out = [];
    for (const srv of this.servers.values()) {
      const summary = srv.getSummary();
      out.push({
        ...summary,
        tools: srv.tools,
      });
    }
    return out;
  }

  async callTool(serverName, toolName, args) {
    let srv = this.servers.get(serverName);
    if (!srv) {
      for (const candidate of this.servers.values()) {
        if (candidate.tools.some((t) => t.name === toolName)) {
          srv = candidate;
          break;
        }
      }
    }
    if (!srv) {
      throw new Error(`Unknown MCP server "${serverName}". Available: ${Array.from(this.servers.keys()).join(", ")}`);
    }
    return await srv.callTool(toolName, args);
  }
}
