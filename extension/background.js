// Gemini & AI Studio Remote Bridge v3.0.0 - Dual-Provider + Multi-Account MV3 Service Worker
// - Outbound WebSocket + 20s ping keepalive + reconnect turn outbox & reconciliation
// - Dedicated worker tabs per provider (never hijacks active foreground conversations)
// - Automatic Chrome multi-account discovery (/u/0, /u/1, /u/2...), 1-tap account switch & Default Account routing

try {
  importScripts("local-config.js");
} catch (_) {}

const LOCAL_DEFAULTS = (typeof self !== "undefined" && self.BRIDGE_DEFAULTS) || {};
const DEFAULT_CANONICAL_WS = "ws://127.0.0.1:8787/ws/extension";
const DEFAULT_WS_BASE = normalizeHubWsUrl(LOCAL_DEFAULTS.hubWsUrl || DEFAULT_CANONICAL_WS);
const DEFAULT_BRIDGE_TOKEN = LOCAL_DEFAULTS.bridgeToken || "";
const KEEPALIVE_ALARM = "gemini-bridge-keepalive";

const STUDIO_DOMAIN = "aistudio." + "google.com";
const AISTUDIO_ORIGIN = "https:" + "//" + STUDIO_DOMAIN;
const STUDIO_MATCH = "*://*." + STUDIO_DOMAIN + "/*";

const GEMINI_DOMAIN = "gemini." + "google.com";
const GEMINI_ORIGIN = "https:" + "//" + GEMINI_DOMAIN;
const GEMINI_MATCHES = ["*://" + GEMINI_DOMAIN + "/*", "*://*." + GEMINI_DOMAIN + "/*"];
const ALL_PROVIDER_MATCHES = [STUDIO_MATCH, ...GEMINI_MATCHES];

const MAX_OUTBOX_ITEMS = 24;

function normalizeHubWsUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  return s || DEFAULT_CANONICAL_WS;
}

function detectProviderFromUrl(url) {
  const s = String(url || "").toLowerCase();
  if (s.includes(GEMINI_DOMAIN)) return "gemini";
  if (s.includes(STUDIO_DOMAIN)) return "aistudio";
  return null;
}

function contentScriptForProvider(provider) {
  return provider === "gemini" ? "gemini-content.js" : "content.js";
}

function extractPrefixFromUrl(url) {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/^\/u\/\d+(?=\/|$)/);
    return m ? m[0] : "";
  } catch (_) {
    return "";
  }
}

let ws = null;
let reconnectTimer = null;
let pingTimer = null;
let activeTurnTickTimer = null;
const activeTurnsByTab = new Map(); // tabId -> { tabId, requestId, provider, payload }
function hasActiveTurnOnTab(tabId) {
  return typeof tabId === "number" && activeTurnsByTab.has(tabId);
}
function findActiveTurnByRequestId(requestId) {
  if (!requestId) return null;
  for (const entry of activeTurnsByTab.values()) {
    if (entry && entry.requestId === requestId) return entry;
  }
  return null;
}
let reconnectAttempt = 0;
let wsConnected = false;
let accountDiscoveryRunning = false;
let autoAccountDiscoveryTriggered = false;

let cachedStudioPrefix = "";
let cachedGeminiPrefix = "";
let cachedProfiles = {
  aistudio: { accountEmail: "", accountName: "", accountAvatar: "", accountTier: "" },
  gemini: { accountEmail: "", accountName: "", accountAvatar: "", accountTier: "" },
};

// Dedicated background worker tab IDs per provider so manual user tabs (e.g. Task mode or Gems) are NEVER hijacked!
const dedicatedTabIds = {
  aistudio: null,
  gemini: null,
};

function persistDedicatedTabIds() {
  chrome.storage.local
    .set({
      dedicatedTabIds: {
        aistudio: dedicatedTabIds.aistudio || null,
        gemini: dedicatedTabIds.gemini || null,
      },
    })
    .catch(() => {});
}

// Known signed-in Google accounts in Chrome: Map<emailLower, AccountRecord>
const knownAccounts = new Map();

let settings = {
  hubWsUrl: DEFAULT_WS_BASE,
  bridgeToken: DEFAULT_BRIDGE_TOKEN,
  enabled: true,
  directIntercept: true,
  wideBuildChat: true,
  bridgeChatUi: true,
  notifyOnComplete: true,
  tabGroupMode: "group", // "group" | "window" | "none"
  pinnedTabId: null,
  activeProvider: "aistudio",
  defaultAccountEmail: "",
  defaultAccountByProvider: {},
};

// Map notificationId -> { tabId, windowId } for click-to-focus on task completion
const notificationTabMap = new Map();
function fmtNotifyDuration(ms) {
  const sec = Math.max(1, Math.round(Number(ms || 0) / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}
async function showRunFinishedNotification(msg) {
  try {
    if (settings.notifyOnComplete === false) return;
    if (!chrome.notifications?.create) return;

    let targetTab = null;
    if (typeof msg.targetTabId === "number") {
      try {
        targetTab = await chrome.tabs.get(msg.targetTabId);
      } catch (_) {}
    }
    if (!targetTab && msg.aistudioUrl) {
      const targetKey = canonicalSessionKeyBg(msg.aistudioUrl);
      if (targetKey) {
        const tabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES }).catch(() => []);
        targetTab = tabs.find((t) => canonicalSessionKeyBg(t.url || "") === targetKey) || null;
      }
    }

    // Suppress notification if the user is already actively viewing that exact tab in a focused Chrome window
    if (targetTab && targetTab.active && typeof targetTab.windowId === "number") {
      try {
        const win = await chrome.windows.get(targetTab.windowId);
        if (win && win.focused) return;
      } catch (_) {}
    }

    const convTitle = String(msg.title || "Gemini Bridge").trim() || "Gemini Bridge";
    const ok = msg.ok !== false;
    const title = ok ? `Gemini Bridge · ${convTitle} 已完成` : `Gemini Bridge · ${convTitle} 运行中断`;
    const metaParts = [fmtNotifyDuration(msg.durationMs)];
    if (Number(msg.steps || 0) > 0) metaParts.push(`${msg.steps} 步工具`);
    const preview = String(msg.preview || msg.error || (ok ? "回复已完成" : "任务已中断")).trim();
    const message = `${metaParts.join(" · ")}\n${preview}`.slice(0, 180);

    const notifId = `gb-done-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (targetTab && targetTab.id) {
      notificationTabMap.set(notifId, { tabId: targetTab.id, windowId: targetTab.windowId });
      if (notificationTabMap.size > 30) {
        const oldest = notificationTabMap.keys().next().value;
        notificationTabMap.delete(oldest);
      }
    }
    chrome.notifications.create(notifId, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title,
      message,
      priority: 2,
    });
  } catch (_) {}
}
if (chrome.notifications?.onClicked) {
  chrome.notifications.onClicked.addListener((notifId) => {
    const info = notificationTabMap.get(notifId);
    notificationTabMap.delete(notifId);
    chrome.notifications.clear(notifId, () => {});
    if (!info || !info.tabId) return;
    if (typeof info.windowId === "number") {
      chrome.windows.update(info.windowId, { focused: true }).catch(() => {});
    }
    chrome.tabs.update(info.tabId, { active: true }).catch(() => {});
  });
}

// Track user's most recently focused foreground AI Studio / Gemini tabs
let lastActiveProviderTabId = null;
const lastActiveTabByProvider = {
  aistudio: null,
  gemini: null,
};
// Track foreground tab initiating /compact or auto-compact so new_session navigates that tab in-place
let pendingForegroundSessionTab = null;

// Map<tabId, TabBridgeState>
const tabStates = new Map();
// Queue of turn_complete / turn_error events generated while WS was momentarily reconnecting
const pendingTurnOutbox = [];
// Map<requestId, { resolve, timer }> for native_user_submit -> native_submit_ack handshake
const pendingNativeSubmits = new Map();
// Map<requestId, { resolve, timer }> for manage_pending_queue -> manage_pending_queue_ack handshake
const pendingQueueActions = new Map();
// Map<requestId, { resolve, timer }> for mcp_admin -> mcp_admin_ack handshake
const pendingMcpAdmins = new Map();
let cachedMcpSnapshot = null;

function deriveHubOriginFromWsUrl(rawWsUrl) {
  try {
    const u = new URL(String(rawWsUrl || settings.hubWsUrl || DEFAULT_WS_BASE).trim());
    const scheme = u.protocol === "wss:" ? "https:" : "http:";
    return `${scheme}//${u.host}`;
  } catch (_) {
    return "";
  }
}
// Latest active runs & pending Steer/Queue items reported by Hub over /ws/extension
let hubActiveRuns = [];
let hubQueueSnapshot = { steers: [], queued: [] };

function hubRunForTab(runs, tabId, tabUrl) {
  const list = Array.isArray(runs) ? runs : runs && typeof runs === "object" ? [runs] : [];
  if (list.length === 0) return null;
  const tabKey = canonicalSessionKeyBg(tabUrl || "");
  for (const run of list) {
    if (!run || typeof run !== "object") continue;
    if (typeof run.targetTabId === "number" && typeof tabId === "number" && run.targetTabId === tabId) {
      return run;
    }
    const runKey = canonicalSessionKeyBg(run.aistudioUrl || "");
    if (runKey && tabKey && runKey === tabKey) {
      return run;
    }
  }
  for (const run of list) {
    if (!run || typeof run !== "object") continue;
    const runKey = canonicalSessionKeyBg(run.aistudioUrl || "");
    if (!run.targetTabId && !runKey && typeof tabId === "number") {
      const prov = run.provider === "gemini" ? "gemini" : "aistudio";
      if (hasActiveTurnOnTab(tabId) || tabId === lastActiveTabByProvider[prov]) {
        return run;
      }
    }
  }
  return null;
}

function hubPendingItemsForTab(queue, tabId, tabUrl) {
  if (!queue || typeof queue !== "object") return [];
  const all = [
    ...(Array.isArray(queue.steers) ? queue.steers : []),
    ...(Array.isArray(queue.queued) ? queue.queued : []),
  ];
  if (all.length === 0) return [];
  const tabKey = canonicalSessionKeyBg(tabUrl || "");
  const matchedRun = hubRunForTab(hubActiveRuns, tabId, tabUrl);
  return all.filter((it) => {
    if (!it || typeof it !== "object") return false;
    if (typeof it.targetTabId === "number" && typeof tabId === "number" && it.targetTabId === tabId) {
      return true;
    }
    const itemKey = canonicalSessionKeyBg(it.aistudioUrl || "");
    if (itemKey && tabKey && itemKey === tabKey) {
      return true;
    }
    if (matchedRun && it.conversationId && matchedRun.conversationId === it.conversationId) {
      return true;
    }
    return false;
  });
}

function notifyTabsHubRunState() {
  chrome.tabs
    .query({ url: ALL_PROVIDER_MATCHES })
    .then((tabs) => {
      for (const t of tabs) {
        if (t.id) {
          chrome.tabs
            .sendMessage(t.id, {
              type: "hub_run_state",
              wsConnected,
              hubActiveRun: hubRunForTab(hubActiveRuns, t.id, t.url || ""),
              hubPendingItems: hubPendingItemsForTab(hubQueueSnapshot, t.id, t.url || ""),
            })
            .catch(() => {});
        }
      }
    })
    .catch(() => {});
}

function canonicalSessionKeyBg(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    let p = u.pathname.replace(/^\/u\/\d+(?=\/|$)/, "").replace(/\/+$/, "") || "/";
    if (host.includes(GEMINI_DOMAIN)) {
      const appM = p.match(/^\/app\/([A-Za-z0-9_-]+)$/i);
      if (appM && !/^(?:draft|new|download)$/i.test(appM[1])) return "gemini:/app/" + appM[1];
      const gemM = p.match(/^\/gem\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/i);
      if (gemM) return "gemini:/gem/" + gemM[1] + "/" + gemM[2];
      return "";
    }
    if (host.includes(STUDIO_DOMAIN)) {
      p = p.replace(/^\/app(?=\/(?:apps|prompts)\/)/i, "");
      const appsM = p.match(/^\/apps\/((?:drive\/)?[A-Za-z0-9_.-]+)$/i);
      if (appsM) {
        const sub = appsM[1].toLowerCase();
        if (
          sub !== "gallery" &&
          sub !== "showcase" &&
          sub !== "wrapped" &&
          sub !== "bundled" &&
          !sub.startsWith("bundled/")
        ) {
          return "aistudio:/apps/" + appsM[1];
        }
      }
      const promptM = p.match(/^\/prompts\/([A-Za-z0-9_.-]+)$/i);
      if (promptM && !/^(?:new|new_chat|new-chat)$/i.test(promptM[1])) {
        return "aistudio:/prompts/" + promptM[1];
      }
    }
    return "";
  } catch (_) {
    return "";
  }
}

function sanitizeAvatarUrl(raw) {
  const s = String(raw || "").trim();
  if (!s || /gstatic\.com\/gb\/images\/|\/images\/ring\//i.test(s)) return "";
  return s;
}

function serializeKnownAccounts() {
  return Array.from(knownAccounts.values()).sort((a, b) => {
    const idxA = parsePrefixIndex(a.prefixes?.gemini || a.prefixes?.aistudio || "/u/99");
    const idxB = parsePrefixIndex(b.prefixes?.gemini || b.prefixes?.aistudio || "/u/99");
    if (idxA !== idxB) return idxA - idxB;
    return a.email.localeCompare(b.email);
  });
}

function parsePrefixIndex(prefix) {
  const m = String(prefix || "").match(/^\/u\/(\d+)/);
  return m ? Number(m[1]) : 0;
}

function recordKnownAccount({ provider, email, name = "", avatar = "", tier = "", prefix = "" }) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@")) return false;
  const prov = provider === "gemini" ? "gemini" : "aistudio";
  const normPrefix = prefix || "/u/0";
  const cleanAvatar = sanitizeAvatarUrl(avatar);

  const prev = knownAccounts.get(cleanEmail) || {
    email: cleanEmail,
    name: "",
    avatar: "",
    tier: "",
    prefixes: {},
    updatedAt: 0,
  };

  const next = {
    email: cleanEmail,
    name: name || prev.name || cleanEmail.split("@")[0],
    avatar: cleanAvatar || prev.avatar || "",
    tier: tier || prev.tier || "",
    prefixes: {
      ...prev.prefixes,
      [prov]: normPrefix,
    },
    updatedAt: Date.now(),
  };

  const changed =
    prev.name !== next.name ||
    prev.avatar !== next.avatar ||
    prev.tier !== next.tier ||
    prev.prefixes?.[prov] !== normPrefix;

  knownAccounts.set(cleanEmail, next);
  if (changed) {
    chrome.storage.local.set({ knownAccounts: serializeKnownAccounts() }).catch(() => {});
  }
  return changed;
}

