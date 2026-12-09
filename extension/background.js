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
let activeTurnTabId = null;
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
  directIntercept: false,
  pinnedTabId: null,
  activeProvider: "aistudio",
  defaultAccountEmail: "",
  defaultAccountByProvider: {},
};

// Map<tabId, TabBridgeState>
const tabStates = new Map();
// Queue of turn_complete / turn_error events generated while WS was momentarily reconnecting
const pendingTurnOutbox = [];
// Map<requestId, { resolve, timer }> for native_user_submit -> native_submit_ack handshake
const pendingNativeSubmits = new Map();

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
        if (sub !== "gallery" && sub !== "showcase" && sub !== "bundled" && !sub.startsWith("bundled/")) {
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

  settings = {
    hubWsUrl: migratedWsUrl,
    bridgeToken: typeof stored.bridgeToken === "string" && stored.bridgeToken ? stored.bridgeToken : DEFAULT_BRIDGE_TOKEN,
    enabled: stored.enabled !== false,
    directIntercept: false,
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
  // Never report manual user tabs (either AI Studio or Gemini Web) as the Bridge worker tab unless explicitly pinned;
  // Bridge always manages its own isolated background worker tabs so manual tabs stay 100% untouched.
  return null;
  let best = null;
  for (const state of tabStates.values()) {
    if (provider && state.provider !== provider) continue;
    if (!best) {
      best = state;
      continue;
    }
    const stateScore = (state.ready ? 4 : 0) + (!state.busy || state.tabId === activeTurnTabId ? 2 : 0);
    const bestScore = (best.ready ? 4 : 0) + (!best.busy || best.tabId === activeTurnTabId ? 2 : 0);
    if (stateScore > bestScore || (stateScore === bestScore && state.updatedAt > best.updatedAt)) {
      best = state;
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
    return;
  }
  if (!wsConnected) {
    chrome.action.setBadgeText({ text: "●" });
    chrome.action.setBadgeBackgroundColor({ color: "#d93025" });
    return;
  }

  let busyCount = 0;
  for (const st of tabStates.values()) {
    if (st && st.busy) busyCount += 1;
  }
  if (busyCount > 0) {
    chrome.action.setBadgeText({ text: String(busyCount) });
    chrome.action.setBadgeBackgroundColor({ color: "#0b57d0" });
    return;
  }

  const target = pickTargetTab();
  if (target && target.ready) {
    if (target.temporaryChat || target.legacyMcpDetected) {
      chrome.action.setBadgeText({ text: "●" });
      chrome.action.setBadgeBackgroundColor({ color: "#e37400" });
    } else {
      chrome.action.setBadgeText({ text: "●" });
      chrome.action.setBadgeBackgroundColor({ color: "#188038" });
    }
  } else {
    chrome.action.setBadgeText({ text: "●" });
    chrome.action.setBadgeBackgroundColor({ color: "#e37400" });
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

  tabStates.set(tabId, {
    tabId,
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
    const tabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
    const seenIds = new Set();
    for (const tab of tabs) {
      if (!tab.id) continue;
      const prov = detectProviderFromUrl(tab.url);
      if (!prov) continue;
      seenIds.add(tab.id);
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
        storeTabStatus(tab.id, status, tab);
      }
    }
    for (const id of Array.from(tabStates.keys())) {
      if (!seenIds.has(id)) tabStates.delete(id);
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

async function discoverOfficialSessionsAcrossProviders() {
  const sessions = [];
  const seenKeys = new Set();
  const debug = { openTabs: 0, geminiSidebar: 0, studioLibrary: 0, studioApps: 0 };

  const pushSession = (item) => {
    if (!item || !item.url) return;
    const key = canonicalSessionKeyBg(item.url);
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    sessions.push(item);
  };

  // 1. Instantly harvest concrete sessions & open sidebars from already-open Chrome tabs (zero navigation!)
  try {
    const openTabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
    for (const tab of openTabs) {
      if (!tab.id || !tab.url) continue;
      const prov = detectProviderFromUrl(tab.url);
      if (!prov) continue;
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
      // Also scrape any already-rendered sidebar/library links on this open tab without clicking menus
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

  // 2. Use ONE temporary hidden probe tab (active: false, closed in finally) to scan Gemini sidebar + AI Studio Library & Apps
  let probeTabId = null;
  try {
    const created = await chrome.tabs.create({ url: "about:blank", active: false });
    probeTabId = created.id || null;
    if (probeTabId) {
      const gemPrefix = resolveAccountPrefix("gemini");
      const studioPrefix = resolveAccountPrefix("aistudio");

      // 2a. Gemini Web sidebar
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

      // 2b. AI Studio /library (user's saved Playground prompts + Build apps)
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

      // 2c. AI Studio /apps (user's recent Build apps)
      await chrome.tabs.update(probeTabId, { url: `${AISTUDIO_ORIGIN}${studioPrefix}/apps?source=user` });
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

async function extractOfficialSessionHistory(targetUrl, explicitProvider = null) {
  const targetKey = canonicalSessionKeyBg(targetUrl);
  if (!targetKey) {
    throw new Error("Invalid session URL for history extraction");
  }
  const prov = explicitProvider || detectProviderFromUrl(targetUrl) || "aistudio";

  // 1. Check if this exact conversation URL is already open in any Chrome tab (zero navigation needed!)
  try {
    const openTabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
    const matchTab = openTabs.find((t) => t.id && t.url && canonicalSessionKeyBg(t.url) === targetKey);
    if (matchTab && matchTab.id) {
      const res = await sendToTabWithAutoInject(
        matchTab.id,
        { type: "extract_page_history", allowScroll: !matchTab.active },
        prov
      );
      if (res && res.ok) return res;
    }
  } catch (_) {}

  // 2. Navigate the dedicated background worker tab to targetUrl and extract turns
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

async function sendToTabWithAutoInject(tabId, message, explicitProvider = null) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (_) {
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
      return await chrome.tabs.sendMessage(tabId, message);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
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

async function ensureBridgeTabGroup(tabId, defaultCollapsed = true) {
  if (!tabId) return;
  try {
    // Disable Chrome memory-saver / freeze discarding on dedicated Bridge worker tabs
    if (typeof chrome.tabs.update === "function") {
      await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
    }
    if (!chrome.tabGroups || typeof chrome.tabs.group !== "function") return;
    const tab = await chrome.tabs.get(tabId);
    if (!tab || tab.pinned) return;

    // Place Bridge group at the very top of unpinned tabs (right after pinned tabs, like OpenCode Browse)
    const pinnedTabs = await chrome.tabs.query({ windowId: tab.windowId, pinned: true }).catch(() => []);
    const topIndex = Array.isArray(pinnedTabs) ? pinnedTabs.length : 0;

    const existingGroups = await chrome.tabGroups.query({ title: "Bridge", windowId: tab.windowId });
    const targetGroup = existingGroups && existingGroups.length > 0 ? existingGroups[0] : null;
    let groupId = targetGroup ? targetGroup.id : null;
    if (targetGroup) {
      if (tab.groupId !== targetGroup.id) {
        await chrome.tabs.group({ groupId: targetGroup.id, tabIds: [tabId] });
      }
      if (defaultCollapsed && !tab.active && !targetGroup.collapsed) {
        await chrome.tabGroups.update(targetGroup.id, { collapsed: true });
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

  // Never hijack pre-existing manual AI Studio or Gemini Web tabs; always open a dedicated background worker tab.

  const urlToOpen = initialUrlIfMissing || defaultHomeUrlForProvider(prov, prov === "gemini" ? "chat" : "apps");
  const created = await chrome.tabs.create({ url: urlToOpen, active: false });
  if (created.id) {
    dedicatedTabIds[prov] = created.id;
    persistDedicatedTabIds();
    await ensureBridgeTabGroup(created.id, true);
  }
  return created.id || null;
}

async function navigateTabAndWaitReady(targetUrl, providerHint = null, maxWaitMs = 19000) {
  const prov = providerHint || detectProviderFromUrl(targetUrl) || settings.activeProvider || "aistudio";
  const tabId = await ensureTargetTabId(prov, targetUrl);
  if (!tabId) throw new Error(`Could not find or open ${prov === "gemini" ? "Gemini Web" : "AI Studio"} tab`);

  const navNonce = `nav-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await chrome.tabs.sendMessage(tabId, { type: "mark_pre_nav", navNonce });
  } catch (_) {}

  const currentTab = await chrome.tabs.get(tabId);
  if (currentTab.url !== targetUrl) {
    await chrome.tabs.update(tabId, { url: targetUrl });
  } else {
    await chrome.tabs.reload(tabId);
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

async function handleReconcileRequest(requestId) {
  if (!requestId) return;
  const queuedIdx = pendingTurnOutbox.findIndex((x) => x.requestId === requestId);
  if (queuedIdx >= 0) {
    const [ev] = pendingTurnOutbox.splice(queuedIdx, 1);
    sendToHub(ev);
    return;
  }

  const tabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
  const target = pickTargetTab();
  const orderedIds = [];
  if (target?.tabId) orderedIds.push(target.tabId);
  for (const t of tabs) {
    if (t.id && !orderedIds.includes(t.id)) orderedIds.push(t.id);
  }

  for (const tabId of orderedIds) {
    const res = await sendToTabWithAutoInject(tabId, {
      type: "reconcile_request",
      requestId,
    });
    if (res && res.ok && (res.status === "completed" || res.status === "running")) {
      if (res.status === "running") {
        startActiveTurnTicker(tabId);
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

    if (action === "discover_official_sessions") {
      const discovered = await discoverOfficialSessionsAcrossProviders();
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

    if (action === "extract_session_history") {
      const targetUrl = String(msg.url || "");
      const extracted = await extractOfficialSessionHistory(targetUrl, msg.provider || null);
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
      const targetUrl = defaultHomeUrlForProvider(prov, targetMode, msg.accountEmail || "", msg.prefix || "");
      await navigateTabAndWaitReady(targetUrl, prov, 19000);
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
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
      await navigateTabAndWaitReady(rawUrl, urlProv, 19000);
      sendToHub({
        type: "control_result",
        requestId,
        ok: true,
        state: buildStatusPayload("bridge_status"),
      });
      return;
    }

    if (action === "set_direct_intercept") {
      settings.directIntercept = false;
      await chrome.storage.local.set({ directIntercept: false });
      const tabs = await chrome.tabs.query({ url: ALL_PROVIDER_MATCHES });
      for (const t of tabs) {
        if (t.id) {
          await sendToTabWithAutoInject(t.id, {
            type: "set_direct_intercept",
            enabled: settings.directIntercept,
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

      let tabId = await ensureTargetTabId(prov, null);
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
      });
    }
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
    await handleReconcileRequest(msg.requestId);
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
    if (!tabId) {
      tabId = await ensureTargetTabId(prov, null);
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
    startActiveTurnTicker(tabId);
    const ack = await sendToTabWithAutoInject(
      tabId,
      {
        type: "submit_prompt",
        requestId: msg.requestId,
        text: msg.text,
        attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
      },
      prov
    );
    if (!ack || !ack.ok) {
      stopActiveTurnTicker();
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
    stopActiveTurnTicker();
    const prov = msg.provider || settings.activeProvider || "aistudio";
    let tabId = typeof msg.targetTabId === "number" ? msg.targetTabId : null;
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

function startActiveTurnTicker(tabId) {
  stopActiveTurnTicker();
  activeTurnTabId = tabId;
  let swKeepaliveSeq = 0;
  activeTurnTickTimer = setInterval(() => {
    if (!activeTurnTabId) {
      stopActiveTurnTicker();
      return;
    }
    swKeepaliveSeq += 1;
    if (swKeepaliveSeq % 120 === 0) {
      try {
        chrome.runtime.getPlatformInfo(() => {});
      } catch (_) {}
    }
    chrome.tabs.sendMessage(activeTurnTabId, { type: "bridge_tick" }).catch(() => {});
  }, 75);
}

function stopActiveTurnTicker() {
  if (activeTurnTickTimer) {
    clearInterval(activeTurnTickTimer);
    activeTurnTickTimer = null;
  }
  activeTurnTabId = null;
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

  if ((msg.type === "turn_stream" || msg.type === "turn_complete" || msg.type === "turn_error") && sender.tab) {
    if (msg.type === "turn_complete" || msg.type === "turn_error") {
      stopActiveTurnTicker();
    } else if (msg.type === "turn_stream" && sender.tab.id && !activeTurnTickTimer) {
      startActiveTurnTicker(sender.tab.id);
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

  if (msg.type === "popup_get_state") {
    (async () => {
      await loadSettings();
      await discoverExistingTabs();
      sendResponse({
        ok: true,
        wsConnected,
        settings,
        accounts: serializeKnownAccounts(),
        targetTab: pickTargetTab(),
        tabs: Array.from(tabStates.values()),
      });
    })();
    return true;
  }

  if (msg.type === "popup_save_settings") {
    (async () => {
      const next = {
        hubWsUrl: normalizeHubWsUrl(msg.hubWsUrl || DEFAULT_WS_BASE),
        bridgeToken: typeof msg.bridgeToken === "string" ? msg.bridgeToken.trim() : DEFAULT_BRIDGE_TOKEN,
        enabled: msg.enabled !== false,
        directIntercept: false,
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

chrome.tabs.onRemoved.addListener((tabId) => {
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

chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    connectHub();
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
          directIntercept: false,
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
