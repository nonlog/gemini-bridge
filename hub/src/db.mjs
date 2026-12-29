// SQLite persistence using Node 22.5+/24+/26+ built-in node:sqlite (v3.0.0)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export const DEFAULT_MAX_TOOL_ROUNDS = 50;
export const DEFAULT_GEMINI_MAX_TOOL_ROUNDS = 6;
export const DEFAULT_AUTO_COMPACT_TOKENS = 400000;

function clampAutoCompactTokens(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return DEFAULT_AUTO_COMPACT_TOKENS;
  return Math.max(50000, Math.min(950000, Math.round(n)));
}

export function normalizeAiStudioUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const u = new URL(rawUrl);
    const cleanPath = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.origin}${cleanPath}`;
  } catch (_) {
    return "";
  }
}

export function detectProviderByUrl(rawUrl) {
  const s = String(rawUrl || "").toLowerCase();
  if (s.includes("gemini.google.com")) return "gemini";
  if (s.includes("aistudio.google.com")) return "aistudio";
  return "";
}

export function canonicalSessionKey(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    let p = u.pathname.replace(/^\/u\/\d+(?=\/|$)/, "").replace(/\/+$/, "") || "/";

    if (host.includes("gemini.google.com")) {
      const appM = p.match(/^\/app\/([A-Za-z0-9_-]+)$/i);
      if (appM) {
        const slug = appM[1].toLowerCase();
        if (slug === "draft" || slug === "new" || slug === "download") return "";
        return "gemini:/app/" + appM[1];
      }
      const gemM = p.match(/^\/gem\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/i);
      if (gemM) {
        return "gemini:/gem/" + gemM[1] + "/" + gemM[2];
      }
      return "";
    }

    if (host.includes("aistudio.google.com")) {
      p = p.replace(/^\/app(?=\/(?:apps|prompts)\/)/i, "");
      const appsM = p.match(/^\/apps\/((?:drive\/)?[A-Za-z0-9_.-]+)$/i);
      if (appsM) {
        const slug = appsM[1].toLowerCase();
        if (
          slug === "gallery" ||
          slug === "showcase" ||
          slug === "wrapped" ||
          slug === "bundled" ||
          slug.startsWith("bundled/")
        ) {
          return "";
        }
        return "aistudio:/apps/" + appsM[1];
      }
      const promptM = p.match(/^\/prompts\/([A-Za-z0-9_.-]+)$/i);
      if (promptM) {
        const slug = promptM[1].toLowerCase();
        if (slug === "new" || slug === "new_chat" || slug === "new-chat") return "";
        return "aistudio:/prompts/" + promptM[1];
      }
    }
    return "";
  } catch (_) {
    return "";
  }
}

export function isConcreteAiStudioSessionUrl(rawUrl) {
  return Boolean(canonicalSessionKey(rawUrl));
}

function clampToolRounds(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return DEFAULT_MAX_TOOL_ROUNDS;
  return Math.max(1, Math.min(100, Math.round(n)));
}

function normalizeProvider(val, fallbackUrl = "") {
  if (val === "gemini") return "gemini";
  if (val === "aistudio") return "aistudio";
  const byUrl = detectProviderByUrl(fallbackUrl);
  return byUrl || "aistudio";
}

function normalizeAuthType(val) {
  const s = String(val || "auto").toLowerCase().trim();
  if (s === "oauth2" || s === "bearer" || s === "headers" || s === "none") return s;
  return "auto";
}

export function validateMcpServerName(rawName) {
  const s = String(rawName || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(s)) {
    throw new Error("MCP server name must be 1–48 characters (letters, digits, dots, underscores, or hyphens)");
  }
  return s;
}

export function validateMcpServerUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  let u;
  try {
    u = new URL(s);
  } catch (_) {
    throw new Error("MCP server URL must be a valid HTTP(S) URL");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new Error("MCP server URL must use http:// or https://");
  }
  return u.toString();
}

export class BridgeDb {
  constructor(dbFilePath) {
    if (dbFilePath && dbFilePath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbFilePath), { recursive: true });
    }
    this.db = new DatabaseSync(dbFilePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        provider TEXT DEFAULT 'aistudio',
        aistudio_url TEXT DEFAULT '',
        mode TEXT DEFAULT 'apps',
        model TEXT DEFAULT '',
        tools_injected INTEGER DEFAULT 0,
        tools_signature TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        meta_json TEXT DEFAULT '{}',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hub_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mcp_servers (
        name TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        auth_type TEXT DEFAULT 'auto',
        bearer_token TEXT DEFAULT '',
        headers_json TEXT DEFAULT '{}',
        oauth_scopes TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conv_created
        ON messages(conversation_id, created_at);
    `);

    const cols = new Set(
      this.db
        .prepare(`PRAGMA table_info(conversations)`)
        .all()
        .map((c) => c.name)
    );
    if (!cols.has("provider")) {
      this.db.exec(`ALTER TABLE conversations ADD COLUMN provider TEXT DEFAULT 'aistudio'`);
      this.db.exec(
        `UPDATE conversations SET provider = 'gemini' WHERE aistudio_url LIKE '%gemini.google.com%'`
      );
    }
    if (!cols.has("mode")) {
      this.db.exec(`ALTER TABLE conversations ADD COLUMN mode TEXT DEFAULT 'apps'`);
    }
    if (!cols.has("model")) {
      this.db.exec(`ALTER TABLE conversations ADD COLUMN model TEXT DEFAULT ''`);
    }
    if (!cols.has("tools_signature")) {
      this.db.exec(`ALTER TABLE conversations ADD COLUMN tools_signature TEXT DEFAULT ''`);
    }
    if (!cols.has("archived_urls_json")) {
      this.db.exec(`ALTER TABLE conversations ADD COLUMN archived_urls_json TEXT DEFAULT '[]'`);
    }
    if (!cols.has("goal")) {
      this.db.exec(`ALTER TABLE conversations ADD COLUMN goal TEXT DEFAULT ''`);
    }
  }

  seedDefaultMcpServers(defaults = []) {
    const alreadySeeded = this.getSetting("mcpServersSeeded_v3", false);
    if (alreadySeeded) return this.listMcpServers();

    const existingCount = Number(
      this.db.prepare(`SELECT COUNT(*) AS cnt FROM mcp_servers`).get()?.cnt || 0
    );
    if (existingCount === 0 && Array.isArray(defaults)) {
      const now = Date.now();
      const stmt = this.db.prepare(
        `INSERT OR IGNORE INTO mcp_servers (name, url, auth_type, bearer_token, headers_json, oauth_scopes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const d of defaults) {
        if (!d || !d.name || !d.url) continue;
        stmt.run(
          String(d.name),
          String(d.url),
          normalizeAuthType(d.authType || "auto"),
          String(d.bearerToken || ""),
          JSON.stringify(d.headers && typeof d.headers === "object" ? d.headers : {}),
          String(d.oauthScopes || ""),
          now,
          now
        );
      }
    }
    this.setSetting("mcpServersSeeded_v3", true);
    return this.listMcpServers();
  }

  listMcpServers() {
    const rows = this.db
      .prepare(
        `SELECT name, url, auth_type, bearer_token, headers_json, oauth_scopes, created_at, updated_at
         FROM mcp_servers
         ORDER BY created_at ASC, name ASC`
      )
      .all();
    return rows.map((r) => this._formatMcpRow(r));
  }

  getMcpServer(name) {
    const row = this.db
      .prepare(
        `SELECT name, url, auth_type, bearer_token, headers_json, oauth_scopes, created_at, updated_at
         FROM mcp_servers WHERE name = ?`
      )
      .get(String(name || ""));
    return row ? this._formatMcpRow(row) : null;
  }

  _formatMcpRow(r) {
    const headers = safeParseJson(r.headers_json);
    return {
      name: r.name,
      url: r.url,
      authType: normalizeAuthType(r.auth_type),
      bearerToken: r.bearer_token || "",
      hasBearerToken: Boolean(r.bearer_token),
      headers: headers && typeof headers === "object" && !Array.isArray(headers) ? headers : {},
      oauthScopes: r.oauth_scopes || "",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  upsertMcpServer(input = {}, existingName = null) {
    const targetKey = existingName ? String(existingName) : validateMcpServerName(input.name);
    const existing = this.getMcpServer(targetKey);
    const nextName = input.name !== undefined ? validateMcpServerName(input.name) : targetKey;
    const nextUrl = validateMcpServerUrl(input.url !== undefined ? input.url : existing?.url || "");
    const nextAuthType =
      input.authType !== undefined
        ? normalizeAuthType(input.authType)
        : existing?.authType || "auto";

    let nextBearer = existing?.bearerToken || "";
    if (input.clearBearerToken) {
      nextBearer = "";
    } else if (typeof input.bearerToken === "string" && input.bearerToken.trim() !== "") {
      nextBearer = input.bearerToken.trim();
    } else if (input.bearerToken === "") {
      nextBearer = "";
    }

    let nextHeaders = existing?.headers || {};
    if (input.headers !== undefined) {
      if (typeof input.headers === "string") {
        const trimmed = input.headers.trim();
        nextHeaders = trimmed ? JSON.parse(trimmed) : {};
      } else if (input.headers && typeof input.headers === "object" && !Array.isArray(input.headers)) {
        nextHeaders = input.headers;
      } else {
        nextHeaders = {};
      }
    }

    const nextScopes =
      input.oauthScopes !== undefined ? String(input.oauthScopes || "").trim() : existing?.oauthScopes || "";

    const now = Date.now();
    if (existing && nextName !== existing.name) {
      if (this.getMcpServer(nextName)) {
        throw new Error(`MCP server "${nextName}" already exists`);
      }
      this.db
        .prepare(
          `UPDATE mcp_servers
           SET name = ?, url = ?, auth_type = ?, bearer_token = ?, headers_json = ?, oauth_scopes = ?, updated_at = ?
           WHERE name = ?`
        )
        .run(
          nextName,
          nextUrl,
          nextAuthType,
          nextBearer,
          JSON.stringify(nextHeaders),
          nextScopes,
          now,
          existing.name
        );
    } else if (existing) {
      this.db
        .prepare(
          `UPDATE mcp_servers
           SET url = ?, auth_type = ?, bearer_token = ?, headers_json = ?, oauth_scopes = ?, updated_at = ?
           WHERE name = ?`
        )
        .run(nextUrl, nextAuthType, nextBearer, JSON.stringify(nextHeaders), nextScopes, now, nextName);
    } else {
      if (this.getMcpServer(nextName)) {
        throw new Error(`MCP server "${nextName}" already exists`);
      }
      this.db
        .prepare(
          `INSERT INTO mcp_servers (name, url, auth_type, bearer_token, headers_json, oauth_scopes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(nextName, nextUrl, nextAuthType, nextBearer, JSON.stringify(nextHeaders), nextScopes, now, now);
    }
    return this.getMcpServer(nextName);
  }

  deleteMcpServer(name) {
    const key = String(name || "");
    const res = this.db.prepare(`DELETE FROM mcp_servers WHERE name = ?`).run(key);
    const cur = this.getHubSettings();
    const disabledMcpServers = (cur.disabledMcpServers || []).filter((s) => s !== key);
    const disabledMcpTools = (cur.disabledMcpTools || []).filter((t) => !t.startsWith(`${key}:`));
    this.updateHubSettings({ disabledMcpServers, disabledMcpTools });
    return res.changes > 0;
  }

  getSetting(key, fallbackValue = null) {
    const row = this.db.prepare(`SELECT value_json FROM hub_settings WHERE key = ?`).get(key);
    if (!row) return fallbackValue;
    try {
      return JSON.parse(row.value_json);
    } catch (_) {
      return fallbackValue;
    }
  }

  setSetting(key, value) {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO hub_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value ?? null), now);
    return value;
  }

  getHubSettings() {
    let rawMaxRounds = this.getSetting("maxToolRounds", DEFAULT_MAX_TOOL_ROUNDS);
    if (!this.getSetting("maxToolRoundsMigrated_v4", false)) {
      if (Number(rawMaxRounds) === 25) {
        rawMaxRounds = DEFAULT_MAX_TOOL_ROUNDS;
        this.setSetting("maxToolRounds", DEFAULT_MAX_TOOL_ROUNDS);
      }
      this.setSetting("maxToolRoundsMigrated_v4", true);
    }
    const rawGemMaxRounds = this.getSetting("geminiMaxToolRounds", DEFAULT_GEMINI_MAX_TOOL_ROUNDS);
    const rawGemNative = this.getSetting("geminiPreferNativeMcp", true);
    const rawFold = this.getSetting("foldFinishedWork", true);
    const rawAutoTemp = this.getSetting("autoDisableTemporaryChat", true);
    const rawHaptics = this.getSetting("hapticsEnabled", true);
    if (!this.getSetting("autoCompactDefaultOn_v3160", false)) {
      if (this.getSetting("autoCompactEnabled", null) === null) {
        this.setSetting("autoCompactEnabled", true);
      }
      this.setSetting("autoCompactDefaultOn_v3160", true);
    }
    const rawAutoCompact = this.getSetting("autoCompactEnabled", true);
    const rawAutoCompactTokens = this.getSetting("autoCompactTokens", DEFAULT_AUTO_COMPACT_TOKENS);
    const rawBuildSandboxHybrid = this.getSetting("buildSandboxHybrid", true);
    const rawAutoCleanBuild = this.getSetting("autoCleanOldBuildApps", true);
    const rawUiStyle = String(this.getSetting("uiStyle", "claude") || "claude").trim();
    const uiStyle = rawUiStyle === "studio" ? "studio" : "claude";
    const rawDefaultByProv = this.getSetting("defaultAccountByProvider", {});
    return {
      disabledMcpServers: this.getSetting("disabledMcpServers", []),
      disabledMcpTools: this.getSetting("disabledMcpTools", []),
      systemInstructions: this.getSetting("systemInstructions", ""),
      maxToolRounds: clampToolRounds(rawMaxRounds),
      geminiMaxToolRounds: clampToolRounds(rawGemMaxRounds),
      geminiPreferNativeMcp: rawGemNative !== false,
      foldFinishedWork: rawFold !== false,
      autoDisableTemporaryChat: rawAutoTemp !== false,
      hapticsEnabled: rawHaptics !== false,
      autoCompactEnabled: rawAutoCompact !== false,
      autoCompactTokens: clampAutoCompactTokens(rawAutoCompactTokens),
      buildSandboxHybrid: rawBuildSandboxHybrid !== false,
      autoCleanOldBuildApps: rawAutoCleanBuild !== false,
      uiStyle,
      defaultAccountEmail: String(this.getSetting("defaultAccountEmail", "") || ""),
      defaultAccountByProvider:
        rawDefaultByProv && typeof rawDefaultByProv === "object" && !Array.isArray(rawDefaultByProv)
          ? rawDefaultByProv
          : {},
    };
  }

  getActiveRunCheckpoint() {
    return this.getSetting("activeRunCheckpoint", null);
  }

  setActiveRunCheckpoint(checkpoint) {
    if (!checkpoint) {
      this.db.prepare(`DELETE FROM hub_settings WHERE key = 'activeRunCheckpoint'`).run();
      return null;
    }
    return this.setSetting("activeRunCheckpoint", checkpoint);
  }

  updateHubSettings(patch = {}) {
    const cur = this.getHubSettings();
    const next = {
      disabledMcpServers: Array.isArray(patch.disabledMcpServers)
        ? Array.from(new Set(patch.disabledMcpServers.map(String)))
        : cur.disabledMcpServers,
      disabledMcpTools: Array.isArray(patch.disabledMcpTools)
        ? Array.from(new Set(patch.disabledMcpTools.map(String)))
        : cur.disabledMcpTools,
      systemInstructions:
        patch.systemInstructions !== undefined ? String(patch.systemInstructions) : cur.systemInstructions,
      maxToolRounds:
        patch.maxToolRounds !== undefined ? clampToolRounds(patch.maxToolRounds) : cur.maxToolRounds,
      geminiMaxToolRounds:
        patch.geminiMaxToolRounds !== undefined
          ? clampToolRounds(patch.geminiMaxToolRounds)
          : cur.geminiMaxToolRounds,
      geminiPreferNativeMcp:
        patch.geminiPreferNativeMcp !== undefined
          ? Boolean(patch.geminiPreferNativeMcp)
          : cur.geminiPreferNativeMcp,
      foldFinishedWork:
        patch.foldFinishedWork !== undefined ? Boolean(patch.foldFinishedWork) : cur.foldFinishedWork,
      autoDisableTemporaryChat:
        patch.autoDisableTemporaryChat !== undefined
          ? Boolean(patch.autoDisableTemporaryChat)
          : cur.autoDisableTemporaryChat,
      hapticsEnabled:
        patch.hapticsEnabled !== undefined ? Boolean(patch.hapticsEnabled) : cur.hapticsEnabled,
      autoCompactEnabled:
        patch.autoCompactEnabled !== undefined ? Boolean(patch.autoCompactEnabled) : cur.autoCompactEnabled,
      autoCompactTokens:
        patch.autoCompactTokens !== undefined
          ? clampAutoCompactTokens(patch.autoCompactTokens)
          : cur.autoCompactTokens,
      buildSandboxHybrid:
        patch.buildSandboxHybrid !== undefined ? Boolean(patch.buildSandboxHybrid) : cur.buildSandboxHybrid,
      autoCleanOldBuildApps:
        patch.autoCleanOldBuildApps !== undefined
          ? Boolean(patch.autoCleanOldBuildApps)
          : cur.autoCleanOldBuildApps,
      uiStyle:
        patch.uiStyle !== undefined
          ? (patch.uiStyle === "studio" ? "studio" : "claude")
          : cur.uiStyle,
      defaultAccountEmail:
        patch.defaultAccountEmail !== undefined
          ? String(patch.defaultAccountEmail || "").trim()
          : cur.defaultAccountEmail,
      defaultAccountByProvider:
        patch.defaultAccountByProvider && typeof patch.defaultAccountByProvider === "object"
          ? { ...cur.defaultAccountByProvider, ...patch.defaultAccountByProvider }
          : cur.defaultAccountByProvider,
    };
    this.setSetting("disabledMcpServers", next.disabledMcpServers);
    this.setSetting("disabledMcpTools", next.disabledMcpTools);
    this.setSetting("systemInstructions", next.systemInstructions);
    this.setSetting("maxToolRounds", next.maxToolRounds);
    this.setSetting("geminiMaxToolRounds", next.geminiMaxToolRounds);
    this.setSetting("geminiPreferNativeMcp", next.geminiPreferNativeMcp);
    this.setSetting("foldFinishedWork", next.foldFinishedWork);
    this.setSetting("autoDisableTemporaryChat", next.autoDisableTemporaryChat);
    this.setSetting("hapticsEnabled", next.hapticsEnabled);
    this.setSetting("autoCompactEnabled", next.autoCompactEnabled);
    this.setSetting("autoCompactTokens", next.autoCompactTokens);
    this.setSetting("buildSandboxHybrid", next.buildSandboxHybrid);
    this.setSetting("autoCleanOldBuildApps", next.autoCleanOldBuildApps);
    this.setSetting("uiStyle", next.uiStyle);
    this.setSetting("defaultAccountEmail", next.defaultAccountEmail);
    this.setSetting("defaultAccountByProvider", next.defaultAccountByProvider);
    return next;
  }

  _formatConvRow(r) {
    if (!r) return null;
    const archivedRaw = safeParseJsonArray(r.archived_urls_json);
    const { archived_urls_json, ...rest } = r;
    return {
      ...rest,
      archived_urls: archivedRaw,
    };
  }

  listConversations() {
    const rows = this.db
      .prepare(
        `SELECT
           c.id,
           c.title,
           c.provider,
           c.aistudio_url,
           c.archived_urls_json,
           c.mode,
           c.model,
           c.goal,
           c.tools_injected,
           c.tools_signature,
           c.created_at,
           c.updated_at,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
         FROM conversations c
         ORDER BY c.updated_at DESC`
      )
      .all();
    return rows.map((r) => this._formatConvRow(r));
  }

  getConversation(id) {
    const row =
      this.db
        .prepare(
          `SELECT
             c.id,
             c.title,
             c.provider,
             c.aistudio_url,
             c.archived_urls_json,
             c.mode,
             c.model,
             c.goal,
             c.tools_injected,
             c.tools_signature,
             c.created_at,
             c.updated_at,
             (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
           FROM conversations c
           WHERE c.id = ?`
        )
        .get(id) || null;
    return this._formatConvRow(row);
  }

  findConversationByAiStudioUrl(rawUrl) {
    const key = canonicalSessionKey(rawUrl);
    if (!key) return null;
    const all = this.listConversations();
    for (const c of all) {
      if (c.aistudio_url && canonicalSessionKey(c.aistudio_url) === key) {
        return c;
      }
    }
    for (const c of all) {
      if (Array.isArray(c.archived_urls) && c.archived_urls.some((u) => canonicalSessionKey(u) === key)) {
        return { ...c, _matchedArchivedUrl: true };
      }
    }
    return null;
  }

  syncDiscoveredSessions(items = [], options = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      return { addedCount: 0, updatedCount: 0, conversations: this.listConversations() };
    }
    const includeGemini = Boolean(options.includeGemini);
    const isGenericTitle = (t) => {
      const s = String(t || "").trim().toLowerCase();
      return (
        !s ||
        s === "new chat" ||
        s === "untitled prompt" ||
        s === "untitled app" ||
        s === "untitled" ||
        s === "generated" ||
        s === "generated app" ||
        s === "ai studio app" ||
        s === "playground prompt" ||
        s === "gemini" ||
        s === "google ai studio" ||
        s === "新对话"
      );
    };
    const isJunkDiscoveredTitle = (t) => {
      const s = String(t || "").trim();
      return (
        isGenericTitle(s) ||
        /^mcp\s+bridge\b/i.test(s) ||
        /^(?:ai\s+)?context\s+compact/i.test(s) ||
        /^session\s+context\s+compact/i.test(s) ||
        /2026\s+passport/i.test(s)
      );
    };

    const seenKeys = new Set();
    const deduped = [];
    for (const item of items) {
      if (!item || !item.url) continue;
      const key = canonicalSessionKey(item.url);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      deduped.push({ ...item, key });
    }

    let addedCount = 0;
    let updatedCount = 0;
    const baseNow = Date.now();
    const insertStmt = this.db.prepare(
      `INSERT INTO conversations (id, title, provider, aistudio_url, mode, model, tools_injected, tools_signature, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, '', ?, ?)`
    );

    deduped.forEach((item, idx) => {
      const existing = this.findConversationByAiStudioUrl(item.url);
      const cleanTitle = String(item.title || "").replace(/\s+/g, " ").trim().slice(0, 120);
      if (existing) {
        if (existing._matchedArchivedUrl) {
          // Rolled-over pre-compaction tab URL: never duplicate or overwrite the newer post-compaction URL
          return;
        }
        const patch = { touch: false };
        let needPatch = false;
        const isPromptDump =
          isGenericTitle(existing.title) ||
          String(existing.title || "").endsWith("…") ||
          String(existing.title || "").length >= 36;
        const isBridgeNoise = /^mcp\s+bridge\b/i.test(cleanTitle);
        if (cleanTitle && !isGenericTitle(cleanTitle) && !isBridgeNoise && isPromptDump && cleanTitle !== existing.title) {
          patch.title = cleanTitle;
          needPatch = true;
        }
        if (/\/u\/\d+\//.test(item.url) && !/\/u\/\d+\//.test(existing.aistudio_url || "")) {
          patch.aistudio_url = normalizeAiStudioUrl(item.url);
          needPatch = true;
        }
        if (needPatch) {
          this.updateConversation(existing.id, patch);
          updatedCount += 1;
        }
        return;
      }

      const id = "conv-" + crypto.randomUUID();
      const prov = normalizeProvider(item.provider, item.url);
      if (prov === "gemini" && !includeGemini) {
        return;
      }
      if (isJunkDiscoveredTitle(cleanTitle)) {
        return;
      }
      const mode =
        prov === "gemini"
          ? "chat"
          : item.mode === "chat" || item.key.includes(":/prompts/")
          ? "chat"
          : "apps";
      const fallbackTitle = prov === "gemini" ? "Gemini chat" : mode === "apps" ? "Untitled app" : "Untitled prompt";
      const ts = Math.max(1000, baseNow - (idx + 1) * 1000);
      insertStmt.run(
        id,
        cleanTitle && !isGenericTitle(cleanTitle) ? cleanTitle : fallbackTitle,
        prov,
        normalizeAiStudioUrl(item.url),
        mode,
        String(item.model || ""),
        ts,
        ts
      );
      addedCount += 1;
    });

    return {
      addedCount,
      updatedCount,
      conversations: this.listConversations(),
    };
  }

  hydrateConversationMessages(conversationId, incomingMessages = [], metaPatch = {}) {
    const conv = this.getConversation(conversationId);
    if (!conv) return null;

    const existing = this.getMessages(conversationId);
    const insertStmt = this.db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, meta_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    let insertedCount = 0;
    if (existing.length === 0 && Array.isArray(incomingMessages) && incomingMessages.length > 0) {
      const baseTs = conv.created_at || Date.now() - incomingMessages.length * 20;
      incomingMessages.forEach((m, idx) => {
        insertStmt.run(
          "msg-" + crypto.randomUUID(),
          conversationId,
          String(m.role || "assistant"),
          String(m.content ?? ""),
          JSON.stringify(m.meta || {}),
          baseTs + idx * 10
        );
        insertedCount += 1;
      });
    } else if (existing.length > 0 && Array.isArray(incomingMessages) && incomingMessages.length > 0) {
      // Non-destructive tail append: preserve all existing rich Tagents tool worklogs and append only newer turns!
      const splitIntoUserGroups = (arr) => {
        const groups = [];
        for (const m of arr) {
          if (m.role === "user" || groups.length === 0) {
            groups.push([m]);
          } else {
            groups[groups.length - 1].push(m);
          }
        }
        return groups;
      };
      let lastCompactIdx = -1;
      for (let ei = existing.length - 1; ei >= 0; ei--) {
        if (existing[ei]?.meta?.isCompaction) {
          lastCompactIdx = ei;
          break;
        }
      }
      const postCompactExisting = lastCompactIdx >= 0 ? existing.slice(lastCompactIdx + 1) : existing;
      const existingGroups = splitIntoUserGroups(postCompactExisting);
      const incomingGroups = splitIntoUserGroups(incomingMessages);
      const normPrompt = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 120);
      const lastExistingUserPrompt = normPrompt(existingGroups[existingGroups.length - 1]?.[0]?.content);
      let matchIdx = -1;
      if (lastExistingUserPrompt) {
        for (let gi = incomingGroups.length - 1; gi >= 0; gi--) {
          if (normPrompt(incomingGroups[gi]?.[0]?.content) === lastExistingUserPrompt) {
            matchIdx = gi;
            break;
          }
        }
      }
      const appendStartIdx = matchIdx >= 0 ? matchIdx + 1 : incomingGroups.length > existingGroups.length && !existing.some((m) => m.role === "tool") ? existingGroups.length : -1;
      if (appendStartIdx >= 0 && appendStartIdx < incomingGroups.length) {
        const newGroups = incomingGroups.slice(appendStartIdx);
        let tsCursor = (existing[existing.length - 1]?.created_at || Date.now()) + 10;
        for (const grp of newGroups) {
          for (const m of grp) {
            insertStmt.run(
              "msg-" + crypto.randomUUID(),
              conversationId,
              String(m.role || "assistant"),
              String(m.content ?? ""),
              JSON.stringify(m.meta || {}),
              tsCursor
            );
            tsCursor += 10;
            insertedCount += 1;
          }
        }
      } else if (
        incomingGroups.length === existingGroups.length &&
        existingGroups.length > 0
      ) {
        const lastExistingGrp = existingGroups[existingGroups.length - 1];
        const lastIncomingGrp = incomingGroups[incomingGroups.length - 1];
        const hasAssistantInExisting = lastExistingGrp.some((m) => m.role === "assistant");
        const incomingAssistants = lastIncomingGrp.filter((m) => m.role !== "user");
        if (!hasAssistantInExisting && incomingAssistants.length > 0) {
          let tsCursor = (existing[existing.length - 1]?.created_at || Date.now()) + 10;
          for (const m of incomingAssistants) {
            insertStmt.run(
              "msg-" + crypto.randomUUID(),
              conversationId,
              String(m.role || "assistant"),
              String(m.content ?? ""),
              JSON.stringify(m.meta || {}),
              tsCursor
            );
            tsCursor += 10;
            insertedCount += 1;
          }
        }
      }
    }

    const patch = { touch: false };
    let needUpdate = false;
    const isGeneric = (t) => {
      const s = String(t || "").trim().toLowerCase();
      return !s || s === "new chat" || s === "gemini chat" || s === "untitled prompt" || s === "untitled app" || s === "untitled";
    };
    if (metaPatch.title && !isGeneric(metaPatch.title) && isGeneric(conv.title)) {
      patch.title = String(metaPatch.title).trim().slice(0, 120);
      needUpdate = true;
    }
    if (metaPatch.model && !conv.model) {
      patch.model = String(metaPatch.model);
      needUpdate = true;
    }
    if (metaPatch.mode && (metaPatch.mode === "chat" || metaPatch.mode === "apps") && conv.provider === "aistudio") {
      patch.mode = metaPatch.mode;
      needUpdate = true;
    }
    if (metaPatch.tools_injected && !conv.tools_injected) {
      patch.tools_injected = true;
      needUpdate = true;
    }
    const updatedConv = needUpdate ? this.updateConversation(conversationId, patch) : this.getConversation(conversationId);
    return {
      conversation: updatedConv,
      messages: this.getMessages(conversationId),
      insertedCount,
    };
  }

  createConversation({
    title = "New chat",
    provider = "aistudio",
    mode = "apps",
    model = "",
    aistudio_url = "",
  } = {}) {
    const id = "conv-" + crypto.randomUUID();
    const now = Date.now();
    const prov = normalizeProvider(provider, aistudio_url);
    const effectiveMode = prov === "gemini" ? "chat" : mode === "chat" ? "chat" : "apps";
    this.db
      .prepare(
        `INSERT INTO conversations (id, title, provider, aistudio_url, mode, model, tools_injected, tools_signature, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, '', ?, ?)`
      )
      .run(
        id,
        String(title || "New chat"),
        prov,
        String(aistudio_url || ""),
        effectiveMode,
        String(model || ""),
        now,
        now
      );
    return this.getConversation(id);
  }

  updateConversation(id, patch = {}) {
    const existing = this.getConversation(id);
    if (!existing) return null;
    const title = patch.title !== undefined ? String(patch.title) : existing.title;
    const aistudioUrl = patch.aistudio_url !== undefined ? String(patch.aistudio_url) : existing.aistudio_url;
    const provider =
      patch.provider !== undefined
        ? normalizeProvider(patch.provider, aistudioUrl)
        : normalizeProvider(existing.provider, aistudioUrl);
    const mode =
      provider === "gemini"
        ? "chat"
        : patch.mode !== undefined
        ? String(patch.mode)
        : existing.mode || "apps";
    const model = patch.model !== undefined ? String(patch.model) : existing.model || "";
    const goal = patch.goal !== undefined ? String(patch.goal).trim().slice(0, 1200) : existing.goal || "";
    const toolsInjected =
      patch.tools_injected !== undefined ? (patch.tools_injected ? 1 : 0) : existing.tools_injected;
    const toolsSignature =
      patch.tools_signature !== undefined ? String(patch.tools_signature) : existing.tools_signature || "";
    let archivedUrls = Array.isArray(existing.archived_urls) ? [...existing.archived_urls] : [];
    if (Array.isArray(patch.archived_urls)) {
      archivedUrls = Array.from(new Set(patch.archived_urls.map(String).filter(Boolean)));
    }
    if (patch.archive_url && isConcreteAiStudioSessionUrl(patch.archive_url)) {
      const normOld = normalizeAiStudioUrl(patch.archive_url);
      if (normOld && !archivedUrls.some((u) => canonicalSessionKey(u) === canonicalSessionKey(normOld))) {
        archivedUrls.push(normOld);
      }
    }
    const updatedAt = patch.touch === false ? existing.updated_at : Date.now();

    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?, provider = ?, aistudio_url = ?, archived_urls_json = ?, mode = ?, model = ?, goal = ?, tools_injected = ?, tools_signature = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        title,
        provider,
        aistudioUrl,
        JSON.stringify(archivedUrls),
        mode,
        model,
        goal,
        toolsInjected,
        toolsSignature,
        updatedAt,
        id
      );
    return this.getConversation(id);
  }

  deleteConversation(id) {
    this.db.prepare(`DELETE FROM conversations WHERE id = ?`).run(id);
  }

  pruneJunkConversations({ removeEmptyGemini = false } = {}) {
    const all = this.listConversations();
    let deletedCount = 0;
    const deletedIds = [];
    const junkTitleRe =
      /^(?:untitled(?:\s+(?:app|prompt|chat))?|generated(?:\s+app)?|ai\s+studio\s+app|playground\s+prompt|new\s+chat|新对话|mcp\s+bridge.*|(?:ai\s+|session\s+)?context\s+compact.*|上下文压缩与会话交接|.*2026\s+passport.*)$/i;
    for (const c of all) {
      const msgCnt = Number(c.message_count || 0);
      if (msgCnt > 0) continue;
      const t = String(c.title || "").trim();
      const isWrapped = /\/apps\/wrapped\b/i.test(String(c.aistudio_url || ""));
      const isEmptyGemini = removeEmptyGemini && c.provider === "gemini";
      if (isWrapped || isEmptyGemini || !t || junkTitleRe.test(t)) {
        this.deleteConversation(c.id);
        deletedCount += 1;
        deletedIds.push(c.id);
      }
    }
    return { deletedCount, deletedIds };
  }

  addMessage(conversationId, role, content, meta = {}) {
    const id = "msg-" + crypto.randomUUID();
    const now = Date.now();
    const metaJson = JSON.stringify(meta || {});
    this.db
      .prepare(
        `INSERT INTO messages (id, conversation_id, role, content, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, conversationId, role, String(content ?? ""), metaJson, now);
    this.db.prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`).run(now, conversationId);
    return {
      id,
      conversation_id: conversationId,
      role,
      content: String(content ?? ""),
      meta,
      created_at: now,
    };
  }

  getMessages(conversationId) {
    const rows = this.db
      .prepare(
        `SELECT id, conversation_id, role, content, meta_json, created_at
         FROM messages
         WHERE conversation_id = ?
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(conversationId);
    return rows.map((r) => ({
      id: r.id,
      conversation_id: r.conversation_id,
      role: r.role,
      content: r.content,
      meta: safeParseJson(r.meta_json),
      created_at: r.created_at,
    }));
  }

  getHeadMessages(conversationId, limit = 10) {
    const rows = this.db
      .prepare(
        `SELECT id, conversation_id, role, content, meta_json, created_at
         FROM messages
         WHERE conversation_id = ?
         ORDER BY created_at ASC, rowid ASC
         LIMIT ?`
      )
      .all(conversationId, Math.max(1, Number(limit) || 10));
    return rows.map((r) => ({
      id: r.id,
      conversation_id: r.conversation_id,
      role: r.role,
      content: r.content,
      meta: safeParseJson(r.meta_json),
      created_at: r.created_at,
    }));
  }

  getMessagesTail(conversationId, maxMessages = 260) {
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM messages WHERE conversation_id = ?`)
      .get(conversationId);
    const totalCount = Number(countRow?.cnt || 0);
    if (maxMessages <= 0 || totalCount <= maxMessages) {
      return {
        messages: this.getMessages(conversationId),
        totalCount,
        hasOlder: false,
      };
    }

    // Ensure we include back to the latest compaction boundary (if within 900 messages) so active token stats stay exact
    let effectiveLimit = maxMessages;
    try {
      const lastCompactRow = this.db
        .prepare(
          `SELECT rowid, created_at FROM messages
           WHERE conversation_id = ? AND role = 'assistant' AND meta_json LIKE '%"isCompaction":true%'
           ORDER BY created_at DESC, rowid DESC LIMIT 1`
        )
        .get(conversationId);
      if (lastCompactRow) {
        const sinceRow = this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM messages
             WHERE conversation_id = ? AND (created_at > ? OR (created_at = ? AND rowid >= ?))`
          )
          .get(conversationId, lastCompactRow.created_at, lastCompactRow.created_at, lastCompactRow.rowid);
        const sinceCount = Number(sinceRow?.cnt || 0);
        if (sinceCount > effectiveLimit && sinceCount <= 900) {
          effectiveLimit = sinceCount;
        }
      }
    } catch (_) {}

    const rows = this.db
      .prepare(
        `SELECT id, conversation_id, role, content, meta_json, created_at
         FROM messages
         WHERE conversation_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`
      )
      .all(conversationId, effectiveLimit)
      .reverse();

    return {
      messages: rows.map((r) => ({
        id: r.id,
        conversation_id: r.conversation_id,
        role: r.role,
        content: r.content,
        meta: safeParseJson(r.meta_json),
        created_at: r.created_at,
      })),
      totalCount,
      hasOlder: totalCount > rows.length,
    };
  }

  close() {
    this.db.close();
  }
}

function safeParseJson(str) {
  try {
    return JSON.parse(str || "{}");
  } catch (_) {
    return {};
  }
}

function safeParseJsonArray(str) {
  try {
    const parsed = JSON.parse(str || "[]");
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch (_) {
    return [];
  }
}