async function loadSettings() {
  const stored = await chrome.storage.local.get([
    "hubWsUrl",
    "bridgeToken",
    "enabled",
    "directIntercept",
    "wideBuildChat",
    "bridgeChatUi",
    "notifyOnComplete",
    "tabGroupMode",
    "bridgeWindowId",
    "pinnedTabId",
    "activeProvider",
    "cachedAccountPrefix",
    "cachedStudioPrefix",
    "cachedGeminiPrefix",
    "cachedProfiles",
    "knownAccounts",
    "defaultAccountEmail",
    "defaultAccountByProvider",
    "dedicatedTabIds",
    "migratedDirectInterceptV312",
  ]);
  if (stored.dedicatedTabIds && typeof stored.dedicatedTabIds === "object") {
    if (typeof stored.dedicatedTabIds.aistudio === "number") {
      dedicatedTabIds.aistudio = stored.dedicatedTabIds.aistudio;
    }
    if (typeof stored.dedicatedTabIds.gemini === "number") {
      dedicatedTabIds.gemini = stored.dedicatedTabIds.gemini;
    }
  }
  if (typeof stored.cachedStudioPrefix === "string" && stored.cachedStudioPrefix) {
    cachedStudioPrefix = stored.cachedStudioPrefix;
  } else if (typeof stored.cachedAccountPrefix === "string" && stored.cachedAccountPrefix) {
    cachedStudioPrefix = stored.cachedAccountPrefix;
  }
  if (typeof stored.cachedGeminiPrefix === "string" && stored.cachedGeminiPrefix) {
    cachedGeminiPrefix = stored.cachedGeminiPrefix;
  }
  if (stored.cachedProfiles && typeof stored.cachedProfiles === "object") {
    cachedProfiles = {
      aistudio: { ...cachedProfiles.aistudio, ...(stored.cachedProfiles.aistudio || {}) },
      gemini: { ...cachedProfiles.gemini, ...(stored.cachedProfiles.gemini || {}) },
    };
  }
  if (Array.isArray(stored.knownAccounts)) {
    for (const acc of stored.knownAccounts) {
      if (acc && acc.email) {
        knownAccounts.set(String(acc.email).toLowerCase(), {
          email: String(acc.email).toLowerCase(),
          name: acc.name || "",
          avatar: sanitizeAvatarUrl(acc.avatar),
          tier: acc.tier || "",
          prefixes: acc.prefixes && typeof acc.prefixes === "object" ? acc.prefixes : {},
          updatedAt: acc.updatedAt || Date.now(),
        });
      }
    }
  }

  const migratedWsUrl = normalizeHubWsUrl(stored.hubWsUrl || DEFAULT_WS_BASE);
  if (stored.hubWsUrl && migratedWsUrl !== stored.hubWsUrl) {
    await chrome.storage.local.set({ hubWsUrl: migratedWsUrl }).catch(() => {});
  }

  let resolvedDirectIntercept = stored.directIntercept !== false;
  if (!stored.migratedDirectInterceptV312) {
    resolvedDirectIntercept = true;
    await chrome.storage.local
      .set({ directIntercept: true, migratedDirectInterceptV312: true })
      .catch(() => {});
  }

  settings = {
    hubWsUrl: migratedWsUrl,
    bridgeToken: typeof stored.bridgeToken === "string" && stored.bridgeToken ? stored.bridgeToken : DEFAULT_BRIDGE_TOKEN,
    enabled: stored.enabled !== false,
    directIntercept: resolvedDirectIntercept,
    wideBuildChat: stored.wideBuildChat !== false,
    bridgeChatUi: stored.bridgeChatUi !== false,
    notifyOnComplete: stored.notifyOnComplete !== false,
    tabGroupMode:
      stored.tabGroupMode === "window" || stored.tabGroupMode === "none" ? stored.tabGroupMode : "group",
    pinnedTabId: typeof stored.pinnedTabId === "number" ? stored.pinnedTabId : null,
    activeProvider: stored.activeProvider === "gemini" ? "gemini" : "aistudio",
    defaultAccountEmail: typeof stored.defaultAccountEmail === "string" ? stored.defaultAccountEmail : "",
    defaultAccountByProvider:
      stored.defaultAccountByProvider && typeof stored.defaultAccountByProvider === "object"
        ? stored.defaultAccountByProvider
        : {},
  };
  return settings;
}

function pickBestTabForProvider(provider) {
  if (settings.pinnedTabId && tabStates.has(settings.pinnedTabId)) {
    const pinned = tabStates.get(settings.pinnedTabId);
    if (!provider || pinned.provider === provider) return pinned;
  }
  if (provider && dedicatedTabIds[provider] && tabStates.has(dedicatedTabIds[provider])) {
    return tabStates.get(dedicatedTabIds[provider]);
  }
  // If dedicatedTabIds[provider] was cleared or closed, fall back to an open non-task tab of that provider
  const uiFallback = pickUiTargetTab(provider);
  if (uiFallback && !uiFallback.isTaskSession) return uiFallback;
  return null;
}

function pickUiTargetTab(preferredProvider = null) {
  if (settings.pinnedTabId && tabStates.has(settings.pinnedTabId)) {
    const pinned = tabStates.get(settings.pinnedTabId);
    if (!preferredProvider || pinned.provider === preferredProvider) return pinned;
  }
  if (!preferredProvider && lastActiveProviderTabId && tabStates.has(lastActiveProviderTabId)) {
    const fg = tabStates.get(lastActiveProviderTabId);
    if (fg) return fg;
  }
  let best = null;
  let bestScore = -1;
  for (const state of tabStates.values()) {
    if (preferredProvider && state.provider !== preferredProvider) continue;
    const isDedicated = Boolean(state.provider && dedicatedTabIds[state.provider] === state.tabId);
    const isLastActive = Boolean(
      state.tabId === lastActiveProviderTabId ||
        (state.provider && lastActiveTabByProvider[state.provider] === state.tabId)
    );
    const score =
      (state.active ? 16 : 0) +
      (isLastActive ? 8 : 0) +
      (state.ready ? 6 : 0) +
      (!isDedicated ? 2 : 0) +
      (!state.busy || hasActiveTurnOnTab(state.tabId) ? 1 : 0);
    const stateTs = state.lastFocusedAt || state.updatedAt || 0;
    const bestTs = best ? best.lastFocusedAt || best.updatedAt || 0 : 0;
    if (!best || score > bestScore || (score === bestScore && stateTs > bestTs)) {
      best = state;
      bestScore = score;
    }
  }
  return best;
}

function pickTargetTab(preferredProvider = null) {
  const desired = preferredProvider || settings.activeProvider || "aistudio";
  const exact = pickBestTabForProvider(desired);
  if (exact) return exact;
  if (!preferredProvider) {
    const fallback = pickBestTabForProvider(desired === "aistudio" ? "gemini" : "aistudio");
    if (fallback) return fallback;
  }
  return null;
}

function resolveAccountPrefix(provider = "aistudio", explicitEmail = "", explicitPrefix = "") {
  if (explicitPrefix && /^\/u\/\d+$/.test(explicitPrefix)) {
    return explicitPrefix;
  }
  const desiredEmail = String(
    explicitEmail ||
      settings.defaultAccountByProvider?.[provider] ||
      settings.defaultAccountEmail ||
      ""
  )
    .trim()
    .toLowerCase();

  if (desiredEmail && knownAccounts.has(desiredEmail)) {
    const rec = knownAccounts.get(desiredEmail);
    const mapped = rec?.prefixes?.[provider] || rec?.prefixes?.[provider === "gemini" ? "aistudio" : "gemini"];
    if (mapped) return mapped;
  }

  const target = pickBestTabForProvider(provider);
  if (target && target.accountPrefix) return target.accountPrefix;
  for (const st of tabStates.values()) {
    if (st.provider === provider && st.accountPrefix) return st.accountPrefix;
  }
  return provider === "gemini" ? cachedGeminiPrefix : cachedStudioPrefix;
}

function summarizeProviderState(provider) {
  const tab = pickBestTabForProvider(provider);
  const prof = cachedProfiles[provider] || {};
  if (!tab) {
    return {
      provider,
      tabId: null,
      url: "",
      ready: false,
      busy: false,
      mode: provider === "gemini" ? "chat" : "none",
      model: "",
      subMode: "",
      accountPrefix: resolveAccountPrefix(provider),
      accountEmail: prof.accountEmail || "",
      accountName: prof.accountName || "",
      accountAvatar: prof.accountAvatar || "",
      accountTier: prof.accountTier || "",
    };
  }
  return {
    provider,
    tabId: tab.tabId,
    url: tab.url || "",
    ready: Boolean(tab.ready),
    busy: Boolean(tab.busy),
    mode: tab.mode || (provider === "gemini" ? "chat" : "apps"),
    model: tab.model || "",
    subMode: tab.subMode || "",
    accountPrefix: tab.accountPrefix || resolveAccountPrefix(provider),
    accountEmail: tab.accountEmail || prof.accountEmail || "",
    accountName: tab.accountName || prof.accountName || "",
    accountAvatar: tab.accountAvatar || prof.accountAvatar || "",
    accountTier: tab.accountTier || prof.accountTier || "",
  };
}

function buildStatusPayload(type = "bridge_status") {
  const activeProv = settings.activeProvider === "gemini" ? "gemini" : "aistudio";
  const target = pickBestTabForProvider(activeProv) || pickTargetTab();
  const effectiveProv = target ? target.provider : activeProv;
  const prof = cachedProfiles[effectiveProv] || {};

  return {
    type,
    provider: effectiveProv,
    activeProvider: activeProv,
    accounts: serializeKnownAccounts(),
    providers: {
      aistudio: summarizeProviderState("aistudio"),
      gemini: summarizeProviderState("gemini"),
    },
    tabId: target ? target.tabId : null,
    url: target ? target.url : "",
    title: target ? target.title : "",
    accountPrefix: target ? target.accountPrefix || resolveAccountPrefix(effectiveProv) : resolveAccountPrefix(effectiveProv),
    accountEmail: (target && target.accountEmail) || prof.accountEmail || "",
    accountName: (target && target.accountName) || prof.accountName || "",
    accountAvatar: (target && target.accountAvatar) || prof.accountAvatar || "",
    accountTier: (target && target.accountTier) || prof.accountTier || "",
    mode: target ? target.mode : effectiveProv === "gemini" ? "chat" : "none",
    model: target ? target.model || "" : "",
    availableModels: target && Array.isArray(target.availableModels) ? target.availableModels : [],
    subMode: target ? target.subMode || "" : "",
    availableSubModes: target && Array.isArray(target.availableSubModes) ? target.availableSubModes : [],
    nativeTools:
      target && target.nativeTools
        ? target.nativeTools
        : effectiveProv === "gemini"
        ? { googleSearch: true, urlContext: true, codeExecution: true }
        : { googleSearch: false, urlContext: false, codeExecution: false },
    temporaryChat: Boolean(target && target.temporaryChat),
    legacyMcpDetected: Boolean(target && target.legacyMcpDetected),
    tokenCount: target && typeof target.tokenCount === "number" ? target.tokenCount : 0,
    tokenText: target && target.tokenText ? String(target.tokenText) : "",
    turnCount: target && typeof target.turnCount === "number" ? target.turnCount : 0,
    directIntercept: settings.directIntercept !== false,
    isTaskSession: Boolean(target && target.isTaskSession),
    ready: Boolean(target && target.ready),
    busy: Boolean(target && target.busy),
  };
}

function updateBadge() {
  try {
    chrome.action.setBadgeTextColor?.({ color: "#ffffff" });
  } catch (_) {}

  if (!settings.enabled) {
    chrome.action.setBadgeText({ text: "•" });
    chrome.action.setBadgeBackgroundColor({ color: "#5f6368" });
    chrome.action.setTitle?.({ title: "Gemini & AI Studio Bridge — Paused" });
    return;
  }
  if (!wsConnected) {
    chrome.action.setBadgeText({ text: "●" });
    chrome.action.setBadgeBackgroundColor({ color: "#d93025" });
    chrome.action.setTitle?.({ title: "Gemini & AI Studio Bridge — Disconnected" });
    return;
  }

  let busyCount = 0;
  for (const st of tabStates.values()) {
    if (st && st.busy) busyCount += 1;
  }
  if (busyCount > 0) {
    chrome.action.setBadgeText({ text: String(busyCount) });
    chrome.action.setBadgeBackgroundColor({ color: "#0b57d0" });
    chrome.action.setTitle?.({ title: `Gemini & AI Studio Bridge — Running (${busyCount})` });
    return;
  }

  const target = pickUiTargetTab();
  if (target && target.ready) {
    if (target.temporaryChat || target.legacyMcpDetected) {
      chrome.action.setBadgeText({ text: "●" });
      chrome.action.setBadgeBackgroundColor({ color: "#e37400" });
      chrome.action.setTitle?.({ title: "Gemini & AI Studio Bridge — Ready (Warning: Temporary chat or legacy MCP)" });
    } else if (target.provider === "aistudio" && !settings.directIntercept) {
      chrome.action.setBadgeText({ text: "•" });
      chrome.action.setBadgeBackgroundColor({ color: "#5f6368" });
      chrome.action.setTitle?.({ title: "Gemini & AI Studio Bridge — AI Studio Native Mode (Alt+Enter for MCP)" });
    } else {
      chrome.action.setBadgeText({ text: "●" });
      chrome.action.setBadgeBackgroundColor({ color: "#188038" });
      chrome.action.setTitle?.({
        title:
          target.provider === "aistudio"
            ? "Gemini & AI Studio Bridge — Ready (AI Studio MCP: ON)"
            : "Gemini & AI Studio Bridge — Ready (Gemini Web Native; Alt+Enter for Bridge MCP)",
      });
    }
  } else {
    chrome.action.setBadgeText({ text: "●" });
    chrome.action.setBadgeBackgroundColor({ color: "#e37400" });
    chrome.action.setTitle?.({ title: "Gemini & AI Studio Bridge — Standby" });
  }
}

function sendToHub(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }
  return false;
}

function enqueueOrSendTurnEvent(payload) {
  if (sendToHub(payload)) return true;
  if (payload.type === "turn_complete" || payload.type === "turn_error") {
    const existingIdx = pendingTurnOutbox.findIndex((x) => x.requestId === payload.requestId);
    if (existingIdx >= 0) pendingTurnOutbox.splice(existingIdx, 1);
    pendingTurnOutbox.push(payload);
    while (pendingTurnOutbox.length > MAX_OUTBOX_ITEMS) {
      pendingTurnOutbox.shift();
    }
  }
  connectHub();
  return false;
}

function flushTurnOutbox() {
  if (!wsConnected || pendingTurnOutbox.length === 0) return;
  const copy = pendingTurnOutbox.splice(0, pendingTurnOutbox.length);
  for (const item of copy) {
    if (!sendToHub(item)) {
      pendingTurnOutbox.push(item);
    }
  }
}

function buildWsUrl() {
  let raw = normalizeHubWsUrl(settings.hubWsUrl || DEFAULT_WS_BASE);
  if (raw.startsWith("http:") || raw.startsWith("https:")) {
    raw = "ws" + raw.slice(4);
  }
  const u = new URL(raw);
  if (u.pathname === "/" || u.pathname === "") {
    u.pathname = "/ws/extension";
  }
  if (settings.bridgeToken) {
    u.searchParams.set("token", settings.bridgeToken);
  }
  return u.toString();
}

function storeTabStatus(tabId, status, tabMeta = {}) {
  const prev = tabStates.get(tabId);
  const url = status.url || tabMeta.url || prev?.url || "";
  const provider = status.provider || detectProviderFromUrl(url) || prev?.provider || "aistudio";
  const urlPrefix = extractPrefixFromUrl(url);
  const nextPrefix = status.accountPrefix || urlPrefix || prev?.accountPrefix || "/u/0";

  if (nextPrefix) {
    if (provider === "gemini" && nextPrefix !== cachedGeminiPrefix) {
      cachedGeminiPrefix = nextPrefix;
      chrome.storage.local.set({ cachedGeminiPrefix: nextPrefix }).catch(() => {});
    } else if (provider === "aistudio" && nextPrefix !== cachedStudioPrefix) {
      cachedStudioPrefix = nextPrefix;
      chrome.storage.local.set({ cachedStudioPrefix: nextPrefix, cachedAccountPrefix: nextPrefix }).catch(() => {});
    }
  }

  const sameAccountAsPrev = !prev?.accountPrefix || prev.accountPrefix === nextPrefix;
  const email = status.accountEmail || (sameAccountAsPrev ? prev?.accountEmail : "") || "";
  const name = status.accountName || (sameAccountAsPrev ? prev?.accountName : "") || "";
  const avatar =
    sanitizeAvatarUrl(status.accountAvatar) ||
    (sameAccountAsPrev ? sanitizeAvatarUrl(prev?.accountAvatar) : "") ||
    "";
  const tier = status.accountTier || (sameAccountAsPrev ? prev?.accountTier : "") || "";

  if (email) {
    recordKnownAccount({
      provider,
      email,
      name,
      avatar,
      tier,
      prefix: nextPrefix || "/u/0",
    });

    cachedProfiles[provider] = {
      accountEmail: email,
      accountName: name || cachedProfiles[provider]?.accountName || "",
      accountAvatar: avatar || cachedProfiles[provider]?.accountAvatar || "",
      accountTier: tier,
    };
    chrome.storage.local.set({ cachedProfiles }).catch(() => {});
  }

  const mappedAccount = email ? knownAccounts.get(email.toLowerCase()) : null;

  const isActiveTab = tabMeta.active !== undefined ? Boolean(tabMeta.active) : Boolean(prev?.active);
  const winId = typeof tabMeta.windowId === "number" ? tabMeta.windowId : prev?.windowId ?? null;
  if (isActiveTab) {
    for (const [otherId, otherSt] of tabStates.entries()) {
      if (otherId !== tabId && (winId === null || otherSt.windowId === winId) && otherSt.active) {
        otherSt.active = false;
      }
    }
    lastActiveProviderTabId = tabId;
    lastActiveTabByProvider[provider] = tabId;
  }

  tabStates.set(tabId, {
    tabId,
    windowId: winId,
    active: isActiveTab,
    lastFocusedAt: isActiveTab ? Date.now() : prev?.lastFocusedAt || 0,
    provider,
    url,
    title: tabMeta.title || status.title || prev?.title || (provider === "gemini" ? "Gemini" : "AI Studio"),
    accountPrefix: nextPrefix,
    accountEmail: email,
    accountName: name || mappedAccount?.name || "",
    accountAvatar: avatar || mappedAccount?.avatar || "",
    accountTier: tier || mappedAccount?.tier || "",
    mode: status.mode || prev?.mode || (provider === "gemini" ? "chat" : "unknown"),
    model: status.model || prev?.model || "",
    availableModels:
      Array.isArray(status.availableModels) && status.availableModels.length > 0
        ? status.availableModels
        : prev?.availableModels || [],
    subMode: status.subMode !== undefined ? status.subMode : prev?.subMode || "",
    availableSubModes: Array.isArray(status.availableSubModes)
      ? status.availableSubModes
      : prev?.availableSubModes || [],
    nativeTools: status.nativeTools || prev?.nativeTools || {
      googleSearch: provider === "gemini",
      urlContext: provider === "gemini",
      codeExecution: provider === "gemini",
    },
    temporaryChat: status.temporaryChat !== undefined ? Boolean(status.temporaryChat) : Boolean(prev?.temporaryChat),
    legacyMcpDetected:
      status.legacyMcpDetected !== undefined ? Boolean(status.legacyMcpDetected) : Boolean(prev?.legacyMcpDetected),
    tokenCount: typeof status.tokenCount === "number" ? status.tokenCount : prev?.tokenCount || 0,
    tokenText: status.tokenText !== undefined ? String(status.tokenText) : prev?.tokenText || "",
    turnCount: typeof status.turnCount === "number" ? status.turnCount : prev?.turnCount || 0,
    isTaskSession: status.isTaskSession !== undefined ? Boolean(status.isTaskSession) : Boolean(prev?.isTaskSession),
    ready: Boolean(status.ready),
    busy: Boolean(status.busy),
    updatedAt: prev?.updatedAt || Date.now(),
  });
}

async function discoverExistingTabs() {
  try {
    const [focusedActive] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
    const focusedTabId = focusedActive?.id || null;
    const tabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
    const seenIds = new Set();
    for (const tab of tabs) {
      if (!tab.id) continue;
      const prov = detectProviderFromUrl(tab.url);
      if (!prov) continue;
      seenIds.add(tab.id);
      const isFocusedActive = Boolean(tab.active && (focusedTabId === null || tab.id === focusedTabId));
      const status = await sendToTabWithAutoInject(
        tab.id,
        {
          type: "probe_status",
          wsConnected,
          directIntercept: settings.directIntercept,
        },
        prov
      );
      if (status && status.ok) {
        storeTabStatus(tab.id, status, { ...tab, active: isFocusedActive });
      }
    }
    for (const id of Array.from(tabStates.keys())) {
      if (!seenIds.has(id)) tabStates.delete(id);
    }
    if (focusedTabId && tabStates.has(focusedTabId)) {
      const fg = tabStates.get(focusedTabId);
      fg.active = true;
      fg.lastFocusedAt = Date.now();
      lastActiveProviderTabId = focusedTabId;
      lastActiveTabByProvider[fg.provider] = focusedTabId;
    }
    reportActiveBridgeStatus();
  } catch (_) {}
}

// Non-intrusive background scan across /u/0../u/5 to discover all signed-in Chrome Google accounts
async function discoverChromeAccounts() {
  if (accountDiscoveryRunning) return serializeKnownAccounts();
  accountDiscoveryRunning = true;
  let probeTabId = null;

  try {
    const created = await chrome.tabs.create({ url: "about:blank", active: false });
    probeTabId = created.id || null;
    if (!probeTabId) return serializeKnownAccounts();

    const targets = [
      { provider: "gemini", buildUrl: (i) => `${GEMINI_ORIGIN}/u/${i}/app` },
      { provider: "aistudio", buildUrl: (i) => `${AISTUDIO_ORIGIN}/u/${i}/prompts/new_chat` },
    ];

    for (const { provider, buildUrl } of targets) {
      let primaryEmail = "";
      for (let idx = 0; idx <= 5; idx++) {
        const expectedPrefix = `/u/${idx}`;
        const url = buildUrl(idx);
        await chrome.tabs.update(probeTabId, { url });

        let finalTab = null;
        const start = Date.now();
        while (Date.now() - start < 8500) {
          await new Promise((r) => setTimeout(r, 350));
          try {
            const t = await chrome.tabs.get(probeTabId);
            if (t && t.status === "complete") {
              finalTab = t;
              break;
            }
          } catch (_) {
            break;
          }
        }
        if (!finalTab) break;

        // Wait briefly for Google navbar / account button to hydrate
        await new Promise((r) => setTimeout(r, 750));
        const actualPrefix = extractPrefixFromUrl(finalTab.url || "") || "/u/0";
        if (idx > 0 && actualPrefix === "/u/0") {
          // Google redirected /u/N back to /u/0 -> no more signed-in accounts on this domain
          break;
        }

        const st = await sendToTabWithAutoInject(
          probeTabId,
          {
            type: "probe_status",
            wsConnected,
            directIntercept: settings.directIntercept,
          },
          provider
        );

        const foundEmail = String(st?.accountEmail || "").trim().toLowerCase();
        if (!foundEmail) {
          if (idx > 0) break;
          continue;
        }

        if (idx === 0) {
          primaryEmail = foundEmail;
        } else if (foundEmail === primaryEmail) {
          break;
        }

        recordKnownAccount({
          provider,
          email: foundEmail,
          name: st?.accountName || "",
          avatar: st?.accountAvatar || "",
          tier: st?.accountTier || "",
          prefix: actualPrefix || expectedPrefix,
        });
      }
    }
  } catch (_) {
  } finally {
    if (probeTabId) {
      tabStates.delete(probeTabId);
      try {
        await chrome.tabs.remove(probeTabId);
      } catch (_) {}
    }
    accountDiscoveryRunning = false;
    reportActiveBridgeStatus();
  }
  return serializeKnownAccounts();
}

async function waitTabLoadComplete(tabId, maxWaitMs = 9500) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 300));
    try {
      const t = await chrome.tabs.get(tabId);
      if (t && t.status === "complete") return t;
    } catch (_) {
      return null;
    }
  }
  return null;
}

async function discoverOfficialSessionsAcrossProviders(opts = {}) {
  const includeGemini = Boolean(opts.includeGemini);
  const includePlayground = Boolean(opts.includePlayground);
  const sessions = [];
  const seenKeys = new Set();
  const debug = { openTabs: 0, geminiSidebar: 0, studioLibrary: 0, studioApps: 0 };

  const pushSession = (item) => {
    if (!item || !item.url) return;
    if (!includeGemini && detectProviderFromUrl(item.url) === "gemini") return;
    const key = canonicalSessionKeyBg(item.url);
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    sessions.push(item);
  };

  // 1. Instantly harvest concrete sessions from already-open Chrome tabs (Build/AI Studio focused unless includeGemini=true)
  try {
    const openTabs = await chrome.tabs.query({ url: includeGemini ? ALL_PROVIDER_MATCHES : [STUDIO_MATCH] });
    for (const tab of openTabs) {
      if (!tab.id || !tab.url) continue;
      const prov = detectProviderFromUrl(tab.url);
      if (!prov || (!includeGemini && prov === "gemini")) continue;
      const st = await sendToTabWithAutoInject(tab.id, { type: "probe_status", wsConnected }, prov);
      if (st && st.ok) {
        storeTabStatus(tab.id, st, tab);
        const key = canonicalSessionKeyBg(tab.url);
        if (st.isTaskSession) {
          if (key) seenKeys.add(key);
          continue;
        }
        if (key) {
          const cleanTabTitle = String(tab.title || st.title || "")
            .replace(/\s*[-|·]\s*Google\s+(?:Gemini|AI\s+Studio).*$/i, "")
            .trim();
          pushSession({
            provider: prov,
            mode: prov === "gemini" ? "chat" : key.includes(":/prompts/") ? "chat" : "apps",
            url: tab.url,
            title: cleanTabTitle,
            model: st.model || "",
          });
          debug.openTabs += 1;
        }
      }
      const listRes = await sendToTabWithAutoInject(
        tab.id,
        { type: "scrape_session_list", allowOpenSidenav: false },
        prov
      );
      if (Array.isArray(listRes?.sessions)) {
        for (const s of listRes.sessions) pushSession(s);
      }
    }
  } catch (_) {}

  // 2. Use ONE temporary hidden probe tab to scan user's Build apps (ONLY scans Gemini/Library when explicitly requested!)
  let probeTabId = null;
  try {
    const created = await chrome.tabs.create({ url: "about:blank", active: false });
    probeTabId = created.id || null;
    if (probeTabId) {
      const gemPrefix = resolveAccountPrefix("gemini");
      const studioPrefix = resolveAccountPrefix("aistudio");

      if (includeGemini) {
        await chrome.tabs.update(probeTabId, { url: `${GEMINI_ORIGIN}${gemPrefix}/app` });
        if (await waitTabLoadComplete(probeTabId, 9500)) {
          await new Promise((r) => setTimeout(r, 900));
          const gemList = await sendToTabWithAutoInject(
            probeTabId,
            { type: "scrape_session_list", allowOpenSidenav: true },
            "gemini"
          );
          if (Array.isArray(gemList?.sessions)) {
            debug.geminiSidebar = gemList.sessions.length;
            for (const s of gemList.sessions) pushSession(s);
          }
        }
      }

      if (includePlayground) {
        await chrome.tabs.update(probeTabId, { url: `${AISTUDIO_ORIGIN}${studioPrefix}/library` });
        if (await waitTabLoadComplete(probeTabId, 9500)) {
          await new Promise((r) => setTimeout(r, 1200));
          const libList = await sendToTabWithAutoInject(
            probeTabId,
            { type: "scrape_session_list" },
            "aistudio"
          );
          if (Array.isArray(libList?.sessions)) {
            debug.studioLibrary = libList.sessions.length;
            for (const s of libList.sessions) pushSession(s);
          }
        }
      }

      // Build-First: scan user-created Build apps (/apps?source=user&tag=created-by-you)
      await chrome.tabs.update(probeTabId, { url: `${AISTUDIO_ORIGIN}${studioPrefix}/apps?source=user&tag=created-by-you` });
      if (await waitTabLoadComplete(probeTabId, 9500)) {
        await new Promise((r) => setTimeout(r, 1100));
        const appsList = await sendToTabWithAutoInject(
          probeTabId,
          { type: "scrape_session_list" },
          "aistudio"
        );
        if (Array.isArray(appsList?.sessions)) {
          debug.studioApps = appsList.sessions.length;
          for (const s of appsList.sessions) pushSession(s);
        }
      }
    }
  } catch (_) {
  } finally {
    if (probeTabId) {
      tabStates.delete(probeTabId);
      try {
        await chrome.tabs.remove(probeTabId);
      } catch (_) {}
    }
    reportActiveBridgeStatus();
  }

  return { sessions, debug };
}

async function extractOfficialSessionHistory(
  targetUrl,
  explicitProvider = null,
  explicitTargetTabId = null,
  allowScrollOverride = null
) {
  const prov =
    explicitProvider || detectProviderFromUrl(targetUrl) || settings.activeProvider || "aistudio";
  const targetKey = targetUrl ? canonicalSessionKeyBg(targetUrl) : "";

  // 0. If an explicit targetTabId was provided (e.g. native foreground tab or known worker tab), extract directly from it
  if (typeof explicitTargetTabId === "number") {
    try {
      const explicitTab = await chrome.tabs.get(explicitTargetTabId);
      const explicitKey = explicitTab?.url ? canonicalSessionKeyBg(explicitTab.url) : "";
      const urlMatches = !targetKey || (explicitKey && explicitKey === targetKey);
      if (explicitTab && explicitTab.id && urlMatches) {
        const allowScroll =
          typeof allowScrollOverride === "boolean" ? allowScrollOverride : !explicitTab.active;
        const res = await sendToTabWithAutoInject(
          explicitTab.id,
          { type: "extract_page_history", allowScroll },
          detectProviderFromUrl(explicitTab.url) || prov
        );
        if (res && res.ok) return res;
      }
    } catch (_) {}
  }

  // 1. If no targetUrl was supplied (e.g. live truncation recovery), read directly from the active provider worker tab
  if (!targetKey) {
    const workerState = pickBestTabForProvider(prov) || pickTargetTab(prov);
    if (workerState && workerState.tabId) {
      const allowScroll =
        typeof allowScrollOverride === "boolean" ? allowScrollOverride : !workerState.active;
      const res = await sendToTabWithAutoInject(
        workerState.tabId,
        { type: "extract_page_history", allowScroll },
        prov
      );
      if (res && res.ok) return res;
    }
    throw new Error("Invalid session URL for history extraction");
  }

  // 2. Check if this exact conversation URL is already open in Chrome tabs.
  //    When multiple tabs share the same canonical URL (e.g. a stale manual tab + dedicated worker tab),
  //    always prefer dedicatedTabIds[prov] -> activeTurnTabId -> highest turnCount!
  try {
    const openTabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
    const matchingTabs = openTabs.filter(
      (t) => t.id && t.url && canonicalSessionKeyBg(t.url) === targetKey
    );
    if (matchingTabs.length > 0) {
      matchingTabs.sort((a, b) => {
        const aDed = a.id === dedicatedTabIds[prov] ? 1 : 0;
        const bDed = b.id === dedicatedTabIds[prov] ? 1 : 0;
        if (aDed !== bDed) return bDed - aDed;
        const aRun = hasActiveTurnOnTab(a.id) ? 1 : 0;
        const bRun = hasActiveTurnOnTab(b.id) ? 1 : 0;
        if (aRun !== bRun) return bRun - aRun;
        const aTurns = tabStates.get(a.id)?.turnCount || 0;
        const bTurns = tabStates.get(b.id)?.turnCount || 0;
        if (aTurns !== bTurns) return bTurns - aTurns;
        return (tabStates.get(b.id)?.updatedAt || 0) - (tabStates.get(a.id)?.updatedAt || 0);
      });
      const bestTab = matchingTabs[0];
      const allowScroll =
        typeof allowScrollOverride === "boolean" ? allowScrollOverride : !bestTab.active;
      const res = await sendToTabWithAutoInject(
        bestTab.id,
        { type: "extract_page_history", allowScroll },
        prov
      );
      if (res && res.ok) return res;
    }
  } catch (_) {}

  // 3. Navigate the dedicated background worker tab to targetUrl and extract turns
  await setActiveProvider(prov);
  const st = await navigateTabAndWaitReady(targetUrl, prov, 22000);
  const tabId = st?.tabId || dedicatedTabIds[prov];
  if (!tabId) {
    throw new Error(`Could not open background ${prov} tab to load conversation history`);
  }
  await new Promise((r) => setTimeout(r, 550));
  const res = await sendToTabWithAutoInject(
    tabId,
    { type: "extract_page_history", allowScroll: true },
    prov
  );
  if (!res || !res.ok) {
    throw new Error(res?.error || "Failed to extract conversation history from page DOM");
  }
  return res;
}

function reportActiveBridgeStatus() {
  updateBadge();
  sendToHub(buildStatusPayload("bridge_status"));
}

function sendMessageWithTimeout(tabId, message, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = new Error("Renderer tab unresponsive (IPC timeout)");
      err.isIpcTimeout = true;
      reject(err);
    }, timeoutMs);

    Promise.resolve(chrome.tabs.sendMessage(tabId, message))
      .then((res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function respawnWedgedTab(oldTab, targetUrl, prov = "aistudio") {
  const urlToOpen = targetUrl || oldTab?.url || defaultHomeUrlForProvider(prov, prov === "gemini" ? "chat" : "apps");
  const createOpts = {
    url: urlToOpen,
    active: Boolean(oldTab?.active),
  };
  if (typeof oldTab?.windowId === "number") createOpts.windowId = oldTab.windowId;
  if (typeof oldTab?.index === "number") createOpts.index = oldTab.index;
  const created = await chrome.tabs.create(createOpts);
  const newTabId = created?.id || null;
  if (newTabId) {
    if (dedicatedTabIds[prov] === oldTab?.id || !dedicatedTabIds[prov]) {
      dedicatedTabIds[prov] = newTabId;
      persistDedicatedTabIds();
    }
    if (settings.pinnedTabId === oldTab?.id) {
      settings.pinnedTabId = newTabId;
      chrome.storage.local.set({ pinnedTabId: newTabId }).catch(() => {});
    }
    await ensureBridgeTabGroup(newTabId);
  }
  if (oldTab?.id && oldTab.id !== newTabId) {
    tabStates.delete(oldTab.id);
    if (typeof chrome.tabs.remove === "function") {
      await chrome.tabs.remove(oldTab.id).catch(() => {});
    }
  }
  return newTabId;
}

async function sendToTabWithAutoInject(tabId, message, explicitProvider = null) {
  const timeoutMs =
    message?.type === "extract_page_history" || message?.type === "scrape_session_list"
      ? 14000
      : 4200;
  try {
    return await sendMessageWithTimeout(tabId, message, timeoutMs);
  } catch (firstErr) {
    if (firstErr && firstErr.isIpcTimeout) {
      return { ok: false, timedOut: true, error: firstErr.message };
    }
    try {
      let prov = explicitProvider || tabStates.get(tabId)?.provider || null;
      if (!prov) {
        const tab = await chrome.tabs.get(tabId);
        prov = detectProviderFromUrl(tab?.url) || "aistudio";
      }
      await chrome.scripting
        .executeScript({
          target: { tabId },
          files: ["page-main.js"],
          world: "MAIN",
        })
        .catch(() => {});
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [contentScriptForProvider(prov)],
      });
      await new Promise((r) => setTimeout(r, 220));
      return await sendMessageWithTimeout(tabId, message, timeoutMs);
    } catch (err) {
      return {
        ok: false,
        timedOut: Boolean(err && err.isIpcTimeout),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

function defaultHomeUrlForProvider(provider, mode = "chat", accountEmail = "", explicitPrefix = "") {
  const prefix = resolveAccountPrefix(provider, accountEmail, explicitPrefix);
  if (provider === "gemini") {
    return `${GEMINI_ORIGIN}${prefix}/app`;
  }
  const route = mode === "chat" ? "/prompts/new_chat" : "/apps";
  return `${AISTUDIO_ORIGIN}${prefix}${route}`;
}

let bridgeWindowId = null;

function normalizeTabGroupMode(val) {
  return val === "window" || val === "none" ? val : "group";
}

async function resolveOpenBridgeWindowId() {
  if (typeof bridgeWindowId === "number") {
    try {
      const win = await chrome.windows.get(bridgeWindowId);
      if (win && win.id) return win.id;
    } catch (_) {}
    bridgeWindowId = null;
  }
  try {
    const stored = await chrome.storage.local.get(["bridgeWindowId"]);
    if (typeof stored?.bridgeWindowId === "number") {
      const win = await chrome.windows.get(stored.bridgeWindowId);
      if (win && win.id) {
        bridgeWindowId = win.id;
        return win.id;
      }
    }
  } catch (_) {}
  return null;
}

if (chrome.windows?.onRemoved) {
  chrome.windows.onRemoved.addListener((winId) => {
    if (winId === bridgeWindowId) {
      bridgeWindowId = null;
      chrome.storage.local.set({ bridgeWindowId: null }).catch(() => {});
    }
  });
}

async function ensureBridgeTabGroup(tabId, defaultCollapsed = true) {
  if (!tabId) return;
  try {
    // Always disable Chrome memory-saver / freeze discarding on Bridge worker tabs.
    if (typeof chrome.tabs.update === "function") {
      await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
    }
    const mode = normalizeTabGroupMode(settings.tabGroupMode);
    if (mode === "none") return;

    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.pinned) return;

    if (mode === "window") {
      const targetWinId = await resolveOpenBridgeWindowId();
      if (targetWinId && tab.windowId !== targetWinId && !tab.active) {
        await chrome.tabs.move(tabId, { windowId: targetWinId, index: -1 }).catch(() => {});
      }
      return;
    }

    // mode === "group": shared collapsed "Bridge" tab group pinned right after pinned tabs
    if (!chrome.tabGroups || typeof chrome.tabs.group !== "function") return;
    const pinnedTabs = await chrome.tabs.query({ windowId: tab.windowId, pinned: true }).catch(() => []);
    const topIndex = Array.isArray(pinnedTabs) ? pinnedTabs.length : 0;

    const existingGroups = await chrome.tabGroups.query({ title: "Bridge", windowId: tab.windowId }).catch(() => []);
    const targetGroup = existingGroups && existingGroups.length > 0 ? existingGroups[0] : null;
    let groupId = targetGroup ? targetGroup.id : null;
    if (targetGroup) {
      if (tab.groupId !== targetGroup.id) {
        await chrome.tabs.group({ groupId: targetGroup.id, tabIds: [tabId] });
      }
      if (defaultCollapsed && !tab.active && !targetGroup.collapsed) {
        await chrome.tabGroups.update(targetGroup.id, { collapsed: true }).catch(() => {});
      }
    } else {
      groupId = await chrome.tabs.group({ tabIds: [tabId] });
      await chrome.tabGroups.update(groupId, {
        title: "Bridge",
        color: "blue",
        collapsed: Boolean(defaultCollapsed && !tab.active),
      });
    }

    if (groupId !== null && typeof chrome.tabGroups.move === "function") {
      await chrome.tabGroups.move(groupId, { index: topIndex }).catch(() => {});
    }
  } catch (_) {}
}

async function ensureTargetTabId(provider, initialUrlIfMissing = null) {
  const prov = provider === "gemini" ? "gemini" : "aistudio";

  if (settings.pinnedTabId && tabStates.has(settings.pinnedTabId)) {
    const pinned = tabStates.get(settings.pinnedTabId);
    if (pinned.provider === prov) {
      try {
        const t = await chrome.tabs.get(settings.pinnedTabId);
        if (t && t.id && detectProviderFromUrl(t.url) === prov) return t.id;
      } catch (_) {}
    }
  }

  if (dedicatedTabIds[prov]) {
    try {
      const t = await chrome.tabs.get(dedicatedTabIds[prov]);
      if (t && t.id && detectProviderFromUrl(t.url) === prov) {
        await ensureBridgeTabGroup(t.id, true);
        return t.id;
      }
      dedicatedTabIds[prov] = null;
      persistDedicatedTabIds();
    } catch (_) {
      dedicatedTabIds[prov] = null;
      persistDedicatedTabIds();
    }
  }

  // If a concrete session URL is requested and already open in Chrome, reuse that exact tab instead of opening a conflicting duplicate!
  const desiredKey = initialUrlIfMissing ? canonicalSessionKeyBg(initialUrlIfMissing) : "";
  if (desiredKey) {
    try {
      const openTabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
      const sameUrlTab = openTabs.find(
        (t) =>
          t.id &&
          detectProviderFromUrl(t.url) === prov &&
          canonicalSessionKeyBg(t.url) === desiredKey &&
          !tabStates.get(t.id)?.isTaskSession
      );
      if (sameUrlTab && sameUrlTab.id) {
        dedicatedTabIds[prov] = sameUrlTab.id;
        persistDedicatedTabIds();
        await ensureBridgeTabGroup(sameUrlTab.id);
        return sameUrlTab.id;
      }
    } catch (_) {}
  }

  // If dedicatedTabIds[prov] is empty and no concrete new URL was forced, reuse an already-ready open non-task tab if available
  if (!initialUrlIfMissing) {
    const fallbackExisting = pickUiTargetTab(prov);
    if (fallbackExisting && fallbackExisting.tabId && !fallbackExisting.isTaskSession) {
      try {
        const t = await chrome.tabs.get(fallbackExisting.tabId);
        if (t && t.id && !t.discarded && detectProviderFromUrl(t.url) === prov) {
          dedicatedTabIds[prov] = t.id;
          persistDedicatedTabIds();
          await ensureBridgeTabGroup(t.id);
          return t.id;
        }
      } catch (_) {}
    }
  }

  const urlToOpen = initialUrlIfMissing || defaultHomeUrlForProvider(prov, prov === "gemini" ? "chat" : "apps");
  let created = null;
  if (normalizeTabGroupMode(settings.tabGroupMode) === "window" && chrome.windows?.create) {
    const existingWinId = await resolveOpenBridgeWindowId();
    if (existingWinId) {
      created = await chrome.tabs.create({ windowId: existingWinId, url: urlToOpen, active: false });
    } else {
      const win = await chrome.windows.create({ url: urlToOpen, focused: false, type: "normal" }).catch(() => null);
      if (win && win.id) {
        bridgeWindowId = win.id;
        chrome.storage.local.set({ bridgeWindowId: win.id }).catch(() => {});
        created = Array.isArray(win.tabs) && win.tabs[0] ? win.tabs[0] : null;
      }
    }
  }
  if (!created) {
    created = await chrome.tabs.create({ url: urlToOpen, active: false });
  }
  if (created?.id) {
    dedicatedTabIds[prov] = created.id;
    persistDedicatedTabIds();
    await ensureBridgeTabGroup(created.id, true);
  }
  return created?.id || null;
}

async function navigateTabAndWaitReady(targetUrl, providerHint = null, maxWaitMs = 32000, explicitTabId = null) {
  const prov = providerHint || detectProviderFromUrl(targetUrl) || settings.activeProvider || "aistudio";
  let tabId = null;
  if (typeof explicitTabId === "number") {
    try {
      const explicitTab = await chrome.tabs.get(explicitTabId);
      if (explicitTab && explicitTab.id) tabId = explicitTab.id;
    } catch (_) {}
  }
  if (!tabId) {
    tabId = await ensureTargetTabId(prov, targetUrl);
  }
  if (!tabId) throw new Error(`Could not find or open ${prov === "gemini" ? "Gemini Web" : "AI Studio"} tab`);

  const currentTab = await chrome.tabs.get(tabId);
  if (!currentTab.active && !Array.from(activeTurnsByTab.keys()).some((tid) => tid !== tabId)) {
    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  }
  const curKey = canonicalSessionKeyBg(currentTab.url || "");
  const tgtKey = canonicalSessionKeyBg(targetUrl || "");
  let respawnedFresh = false;
  const sameTargetSession = Boolean((curKey && curKey === tgtKey) || currentTab.url === targetUrl);
  // If the tab is ALREADY on the exact requested concrete session, NEVER blindly reload and kill in-progress Angular hydration!
  if (sameTargetSession && !currentTab.discarded && currentTab.status !== "unloaded") {
    const liveProbe =
      currentTab.status === "complete"
        ? await sendToTabWithAutoInject(
            tabId,
            {
              type: "probe_status",
              wsConnected,
              directIntercept: settings.directIntercept,
            },
            prov
          )
        : null;
    if (liveProbe && liveProbe.ok && liveProbe.ready) {
      liveProbe.updatedAt = Date.now();
      storeTabStatus(tabId, liveProbe, currentTab);
      return tabStates.get(tabId);
    }
    // If the renderer process is wedged (e.g. V8 OOM / IPC timeout), replace the tab cleanly to free the hung renderer!
    if (liveProbe && liveProbe.timedOut) {
      const freshId = await respawnWedgedTab(currentTab, currentTab.url || targetUrl, prov);
      if (freshId) {
        tabId = freshId;
        respawnedFresh = true;
      }
    } else if (currentTab.status === "loading" || (liveProbe && liveProbe.ok && !liveProbe.ready)) {
      // Tab is actively loading or hydrating heavy 50-turn Angular DOM — wait in foreground before forcing a reload!
      const hydrateDeadline = Date.now() + Math.min(18000, Math.floor(maxWaitMs * 0.55));
      while (Date.now() < hydrateDeadline) {
        await new Promise((r) => setTimeout(r, 350));
        try {
          const tNow = await chrome.tabs.get(tabId);
          if (tNow.status !== "complete") continue;
          const pNow = await sendToTabWithAutoInject(
            tabId,
            {
              type: "probe_status",
              wsConnected,
              directIntercept: settings.directIntercept,
            },
            prov
          );
          if (pNow && pNow.ok && pNow.ready) {
            pNow.updatedAt = Date.now();
            storeTabStatus(tabId, pNow, tNow);
            return tabStates.get(tabId);
          }
        } catch (_) {}
      }
    }
  }

  const navNonce = `nav-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (!respawnedFresh) {
    try {
      await sendMessageWithTimeout(tabId, { type: "mark_pre_nav", navNonce }, 1200);
    } catch (_) {}

    if (currentTab.url !== targetUrl || currentTab.status === "unloaded" || currentTab.discarded) {
      await chrome.tabs.update(tabId, { url: targetUrl || currentTab.url });
      if (currentTab.status === "unloaded" || currentTab.discarded) {
        await chrome.tabs.reload(tabId).catch(() => {});
      }
    } else {
      await chrome.tabs.reload(tabId);
    }
  }

  const start = Date.now();
  await new Promise((r) => setTimeout(r, 700));
  while (Date.now() - start < maxWaitMs) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === "complete") {
        const st = await sendToTabWithAutoInject(
          tabId,
          {
            type: "probe_status",
            wsConnected,
            directIntercept: settings.directIntercept,
          },
          prov
        );
        if (st && st.ok && st.ready && st.navNonce !== navNonce) {
          st.updatedAt = Date.now();
          storeTabStatus(tabId, st, tab);
          return tabStates.get(tabId);
        }
      }
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 380));
  }
  throw new Error(
    `Timed out waiting for ${prov === "gemini" ? "Gemini Web" : "AI Studio"} composer after navigation`
  );
}

async function setActiveProvider(nextProvider) {
  const prov = nextProvider === "gemini" ? "gemini" : "aistudio";
  if (settings.activeProvider !== prov) {
    settings.activeProvider = prov;
    await chrome.storage.local.set({ activeProvider: prov }).catch(() => {});
  }
  return prov;
}

async function handleReconcileRequest(reqOrMsg) {
  const reqObj =
    reqOrMsg && typeof reqOrMsg === "object"
      ? reqOrMsg
      : { requestId: reqOrMsg };
  const requestId = reqObj.requestId;
  if (!requestId) return;
  const preferredProvider =
    reqObj.provider === "gemini" || reqObj.provider === "aistudio" ? reqObj.provider : null;
  const preferredTabId = typeof reqObj.targetTabId === "number" ? reqObj.targetTabId : null;

  const queuedIdx = pendingTurnOutbox.findIndex((x) => x.requestId === requestId);
  if (queuedIdx >= 0) {
    const [ev] = pendingTurnOutbox.splice(queuedIdx, 1);
    sendToHub(ev);
    return;
  }

  const tabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
  const tabById = new Map(tabs.filter((t) => t.id).map((t) => [t.id, t]));
  const target = pickTargetTab(preferredProvider);
  const orderedIds = [];
  if (preferredTabId && tabById.has(preferredTabId)) orderedIds.push(preferredTabId);
  if (target?.tabId && !orderedIds.includes(target.tabId)) orderedIds.push(target.tabId);
  for (const t of tabs) {
    if (t.id && !orderedIds.includes(t.id)) orderedIds.push(t.id);
  }

  for (const tabId of orderedIds) {
    const tabMeta = tabById.get(tabId);
    const resolvedProv =
      detectProviderFromUrl(tabMeta?.url) ||
      preferredProvider ||
      activeTurnsByTab.get(tabId)?.provider ||
      settings.activeProvider ||
      "aistudio";
    const res = await sendToTabWithAutoInject(
      tabId,
      {
        type: "reconcile_request",
        requestId,
      },
      resolvedProv
    );
    if (res && res.ok && (res.status === "completed" || res.status === "running")) {
      if (res.status === "running") {
        const existing = activeTurnsByTab.get(tabId);
        startActiveTurnTicker(tabId, requestId, resolvedProv, existing?.payload || {
          tabId,
          requestId,
          text: "",
          attachments: [],
          provider: resolvedProv,
        });
      }
      return;
    }
  }

  sendToHub({ type: "reconcile_missing", requestId });
}

async function handleControlCommand(msg) {
  const { requestId, action } = msg;
  try {
    if (action === "reload_extension") {
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        state: buildStatusPayload("bridge_status"),
      });
      setTimeout(() => chrome.runtime.reload(), 150);
      return;
    }

    if (action === "list_open_tabs") {
      const openTabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
      const urlFilter = String(msg.urlFilter || "");
      const details = [];
      for (const t of openTabs) {
        if (!t.id) continue;
        const prov = detectProviderFromUrl(t.url) || "aistudio";
        let tail = null;
        if (
          msg.includeDom &&
          !t.discarded &&
          t.status === "complete" &&
          prov === "aistudio" &&
          (!urlFilter || String(t.url || "").includes(urlFilter))
        ) {
          tail = await Promise.race([
            sendToTabWithAutoInject(t.id, { type: "inspect_tail_dom" }, prov),
            new Promise((r) => setTimeout(() => r({ timeout: true }), 2500)),
          ]);
        }
        details.push({
          id: t.id,
          windowId: t.windowId,
          active: Boolean(t.active),
          discarded: Boolean(t.discarded),
          status: t.status || "",
          url: t.url || "",
          title: t.title || "",
          isDedicated: dedicatedTabIds[prov] === t.id,
          turnCount: tabStates.get(t.id)?.turnCount || 0,
          model: tabStates.get(t.id)?.model || "",
          tail,
        });
      }
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        dedicatedTabIds: { ...dedicatedTabIds },
        tabs: details,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "discover_official_sessions") {
      const discovered = await discoverOfficialSessionsAcrossProviders({
        includeGemini: Boolean(msg.includeGemini),
        includePlayground: Boolean(msg.includePlayground),
      });
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        sessions: discovered.sessions,
        debug: discovered.debug,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "reload_extension") {
      sendToHub({ type: "control_result", requestId, ok: true, reloading: true });
      setTimeout(() => {
        try {
          chrome.runtime.reload();
        } catch (_) {}
      }, 150);
      return;
    }

    if (action === "delete_studio_apps") {
      const prefixSet = new Set();
      const defPrefix = resolveAccountPrefix("aistudio");
      if (defPrefix) prefixSet.add(defPrefix.toLowerCase());
      for (const st of tabStates.values()) {
        if (st?.provider === "aistudio" && st.accountPrefix) {
          prefixSet.add(String(st.accountPrefix).toLowerCase());
        }
      }
      for (const u of [...(Array.isArray(msg.urls) ? msg.urls : []), ...(Array.isArray(msg.protectedUrls) ? msg.protectedUrls : [])]) {
        const m = String(u || "").match(/\/u\/\d+/i);
        if (m) prefixSet.add(m[0].toLowerCase());
      }
      if (prefixSet.size === 0) {
        prefixSet.add("");
      }
      const noActiveTurns = activeTurnsByTab.size === 0;
      const mergedKeys = [];
      const mergedTitles = [];
      const mergedDebugRows = [];
      const mergedDebugDom = [];
      let anyOk = false;
      let lastError = "";

      for (const studioPrefix of prefixSet) {
        const listUrl = `${AISTUDIO_ORIGIN}${studioPrefix}/apps?source=user&tag=created-by-you`;
        let cleanTabId = null;
        try {
          const created = await chrome.tabs.create({ url: listUrl, active: noActiveTurns });
          cleanTabId = created.id || null;
          if (cleanTabId && (await waitTabLoadComplete(cleanTabId, 12000))) {
            await new Promise((r) => setTimeout(r, 1500));
            const delRes =
              (await sendMessageWithTimeout(
                cleanTabId,
                {
                  type: "delete_studio_apps_on_page",
                  urls: Array.isArray(msg.urls) ? msg.urls : [],
                  purgeUntitled: Boolean(msg.purgeUntitled),
                  orphanDuplicateTitles: Array.isArray(msg.orphanDuplicateTitles) ? msg.orphanDuplicateTitles : [],
                  protectedUrls: Array.isArray(msg.protectedUrls) ? msg.protectedUrls : [],
                },
                95000
              ).catch((e) => ({ ok: false, error: e.message }))) || { ok: false, error: "No response from My apps tab" };
            if (delRes?.ok) {
              anyOk = true;
              for (const k of delRes.deletedKeys || []) {
                if (!mergedKeys.includes(k)) mergedKeys.push(k);
              }
              for (const t of delRes.deletedTitles || []) mergedTitles.push(t);
              for (const r of delRes.debugRows || []) if (mergedDebugRows.length < 20) mergedDebugRows.push({ account: studioPrefix || "/u/0", ...r });
              for (const d of delRes.debugDom || []) if (mergedDebugDom.length < 10) mergedDebugDom.push({ account: studioPrefix || "/u/0", ...d });
            } else if (delRes?.error) {
              lastError = delRes.error;
            }
          }
        } finally {
          if (cleanTabId) {
            tabStates.delete(cleanTabId);
            await chrome.tabs.remove(cleanTabId).catch(() => {});
          }
        }
      }
      sendToHub({
        type: "control_result",
        requestId,
        ok: anyOk,
        deletedCount: mergedKeys.length,
        deletedKeys: mergedKeys,
        deletedTitles: mergedTitles,
        debugRows: mergedDebugRows,
        debugDom: mergedDebugDom,
        ...(anyOk ? {} : { error: lastError || "Could not open My apps tab" }),
      });
      return;
    }

    if (action === "set_system_instructions") {
      const prov = msg.provider === "gemini" ? "gemini" : "aistudio";
      if (prov === "gemini") {
        sendToHub({ type: "control_result", requestId, ok: true, skipped: "gemini_unsupported" });
        return;
      }
      let tabId = typeof msg.targetTabId === "number" ? msg.targetTabId : null;
      if (!tabId && msg.url) {
        const key = canonicalSessionKeyBg(String(msg.url));
        if (key) {
          const openTabs = await chrome.tabs.query({ url: [STUDIO_MATCH] }).catch(() => []);
          const matched = openTabs.find((t) => t.id && canonicalSessionKeyBg(t.url || "") === key);
          if (matched?.id) tabId = matched.id;
        }
      }
      if (!tabId) tabId = pickUiTargetTab("aistudio")?.tabId || dedicatedTabIds.aistudio || null;
      if (!tabId) {
        sendToHub({ type: "control_result", requestId, ok: true, skipped: "no_tab" });
        return;
      }
      const sysRes = await sendToTabWithAutoInject(tabId, { type: "set_system_instructions", text: String(msg.text || "") }, "aistudio");
      sendToHub({ type: "control_result", requestId, ok: Boolean(sysRes?.ok), ...(sysRes || {}) });
      return;
    }

    if (action === "rename_session") {
      const desiredTitle = String(msg.title || "").trim();
      const targetUrl = String(msg.url || "");
      let tabId = typeof msg.targetTabId === "number" ? msg.targetTabId : null;
      if (!tabId && targetUrl) {
        const key = canonicalSessionKeyBg(targetUrl);
        if (key) {
          const openTabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES }).catch(() => []);
          const matched = openTabs.find((t) => t.id && canonicalSessionKeyBg(t.url) === key);
          if (matched?.id) tabId = matched.id;
        }
      }
      if (!tabId) {
        tabId = pickUiTargetTab("aistudio")?.tabId || dedicatedTabIds.aistudio || null;
      }
      if (!tabId || !desiredTitle) {
        sendToHub({
          type: "control_result",
          requestId,
          ok: false,
          error: !desiredTitle ? "Missing title" : "No AI Studio tab available",
        });
        return;
      }
      const renameRes = await sendToTabWithAutoInject(
        tabId,
        { type: "rename_session", title: desiredTitle, force: Boolean(msg.force) },
        "aistudio"
      );
      sendToHub({
        type: "control_result",
        requestId,
        ok: Boolean(renameRes?.ok),
        ...renameRes,
      });
      return;
    }

    if (action === "extract_session_history") {
      const targetUrl = String(msg.url || "");
      const extracted = await extractOfficialSessionHistory(
        targetUrl,
        msg.provider || null,
        typeof msg.targetTabId === "number" ? msg.targetTabId : null,
        typeof msg.allowScroll === "boolean" ? msg.allowScroll : null
      );
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        ...extracted,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "discover_accounts") {
      const accounts = await discoverChromeAccounts();
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        accounts,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "switch_account") {
      const prov = await setActiveProvider(msg.provider || settings.activeProvider || "aistudio");
      const targetEmail = String(msg.email || "").trim().toLowerCase();
      let targetPrefix = String(msg.prefix || "").trim();

      if (msg.setAsDefault && targetEmail) {
        settings.defaultAccountEmail = targetEmail;
        await chrome.storage.local.set({ defaultAccountEmail: targetEmail }).catch(() => {});
      }

      if (targetEmail && !knownAccounts.get(targetEmail)?.prefixes?.[prov] && !targetPrefix) {
        await discoverChromeAccounts();
      }
      targetPrefix = resolveAccountPrefix(prov, targetEmail, targetPrefix);

      const curTab = pickBestTabForProvider(prov);
      const desiredMode =
        prov === "gemini"
          ? "chat"
          : msg.targetMode === "chat" || msg.targetMode === "apps"
          ? msg.targetMode
          : curTab?.mode === "chat"
          ? "chat"
          : "apps";

      const targetUrl = defaultHomeUrlForProvider(prov, desiredMode, targetEmail, targetPrefix);
      await navigateTabAndWaitReady(targetUrl, prov, 20000);
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "switch_provider") {
      const prov = await setActiveProvider(msg.targetProvider || msg.provider || "aistudio");
      const desiredMode = prov === "gemini" ? "chat" : msg.targetMode === "chat" ? "chat" : "apps";
      let existingTabId = await ensureTargetTabId(prov, null);
      if (!existingTabId) {
        await navigateTabAndWaitReady(defaultHomeUrlForProvider(prov, desiredMode, msg.accountEmail || ""), prov, 19000);
      } else {
        const tab = await chrome.tabs.get(existingTabId);
        const st = await sendToTabWithAutoInject(
          existingTabId,
          {
            type: "probe_status",
            wsConnected,
            directIntercept: settings.directIntercept,
          },
          prov
        );
        if (st && st.ok && st.ready) {
          storeTabStatus(existingTabId, st, tab);
          tabStates.get(existingTabId).updatedAt = Date.now();
        } else {
          await navigateTabAndWaitReady(defaultHomeUrlForProvider(prov, desiredMode, msg.accountEmail || ""), prov, 19000);
        }
      }
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "switch_workspace_mode" || action === "new_aistudio_session" || action === "new_session") {
      const prov = await setActiveProvider(msg.provider || settings.activeProvider || "aistudio");
      const targetMode = prov === "gemini" ? "chat" : msg.targetMode === "chat" ? "chat" : "apps";
      let fgTabId = typeof msg.targetTabId === "number" ? msg.targetTabId : null;
      let fgPrefix = msg.prefix || "";
      if (
        !fgTabId &&
        action === "new_session" &&
        pendingForegroundSessionTab &&
        pendingForegroundSessionTab.provider === prov &&
        Date.now() - pendingForegroundSessionTab.at < 45000
      ) {
        fgTabId = pendingForegroundSessionTab.tabId;
        if (!fgPrefix && pendingForegroundSessionTab.accountPrefix) {
          fgPrefix = pendingForegroundSessionTab.accountPrefix;
        }
        pendingForegroundSessionTab = null;
      }
      const targetUrl = defaultHomeUrlForProvider(prov, targetMode, msg.accountEmail || "", fgPrefix);
      await navigateTabAndWaitReady(targetUrl, prov, 19000, fgTabId);
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "acquire_worker_tab") {
      const prov = msg.provider === "gemini" ? "gemini" : "aistudio";
      const desiredMode = prov === "gemini" ? "chat" : msg.targetMode === "chat" ? "chat" : "apps";
      const rawUrl = String(msg.url || "").trim();
      const targetUrl =
        rawUrl && detectProviderFromUrl(rawUrl) === prov
          ? rawUrl
          : defaultHomeUrlForProvider(prov, desiredMode, msg.accountEmail || "", msg.prefix || "");
      const preferredTabId = typeof msg.preferredTabId === "number" ? msg.preferredTabId : null;
      const excluded = new Set(
        (Array.isArray(msg.excludeTabIds) ? msg.excludeTabIds : []).filter((id) => typeof id === "number")
      );
      for (const activeTid of activeTurnsByTab.keys()) {
        if (typeof activeTid === "number" && activeTid !== preferredTabId) {
          excluded.add(activeTid);
        }
      }

      const provMatches = prov === "gemini" ? GEMINI_MATCHES : [STUDIO_MATCH];
      const tabs = await chrome.tabs.query({ url: provMatches }).catch(() => []);
      const targetKey = canonicalSessionKeyBg(targetUrl);

      let chosenTabId = null;
      // STRICT 1-TAB-PER-CONCRETE-SESSION INVARIANT:
      // Never open a second duplicate Chrome tab to an already-open concrete AI Studio / Gemini session URL!
      if (targetKey) {
        const exactMatches = tabs.filter((t) => t.id && canonicalSessionKeyBg(t.url || "") === targetKey);
        if (exactMatches.length > 0) {
          const prefExact =
            typeof preferredTabId === "number" ? exactMatches.find((t) => t.id === preferredTabId) : null;
          const nonExcludedExact = exactMatches.find((t) => !excluded.has(t.id));
          const winner = prefExact || nonExcludedExact || exactMatches[0];
          chosenTabId = winner.id;
          // Close any extra split-brain duplicate tabs pointing to the exact same concrete session
          for (const dup of exactMatches) {
            if (dup.id && dup.id !== chosenTabId && !activeTurnsByTab.has(dup.id)) {
              tabStates.delete(dup.id);
              await chrome.tabs.remove(dup.id).catch(() => {});
            }
          }
        }
      }

      if (!chosenTabId && typeof preferredTabId === "number" && !excluded.has(preferredTabId)) {
        try {
          const pref = await chrome.tabs.get(preferredTabId);
          if (pref && pref.id && detectProviderFromUrl(pref.url || "") === prov) {
            chosenTabId = pref.id;
          }
        } catch (_) {}
      }

      if (!chosenTabId) {
        const dedId = dedicatedTabIds[prov];
        const ded = dedId && !excluded.has(dedId) ? tabs.find((t) => t.id === dedId) : null;
        const idle = ded || tabs.find((t) => t.id && !excluded.has(t.id));
        if (idle?.id) chosenTabId = idle.id;
      }

      if (!chosenTabId) {
        let created = null;
        try {
          const existingWins = await chrome.windows.getAll({ windowTypes: ["normal"] });
          const targetWin = existingWins[0];
          created = await chrome.tabs.create({
            url: targetUrl,
            active: false,
            ...(targetWin?.id ? { windowId: targetWin.id } : {}),
          });
        } catch (_) {
          created = await chrome.tabs.create({ url: targetUrl, active: false });
        }
        if (created?.id) {
          chosenTabId = created.id;
          await ensureBridgeTabGroup(created.id, true).catch(() => {});
        }
      }

      const readyState = await navigateTabAndWaitReady(targetUrl, prov, 42000, chosenTabId);
      const finalTabId = readyState?.tabId || chosenTabId;
      if (finalTabId && tabStates.has(finalTabId)) {
        tabStates.get(finalTabId).lastUsedAt = Date.now();
      }
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        tabId: finalTabId,
        url: readyState?.url || targetUrl,
        model: readyState?.model || "",
        ready: Boolean(readyState?.ready),
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "release_worker_tab") {
      const targetTabId = typeof msg.tabId === "number" ? msg.tabId : null;
      const prov = msg.provider === "gemini" ? "gemini" : "aistudio";
      let closed = false;
      if (targetTabId && !activeTurnsByTab.has(targetTabId) && settings.pinnedTabId !== targetTabId) {
        const provMatches = prov === "gemini" ? GEMINI_MATCHES : [STUDIO_MATCH];
        const openTabs = await chrome.tabs.query({ url: provMatches }).catch(() => []);
        if (openTabs.length > 1 && dedicatedTabIds[prov] !== targetTabId) {
          tabStates.delete(targetTabId);
          await chrome.tabs.remove(targetTabId).catch(() => {});
          closed = true;
        }
      }
      sendToHub({ type: "control_result", requestId, ok: true, closed });
      return;
    }

    if (action === "reload_tab") {
      const targetId = Number(msg.tabId || msg.targetTabId || 0);
      if (!targetId) throw new Error("Missing tabId");
      await chrome.tabs.reload(targetId);
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        tabId: targetId,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "navigate_url") {
      const rawUrl = String(msg.url || "");
      const urlProv = detectProviderFromUrl(rawUrl);
      if (!urlProv) {
        throw new Error("Invalid provider URL (expected aistudio.google.com or gemini.google.com)");
      }
      await setActiveProvider(urlProv);
      const explicitTabId = typeof msg.targetTabId === "number" ? msg.targetTabId : null;
      const navState = await navigateTabAndWaitReady(rawUrl, urlProv, 38000, explicitTabId);
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        tabId: navState?.tabId || explicitTabId || null,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "set_direct_intercept") {
      settings.directIntercept = Boolean(msg.enabled);
      await chrome.storage.local.set({ directIntercept: settings.directIntercept });
      const tabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
      for (const t of tabs) {
        if (t.id) {
          await sendToTabWithAutoInject(t.id, {
            type: "set_direct_intercept",
            enabled: settings.directIntercept,
            directIntercept: settings.directIntercept,
            wsConnected,
          });
        }
      }
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (
      action === "select_model" ||
      action === "select_submode" ||
      action === "set_native_tool" ||
      action === "disable_temporary_chat" ||
      action === "probe"
    ) {
      const prov = msg.provider ? await setActiveProvider(msg.provider) : settings.activeProvider || "aistudio";
      let desiredMode = "";
      if (prov === "aistudio") {
        if (msg.targetMode === "chat" || msg.targetMode === "apps") {
          desiredMode = msg.targetMode;
        } else if (action === "set_native_tool" || action === "disable_temporary_chat") {
          desiredMode = "chat";
        } else if (action === "select_submode") {
          const sm = String(msg.subMode || "").trim();
          if (/^(?:default|plan|max)(?:\s+mode)?$/i.test(sm)) {
            desiredMode = "apps";
          } else if (/^(?:extra\s*high|x-?high|high|medium|low|minimal)$/i.test(sm)) {
            desiredMode = "chat";
          }
        }
      }

      let tabId = null;
      if (typeof msg.targetTabId === "number") {
        try {
          const explicitTab = await chrome.tabs.get(msg.targetTabId);
          if (explicitTab && explicitTab.id) tabId = explicitTab.id;
        } catch (_) {}
      }
      if (!tabId && msg.url) {
        const key = canonicalSessionKeyBg(String(msg.url));
        if (key) {
          const openTabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES }).catch(() => []);
          const matched = openTabs.find((t) => t.id && canonicalSessionKeyBg(t.url || "") === key);
          if (matched?.id) tabId = matched.id;
        }
        // If this control targets a specific conversation URL that is NOT currently open in any tab,
        // do NOT hijack another active conversation's tab — Hub has persisted conv.model and will apply it on run!
        if (!tabId && action === "select_model") {
          sendToHub({
            type: "control_result",
            requestId,
            ok: true,
            deferred: true,
            state: buildStatusPayload("bridge_status"),
          });
          return;
        }
      }
      if (!tabId) {
        tabId = await ensureTargetTabId(prov, null);
      }
      if (!tabId && action !== "probe") {
        const st = await navigateTabAndWaitReady(
          defaultHomeUrlForProvider(prov, desiredMode || "chat", msg.accountEmail || ""),
          prov,
          19000
        );
        tabId = st?.tabId || null;
      }
      if (!tabId) {
        throw new Error(`No open ${prov === "gemini" ? "Gemini Web" : "AI Studio"} tab found`);
      }
      let tab = await chrome.tabs.get(tabId);
      if (prov === "aistudio" && desiredMode && action !== "probe") {
        const rawUrl = String(tab?.url || "");
        const urlMode = /\/apps(?:\/|\?|$)/i.test(rawUrl)
          ? "apps"
          : /\/prompts(?:\/|\?|$)/i.test(rawUrl)
          ? "chat"
          : "";
        const currentTabMode = urlMode || tabStates.get(tabId)?.mode || "";
        if (currentTabMode !== desiredMode) {
          const navSt = await navigateTabAndWaitReady(
            defaultHomeUrlForProvider("aistudio", desiredMode, msg.accountEmail || ""),
            "aistudio",
            19000
          );
          tabId = navSt?.tabId || (await ensureTargetTabId(prov, null));
          if (!tabId) {
            throw new Error(`Failed switching AI Studio tab to ${desiredMode === "chat" ? "Playground" : "Build"} mode`);
          }
          tab = await chrome.tabs.get(tabId);
        }
      }
      let tempControlTicker = null;
      if (action !== "probe" && !activeTurnTickTimer) {
        tempControlTicker = setInterval(() => {
          chrome.tabs.sendMessage(tabId, { type: "bridge_tick" }).catch(() => {});
        }, 75);
      }
      let res;
      try {
        res = await sendToTabWithAutoInject(
          tabId,
          {
            type: action === "probe" ? "probe_status" : action,
            model: msg.model,
            subMode: msg.subMode,
            toolKey: msg.toolKey,
            enabled: msg.enabled,
            wsConnected,
            directIntercept: settings.directIntercept,
          },
          prov
        );
      } finally {
        if (tempControlTicker) clearInterval(tempControlTicker);
      }
      if (!res || !res.ok) {
        throw new Error((res && res.error) || `Failed executing ${action}`);
      }
      storeTabStatus(tabId, res, tab);
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    throw new Error(`Unknown control action: ${action}`);
  } catch (err) {
    sendToHub({
      type: "control_result",
      requestId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      state: buildStatusPayload("bridge_status"),
    });
  }
}

async function handleHubMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "pong") return;

  if (msg.type === "native_submit_ack") {
    const pending = pendingNativeSubmits.get(msg.requestId);
    if (pending) {
      clearTimeout(pending.timer);
      pendingNativeSubmits.delete(msg.requestId);
      pending.resolve({
        ok: Boolean(msg.ok),
        error: msg.error || "",
        conversationId: msg.conversationId || "",
        itemId: msg.itemId || "",
        steered: Boolean(msg.steered),
        queued: Boolean(msg.queued),
        interrupted: Boolean(msg.interrupted),
      });
    }
    return;
  }

  if (msg.type === "manage_pending_queue_ack") {
    const pending = pendingQueueActions.get(msg.requestId);
    if (pending) {
      clearTimeout(pending.timer);
      pendingQueueActions.delete(msg.requestId);
      pending.resolve({
        ok: Boolean(msg.ok),
        result: msg.result || null,
      });
    }
    return;
  }

  if (msg.type === "mcp_admin_ack") {
    if (msg.ok && Array.isArray(msg.mcpServers)) {
      cachedMcpSnapshot = {
        mcp: msg.mcp || [],
        mcpServers: msg.mcpServers,
        hubSettings: msg.hubSettings || null,
        updatedAt: Date.now(),
      };
    }
    const pending = pendingMcpAdmins.get(msg.requestId);
    if (pending) {
      clearTimeout(pending.timer);
      pendingMcpAdmins.delete(msg.requestId);
      pending.resolve(msg);
    }
    return;
  }

  if (msg.type === "mcp_state_push") {
    if (Array.isArray(msg.mcpServers)) {
      cachedMcpSnapshot = {
        mcp: msg.mcp || [],
        mcpServers: msg.mcpServers,
        hubSettings: msg.hubSettings || null,
        updatedAt: Date.now(),
      };
      chrome.tabs
        .query({ url: ALL_PROVIDER_MATCHES })
        .then((tabs) => {
          for (const t of tabs) {
            if (t.id) {
              chrome.tabs
                .sendMessage(t.id, {
                  type: "mcp_state_push",
                  mcpServers: cachedMcpSnapshot.mcpServers,
                  hubSettings: cachedMcpSnapshot.hubSettings,
                })
                .catch(() => {});
            }
          }
        })
        .catch(() => {});
    }
    return;
  }

  if (msg.type === "run_finished_notify") {
    showRunFinishedNotification(msg);
    return;
  }

  if (msg.type === "hub_active_tick") {
    if (Array.isArray(msg.activeRuns)) {
      hubActiveRuns = msg.activeRuns.filter((r) => r && typeof r === "object");
    }
    for (const r of hubActiveRuns) {
      if (typeof r.targetTabId === "number") {
        if (!activeTurnsByTab.has(r.targetTabId)) {
          startActiveTurnTicker(r.targetTabId, r.requestId || null, r.provider || "aistudio");
        }
        Promise.resolve(chrome.tabs.sendMessage(r.targetTabId, { type: "bridge_tick" })).catch(() => {});
      }
    }
    return;
  }

  if (msg.type === "hub_run_state") {
    hubActiveRuns = Array.isArray(msg.activeRuns)
      ? msg.activeRuns.filter((r) => r && typeof r === "object")
      : msg.activeRun && typeof msg.activeRun === "object"
      ? [msg.activeRun]
      : [];
    for (const r of hubActiveRuns) {
      if (typeof r.targetTabId === "number" && !activeTurnsByTab.has(r.targetTabId)) {
        startActiveTurnTicker(r.targetTabId, r.requestId || null, r.provider || "aistudio");
      }
    }
    if (msg.queue && typeof msg.queue === "object") {
      hubQueueSnapshot = {
        steers: Array.isArray(msg.queue.steers) ? msg.queue.steers : [],
        queued: Array.isArray(msg.queue.queued) ? msg.queue.queued : [],
      };
    }
    notifyTabsHubRunState();
    return;
  }

  if (msg.type === "sync_account_prefs") {
    if (msg.defaultAccountEmail !== undefined) {
      settings.defaultAccountEmail = String(msg.defaultAccountEmail || "").trim().toLowerCase();
    }
    if (msg.defaultAccountByProvider && typeof msg.defaultAccountByProvider === "object") {
      settings.defaultAccountByProvider = msg.defaultAccountByProvider;
    }
    await chrome.storage.local
      .set({
        defaultAccountEmail: settings.defaultAccountEmail,
        defaultAccountByProvider: settings.defaultAccountByProvider,
      })
      .catch(() => {});
    return;
  }

  if (msg.type === "probe") {
    await discoverExistingTabs();
    return;
  }

  if (msg.type === "reconcile_request") {
    await handleReconcileRequest(msg);
    return;
  }

  if (msg.type === "control_command") {
    await handleControlCommand(msg);
    return;
  }

  if (msg.type === "submit_prompt") {
    const prov = msg.provider ? await setActiveProvider(msg.provider) : settings.activeProvider || "aistudio";
    let tabId = null;
    if (typeof msg.targetTabId === "number") {
      try {
        const explicitTab = await chrome.tabs.get(msg.targetTabId);
        if (explicitTab && explicitTab.id) tabId = explicitTab.id;
      } catch (_) {}
    }
    if (tabId && msg.expectedUrl) {
      const expKey = canonicalSessionKeyBg(String(msg.expectedUrl));
      if (expKey) {
        try {
          const curT = await chrome.tabs.get(tabId);
          const curKey = curT?.url ? canonicalSessionKeyBg(curT.url) : "";
          if (curKey && curKey !== expKey) {
            const provMatches = prov === "gemini" ? GEMINI_MATCHES : [STUDIO_MATCH];
            const allT = await chrome.tabs.query({ url: provMatches }).catch(() => []);
            const exact = allT.find((t) => t.id && canonicalSessionKeyBg(t.url || "") === expKey);
            tabId = exact?.id || null;
          }
        } catch (_) { tabId = null; }
      }
    }
    if (!tabId && msg.expectedUrl) {
      const expKey = canonicalSessionKeyBg(String(msg.expectedUrl));
      if (expKey) {
        const provMatches = prov === "gemini" ? GEMINI_MATCHES : [STUDIO_MATCH];
        const allT = await chrome.tabs.query({ url: provMatches }).catch(() => []);
        const exact = allT.find((t) => t.id && canonicalSessionKeyBg(t.url || "") === expKey);
        if (exact?.id) tabId = exact.id;
      }
    }
    if (!tabId) {
      tabId = await ensureTargetTabId(prov, msg.expectedUrl || null);
    }
    if (!tabId) {
      try {
        const createdState = await navigateTabAndWaitReady(defaultHomeUrlForProvider(prov, "chat"), prov, 19000);
        tabId = createdState?.tabId || null;
      } catch (err) {
        enqueueOrSendTurnEvent({
          type: "turn_error",
          provider: prov,
          requestId: msg.requestId,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
    }
    if (!tabId) {
      enqueueOrSendTurnEvent({
        type: "turn_error",
        provider: prov,
        requestId: msg.requestId,
        error: `No ${prov === "gemini" ? "Gemini Web" : "Google AI Studio"} tab found in Chrome.`,
      });
      return;
    }
    // Start IPC tick pulse BEFORE dispatching submit_prompt so background/collapsed tabs never freeze
    // on Chrome's 5-minute Intensive Wake Up Throttling during waitUntilIdleBeforeSend / attemptSubmitOnce!
    const turnPayload = {
      tabId,
      requestId: msg.requestId,
      text: msg.text,
      attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
      provider: prov,
      expectedHasHistory: Boolean(msg.expectedHasHistory),
      lastAssistantHead: String(msg.lastAssistantHead || ""),
    };
    startActiveTurnTicker(tabId, msg.requestId, prov, turnPayload);
    let ack = await sendToTabWithAutoInject(
      tabId,
      {
        type: "submit_prompt",
        requestId: msg.requestId,
        text: msg.text,
        attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
        adoptInPlace: Boolean(msg.adoptInPlace),
        expectedHasHistory: Boolean(msg.expectedHasHistory),
        lastAssistantHead: String(msg.lastAssistantHead || ""),
      },
      prov
    );
    // Self-heal wedged renderer tab automatically on submit_prompt IPC timeout!
    if (ack && ack.timedOut) {
      try {
        const wedgedTab = await chrome.tabs.get(tabId);
        if (wedgedTab && wedgedTab.url) {
          const recoveredState = await navigateTabAndWaitReady(wedgedTab.url, prov, 24000, tabId);
          if (recoveredState && recoveredState.tabId) {
            if (recoveredState.tabId !== tabId) {
              stopActiveTurnTicker(tabId, msg.requestId);
            }
            tabId = recoveredState.tabId;
            turnPayload.tabId = tabId;
            startActiveTurnTicker(tabId, msg.requestId, prov, turnPayload);
            ack = await sendToTabWithAutoInject(
              tabId,
              {
                type: "submit_prompt",
                requestId: msg.requestId,
                text: msg.text,
                attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
                expectedHasHistory: Boolean(msg.expectedHasHistory),
                lastAssistantHead: String(msg.lastAssistantHead || ""),
              },
              prov
            );
          }
        }
      } catch (_) {}
    }
    if (!ack || !ack.ok) {
      stopActiveTurnTicker(tabId, msg.requestId);
      enqueueOrSendTurnEvent({
        type: "turn_error",
        provider: prov,
        requestId: msg.requestId,
        error: (ack && ack.error) || `Failed to inject prompt into ${prov === "gemini" ? "Gemini Web" : "AI Studio"}`,
      });
    }
    return;
  }

  if (msg.type === "cancel_turn") {
    const prov = msg.provider || settings.activeProvider || "aistudio";
    const matchedByReq = findActiveTurnByRequestId(msg.requestId);
    let tabId =
      typeof msg.targetTabId === "number"
        ? msg.targetTabId
        : matchedByReq?.tabId || null;
    stopActiveTurnTicker(tabId, msg.requestId);
    if (!tabId) {
      tabId = await ensureTargetTabId(prov, null);
    }
    if (tabId) {
      await sendToTabWithAutoInject(
        tabId,
        {
          type: "cancel_turn",
          requestId: msg.requestId,
        },
        prov
      );
    }
  }
}

function startActiveTurnTicker(tabId, requestId = null, provider = null, payload = null) {
  if (typeof tabId !== "number") return;
  const prev = activeTurnsByTab.get(tabId) || {};
  activeTurnsByTab.set(tabId, {
    tabId,
    requestId: requestId || prev.requestId || null,
    provider: provider || prev.provider || "aistudio",
    payload: payload || prev.payload || null,
  });
  if (activeTurnTickTimer) return;
  let swKeepaliveSeq = 0;
  let tickInFlight = false;
  activeTurnTickTimer = setInterval(() => {
    if (activeTurnsByTab.size === 0) {
      stopActiveTurnTicker();
      return;
    }
    swKeepaliveSeq += 1;
    if (swKeepaliveSeq % 40 === 0) {
      try {
        chrome.runtime.getPlatformInfo(() => {});
      } catch (_) {}
    }
    if (tickInFlight) return;
    tickInFlight = true;
    const tabIds = Array.from(activeTurnsByTab.keys());
    Promise.all(
      tabIds.map((tid) => Promise.resolve(chrome.tabs.sendMessage(tid, { type: "bridge_tick" })).catch(() => {}))
    ).finally(() => {
      tickInFlight = false;
    });
  }, 200);
}

function stopActiveTurnTicker(targetTabId = null, targetRequestId = null) {
  if (typeof targetTabId === "number") {
    const cur = activeTurnsByTab.get(targetTabId);
    if (!cur || !targetRequestId || !cur.requestId || cur.requestId === targetRequestId) {
      activeTurnsByTab.delete(targetTabId);
    }
  } else if (targetRequestId) {
    for (const [tid, entry] of activeTurnsByTab.entries()) {
      if (entry && entry.requestId === targetRequestId) {
        activeTurnsByTab.delete(tid);
      }
    }
  } else {
    activeTurnsByTab.clear();
  }
  if (activeTurnsByTab.size === 0 && activeTurnTickTimer) {
    clearInterval(activeTurnTickTimer);
    activeTurnTickTimer = null;
  }
}

function clearTimers() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function notifyTabsConnectionState() {
  chrome.tabs
    .query({ url: ALL_PROVIDER_MATCHES })
    .then((tabs) => {
      for (const t of tabs) {
        if (t.id) {
          chrome.tabs
            .sendMessage(t.id, {
              type: "hub_connection_changed",
              wsConnected,
              directIntercept: settings.directIntercept,
              hubActiveRun: hubRunForTab(hubActiveRuns, t.id, t.url || ""),
              hubPendingItems: hubPendingItemsForTab(hubQueueSnapshot, t.id, t.url || ""),
            })
            .catch(() => {});
        }
      }
    })
    .catch(() => {});
}

function scheduleReconnect() {
  if (!settings.enabled || reconnectTimer) return;
  const delay = Math.min(8000, Math.round(400 * Math.pow(1.7, reconnectAttempt++)));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectHub();
  }, delay);
}

async function connectHub() {
  await loadSettings();

  if (!settings.enabled) {
    clearTimers();
    if (ws) {
      try {
        ws.close();
      } catch (_) {}
      ws = null;
    }
    wsConnected = false;
    hubActiveRuns = [];
    hubQueueSnapshot = { steers: [], queued: [] };
    updateBadge();
    notifyTabsConnectionState();
    return;
  }

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  clearTimers();
  let targetUrl;
  try {
    targetUrl = buildWsUrl();
  } catch (_) {
    wsConnected = false;
    updateBadge();
    return;
  }

  try {
    const sock = new WebSocket(targetUrl);
    ws = sock;

    sock.onopen = async () => {
      if (ws !== sock) return;
      wsConnected = true;
      reconnectAttempt = 0;
      updateBadge();
      notifyTabsConnectionState();

      await discoverExistingTabs();
      sendToHub(buildStatusPayload("hello"));
      flushTurnOutbox();

      // Auto-discover all signed-in Chrome Google accounts once in background
      if (!autoAccountDiscoveryTriggered && knownAccounts.size < 2) {
        autoAccountDiscoveryTriggered = true;
        setTimeout(() => {
          discoverChromeAccounts().catch(() => {});
        }, 1200);
      }

      pingTimer = setInterval(() => {
        sendToHub({ type: "ping", ts: Date.now() });
      }, 20000);
    };

    sock.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data));
        handleHubMessage(data);
      } catch (_) {}
    };

    sock.onclose = () => {
      if (ws === sock) ws = null;
      wsConnected = false;
      for (const [reqId, p] of pendingMcpAdmins.entries()) {
        clearTimeout(p.timer);
        pendingMcpAdmins.delete(reqId);
        try {
          p.resolve({ ok: false, error: "Hub WebSocket 连接在请求期间断开。" });
        } catch (_) {}
      }
      clearTimers();
      updateBadge();
      notifyTabsConnectionState();
      scheduleReconnect();
    };

    sock.onerror = () => {
      try {
        sock.close();
      } catch (_) {}
    };
  } catch (_) {
    ws = null;
    wsConnected = false;
    updateBadge();
    scheduleReconnect();
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "content_status" && sender.tab && sender.tab.id) {
    storeTabStatus(sender.tab.id, msg, sender.tab);
    reportActiveBridgeStatus();
    sendResponse({
      ok: true,
      wsConnected,
      directIntercept: settings.directIntercept,
      hubActiveRun: hubRunForTab(hubActiveRuns, sender.tab.id, msg.url || sender.tab.url || ""),
      hubPendingItems: hubPendingItemsForTab(hubQueueSnapshot, sender.tab.id, msg.url || sender.tab.url || ""),
    });
    return false;
  }

  if (msg.type === "content_toggle_intercept") {
    (async () => {
      settings.directIntercept = Boolean(msg.enabled);
      await chrome.storage.local.set({ directIntercept: settings.directIntercept });
      notifyTabsConnectionState();
      reportActiveBridgeStatus();
      sendResponse({ ok: true, directIntercept: settings.directIntercept, wsConnected });
    })();
    return true;
  }

  if (msg.type === "content_toggle_wide_build") {
    (async () => {
      settings.wideBuildChat = Boolean(msg.enabled);
      await chrome.storage.local.set({ wideBuildChat: settings.wideBuildChat });
      const tabs = await chrome.tabs.query({ url: [STUDIO_MATCH] }).catch(() => []);
      for (const t of tabs) {
        if (t.id) {
          chrome.tabs.sendMessage(t.id, { type: "set_wide_build", enabled: settings.wideBuildChat }).catch(() => {});
        }
      }
      sendResponse({ ok: true, wideBuildChat: settings.wideBuildChat });
    })();
    return true;
  }

  if (msg.type === "content_toggle_bridge_ui") {
    (async () => {
      settings.bridgeChatUi = Boolean(msg.enabled);
      await chrome.storage.local.set({ bridgeChatUi: settings.bridgeChatUi });
      const tabs = await chrome.tabs.query({ url: [STUDIO_MATCH] }).catch(() => []);
      for (const t of tabs) {
        if (t.id) {
          chrome.tabs.sendMessage(t.id, { type: "set_bridge_ui", enabled: settings.bridgeChatUi }).catch(() => {});
        }
      }
      sendResponse({ ok: true, bridgeChatUi: settings.bridgeChatUi });
    })();
    return true;
  }

  if (msg.type === "popup_compact_active_tab") {
    (async () => {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const prov = activeTab ? detectProviderFromUrl(activeTab.url) : null;
      if (!activeTab?.id || prov !== "aistudio") {
        sendResponse({ ok: false, error: "Focus an active Google AI Studio conversation tab first." });
        return;
      }
      const res = await sendToTabWithAutoInject(
        activeTab.id,
        { type: "trigger_compact_from_popup", focusHint: msg.focusHint || "" },
        "aistudio"
      );
      sendResponse(res || { ok: false, error: "Could not reach AI Studio tab." });
    })().catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (msg.type === "popup_run_active_tab_mcp") {
    (async () => {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const prov = activeTab ? detectProviderFromUrl(activeTab.url) : null;
      if (!activeTab?.id || !prov) {
        sendResponse({ ok: false, error: "Focus a Gemini Web or Google AI Studio tab first." });
        return;
      }
      const res = await sendToTabWithAutoInject(activeTab.id, { type: "trigger_mcp_from_popup" }, prov);
      sendResponse(res || { ok: false, error: "Could not reach active tab composer." });
    })().catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (msg.type === "native_user_submit") {
    const prov = msg.provider || detectProviderFromUrl(msg.url || sender.tab?.url) || "aistudio";
    const tabId = sender.tab?.id || null;
    if (!wsConnected) {
      connectHub();
      sendResponse({ ok: false, error: "MCP Bridge Hub is disconnected — press Enter for native send." });
      return false;
    }
    // If this same tab previously had an active run before an F5 page reload, abort the stale run on Hub first
    // (Skip aborting when user is intentionally steering/queueing a mid-run message!)
    const staleTabTurn = tabId ? activeTurnsByTab.get(tabId) : null;
    if (!msg.midRunSteer && staleTabTurn && staleTabTurn.requestId) {
      const staleReqId = staleTabTurn.requestId;
      const staleProv = staleTabTurn.provider || prov;
      stopActiveTurnTicker(tabId, staleReqId);
      sendToHub({
        type: "turn_error",
        provider: staleProv,
        requestId: staleReqId,
        error: "Previous turn on this tab was superseded by a page reload.",
      });
    }
    if (tabId) {
      pendingForegroundSessionTab = {
        tabId,
        provider: prov,
        accountPrefix: extractPrefixFromUrl(msg.url || sender.tab?.url || "") || "",
        at: Date.now(),
      };
    }
    const requestId = "nsub-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    const timer = setTimeout(() => {
      const p = pendingNativeSubmits.get(requestId);
      if (p) {
        pendingNativeSubmits.delete(requestId);
        p.resolve({ ok: false, error: "Timed out waiting for MCP Bridge Hub response." });
      }
    }, 5000);
    pendingNativeSubmits.set(requestId, {
      timer,
      resolve: (ack) => sendResponse(ack),
    });

    const sent = sendToHub({
      type: "native_user_submit",
      requestId,
      tabId,
      provider: prov,
      text: msg.text,
      queueMode: msg.queueMode || "steer",
      title: msg.title || sender.tab?.title || "",
      url: msg.url || sender.tab?.url || "",
      mode: prov === "gemini" ? "chat" : msg.mode || "apps",
      model: msg.model || "",
    });
    if (!sent) {
      clearTimeout(timer);
      pendingNativeSubmits.delete(requestId);
      sendResponse({ ok: false, error: "Failed to dispatch prompt to MCP Bridge Hub." });
      return false;
    }
    return true;
  }

  if (msg.type === "manage_pending_queue") {
    if (!wsConnected) {
      sendResponse({ ok: false, error: "MCP Bridge Hub is disconnected." });
      return false;
    }
    const requestId = "qact-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    const timer = setTimeout(() => {
      const p = pendingQueueActions.get(requestId);
      if (p) {
        pendingQueueActions.delete(requestId);
        p.resolve({ ok: false, error: "Timed out waiting for Hub queue update." });
      }
    }, 4000);
    pendingQueueActions.set(requestId, {
      timer,
      resolve: (ack) => sendResponse(ack),
    });
    const sent = sendToHub({
      type: "manage_pending_queue",
      requestId,
      action: msg.action,
      itemId: msg.itemId,
    });
    if (!sent) {
      clearTimeout(timer);
      pendingQueueActions.delete(requestId);
      sendResponse({ ok: false, error: "Failed to reach MCP Bridge Hub." });
      return false;
    }
    return true;
  }

  if (msg.type === "mcp_admin_request") {
    const action = String(msg.action || "get_state");
    const payload = msg.payload && typeof msg.payload === "object" ? { ...msg.payload } : {};
    if (!wsConnected) {
      connectHub();
      if (action === "get_state" && cachedMcpSnapshot) {
        sendResponse({
          ok: true,
          cached: true,
          wsConnected: false,
          ...cachedMcpSnapshot,
        });
        return false;
      }
      sendResponse({
        ok: false,
        wsConnected: false,
        error: "Hub WebSocket 未连接，请确认 Hub 在线或点击保存重连。",
      });
      return false;
    }
    if (action === "start_oauth" && !payload.callbackUrl) {
      const origin = deriveHubOriginFromWsUrl(settings.hubWsUrl);
      if (origin) payload.callbackUrl = `${origin}/api/mcp/oauth/callback`;
    }
    const requestId = "madm-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    const timeoutMs =
      action === "reload_all" || action === "reload_server" || action === "create_server" || action === "update_server"
        ? 28000
        : 12000;
    const timer = setTimeout(() => {
      const p = pendingMcpAdmins.get(requestId);
      if (p) {
        pendingMcpAdmins.delete(requestId);
        p.resolve({ ok: false, error: "等待 Hub MCP 响应超时。" });
      }
    }, timeoutMs);
    pendingMcpAdmins.set(requestId, {
      timer,
      resolve: (ack) => {
        if (action === "start_oauth" && ack && ack.ok && ack.authorizationUrl && msg.openTab !== false) {
          chrome.tabs.create({ url: ack.authorizationUrl }).catch(() => {});
        }
        sendResponse(ack);
      },
    });
    const sent = sendToHub({
      type: "mcp_admin",
      requestId,
      action,
      payload,
    });
    if (!sent) {
      clearTimeout(timer);
      pendingMcpAdmins.delete(requestId);
      sendResponse({ ok: false, error: "无法向 Hub 发送 MCP 管理指令。" });
      return false;
    }
    return true;
  }

  if ((msg.type === "turn_stream" || msg.type === "turn_complete" || msg.type === "turn_error") && sender.tab) {
    if (msg.type === "turn_complete" || msg.type === "turn_error") {
      stopActiveTurnTicker(sender.tab.id, msg.requestId);
    } else if (msg.type === "turn_stream" && sender.tab.id && !hasActiveTurnOnTab(sender.tab.id)) {
      startActiveTurnTicker(sender.tab.id, msg.requestId || null);
    }
    if (sender.tab.id && tabStates.has(sender.tab.id)) {
      const st = tabStates.get(sender.tab.id);
      st.busy = msg.type === "turn_stream";
      if (msg.url) st.url = msg.url;
      if (msg.model) st.model = msg.model;
      if (msg.subMode) st.subMode = msg.subMode;
      if (msg.accountEmail) st.accountEmail = msg.accountEmail;
      if (msg.accountName) st.accountName = msg.accountName;
      if (msg.accountAvatar) st.accountAvatar = msg.accountAvatar;
      if (msg.accountTier) st.accountTier = msg.accountTier;
      if (msg.nativeTools) st.nativeTools = msg.nativeTools;
      if (msg.temporaryChat !== undefined) st.temporaryChat = Boolean(msg.temporaryChat);
      if (msg.legacyMcpDetected !== undefined) st.legacyMcpDetected = Boolean(msg.legacyMcpDetected);
      if (typeof msg.tokenCount === "number") st.tokenCount = msg.tokenCount;
      if (msg.tokenText !== undefined) st.tokenText = String(msg.tokenText);
      if (typeof msg.turnCount === "number") st.turnCount = msg.turnCount;
      st.updatedAt = Date.now();
    }
    enqueueOrSendTurnEvent(msg);
    reportActiveBridgeStatus();
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "popup_reload_extension") {
    sendResponse({ ok: true });
    setTimeout(() => chrome.runtime.reload(), 100);
    return false;
  }

  if (msg.type === "popup_get_state") {
    (async () => {
      await loadSettings();
      await discoverExistingTabs();
      sendResponse({
        ok: true,
        wsConnected,
        settings,
        accounts: serializeKnownAccounts(),
        targetTab: pickUiTargetTab(),
        tabs: Array.from(tabStates.values()),
      });
    })();
    return true;
  }

  if (msg.type === "content_toggle_notify") {
    (async () => {
      settings.notifyOnComplete = Boolean(msg.enabled);
      await chrome.storage.local.set({ notifyOnComplete: settings.notifyOnComplete });
      sendResponse({ ok: true, notifyOnComplete: settings.notifyOnComplete });
    })();
    return true;
  }

  if (msg.type === "content_set_tab_group_mode") {
    (async () => {
      settings.tabGroupMode = normalizeTabGroupMode(msg.mode);
      await chrome.storage.local.set({ tabGroupMode: settings.tabGroupMode });
      sendResponse({ ok: true, tabGroupMode: settings.tabGroupMode });
    })();
    return true;
  }

  if (msg.type === "popup_save_settings") {
    (async () => {
      const next = {
        hubWsUrl: normalizeHubWsUrl(msg.hubWsUrl || DEFAULT_WS_BASE),
        bridgeToken: typeof msg.bridgeToken === "string" ? msg.bridgeToken.trim() : DEFAULT_BRIDGE_TOKEN,
        enabled: msg.enabled !== false,
        directIntercept: msg.directIntercept !== undefined ? Boolean(msg.directIntercept) : settings.directIntercept,
        wideBuildChat: msg.wideBuildChat !== undefined ? Boolean(msg.wideBuildChat) : settings.wideBuildChat,
        bridgeChatUi: msg.bridgeChatUi !== undefined ? Boolean(msg.bridgeChatUi) : settings.bridgeChatUi,
        notifyOnComplete: msg.notifyOnComplete !== undefined ? Boolean(msg.notifyOnComplete) : settings.notifyOnComplete,
        tabGroupMode:
          msg.tabGroupMode !== undefined ? normalizeTabGroupMode(msg.tabGroupMode) : settings.tabGroupMode,
        pinnedTabId: typeof msg.pinnedTabId === "number" ? msg.pinnedTabId : null,
        activeProvider: msg.activeProvider === "gemini" ? "gemini" : settings.activeProvider || "aistudio",
        defaultAccountEmail:
          msg.defaultAccountEmail !== undefined ? String(msg.defaultAccountEmail || "") : settings.defaultAccountEmail,
        defaultAccountByProvider: settings.defaultAccountByProvider || {},
      };
      await chrome.storage.local.set(next);
      settings = next;
      if (ws) {
        try {
          ws.close();
        } catch (_) {}
        ws = null;
      }
      wsConnected = false;
      notifyTabsConnectionState();
      await connectHub();
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});

async function handleForegroundTabFocus(tabId) {
  if (!tabId) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || !tab.id) return;
    const prov = detectProviderFromUrl(tab.url);
    if (!prov) return;

    for (const [otherId, otherSt] of tabStates.entries()) {
      if (otherId !== tab.id && otherSt.windowId === tab.windowId && otherSt.active) {
        otherSt.active = false;
      }
    }
    lastActiveProviderTabId = tab.id;
    lastActiveTabByProvider[prov] = tab.id;

    const existing = tabStates.get(tab.id);
    if (existing) {
      existing.active = true;
      existing.windowId = tab.windowId;
      existing.lastFocusedAt = Date.now();
      existing.url = tab.url || existing.url;
      existing.title = tab.title || existing.title;
      reportActiveBridgeStatus();
    }

    const status = await sendToTabWithAutoInject(
      tab.id,
      {
        type: "probe_status",
        wsConnected,
        directIntercept: settings.directIntercept,
      },
      prov
    );
    if (status && status.ok) {
      storeTabStatus(tab.id, status, { ...tab, active: true });
      reportActiveBridgeStatus();
    }
  } catch (_) {}
}

chrome.tabs.onActivated.addListener((activeInfo) => {
  if (activeInfo?.tabId) {
    handleForegroundTabFocus(activeInfo.tabId);
  }
});

chrome.windows?.onFocusChanged?.addListener((windowId) => {
  if (!windowId || windowId === chrome.windows.WINDOW_ID_NONE) return;
  chrome.tabs
    .query({ active: true, windowId })
    .then(([tab]) => {
      if (tab?.id) handleForegroundTabFocus(tab.id);
    })
    .catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!tabId || !tab) return;
  if (changeInfo.status !== "complete" && !changeInfo.url) return;
  const prov = detectProviderFromUrl(changeInfo.url || tab.url);
  if (!prov) return;
  if (tab.active) {
    handleForegroundTabFocus(tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  const orphanTurn = activeTurnsByTab.get(tabId);
  if (orphanTurn && orphanTurn.requestId) {
    const orphanReqId = orphanTurn.requestId;
    const orphanProv = orphanTurn.provider || "aistudio";
    stopActiveTurnTicker(tabId, orphanReqId);
    enqueueOrSendTurnEvent({
      type: "turn_error",
      provider: orphanProv,
      requestId: orphanReqId,
      error: "Target tab was closed before generation completed.",
    });
  }
  if (lastActiveProviderTabId === tabId) lastActiveProviderTabId = null;
  if (lastActiveTabByProvider.aistudio === tabId) lastActiveTabByProvider.aistudio = null;
  if (lastActiveTabByProvider.gemini === tabId) lastActiveTabByProvider.gemini = null;
  let changedDedicated = false;
  if (dedicatedTabIds.aistudio === tabId) {
    dedicatedTabIds.aistudio = null;
    changedDedicated = true;
  }
  if (dedicatedTabIds.gemini === tabId) {
    dedicatedTabIds.gemini = null;
    changedDedicated = true;
  }
  if (changedDedicated) persistDedicatedTabIds();
  if (tabStates.delete(tabId)) {
    if (settings.pinnedTabId === tabId) {
      settings.pinnedTabId = null;
      chrome.storage.local.set({ pinnedTabId: null });
    }
    reportActiveBridgeStatus();
  }
});

async function pruneExtraIdleWorkerTabs(idleMaxMs = 300000) {
  const now = Date.now();
  for (const prov of ["aistudio", "gemini"]) {
    const provMatches = prov === "gemini" ? GEMINI_MATCHES : [STUDIO_MATCH];
    const tabs = await chrome.tabs.query({ url: provMatches }).catch(() => []);
    if (tabs.length <= 1) continue;

    // Pick 1 primary warm tab to preserve (dedicatedTabIds[prov], active tab, or most recently used)
    let keepTabId = dedicatedTabIds[prov] && tabs.some((t) => t.id === dedicatedTabIds[prov]) ? dedicatedTabIds[prov] : null;
    if (!keepTabId) {
      const sorted = [...tabs]
        .filter((t) => typeof t.id === "number")
        .sort((a, b) => {
          const sa = tabStates.get(a.id);
          const sb = tabStates.get(b.id);
          return ((sb?.lastUsedAt || sb?.updatedAt || 0) - (sa?.lastUsedAt || sa?.updatedAt || 0));
        });
      keepTabId = sorted[0]?.id || null;
    }

    for (const tab of tabs) {
      const tid = tab.id;
      if (!tid || tid === keepTabId || tab.pinned || tid === settings.pinnedTabId) continue;
      if (activeTurnsByTab.has(tid)) continue;
      if (hubRunForTab(hubActiveRuns, tid, tab.url || "")) continue;
      const st = tabStates.get(tid);
      // After an MV3 Service Worker sleep/wake cycle, in-memory tabStates & activeTurnsByTab are empty (lastTouch === 0).
      // NEVER prune an unprobed tab with lastTouch === 0 — probe and seed its timestamp first!
      const lastTouch = Math.max(st?.lastUsedAt || 0, st?.updatedAt || 0);
      if (!st || !lastTouch) {
        try {
          const probe = await sendMessageWithTimeout(
            tid,
            { type: "probe_status", wsConnected, directIntercept: settings.directIntercept },
            2200
          );
          if (probe && probe.ok) {
            probe.updatedAt = now;
            storeTabStatus(tid, probe, tab);
          }
        } catch (_) {}
        continue;
      }
      if (st.busy || now - lastTouch < idleMaxMs) continue;
      // Double-check live content script right before closing so a long thinking turn is never killed!
      let liveBusy = false;
      try {
        const probe = await sendMessageWithTimeout(
          tid,
          { type: "probe_status", wsConnected, directIntercept: settings.directIntercept },
          2200
        );
        if (!probe || !probe.ok || probe.busy) {
          liveBusy = true;
        }
      } catch (_) {
        liveBusy = true;
      }
      if (liveBusy) continue;
      tabStates.delete(tid);
      await chrome.tabs.remove(tid).catch(() => {});
    }
  }
}

chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    connectHub();
    pruneExtraIdleWorkerTabs(300000).catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(() => {
  (async () => {
    const mig = await chrome.storage.local.get(["purgedDeadWorldsV33"]).catch(() => ({}));
    const needPurge = !mig?.purgedDeadWorldsV33;
    if (needPurge) {
      dedicatedTabIds.aistudio = null;
      dedicatedTabIds.gemini = null;
      await chrome.storage.local
        .set({
          purgedDeadWorldsV33: true,
          dedicatedTabIds: { aistudio: null, gemini: null },
        })
        .catch(() => {});
    }

    const tabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES }).catch(() => []);
    for (const tab of tabs) {
      if (!tab.id) continue;
      const prov = detectProviderFromUrl(tab.url);
      if (!prov) continue;
      const urlStr = String(tab.url || "");

      // One-time safe reload of idle, empty-composer tabs to purge pre-v3.3 dead isolated worlds
      // (Never reload active Task sessions or any tab that is currently generating or has unsent draft text!)
      if (needPurge && !urlStr.includes("3ebd54cd760d8527")) {
        try {
          const probe = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
              const hasStop = Array.from(document.querySelectorAll("button")).some((b) => {
                if (!b.offsetParent) return false;
                const s = ((b.getAttribute("aria-label") || "") + " " + (b.textContent || "")).trim();
                return /\b(stop|cancel)\b|停止|中止/i.test(s);
              });
              if (hasStop) return { safeReload: false };
              const inputs = Array.from(
                document.querySelectorAll("textarea, .ql-editor[contenteditable=\"true\"], div[role=\"textbox\"][contenteditable=\"true\"]")
              );
              const hasDraft = inputs.some((el) => {
                const v = ("value" in el ? el.value : el.innerText || el.textContent || "").trim();
                return v.length > 0;
              });
              return { safeReload: !hasDraft };
            },
          });
          if (probe?.[0]?.result?.safeReload) {
            await chrome.tabs.reload(tab.id);
            continue;
          }
        } catch (_) {}
      }

      try {
        await chrome.scripting
          .executeScript({ target: { tabId: tab.id }, files: ["page-main.js"], world: "MAIN" })
          .catch(() => {});
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: [contentScriptForProvider(prov)],
        });
      } catch (_) {}
    }
    connectHub();
  })().catch(() => connectHub());
});

chrome.runtime.onStartup.addListener(() => {
  connectHub();
});

connectHub();
