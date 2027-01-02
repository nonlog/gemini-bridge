// Gemini & AI Studio Remote Bridge v3.2.0 - Dual-Provider M3 UI + Tern (tagents) Worklog + Timeline
(() => {
  const hashToken = new URLSearchParams(location.hash.slice(1)).get("token");
  if (hashToken) {
    localStorage.setItem("bridge_token", hashToken.trim());
    history.replaceState(null, "", location.pathname + location.search);
  }

  const CHEVRON_SVG = `<span class="tw-chevron"><svg viewBox="0 0 24 24"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg></span>`;
  const CARET_DOWN_SVG = `<svg class="chip-caret" viewBox="0 0 24 24"><path d="M7 10l5 5 5-5z"/></svg>`;
  const SPARKLE_SVG = `<svg class="ui-svg sm muted" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C12.38 7.32 16.68 11.62 22 12C16.68 12.38 12.38 16.68 12 22C11.62 16.68 7.32 12.38 2 12C7.32 11.62 11.62 7.32 12 2Z"/></svg>`;
  const GEMINI_STAR_PATH = "M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z";
  const GEMINI_COLOR_SPARK_SVG = `<svg class="gemini-color-spark" viewBox="0 0 24 24" aria-hidden="true"><path d="${GEMINI_STAR_PATH}" fill="#3186FF"/><path d="${GEMINI_STAR_PATH}" fill="url(#geminiGradGreen)"/><path d="${GEMINI_STAR_PATH}" fill="url(#geminiGradRed)"/><path d="${GEMINI_STAR_PATH}" fill="url(#geminiGradYellow)"/></svg>`;
  const THOUGHT_ICON_SVG = `<span class="claude-thought-icon" aria-hidden="true"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg></span>`;
  const COPY_ICON_SVG = `<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
  const VOICE_MIC_OUTLINE_SVG = `<svg class="voice-btn-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><line x1="12" y1="17.5" x2="12" y2="21"/><line x1="9" y1="21" x2="15" y2="21"/></svg>`;
  const VOICE_DONE_SVG = `<svg class="voice-btn-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 12.5 10 17.5 19 7.5"/></svg>`;
  const VOICE_WAVE_SVG = `<svg class="voice-btn-svg voice-wave-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><line class="vw-b1" x1="7" y1="9" x2="7" y2="15"/><line class="vw-b2" x1="12" y1="5" x2="12" y2="19"/><line class="vw-b3" x1="17" y1="9" x2="17" y2="15"/></svg>`;
  const WIDGETS_SVG = `<svg class="ui-svg sm muted" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 13v8h8v-8h-8zM3 21h8v-8H3v8zM3 3v8h8V3H3zm13.66-1.31L11 7.34 16.66 13l5.66-5.66-5.66-5.65z"/></svg>`;
  const WIFI_OFF_SVG = `<svg class="ui-svg sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M23.64 7c-.45-.34-4.93-4-11.64-4-1.5 0-2.89.19-4.15.48L18.18 13.8 23.64 7zm-6.6 8.22L3.27 1.44 2 2.72l2.05 2.06C1.91 5.76.59 6.82.36 7l11.63 14.49.01.01.01-.01 3.9-4.86 3.32 3.32 1.27-1.27-3.46-3.46z"/></svg>`;
  const WARN_SVG = `<svg class="ui-svg sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/></svg>`;
  const INCOGNITO_SVG = `<svg class="ui-svg sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6c3.79 0 7.17 2.13 8.82 5.5C19.17 14.87 15.79 17 12 17s-7.17-2.13-8.82-5.5C4.83 8.13 8.21 6 12 6m0-2C7 4 2.73 7.11 1 11.5 2.73 15.89 7 19 12 19s9.27-3.11 11-7.5C21.27 7.11 17 4 12 4zm0 5c1.38 0 2.5 1.12 2.5 2.5S13.38 14 12 14s-2.5-1.12-2.5-2.5S10.62 9 12 9m0-2c-2.48 0-4.5 2.02-4.5 4.5S9.52 16 12 16s4.5-2.02 4.5-4.5S14.48 7 12 7z"/></svg>`;
  const SUN_SVG = `<svg class="ui-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.76 4.84l-1.8-1.79-1.41 1.41 1.79 1.79 1.42-1.41zM4 10.5H1v2h3v-2zm9-9.95h-2V3.5h2V.55zm7.45 3.91l-1.41-1.41-1.79 1.79 1.41 1.41 1.79-1.79zm-3.21 13.7l1.79 1.8 1.41-1.41-1.8-1.79-1.4 1.4zM20 10.5v2h3v-2h-3zm-8-5c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6-2.69-6-6-6zm-1 16.95h2V19.5h-2v2.95zm-7.45-3.91l1.41 1.41 1.79-1.8-1.41-1.41-1.79 1.8z"/></svg>`;
  const MOON_SVG = `<svg class="ui-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c-4.97 0-9 4.03-9 9s4.03 9 9 9 9-4.03 9-9c0-.46-.04-.92-.1-1.36-.98 1.37-2.58 2.26-4.4 2.26-2.98 0-5.4-2.42-5.4-5.4 0-1.81.89-3.42 2.26-4.4-.44-.06-.9-.1-1.36-.1z"/></svg>`;
  const CONTRAST_SVG = `<svg class="ui-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22c5.52 0 10-4.48 10-10S17.52 2 12 2 2 6.48 2 12s4.48 10 10 10zm1-17.93c3.94.49 7 3.85 7 7.93s-3.05 7.44-7 7.93V4.07z"/></svg>`;
  const EDIT_SVG = `<svg class="ui-svg xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>`;
  const REFRESH_SVG = `<svg class="ui-svg xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>`;
  const TRASH_SVG = `<svg class="ui-svg xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>`;

  let bridgeToken = localStorage.getItem("bridge_token") || "";
  let conversations = [];
  let searchQuery = "";
  let currentConvId = null;
  let currentMessages = [];
  let currentTurnsCache = [];
  let activeTimelineIdx = -1;
  let openPopoverKind = null; // null | "attach" | "model" | "submode" | "tools"

  let extensionState = {
    connected: false,
    reconnecting: false,
    provider: "aistudio",
    activeProvider: "aistudio",
    providers: {},
    accounts: [],
    accountPrefix: "",
    accountEmail: "",
    accountName: "",
    accountAvatar: "",
    accountTier: "",
    mode: "apps",
    model: "Gemini 4 Neon",
    availableModels: [],
    subMode: "Max",
    availableSubModes: [],
    nativeTools: { googleSearch: false, urlContext: false, codeExecution: false },
    temporaryChat: false,
    legacyMcpDetected: false,
    tokenCount: 0,
    tokenText: "",
    directIntercept: true,
    ready: false,
    busy: false,
    url: "",
  };
  let mcpSummaries = [];
  let mcpServers = [];
  let mentionCatalog = [];
  let hubSettings = {
    disabledMcpServers: [],
    disabledMcpTools: [],
    systemInstructions: "",
    maxToolRounds: 50,
    geminiMaxToolRounds: 6,
    geminiPreferNativeMcp: true,
    foldFinishedWork: true,
    autoDisableTemporaryChat: true,
    hapticsEnabled: true,
    defaultAccountEmail: "",
    defaultAccountByProvider: {},
  };
  let activeRuns = [];
  let activeRun = null;
  function getRunForConv(convId = currentConvId) {
    if (!convId) return null;
    return activeRuns.find((r) => r && r.conversationId === convId) || null;
  }
  function syncActiveRunAlias() {
    activeRun = getRunForConv(currentConvId);
  }
  function setActiveRunsFromPayload(payload) {
    if (Array.isArray(payload?.activeRuns)) {
      activeRuns = payload.activeRuns.filter((r) => r && typeof r === "object");
    } else if (payload?.activeRun && typeof payload.activeRun === "object") {
      activeRuns = [payload.activeRun];
    } else {
      activeRuns = [];
    }
    syncActiveRunAlias();
  }
  let pendingQueueState = { steers: [], queued: [] };
  let streamPreview = null;
  let runningTools = [];
  let ws = null;
  const pendingControls = new Set(); // non-blocking per-control busy tracking
  let controlGraceUntil = 0; // protect optimistic/fresh control state from stale bridge_state heartbeats
  let stickToBottom = true;

  function applyIncomingExtensionState(incoming) {
    if (!incoming || typeof incoming !== "object") return;
    if (pendingControls.size === 0 && Date.now() >= controlGraceUntil) {
      extensionState = incoming;
      return;
    }
    extensionState = {
      ...incoming,
      provider: extensionState.provider,
      activeProvider: extensionState.activeProvider || extensionState.provider,
      mode: extensionState.mode,
      model: extensionState.model,
      subMode: extensionState.subMode,
      nativeTools: extensionState.nativeTools ? { ...extensionState.nativeTools } : incoming.nativeTools,
    };
  }

  // Preserves user-clicked expand/collapse states across streaming updates
  const uiExpandState = new Map();
  const askCardSelections = new Map();
  const officialTokensByConv = new Map();
  const lazyBodyRenderers = new Map();
  const copyPayloadMap = new Map();
  let copyPayloadSeq = 0;
  const planNoteDrafts = new Map();
  function normalizeCopyableBuildTodos(raw) {
    const str = String(raw ?? "").replace(/^\s*:::build-plan-(?:doc|end|approval)\s*$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
    if (!/(?:In progress|Not started|Done|Completed|Cancelled|Canceled|Skipped|Failed|Blocked)/.test(str)) {
      return str;
    }
    const lines = str.split("\n");
    let i = 0;
    while (i < lines.length) {
      const blk = extractConsecutiveBuildTodos(lines, i);
      if (blk) {
        const formatted = blk.items.map((it) => `${it.num}. ${it.title} [${it.badgeLabel}]`);
        lines.splice(i, blk.nextIndex - i, ...formatted);
        i += formatted.length;
        continue;
      }
      i++;
    }
    return lines.join("\n");
  }

  function registerCopyPayload(raw) {
    const id = `cp${++copyPayloadSeq}`;
    copyPayloadMap.set(id, normalizeCopyableBuildTodos(raw));
    return id;
  }
  const DEFAULT_VISIBLE_TURNS = 24;
  const DEFAULT_FETCH_LIMIT = 260;
  let visibleTurnLimit = DEFAULT_VISIBLE_TURNS;
  let currentFetchLimit = DEFAULT_FETCH_LIMIT;
  let currentConvTotalMessages = 0;
  let currentConvHasOlder = false;
  let cachedCtxStatsKey = "";
  let cachedCtxStatsVal = null;
  let livePatchRafId = 0;
  let livePatchTimerId = 0;
  let lastLivePatchAt = 0;
  let scrollRafPending = false;

  const DEFAULT_MODELS_APPS = [
    "Gemini Neon",
    "Gemini Helium",
    "Gemini Hydrogen",
    "Gemini Carbon",
    "Gemini 3.5 Flash Lite",
    "Gemini Flash Latest",
    "Gemini Flash-Lite Latest",
  ];
  const DEFAULT_MODELS_CHAT = [
    "Gemini Neon",
    "Gemini Helium",
    "Gemini Hydrogen",
    "Gemini Carbon",
    "Gemini 3.5 Flash Lite",
    "Gemini Flash Latest",
    "Gemini Flash-Lite Latest",
  ];
  const DEFAULT_MODELS_GEMINI = [
    "Gemini Neon",
    "Gemini Helium",
    "Gemini Hydrogen",
    "Gemini Carbon",
    "Auto",
  ];
  const CHAT_THINKING_LEVELS = ["Extra High", "High", "Medium", "Low"];
  const GEMINI_THINKING_LEVELS = ["High", "Medium", "Low"];
  const BUILD_SUBMODES = ["Default", "Plan", "Max"];
  const THINKING_HINTS = {
    "Extra High": "Maximum multi-step reasoning depth",
    High: "Thorough reasoning for complex tasks",
    Medium: "Balanced reasoning and latency",
    Low: "Fastest responses with minimal delay",
    Max: "Autonomous multi-file Build agent",
    Plan: "Drafts architectural plan before coding",
    Default: "Standard interactive Build assistant",
  };

  const MODEL_DESCRIPTIONS = {
    "Gemini 4 Neon":
      "Frontier-level intelligence with fast end-to-end task completion across complex software engineering workflows.",
    "Gemini 4 Carbon":
      "Balanced reasoning depth and throughput for multi-step coding, architecture analysis, and tool orchestration.",
    "Gemini 4 Hydrogen":
      "High-efficiency reasoning model tuned for rapid iterative exploration and responsive agent loops.",
    "Gemini 4 Argon":
      "Deep analytical synthesis and long-context comprehension across large codebases and documents.",
    "Gemini 3.8 Flash":
      "Low-latency multimodal Flash model with adjustable thinking levels and fast tool execution.",
    "Gemini Decision 1":
      "Specialized decision & planning model in Playground.",
    "Gemini Pro":
      "Google Gemini Web Pro model in unrestricted Chat mode with unlimited Hub MCP tool rounds.",
    "Gemini Thinking":
      "Google Gemini Web deep-reasoning Chat model with live Thought streaming and MCP orchestration.",
    "Gemini Fast":
      "Google Gemini Web ultra-responsive Chat model with full MCP access.",
  };

  const STARTERS = [
    {
      title: "Inspect connected MCP tools",
      sub: "Check active model, workspace mode, and available remote MCP servers",
      prompt: "List the currently active model, workspace mode, and connected MCP tools, then stand by for tasks.",
    },
    {
      title: "Analyze & refactor code",
      sub: "Read repository files, diagnose bugs, and apply multi-file edits via MCP",
      prompt: "Use my connected workspace MCP server to inspect the current project structure and summarize key modules.",
    },
    {
      title: "Research with live web grounding",
      sub: "Combine AI Studio Playground tools with structured comparison tables",
      prompt: "Compare the latest approaches for building lightweight self-hosted MCP gateways and summarize trade-offs.",
    },
    {
      title: "Prototype an interactive app",
      sub: "Switch to Build mode or draft a self-contained web utility",
      prompt: "Help me design and build a clean Material 3 dashboard component with responsive mobile support.",
    },
  ];

  // --- DOM Elements ---
  const studioShell = document.getElementById("studioShell");
  const drawerBackdrop = document.getElementById("drawerBackdrop");
  const collapseLeftBtn = document.getElementById("collapseLeftBtn");
  const openLeftBtn = document.getElementById("openLeftBtn");
  const toggleRightBtn = document.getElementById("toggleRightBtn");
  const closeRightBtn = document.getElementById("closeRightBtn");

  const brandSubTitle = document.getElementById("brandSubTitle");
  const newChatRailBtn = document.getElementById("newChatRailBtn");
  const newPromptBtnLabel = document.getElementById("newPromptBtnLabel");
  const toolbarNewChatBtn = document.getElementById("toolbarNewChatBtn");
  const toolbarCompactBtn = document.getElementById("toolbarCompactBtn");
  const toolbarSyncBtn = document.getElementById("toolbarSyncBtn");
  const navGeminiBtn = document.getElementById("navGeminiBtn");
  const navPlaygroundBtn = document.getElementById("navPlaygroundBtn");
  const navBuildBtn = document.getElementById("navBuildBtn");
  const convSearchInput = document.getElementById("convSearchInput");
  const syncHistoryBtn = document.getElementById("syncHistoryBtn");
  const syncHistoryBtnLabel = document.getElementById("syncHistoryBtnLabel");
  const historyFilterBar = document.getElementById("historyFilterBar");
  const historyList = document.getElementById("historyList");

  let historyFilter = localStorage.getItem("gb_hist_filter") || "apps";
  let forceStickUntil = 0;
  let hydratingConvId = null;
  let selectConvSeq = 0;
  let sessionSyncInFlight = false;
  let autoSyncedOnce = false;
  const hydratedBuildWorkspaceIds = new Set();
  const knownTaskSessionIds = new Set();
  const chromeBadge = document.getElementById("chromeBadge");
  const accountAvatarImg = document.getElementById("accountAvatarImg");
  const accountAvatarFallback = document.getElementById("accountAvatarFallback");
  const accountEmailText = document.getElementById("accountEmailText");
  const chromeDot = document.getElementById("chromeDot");
  const chromeText = document.getElementById("chromeText");
  const accountTag = document.getElementById("accountTag");

  const toolbarConvTitle = document.getElementById("toolbarConvTitle");
  const toolbarModelSummary = document.getElementById("toolbarModelSummary");
  const toolbarTokenBadge = document.getElementById("toolbarTokenBadge");
  const toolbarQuotaBadge = document.getElementById("toolbarQuotaBadge");
  const quotaCooldownBanner = document.getElementById("quotaCooldownBanner");
  const quotaCooldownText = document.getElementById("quotaCooldownText");
  const quotaCooldownDismissBtn = document.getElementById("quotaCooldownDismissBtn");
  const swAutoCleanBuildApps = document.getElementById("swAutoCleanBuildApps");
  const cleanBuildAppsBtn = document.getElementById("cleanBuildAppsBtn");
  let quotaResetState = null;
  let quotaCountdownTimer = null;
  const statusAlertBanner = document.getElementById("statusAlertBanner");

  function getConvRoutePath(convOrId) {
    const conv = typeof convOrId === "string" ? conversations.find((c) => c.id === convOrId) : convOrId;
    const id = conv?.id || (typeof convOrId === "string" ? convOrId : "");
    if (!id) return "/";
    const seg = conv?.provider === "gemini" ? "gemini" : conv?.mode === "chat" ? "playground" : "build";
    return `/${seg}/${encodeURIComponent(id)}`;
  }

  function extractConvIdFromLocation() {
    const m = window.location.pathname.match(/^\/(?:build|playground|gemini)\/([^/?#]+)/i);
    if (m && m[1]) {
      try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
    }
    return new URLSearchParams(window.location.search).get("conv") || null;
  }

  function syncConvUrlBar(convOrId, push = false) {
    try {
      const targetPath = getConvRoutePath(convOrId);
      if (window.location.pathname === targetPath && !window.location.search) return;
      if (push) window.history.pushState({ convId: typeof convOrId === "string" ? convOrId : convOrId?.id }, "", targetPath);
      else window.history.replaceState({ convId: typeof convOrId === "string" ? convOrId : convOrId?.id }, "", targetPath);
    } catch (_) {}
  }

  function formatCountdownMs(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const sec = totalSec % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m ${String(sec).padStart(2, "0")}s`;
    return `${m}m ${String(sec).padStart(2, "0")}s`;
  }

  function computeNextPacificMidnightClientMs(now = Date.now()) {
    try {
      const fmt = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Los_Angeles",
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const parts = Object.fromEntries(fmt.formatToParts(new Date(now)).map((p) => [p.type, Number(p.value)]));
      const h = Number.isFinite(parts.hour) ? parts.hour % 24 : 0;
      const m = Number.isFinite(parts.minute) ? parts.minute : 0;
      const s = Number.isFinite(parts.second) ? parts.second : 0;
      const remainingSec = Math.max(60, 86400 - (h * 3600 + m * 60 + s));
      return now + remainingSec * 1000;
    } catch (_) {
      return now + 12 * 3600 * 1000;
    }
  }

  function parseQuotaResetFromMessageClient(text, baseTs, allowEstimatedDaily = false) {
    const raw = String(text || "");
    if (!raw) return null;
    const en = raw.match(
      /resets?\s+in\s+(?:(\d+)\s*hours?(?:\s*,?\s*(?:and\s+)?)?)?(?:(\d+)\s*minutes?(?:\s*,?\s*(?:and\s+)?)?)?(?:(\d+)\s*seconds?)?/i
    );
    if (en && (en[1] || en[2] || en[3])) {
      const ms = (Number(en[1] || 0) * 3600 + Number(en[2] || 0) * 60 + Number(en[3] || 0)) * 1000;
      const resetAt = (Number(baseTs) || Date.now()) + ms;
      if (resetAt > Date.now()) return { resetAt, reason: en[0].trim(), estimated: false };
    }
    const zh = raw.match(/(?:(\d+)\s*小时)?\s*(?:(\d+)\s*分钟)?\s*(?:(\d+)\s*秒)?\s*后重置/);
    if (zh && (zh[1] || zh[2] || zh[3])) {
      const ms = (Number(zh[1] || 0) * 3600 + Number(zh[2] || 0) * 60 + Number(zh[3] || 0)) * 1000;
      const resetAt = (Number(baseTs) || Date.now()) + ms;
      if (resetAt > Date.now()) return { resetAt, reason: zh[0].trim(), estimated: false };
    }
    if (allowEstimatedDaily) {
      const daily = raw.match(/reached\s+your\s+daily\s+quota\s+limit|daily\s+quota\s+limit|今日额度已用完|配额已达上限/i);
      if (daily) {
        const resetAt = computeNextPacificMidnightClientMs(Number(baseTs) || Date.now());
        if (resetAt > Date.now()) return { resetAt, reason: daily[0].trim(), estimated: true };
      }
    }
    return null;
  }

  function hydrateQuotaFromMessagesIfEmpty(messages = []) {
    if (quotaResetState && quotaResetState.resetAt > Date.now()) return;
    const tail = Array.isArray(messages) ? messages.slice(-6).reverse() : [];
    for (const m of tail) {
      if (!m || m.role !== "assistant") continue;
      const parsed = parseQuotaResetFromMessageClient(m.content, m.created_at, Boolean(m.meta?.isError));
      if (parsed) {
        quotaResetState = {
          resetAt: parsed.resetAt,
          reason: parsed.reason,
          estimated: Boolean(parsed.estimated),
          model: m.meta?.model || "",
        };
        renderQuotaCountdown();
        return;
      }
      // Stop at the first normal non-error assistant reply so an older recovered quota warning isn't resurrected
      if (!m.meta?.isError) break;
    }
  }

  function updateBrowserTabTitle() {
    const activeConv = conversations.find((c) => c.id === currentConvId);
    const rawTitle = String(activeConv?.title || "").trim();
    const isGeneric = !rawTitle || /^(?:new\s+chat|untitled(?:\s+prompt|\s+app)?)$/i.test(rawTitle);
    const baseName = isGeneric ? "Build" : rawTitle;
    const isRunningHere = Boolean(activeRun && activeRun.conversationId === currentConvId);
    const hasQuotaCooldown = Boolean(quotaResetState && quotaResetState.resetAt > Date.now());
    const prefix = isRunningHere ? "⚡ " : hasQuotaCooldown ? "⏳ " : "";
    const nextDocTitle = `${prefix}${baseName} — Gemini Bridge`;
    if (document.title !== nextDocTitle) {
      document.title = nextDocTitle;
    }
  }

  function renderQuotaCountdown() {
    if (!toolbarQuotaBadge) return;
    if (!quotaResetState || !quotaResetState.resetAt || quotaResetState.resetAt <= Date.now()) {
      const wasVisible = !toolbarQuotaBadge.hidden;
      toolbarQuotaBadge.hidden = true;
      if (quotaCooldownBanner) quotaCooldownBanner.hidden = true;
      quotaResetState = null;
      if (quotaCountdownTimer) {
        clearInterval(quotaCountdownTimer);
        quotaCountdownTimer = null;
      }
      if (wasVisible) showToast("Quota cooldown ended — ready to use", 2600);
      updateBrowserTabTitle();
      return;
    }
    const rem = quotaResetState.resetAt - Date.now();
    const cdStr = formatCountdownMs(rem);
    const dtStr = new Date(quotaResetState.resetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const modelTag = quotaResetState.model ? `${quotaResetState.model} ` : "";
    const estSuffix = quotaResetState.estimated ? " (PT 00:00)" : "";
    const activeSelectedModel = String(getActiveModel() || "").trim().toLowerCase();
    const lockedModel = String(quotaResetState.model || "").trim().toLowerCase();
    const switchedToOtherModel = Boolean(lockedModel && activeSelectedModel && activeSelectedModel !== lockedModel);
    toolbarQuotaBadge.hidden = false;
    toolbarQuotaBadge.textContent = `⏳ ${cdStr}`;
    toolbarQuotaBadge.title = `${modelTag}daily quota reached · est. reset ${dtStr}${estSuffix} (click to dismiss)`;
    if (quotaCooldownBanner && quotaCooldownText) {
      if (switchedToOtherModel) {
        quotaCooldownBanner.hidden = true;
      } else {
        quotaCooldownBanner.hidden = false;
        quotaCooldownText.textContent = quotaResetState.estimated
          ? `${modelTag}daily quota reached · est. reset ${dtStr}${estSuffix} (~${cdStr} left)`
          : `${modelTag}quota cooldown · ${cdStr} left (resets ${dtStr})`;
      }
    }
    updateBrowserTabTitle();
    if (!quotaCountdownTimer) {
      quotaCountdownTimer = setInterval(renderQuotaCountdown, 1000);
    }
  }

  const chatScroll = document.getElementById("chatScroll");
  const chatColumn = document.getElementById("chatColumn");
  const turnTimeline = document.getElementById("turnTimeline");
  const turnTimelineTrack = document.getElementById("turnTimelineTrack");
  const turnTimelineCard = document.getElementById("turnTimelineCard");
  const jumpBottomBtn = document.getElementById("jumpBottomBtn");

  const composerPopover = document.getElementById("composerPopover");
  const mentionPopover = document.getElementById("mentionPopover");
  const promptBox = document.getElementById("promptBox");
  const pendingQueueStrip = document.getElementById("pendingQueueStrip");
  const quoteStrip = document.getElementById("quoteStrip");
  const selectionQuoteBtn = document.getElementById("selectionQuoteBtn");
  const attachmentStrip = document.getElementById("attachmentStrip");
  const promptTextarea = document.getElementById("promptTextarea");
  const imagePickerInput = document.getElementById("imagePickerInput");
  const cameraPickerInput = document.getElementById("cameraPickerInput");
  const filePickerInput = document.getElementById("filePickerInput");
  const attachFileBtn = document.getElementById("attachFileBtn");
  const composerChips = document.getElementById("composerChips");
  const midRunActions = document.getElementById("midRunActions");
  const steerPromptBtn = document.getElementById("steerPromptBtn");
  const queuePromptBtn = document.getElementById("queuePromptBtn");
  const runOrStopBtn = document.getElementById("runOrStopBtn");
  const runSendSvg = document.getElementById("runSendSvg");
  const runStopGlyph = document.getElementById("runStopGlyph");

  const MAX_ATTACH_FILES = 10;
  const MAX_ATTACH_TOTAL_BYTES = 30 * 1024 * 1024;
  let pendingAttachments = [];
  let nextAttachSeq = 1;
  const MAX_PENDING_QUOTES = 5;
  let pendingQuotes = [];
  let nextQuoteSeq = 1;
  let activeSelectionQuoteText = "";
  let selectionQuoteTimer = null;

  const segGeminiBtn = document.getElementById("segGeminiBtn");
  const segChatBtn = document.getElementById("segChatBtn");
  const segAppsBtn = document.getElementById("segAppsBtn");
  const modelCard = document.getElementById("modelCard");
  const modelCardHead = document.getElementById("modelCardHead");
  const modelCardName = document.getElementById("modelCardName");
  const modelCardSlug = document.getElementById("modelCardSlug");
  const modelCardDesc = document.getElementById("modelCardDesc");
  const modelPickerList = document.getElementById("modelPickerList");

  const sysCardHeader = document.getElementById("sysCardHeader");
  const sysHintLabel = document.getElementById("sysHintLabel");
  const sysEditorWrap = document.getElementById("sysEditorWrap");
  const sysInstructionsInput = document.getElementById("sysInstructionsInput");

  const thinkingSelectRow = document.getElementById("thinkingSelectRow");
  const subModeLabel = document.getElementById("subModeLabel");
  const thinkingDropdownWrap = document.getElementById("thinkingDropdownWrap");
  const thinkingDropdownBtn = document.getElementById("thinkingDropdownBtn");
  const thinkingDropdownValue = document.getElementById("thinkingDropdownValue");
  const thinkingDropdownMenu = document.getElementById("thinkingDropdownMenu");
  const buildSliderWrap = document.getElementById("buildSliderWrap");
  const buildModeSlider = document.getElementById("buildModeSlider");
  const buildModeRange = document.getElementById("buildModeRange");
  const buildModeTitleText = document.getElementById("buildModeTitleText");
  const buildModeHintText = document.getElementById("buildModeHintText");
  const swFoldFinishedWork = document.getElementById("swFoldFinishedWork");
  const swGeminiPreferNative = document.getElementById("swGeminiPreferNative");
  const maxToolRoundsLabel = document.getElementById("maxToolRoundsLabel");
  const maxToolRoundsSub = document.getElementById("maxToolRoundsSub");
  const maxToolRoundsInput = document.getElementById("maxToolRoundsInput");
  const swBuildSandboxHybrid = document.getElementById("swBuildSandboxHybrid");
  const swAutoCompact = document.getElementById("swAutoCompact");
  const autoCompactTokensInput = document.getElementById("autoCompactTokensInput");
  const sysBuiltinPre = document.getElementById("sysBuiltinPre");
  const sysBuiltinLabel = document.getElementById("sysBuiltinLabel");

  const enabledMcpSummary = document.getElementById("enabledMcpSummary");
  const nativeToolsBlock = document.getElementById("nativeToolsBlock");
  const nativeToolsModeHint = document.getElementById("nativeToolsModeHint");
  const swGoogleSearch = document.getElementById("swGoogleSearch");
  const swUrlContext = document.getElementById("swUrlContext");
  const swCodeExecution = document.getElementById("swCodeExecution");

  const mcpToggleAllBtn = document.getElementById("mcpToggleAllBtn");
  const addMcpServerBtn = document.getElementById("addMcpServerBtn");
  const mcpServersContainer = document.getElementById("mcpServersContainer");

  const metaColorScheme = document.getElementById("metaColorScheme");
  const metaThemeColor = document.getElementById("metaThemeColor");
  const appManifestLink = document.getElementById("appManifestLink");
  const metaThemeColorDark = document.getElementById("metaThemeColorDark");
  const metaThemeColorLight = document.getElementById("metaThemeColorLight");
  const themeSegGroup = document.getElementById("themeSegGroup");
  const appearanceModeSub = document.getElementById("appearanceModeSub");
  const uiStyleSegGroup = document.getElementById("uiStyleSegGroup");
  const uiStyleSub = document.getElementById("uiStyleSub");
  const voiceMicBtn = document.getElementById("voiceMicBtn");
  const voiceRecBar = document.getElementById("voiceRecBar");
  const voiceRecTimer = document.getElementById("voiceRecTimer");
  const voiceRecMeter = document.getElementById("voiceRecMeter");
  const voiceCancelBtn = document.getElementById("voiceCancelBtn");

  const bridgeConnectionDetails = document.getElementById("bridgeConnectionDetails");
  const openAccountModalBtn = document.getElementById("openAccountModalBtn");
  const swDirectIntercept = document.getElementById("swDirectIntercept");
  const swAutoDisableTempChat = document.getElementById("swAutoDisableTempChat");
  const boundTabUrlHint = document.getElementById("boundTabUrlHint");
  const reloadMcpServersBtn = document.getElementById("reloadMcpServersBtn");
  const reloadChromeExtBtn = document.getElementById("reloadChromeExtBtn");
  const tokenField = document.getElementById("tokenField");
  const saveTokenBtn = document.getElementById("saveTokenBtn");
  const studioToast = document.getElementById("studioToast");

  // Account Switcher Modal Elements
  const accountModalBackdrop = document.getElementById("accountModalBackdrop");
  const accountModalCloseBtn = document.getElementById("accountModalCloseBtn");
  const accountModalDoneBtn = document.getElementById("accountModalDoneBtn");
  const accountListContainer = document.getElementById("accountListContainer");
  const scanAccountsBtn = document.getElementById("scanAccountsBtn");

  // MCP Add/Edit Modal Elements
  const mcpModalBackdrop = document.getElementById("mcpModalBackdrop");
  const mcpModalTitle = document.getElementById("mcpModalTitle");
  const mcpModalCloseBtn = document.getElementById("mcpModalCloseBtn");
  const mcpModalCancelBtn = document.getElementById("mcpModalCancelBtn");
  const mcpModalSaveBtn = document.getElementById("mcpModalSaveBtn");
  const mcpModalDeleteBtn = document.getElementById("mcpModalDeleteBtn");
  const mcpModalReauthBtn = document.getElementById("mcpModalReauthBtn");
  const mcpFormName = document.getElementById("mcpFormName");
  const mcpFormUrl = document.getElementById("mcpFormUrl");
  const mcpFormAuthType = document.getElementById("mcpFormAuthType");
  const mcpFormBearer = document.getElementById("mcpFormBearer");
  const mcpFormScopes = document.getElementById("mcpFormScopes");
  const mcpFormHeaders = document.getElementById("mcpFormHeaders");
  const mcpBearerRow = document.getElementById("mcpBearerRow");
  const mcpScopesRow = document.getElementById("mcpScopesRow");
  const mcpHeadersRow = document.getElementById("mcpHeadersRow");

  // Custom Official M3 Modal Elements
  const studioModalBackdrop = document.getElementById("studioModalBackdrop");
  const studioModalTitle = document.getElementById("studioModalTitle");
  const studioModalDesc = document.getElementById("studioModalDesc");
  const studioModalInputWrap = document.getElementById("studioModalInputWrap");
  const studioModalInput = document.getElementById("studioModalInput");
  const studioModalCloseBtn = document.getElementById("studioModalCloseBtn");
  const studioModalCancelBtn = document.getElementById("studioModalCancelBtn");
  const studioModalConfirmBtn = document.getElementById("studioModalConfirmBtn");

  let activeModalResolver = null;

  function syncRightToggleActiveState() {
    if (!toggleRightBtn || !studioShell) return;
    const isRightOpen = isOverlayRight()
      ? studioShell.classList.contains("mobile-right-open")
      : !studioShell.classList.contains("right-collapsed");
    toggleRightBtn.classList.toggle("active", isRightOpen);
  }

  function syncOverlayScrollLock() {
    const anyOverlayOpen =
      studioShell.classList.contains("mobile-left-open") ||
      studioShell.classList.contains("mobile-right-open") ||
      Boolean(studioModalBackdrop && !studioModalBackdrop.hidden) ||
      Boolean(accountModalBackdrop && !accountModalBackdrop.hidden) ||
      Boolean(mcpModalBackdrop && !mcpModalBackdrop.hidden);
    document.documentElement.classList.toggle("overlay-lock", anyOverlayOpen);
    document.body.classList.toggle("overlay-lock", anyOverlayOpen);
    syncRightToggleActiveState();
  }

  function closeStudioModal(result) {
    if (!studioModalBackdrop) return;
    studioModalBackdrop.hidden = true;
    syncOverlayScrollLock();
    const resolve = activeModalResolver;
    activeModalResolver = null;
    if (resolve) resolve(result);
  }

  function openStudioModal({
    title = "Confirm",
    description = "",
    hasInput = false,
    inputValue = "",
    placeholder = "",
    confirmText = "Save",
    cancelText = "Cancel",
    danger = false,
  } = {}) {
    if (activeModalResolver) {
      closeStudioModal(null);
    }
    return new Promise((resolve) => {
      activeModalResolver = resolve;
      studioModalTitle.textContent = title;
      if (description) {
        studioModalDesc.textContent = description;
        studioModalDesc.hidden = false;
      } else {
        studioModalDesc.textContent = "";
        studioModalDesc.hidden = true;
      }

      if (hasInput) {
        studioModalInputWrap.hidden = false;
        studioModalInput.value = inputValue || "";
        studioModalInput.placeholder = placeholder || "";
      } else {
        studioModalInputWrap.hidden = true;
        studioModalInput.value = "";
      }

      studioModalCancelBtn.textContent = cancelText;
      studioModalConfirmBtn.textContent = confirmText;
      studioModalConfirmBtn.className = `modal-btn ${danger ? "danger" : "primary"}`;

      studioModalBackdrop.hidden = false;
      syncOverlayScrollLock();
      requestAnimationFrame(() => {
        if (hasInput) {
          studioModalInput.focus();
          studioModalInput.select();
        } else {
          studioModalConfirmBtn.focus();
        }
      });
    });
  }

  if (studioModalBackdrop) {
    // Do not close form/confirm modals on accidental backdrop click (use Cancel, ×, or Esc).
    studioModalCloseBtn?.addEventListener("click", () => closeStudioModal(null));
    studioModalCancelBtn?.addEventListener("click", () => closeStudioModal(null));
    studioModalConfirmBtn?.addEventListener("click", () => {
      if (!studioModalInputWrap.hidden) {
        closeStudioModal(studioModalInput.value);
      } else {
        closeStudioModal(true);
      }
    });
    studioModalInput?.addEventListener("keydown", (ev) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === "Enter") {
        ev.preventDefault();
        closeStudioModal(studioModalInput.value);
      }
    });
  }

  if (accountAvatarImg) {
    accountAvatarImg.addEventListener("error", () => {
      accountAvatarImg.hidden = true;
      if (accountAvatarFallback) accountAvatarFallback.hidden = false;
    });
  }

  // --- Utilities ---
  let toastTimer = null;
  function showToast(text, duration = 2200) {
    if (!studioToast) return;
    studioToast.textContent = text;
    studioToast.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => studioToast.classList.remove("show"), duration);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isMobileLeft() {
    return window.innerWidth <= 780;
  }

  function isOverlayRight() {
    return window.innerWidth <= 1080;
  }

  function closeAllMobileDrawers() {
    studioShell.classList.remove("mobile-left-open", "mobile-right-open");
    syncOverlayScrollLock();
  }

  function closeComposerPopover() {
    openPopoverKind = null;
    composerPopover.hidden = true;
    composerPopover.classList.remove("is-attach-menu");
    composerPopover.innerHTML = "";
    attachFileBtn?.classList.remove("active");
  }

  document.addEventListener("click", (ev) => {
    if (!openPopoverKind) return;
    const t = ev.target instanceof Element ? ev.target : null;
    if (t && (t.closest("#composerPopover") || t.closest("[data-popover-trigger]"))) return;
    closeComposerPopover();
  });

  // --- Single Crisp Android LRA Tactile Haptic (click-only so Android Chrome UserActivation always fires, 260ms lock = strictly 1 pulse) ---
  let lastHapticAt = 0;

  function haptic(kind = "tap") {
    if (hubSettings.hapticsEnabled === false) return false;
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return false;
    const now = Date.now();
    if (now - lastHapticAt < 260) return false;
    try {
      let duration = 30;
      if (kind === "medium" || kind === "success") duration = 38;
      else if (kind === "warn") duration = 55;
      const ok = navigator.vibrate(duration);
      if (ok !== false) {
        lastHapticAt = now;
        return true;
      }
    } catch (_) {}
    return false;
  }

  const HAPTIC_TARGET_SELECTOR =
    ".m3-switch, .m3-seg-btn, .m3-dropdown-btn, .m3-dropdown-opt, .rail-nav-item, .rail-new-btn, .filter-chip, .icon-button, .panel-icon-btn, .mcp-icon-btn, .attach-circle-btn, .voice-mic-btn, .voice-cancel-btn, .run-circle-btn, .modal-btn, .copy-chip-btn, .mcp-oauth-btn, .mcp-mini-btn, .account-default-pill, .history-filter-pill, .history-sync-btn, .account-footer-btn, .jump-fab, .mention-item, .mention-filter-btn, .popover-item-btn, .model-opt-btn, .history-item, .tw-head, .tw-thought-head:not(.is-static), .tw-step-group-head, .tw-step-row, .sys-card-header, .panel-details-summary, .starter-card";

  document.addEventListener(
    "click",
    (ev) => {
      const t = ev.target instanceof Element ? ev.target : null;
      if (t && t.closest(HAPTIC_TARGET_SELECTOR)) {
        haptic("tap");
      }
    },
    { capture: true, passive: true }
  );

  window.addEventListener(
    "resize",
    () => {
      syncRightToggleActiveState();
      renderComposerChips();
    },
    { passive: true }
  );

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      if (accountModalBackdrop && !accountModalBackdrop.hidden) {
        ev.preventDefault();
        accountModalBackdrop.hidden = true;
        syncOverlayScrollLock();
        return;
      }
      if (mcpModalBackdrop && !mcpModalBackdrop.hidden) {
        ev.preventDefault();
        mcpModalBackdrop.hidden = true;
        syncOverlayScrollLock();
        return;
      }
      if (activeModalResolver) {
        ev.preventDefault();
        closeStudioModal(null);
        return;
      }
      if (thinkingDropdownMenu && !thinkingDropdownMenu.hidden) {
        ev.preventDefault();
        closeThinkingDropdown();
        return;
      }
      if (mentionPopover && !mentionPopover.hidden) {
        ev.preventDefault();
        mentionPopover.hidden = true;
        return;
      }
      if (openPopoverKind) {
        closeComposerPopover();
      }
    }
  });

  openLeftBtn.addEventListener("click", () => {
    if (isMobileLeft()) {
      studioShell.classList.remove("mobile-right-open");
      studioShell.classList.add("mobile-left-open");
    } else {
      studioShell.classList.remove("left-collapsed");
    }
    syncOverlayScrollLock();
  });

  collapseLeftBtn.addEventListener("click", () => {
    if (isMobileLeft()) studioShell.classList.remove("mobile-left-open");
    else studioShell.classList.add("left-collapsed");
    syncOverlayScrollLock();
  });

  toggleRightBtn.addEventListener("click", () => {
    if (isOverlayRight()) {
      studioShell.classList.remove("mobile-left-open");
      studioShell.classList.toggle("mobile-right-open");
    } else {
      studioShell.classList.toggle("right-collapsed");
      toggleRightBtn.classList.toggle("active", !studioShell.classList.contains("right-collapsed"));
    }
    syncOverlayScrollLock();
  });

  closeRightBtn.addEventListener("click", () => {
    if (isOverlayRight()) studioShell.classList.remove("mobile-right-open");
    else {
      studioShell.classList.add("right-collapsed");
      toggleRightBtn.classList.remove("active");
    }
    syncOverlayScrollLock();
  });

  drawerBackdrop.addEventListener("click", closeAllMobileDrawers);

  // Prevent touch scroll bleed from open sidebars/modals onto underlying document chat
  let overlayLockTouchY = 0;
  document.addEventListener(
    "touchstart",
    (ev) => {
      if (ev.touches.length === 1) {
        overlayLockTouchY = ev.touches[0].clientY;
      }
    },
    { passive: true }
  );

  document.addEventListener(
    "touchmove",
    (ev) => {
      if (!document.body.classList.contains("overlay-lock") || ev.touches.length !== 1) return;
      const t = ev.target instanceof Element ? ev.target : null;
      const scroller = t
        ? t.closest(
            ".panel-scroll, .history-list, .account-chooser-list, .studio-modal-card, .m3-dropdown-menu"
          )
        : null;
      if (!scroller) {
        ev.preventDefault();
        return;
      }
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      if (maxScroll <= 1) {
        ev.preventDefault();
        return;
      }
      const curY = ev.touches[0].clientY;
      const dy = curY - overlayLockTouchY;
      if ((dy > 0 && scroller.scrollTop <= 0) || (dy < 0 && scroller.scrollTop >= maxScroll - 1)) {
        ev.preventDefault();
      }
    },
    { passive: false }
  );

  // --- 3-Way Appearance (System default / Light / Dark) + Reply/UI Style (Claude vs Studio) + Dynamic Status Bar Color ---
  const THEME_STORAGE_KEY = "aistudio_bridge_theme";
  const UI_STYLE_STORAGE_KEY = "aistudio_bridge_ui_style";
  const darkMediaQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  let currentThemePref = localStorage.getItem(THEME_STORAGE_KEY) || "auto";
  if (currentThemePref !== "light" && currentThemePref !== "dark" && currentThemePref !== "auto") {
    currentThemePref = "auto";
  }
  let currentUiStyle = localStorage.getItem(UI_STYLE_STORAGE_KEY) === "studio" ? "studio" : "claude";

  function syncThemeMetaAndControls(forceNotify = false) {
    const sysDark = Boolean(darkMediaQuery?.matches);
    const cssDark = String(getComputedStyle(document.documentElement).colorScheme || "").includes("dark");
    const resolvedDark =
      currentThemePref === "dark" ||
      (currentThemePref === "auto" && (sysDark || cssDark));
    const paletteDark = "#131314";
    const paletteLight = "#ffffff";
    const targetHex = resolvedDark ? paletteDark : paletteLight;
    const scheme = resolvedDark ? "dark" : "light";
    document.documentElement.style.colorScheme = scheme;
    document.documentElement.setAttribute("data-ui-style", currentUiStyle);
    if (metaColorScheme) metaColorScheme.setAttribute("content", scheme);
    if (appManifestLink) {
      const curHref = appManifestLink.getAttribute("href") || "/manifest.webmanifest";
      const baseHref = curHref.replace(/([?&])scheme=(?:dark|light)(&|$)/, (_, p1, p2) => (p2 ? p1 : "")).replace(/[?&]$/, "");
      appManifestLink.setAttribute("href", `${baseHref}${baseHref.includes("?") ? "&" : "?"}scheme=${scheme}`);
    }
    try {
      document.cookie = `gb_scheme=${scheme}; Path=/; Max-Age=31536000; SameSite=Lax`;
    } catch (_) {}

    const darkTagColor = currentThemePref === "light" ? paletteLight : paletteDark;
    const lightTagColor = currentThemePref === "dark" ? paletteDark : paletteLight;
    const nudgeColor = resolvedDark ? "#141416" : "#fefeff";
    if (forceNotify) {
      if (metaThemeColorDark) metaThemeColorDark.setAttribute("content", nudgeColor);
      if (metaThemeColorLight) metaThemeColorLight.setAttribute("content", nudgeColor);
      if (metaThemeColor) metaThemeColor.setAttribute("content", nudgeColor);
      requestAnimationFrame(() => {
        if (metaThemeColorDark) metaThemeColorDark.setAttribute("content", darkTagColor);
        if (metaThemeColorLight) metaThemeColorLight.setAttribute("content", lightTagColor);
        if (metaThemeColor) metaThemeColor.setAttribute("content", targetHex);
      });
    } else {
      if (metaThemeColorDark) metaThemeColorDark.setAttribute("content", darkTagColor);
      if (metaThemeColorLight) metaThemeColorLight.setAttribute("content", lightTagColor);
      if (metaThemeColor) metaThemeColor.setAttribute("content", targetHex);
    }
    if (appearanceModeSub) {
      appearanceModeSub.textContent =
        currentThemePref === "auto"
          ? "System default"
          : currentThemePref === "light"
          ? "Light"
          : "Dark";
    }
    themeSegGroup?.querySelectorAll("[data-theme-opt]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-theme-opt") === currentThemePref);
    });
    if (uiStyleSub) {
      uiStyleSub.textContent =
        currentUiStyle === "claude"
          ? "Claude · interleaved thoughts, tool cards & bubbles"
          : "Compact · folded single-line worklog tree";
    }
    uiStyleSegGroup?.querySelectorAll("[data-ui-style-opt]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-ui-style-opt") === currentUiStyle);
    });
  }

  function applyUiStyle(nextStyle, persistToHub = false) {
    currentUiStyle = nextStyle === "studio" ? "studio" : "claude";
    localStorage.setItem(UI_STYLE_STORAGE_KEY, currentUiStyle);
    syncThemeMetaAndControls(false);
    if (typeof chatColumn !== "undefined" && chatColumn && (currentMessages.length > 0 || activeRun)) {
      renderMessages();
    }
    if (persistToHub) {
      saveHubSettingsPatch(
        { uiStyle: currentUiStyle },
        currentUiStyle === "claude"
          ? "Reply format: Claude"
          : "Reply format: Compact tree"
      );
    }
  }

  function applyThemePref(pref) {
    currentThemePref = pref === "dark" || pref === "light" ? pref : "auto";
    if (currentThemePref === "dark" || currentThemePref === "light") {
      document.documentElement.setAttribute("data-theme", currentThemePref);
      localStorage.setItem(THEME_STORAGE_KEY, currentThemePref);
    } else {
      document.documentElement.removeAttribute("data-theme");
      localStorage.setItem(THEME_STORAGE_KEY, "auto");
    }
    syncThemeMetaAndControls();
  }
  applyThemePref(currentThemePref);

  darkMediaQuery?.addEventListener?.("change", () => {
    syncThemeMetaAndControls(true);
  });
  window.addEventListener("pageshow", () => syncThemeMetaAndControls(true));

  themeSegGroup?.addEventListener("click", (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-theme-opt]") : null;
    if (!btn) return;
    const pref = btn.getAttribute("data-theme-opt") || "auto";
    applyThemePref(pref);
    syncThemeMetaAndControls(true);
    const label = pref === "auto" ? "Appearance: System" : pref === "light" ? "Appearance: Light" : "Appearance: Dark";
    showToast(label, 1400);
  });

  uiStyleSegGroup?.addEventListener("click", (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-ui-style-opt]") : null;
    if (!btn) return;
    const next = btn.getAttribute("data-ui-style-opt") || "claude";
    if (next === currentUiStyle) return;
    applyUiStyle(next, true);
  });

  // --- Manual Sync Button Helper (Native Browser Pull-to-Refresh Left Completely Unblocked) ---
  let syncRefreshing = false;

  async function performFullSyncRefresh() {
    if (syncRefreshing) return;
    syncRefreshing = true;
    showToast("Syncing Chrome & MCP state…");

    try {
      const [freshState] = await Promise.all([
        api("/api/state"),
        invokeRemoteControl("probe", { action: "probe" }).catch(() => {}),
        api("/api/mcp/reload", { method: "POST" })
          .then((r) => {
            if (r.mcp) mcpSummaries = r.mcp;
            if (Array.isArray(r.mcpServers)) mcpServers = r.mcpServers;
            if (Array.isArray(r.mentions)) mentionCatalog = r.mentions;
          })
          .catch(() => {}),
      ]);

      if (freshState) {
        extensionState = freshState.extension || extensionState;
        mcpSummaries = freshState.mcp || mcpSummaries;
        if (Array.isArray(freshState.mcpServers)) mcpServers = freshState.mcpServers;
        if (Array.isArray(freshState.mentions)) mentionCatalog = freshState.mentions;
        if (freshState.hubSettings) hubSettings = freshState.hubSettings;
        setActiveRunsFromPayload(freshState);
        if (Array.isArray(freshState.conversations)) conversations = freshState.conversations;
      }

      // Refresh current conversation tail without auto-scraping Gemini Web sessions!
      if (currentConvId) {
        const activeConv = conversations.find((c) => c.id === currentConvId);
        if (activeConv?.aistudio_url && !activeRun && extensionState.connected) {
          const hyd = await api(`/api/conversations/${encodeURIComponent(currentConvId)}/hydrate`, {
            method: "POST",
          }).catch(() => null);
          if (hyd?.messages) {
            currentMessages = hyd.messages;
            if (hyd.hasBuildWorkspace) hydratedBuildWorkspaceIds.add(currentConvId);
            if (hyd.isTaskSession) knownTaskSessionIds.add(currentConvId);
          }
          if (hyd?.conversation) {
            const idx = conversations.findIndex((c) => c.id === currentConvId);
            if (idx >= 0) conversations[idx] = hyd.conversation;
          }
        } else {
          const convData = await api(`/api/conversations/${encodeURIComponent(currentConvId)}`).catch(() => null);
          if (convData?.messages) currentMessages = convData.messages;
        }
      }

      renderHistoryList();
      renderStudioChromeAndSettings();
      renderMessages();
      haptic("success");
      showToast("Synced latest state", 1600);
    } catch (err) {
      haptic("warn");
      showToast(err.message || "Sync failed", 2600);
    } finally {
      syncRefreshing = false;
    }
  }

  // --- Symmetric Horizontal Swipe Gestures ---
  // Swipe Right -> Close Right Sidebar (if open) OR Open Left Navigation Sidebar
  // Swipe Left  -> Close Left Sidebar (if open)  OR Open Right "Run settings" Sidebar
  let swipeStartX = 0;
  let swipeStartY = 0;
  let swipeStartTime = 0;
  let swipeTracking = false;

  function isInsideHorizontalScrollable(el) {
    let cur = el instanceof Element ? el : null;
    while (cur && cur !== document.body) {
      if (
        cur.matches(
          "input, textarea, select, [contenteditable='true'], pre, code, table, .prompt-chips-scroll, .attachment-strip, .m3-segmented"
        )
      ) {
        return true;
      }
      if (cur.scrollWidth > cur.clientWidth + 8) {
        const ox = window.getComputedStyle(cur).overflowX;
        if (ox === "auto" || ox === "scroll") return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  document.addEventListener(
    "touchstart",
    (ev) => {
      if (ev.touches.length !== 1) {
        swipeTracking = false;
        return;
      }
      if (
        (studioModalBackdrop && !studioModalBackdrop.hidden) ||
        (accountModalBackdrop && !accountModalBackdrop.hidden) ||
        (mcpModalBackdrop && !mcpModalBackdrop.hidden)
      ) {
        swipeTracking = false;
        return;
      }
      if (isInsideHorizontalScrollable(ev.target)) {
        swipeTracking = false;
        return;
      }
      swipeStartX = ev.touches[0].clientX;
      swipeStartY = ev.touches[0].clientY;
      swipeStartTime = Date.now();
      swipeTracking = true;
    },
    { passive: true }
  );

  document.addEventListener(
    "touchend",
    (ev) => {
      if (!swipeTracking || ev.changedTouches.length !== 1) return;
      swipeTracking = false;
      if (Date.now() - swipeStartTime > 950) return;

      const dx = ev.changedTouches[0].clientX - swipeStartX;
      const dy = ev.changedTouches[0].clientY - swipeStartY;
      if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.45) return;

      const leftOpen = studioShell.classList.contains("mobile-left-open");
      const rightOpen = studioShell.classList.contains("mobile-right-open");
      const targetEl = ev.target instanceof Element ? ev.target : null;

      if (dx > 0) {
        // Swipe Right
        if (rightOpen) {
          studioShell.classList.remove("mobile-right-open");
          syncOverlayScrollLock();
          haptic("tap");
        } else if (!leftOpen && !(targetEl && targetEl.closest(".left-rail"))) {
          if (isMobileLeft() && swipeStartX <= window.innerWidth * 0.82) {
            studioShell.classList.add("mobile-left-open");
            syncOverlayScrollLock();
            haptic("tap");
          } else if (!isMobileLeft() && studioShell.classList.contains("left-collapsed") && swipeStartX <= window.innerWidth * 0.5) {
            studioShell.classList.remove("left-collapsed");
            syncOverlayScrollLock();
            haptic("tap");
          }
        }
      } else {
        // Swipe Left
        if (leftOpen) {
          studioShell.classList.remove("mobile-left-open");
          syncOverlayScrollLock();
          haptic("tap");
        } else if (!rightOpen && !(targetEl && targetEl.closest(".right-panel"))) {
          if (isOverlayRight() && swipeStartX >= window.innerWidth * 0.18) {
            studioShell.classList.add("mobile-right-open");
            syncOverlayScrollLock();
            haptic("tap");
          } else if (!isOverlayRight() && studioShell.classList.contains("right-collapsed") && swipeStartX >= window.innerWidth * 0.5) {
            studioShell.classList.remove("right-collapsed");
            toggleRightBtn.classList.add("active");
            syncOverlayScrollLock();
            haptic("tap");
          }
        }
      }
    },
    { passive: true }
  );

  function setSwitchVisual(btn, checked, disabled = false, pending = false) {
    if (!btn) return;
    btn.setAttribute("aria-checked", checked ? "true" : "false");
    btn.disabled = Boolean(disabled);
    btn.classList.toggle("pending", Boolean(pending));
  }

  async function api(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (bridgeToken) headers.Authorization = `Bearer ${bridgeToken}`;
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      bridgeConnectionDetails.open = true;
      if (isOverlayRight()) studioShell.classList.add("mobile-right-open");
      else studioShell.classList.remove("right-collapsed");
      syncOverlayScrollLock();
      throw new Error("Valid access token (BRIDGE_TOKEN) required");
    }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // --- Exact Tagents Formatting Helpers ---
  function fmtWorkDuration(ms) {
    if (!ms || ms < 1000) return "<1s";
    const sec = Math.round(ms / 1000);
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return s === 0 ? `${m}m` : `${m}m ${s}s`;
  }

  function fmtExactDuration(ms) {
    if (!ms || ms <= 0) return "";
    if (ms < 1000) return `${Math.round(ms)}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    const m = Math.floor(ms / 60000);
    const s = Math.round((ms % 60000) / 1000);
    return `${m}m ${s}s`;
  }

  function compactCount(n) {
    if (!n || n <= 0) return "0";
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
    return String(n);
  }

  function estimateTextTokensClient(str) {
    const s = String(str || "");
    if (!s) return 0;
    let ascii = 0;
    let nonAscii = 0;
    for (let i = 0; i < s.length; i++) {
      if (s.charCodeAt(i) <= 0x7f) ascii += 1;
      else nonAscii += 1;
    }
    return Math.ceil(ascii / 3.6 + nonAscii / 1.5);
  }

  function computeActiveContextStatsClient(messages = []) {
    const list = Array.isArray(messages) ? messages : [];
    const lastMsg = list.length > 0 ? list[list.length - 1] : null;
    const isCurrentList = messages === currentMessages;
    const cacheKey = isCurrentList
      ? `${currentConvId || ""}:${list.length}:${lastMsg?.id || ""}:${lastMsg?.meta?.tokenCount || 0}`
      : "";
    if (cacheKey && cacheKey === cachedCtxStatsKey && cachedCtxStatsVal) {
      return cachedCtxStatsVal;
    }
    let lastCompactIdx = -1;
    let compactionCount = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i]?.meta?.isCompaction) {
        lastCompactIdx = i;
        compactionCount += 1;
      }
    }
    let activeTokens = 0;
    let messagesSinceCompact = 0;
    let latestOfficialTokens = 0;
    let deltaAfterOfficial = 0;
    const startIdx = lastCompactIdx >= 0 ? lastCompactIdx + 1 : 0;
    if (lastCompactIdx >= 0) {
      const cm = list[lastCompactIdx];
      activeTokens += Math.max(1200, Math.round(estimateTextTokensClient(cm?.content || "") * 2.1));
    }
    for (let i = startIdx; i < list.length; i++) {
      const m = list[i];
      if (!m) continue;
      messagesSinceCompact += 1;
      const msgTok = estimateTextTokensClient(m.content) + estimateTextTokensClient(m.meta?.thought || "") + 36;
      activeTokens += msgTok;
      const recTok = Number(m.meta?.tokenCount || 0);
      const recText = String(m.meta?.tokenText || "").trim();
      if (recTok > 0 && !recText.startsWith("~")) {
        latestOfficialTokens = recTok;
        deltaAfterOfficial = 0;
      } else if (latestOfficialTokens > 0) {
        deltaAfterOfficial += msgTok;
      }
    }
    if (latestOfficialTokens > 0) {
      activeTokens = Math.max(activeTokens, latestOfficialTokens + deltaAfterOfficial);
    }
    const out = { activeTokens, messagesSinceCompact, compactionCount };
    if (cacheKey) {
      cachedCtxStatsKey = cacheKey;
      cachedCtxStatsVal = out;
    }
    return out;
  }

  function plural(n, word) {
    if (n === 1) return `1 ${word}`;
    if (/(?:s|sh|ch|x|z)$/i.test(word)) return `${n} ${word}es`;
    return `${n} ${word}s`;
  }

  function thoughtPreview(text, maxChars = 84) {
    const src = String(text || "");
    if (!src.trim()) return "";
    // Prefer the LATEST "**Section Heading**" stage in multi-stage Build Max thoughts so the header
    // reflects current progress instead of remaining stuck on paragraph 1 from 25 minutes ago!
    const boldHeadings = Array.from(src.matchAll(/(?:^|\n)\s*\*\*([^*\n]{3,100})\*\*\s*(?=\n|$)/g));
    if (boldHeadings.length > 0) {
      const latestHeading = boldHeadings[boldHeadings.length - 1][1].replace(/\s+/g, " ").trim();
      if (latestHeading) {
        return latestHeading.length > maxChars ? latestHeading.slice(0, maxChars) + "…" : latestHeading;
      }
    }
    const lines = src.split("\n");
    for (let idx = lines.length - 1; idx >= 0; idx--) {
      let s = lines[idx].trim();
      s = s.replace(/^[#>*`\s-]+/, "");
      s = s.replace(/\*\*/g, "");
      s = s.replace(/\s+/g, " ").trim();
      if (!s) continue;
      if (s.length > maxChars) return s.slice(0, maxChars) + "…";
      return s;
    }
    return "";
  }

  function buildTurnWorkSummaryText(modelName, durationMs, nSteps, nThoughts) {
    const label = (modelName || "").trim();
    const parts = [];
    if (label && durationMs > 0) {
      parts.push(`${label} worked for ${fmtWorkDuration(durationMs)}`);
    } else if (label) {
      parts.push(`${label} worked`);
    } else if (durationMs > 0) {
      parts.push(`Worked for ${fmtWorkDuration(durationMs)}`);
    } else {
      parts.push("Worked");
    }
    if (nSteps > 0) parts.push(plural(nSteps, "step"));
    if (nThoughts > 0) parts.push(plural(nThoughts, "thought"));
    return parts.join(" · ");
  }

  function formatRelativeTime(ts) {
    if (!ts) return "";
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return "now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
    return `${Math.floor(diffSec / 86400)}d`;
  }

  function formatClockTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function formatDateBucket(ts) {
    if (!ts) return "Recent";
    const d = new Date(ts);
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startYesterday = startToday - 86400_000;
    const startWeek = startToday - 6 * 86400_000;
    if (ts >= startToday) return "Today";
    if (ts >= startYesterday) return "Yesterday";
    if (ts >= startWeek) return "Previous 7 days";
    return d.toLocaleDateString([], { month: "short", year: "numeric" });
  }

  function formatDatePillLabel(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const datePart = d.toLocaleDateString([], { month: "short", day: "numeric" });
    return sameDay ? `Today · ${datePart}` : datePart;
  }

  function stripMcpCallFences(raw) {
    const src = String(raw || "");
    const hadCall = /@@MCP-CALL@@|@@MCP-[A-Z_-]*$/.test(src);
    let out = src
      .replace(/```[a-zA-Z0-9_+.-]*\s*@@MCP-CALL@@[\s\S]*?(?:@@END-MCP-CALL@@|@@END_MCP_CALL@@|@@\/MCP-CALL@@)\s*```/g, "")
      .replace(/```[a-zA-Z0-9_+.-]*\s*@@MCP-CALL@@[\s\S]*$/g, "")
      .replace(/```[a-zA-Z0-9_+.-]*\s*@@MCP-[A-Z_-]*$/g, "")
      .replace(/@@MCP-CALL@@[\s\S]*?(?:@@END-MCP-CALL@@|@@END_MCP_CALL@@|@@\/MCP-CALL@@)/g, "")
      .replace(/@@MCP-CALL@@[\s\S]*$/g, "")
      .replace(/@@MCP-[A-Z_-]*$/g, "")
      .replace(/```(?:json|jsonl)?\s*```/gi, "")
      .trim();
    if (hadCall && out.length > 0 && out.replace(/[\s`*_~.|,;，。！？、:：\-]/g, "").length <= 2) {
      out = "";
    }
    return out;
  }

  function extractKeyArgSummary(server, tool, args) {
    if (!args || typeof args !== "object") return "";
    if (server === "executor" && tool === "call" && args.calls) {
      const list = Array.isArray(args.calls) ? args.calls : [args.calls];
      const names = list
        .map((c) =>
          String(c?.path || "")
            .replace(/^tools\[["']?/, "")
            .replace(/["']?\]\./, ".")
            .replace(/^tools\./, "")
        )
        .filter(Boolean);
      const firstIn = list[0]?.input?.input || list[0]?.input || {};
      let sub = "";
      for (const k of ["query", "target", "name", "path", "action"]) {
        if (firstIn && typeof firstIn[k] === "string" && firstIn[k]) {
          sub = ` · ${firstIn[k].slice(0, 34)}`;
          break;
        }
      }
      if (Array.isArray(firstIn?.ids)) {
        sub = ` · ids=[${firstIn.ids.join(",")}]`;
      }
      return names.join(", ") + sub;
    }

    if (Array.isArray(args.paths) && args.paths.length > 0) {
      return args.paths.join(", ").slice(0, 68);
    }

    const priorityKeys = [
      "toolSummary",
      "Path",
      "path",
      "cwd",
      "query",
      "pattern",
      "url",
      "action",
      "CommandLine",
      "command",
      "code",
    ];
    for (const k of priorityKeys) {
      if (args[k] !== undefined && args[k] !== null && args[k] !== "") {
        let val = typeof args[k] === "string" ? args[k].replace(/\s+/g, " ").trim() : JSON.stringify(args[k]);
        if (val.length > 64) val = val.slice(0, 64) + "…";
        return k === "toolSummary" || k === "Path" || k === "path" || k === "cwd" ? val : `${k}: ${val}`;
      }
    }

    const entries = Object.entries(args);
    if (entries.length === 0) return "";
    const [k, v] = entries[0];
    let valStr = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : JSON.stringify(v);
    if (valStr && valStr.length > 56) valStr = valStr.slice(0, 56) + "…";
    return `${k}: ${valStr}`;
  }

  function unwrapToolOutput(content) {
    const str = String(content || "").trim();
    if (!str.startsWith("@@MCP-RESULT@@")) return str;
    const inner = str
      .replace(/^@@MCP-RESULT@@\s*/, "")
      .replace(/\s*@@END-MCP-RESULT@@$/, "");
    try {
      const parsed = JSON.parse(inner);
      return typeof parsed.result === "string"
        ? parsed.result
        : typeof parsed.error === "string"
        ? parsed.error
        : JSON.stringify(parsed, null, 2);
    } catch (_) {
      return str;
    }
  }

  // --- Safe Zero-Dependency GFM Markdown Renderer ---
  function formatInlineMarkdown(escapedLine) {
    const inlineCodes = [];
    let s = escapedLine.replace(/`([^`]+)`/g, (_, code) => {
      const idx = inlineCodes.push(`<code class="inline-code">${code}</code>`) - 1;
      return `\x00IC${idx}\x00`;
    });

    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

    return s.replace(/\x00IC(\d+)\x00/g, (_, i) => inlineCodes[Number(i)] || "");
  }

  const BUILD_TODO_HEAD_ICON_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M5.1 5.65l1.15 1.15 2.15-2.2M10.1 5.6h1.65M5.2 10.2h6.55" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  const BUILD_TODO_STATUS_SVGS = {
    done: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="var(--ok-soft)" stroke="currentColor" stroke-width="1.45"/><path d="M5.3 8.15l1.8 1.85 3.65-3.8" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    "in-progress": `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-opacity="0.24" stroke-width="1.55"/><path class="build-todo-spin-arc" d="M8 1.75A6.25 6.25 0 0 1 14.25 8" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/><circle cx="8" cy="8" r="2.05" fill="currentColor"/></svg>`,
    "not-started": `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.05" fill="none" stroke="currentColor" stroke-width="1.35" stroke-dasharray="2.4 2.05"/></svg>`,
    failed: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="var(--err-soft)" stroke="currentColor" stroke-width="1.45"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/></svg>`,
    skipped: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.05" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M5.5 8h5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  };

  const BUILD_TODO_STATUS_RE =
    /^([\s\S]+?)(?:\s*[·•—–-]\s*|\s+)?(In progress|Not started|Done|Completed|Cancelled|Canceled|Skipped|Failed|Blocked)$/;
  const BUILD_TODO_STANDALONE_STATUS_RE =
    /^(In progress|Not started|Done|Completed|Cancelled|Canceled|Skipped|Failed|Blocked)$/;
  const BUILD_TODO_GLUED_RE =
    /\S(?:In progress|Not started|Done|Completed|Cancelled|Canceled|Skipped|Failed|Blocked)$/;

  function classifyBuildTodoStatus(rawStatus) {
    if (rawStatus === "In progress") return { statusKey: "in-progress", badgeLabel: "In progress" };
    if (rawStatus === "Not started") return { statusKey: "not-started", badgeLabel: "Not started" };
    if (rawStatus === "Done" || rawStatus === "Completed") return { statusKey: "done", badgeLabel: "Done" };
    if (rawStatus === "Failed" || rawStatus === "Blocked") return { statusKey: "failed", badgeLabel: rawStatus };
    return {
      statusKey: "skipped",
      badgeLabel: rawStatus === "Canceled" ? "Cancelled" : rawStatus,
    };
  }

  function parseBuildTodoLine(rawLine, nextRawLine = "") {
    const m = String(rawLine || "").match(/^\s*(\d+)\.\s+(.+?)\s*$/);
    if (!m) return null;
    const num = parseInt(m[1], 10) || 1;
    const body = m[2];
    const inlineMatch = body.match(BUILD_TODO_STATUS_RE);
    if (inlineMatch) {
      const title = inlineMatch[1].trim();
      if (!title) return null;
      const rawStatus = inlineMatch[2];
      const { statusKey, badgeLabel } = classifyBuildTodoStatus(rawStatus);
      return {
        num,
        title,
        statusKey,
        badgeLabel,
        isGlued: BUILD_TODO_GLUED_RE.test(body),
        consumedLines: 1,
      };
    }
    const nextTrim = String(nextRawLine || "").trim();
    const standaloneMatch = nextTrim ? nextTrim.match(BUILD_TODO_STANDALONE_STATUS_RE) : null;
    if (standaloneMatch) {
      const title = body.trim();
      if (!title) return null;
      const { statusKey, badgeLabel } = classifyBuildTodoStatus(standaloneMatch[1]);
      return {
        num,
        title,
        statusKey,
        badgeLabel,
        isGlued: false,
        consumedLines: 2,
      };
    }
    return null;
  }

  function extractConsecutiveBuildTodos(lines, startIndex) {
    const items = [];
    let idx = startIndex;
    while (idx < lines.length) {
      const parsed = parseBuildTodoLine(lines[idx], idx + 1 < lines.length ? lines[idx + 1] : "");
      if (parsed) {
        items.push(parsed);
        idx += parsed.consumedLines;
        continue;
      }
      if (
        items.length > 0 &&
        lines[idx].trim() === "" &&
        idx + 1 < lines.length &&
        parseBuildTodoLine(lines[idx + 1], idx + 2 < lines.length ? lines[idx + 2] : "")
      ) {
        idx++;
        continue;
      }
      break;
    }
    const isConfirmedBuildTodo =
      items.length >= 2 ||
      (items.length === 1 &&
        items[0].num === 1 &&
        (items[0].isGlued || items[0].statusKey === "in-progress" || items[0].statusKey === "not-started"));
    return isConfirmedBuildTodo ? { items, nextIndex: idx } : null;
  }

  function isUnfinishedBuildTodoBlock(rawText) {
    const t = String(rawText || "").trim();
    if (!t || t.length > 1400) return false;
    return /(?:^|\n)\s*1\.\s+[\s\S]{0,1200}?(?:In progress|Not started)\s*(?=\n|$)/.test(t);
  }

  function renderBuildTodoCardHtml(items) {
    const total = items.length;
    const doneCount = items.filter((t) => t.statusKey === "done" || t.statusKey === "skipped").length;
    const failedCount = items.filter((t) => t.statusKey === "failed").length;
    const activeItem = items.find((t) => t.statusKey === "in-progress") || null;
    const allDone = total > 0 && doneCount === total && failedCount === 0;
    const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

    const seed = `${total}:${items[0]?.title || ""}`.replace(/\s+/g, " ").trim().slice(0, 48);
    const todoKey = `todo:${seed}`;
    const isOpen = uiExpandState.has(todoKey) ? uiExpandState.get(todoKey) : true;
    const collapsedCls = isOpen ? "" : "collapsed";
    const stateCls = allDone ? "is-complete" : activeItem ? "is-active" : "";
    const collapsedPreview = activeItem
      ? activeItem.title
      : allDone
      ? "All tasks completed"
      : items.find((t) => t.statusKey !== "done")?.title || "";

    const rowsHtml = items
      .map(
        (item) => `
          <div class="build-todo-item is-${item.statusKey}" role="listitem">
            <span class="build-todo-icon is-${item.statusKey}">${
              BUILD_TODO_STATUS_SVGS[item.statusKey] || BUILD_TODO_STATUS_SVGS["not-started"]
            }</span>
            <span class="build-todo-title">${formatInlineMarkdown(escapeHtml(item.title))}</span>
            <span class="build-todo-badge is-${item.statusKey}">${escapeHtml(item.badgeLabel)}</span>
          </div>
        `
      )
      .join("");

    return `
      <div class="build-todo-card ${collapsedCls} ${stateCls}" data-role="claude.todo-card" data-expand-key="${escapeHtml(todoKey)}">
        <button type="button" class="build-todo-head" data-toggle-expand="${escapeHtml(todoKey)}">
          <span class="build-todo-head-left">
            <span class="build-todo-cat ${stateCls}">${BUILD_TODO_HEAD_ICON_SVG}</span>
            <span class="build-todo-heading">Tasks</span>
            <span class="build-todo-count">${doneCount}/${total}</span>
            ${
              collapsedPreview
                ? `<span class="build-todo-collapsed-preview">${escapeHtml(collapsedPreview)}</span>`
                : ""
            }
          </span>
          <span class="build-todo-head-right">
            <span class="build-todo-meter" aria-hidden="true">
              <span class="build-todo-meter-fill ${stateCls}" style="width:${pct}%"></span>
            </span>
            ${CHEVRON_SVG}
          </span>
        </button>
        <div class="build-todo-body">
          <div class="build-todo-list" role="list">${rowsHtml}</div>
        </div>
      </div>
    `;
  }

  const BUILD_ASK_HEAD_ICON_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.4A1.65 1.65 0 0 1 4.15 1.75h7.7A1.65 1.65 0 0 1 13.5 3.4v5.7a1.65 1.65 0 0 1-1.65 1.65H6.6l-3.15 2.5v-2.5H4.15A1.65 1.65 0 0 1 2.5 9.1V3.4z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M5.4 5.35h5.2M5.4 7.75h3.5" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>`;

  const askCardRegistry = new Map();

  function extractBuildAskQuestionsBlock(lines, startIndex) {
    const questions = [];
    let idx = startIndex;
    while (idx < lines.length) {
      const qMatch = String(lines[idx] || "").match(/^\s*(\d+)\.\s+\*\*(.+?)\*\*(?:\s*\*\((Multi-select)\)\*)?\s*$/i);
      if (!qMatch) {
        if (questions.length > 0 && lines[idx].trim() === "" && idx + 1 < lines.length && /^\s*\d+\.\s+\*\*/.test(lines[idx + 1])) {
          idx++;
          continue;
        }
        break;
      }
      const qTitle = qMatch[2].trim();
      const isMulti = Boolean(qMatch[3]);
      let scan = idx + 1;
      const options = [];
      while (scan < lines.length) {
        const optLine = String(lines[scan] || "");
        const optMatch = optLine.match(/^\s*-\s+\[\s*[xX ]?\s*\]\s+(.+?)\s*$/);
        if (optMatch) {
          let rawOpt = optMatch[1].trim();
          let recommended = false;
          if (/\*\(Recommended\)\*\s*$/i.test(rawOpt)) {
            recommended = true;
            rawOpt = rawOpt.replace(/\s*\*\(Recommended\)\*\s*$/i, "").trim();
          }
          if (rawOpt) options.push({ label: rawOpt, recommended });
          scan++;
          continue;
        }
        break;
      }
      if (options.length < 2) break;
      questions.push({ num: parseInt(qMatch[1], 10) || questions.length + 1, question: qTitle, isMulti, options });
      idx = scan;
    }
    return questions.length > 0 ? { questions, nextIndex: idx } : null;
  }

  function renderBuildAskCardHtml(questions) {
    const seed = `${questions.length}:${questions[0]?.question || ""}`.replace(/\s+/g, " ").trim().slice(0, 56);
    const askKey = `ask:${seed}`;
    askCardRegistry.set(askKey, questions);

    if (!askCardSelections.has(askKey)) {
      const defaults = questions.map((q) => {
        const recIdx = q.options.findIndex((o) => o.recommended);
        const pick = recIdx >= 0 ? recIdx : 0;
        return q.isMulti ? [pick] : pick;
      });
      askCardSelections.set(askKey, { picks: defaults, note: "" });
    }
    const selState = askCardSelections.get(askKey);

    const qBlocksHtml = questions
      .map((q, qIdx) => {
        const curPick = selState.picks[qIdx];
        const optsHtml = q.options
          .map((opt, oIdx) => {
            const selected = Array.isArray(curPick) ? curPick.includes(oIdx) : curPick === oIdx;
            return `
              <button
                type="button"
                class="build-ask-opt ${selected ? "is-selected" : ""}"
                data-ask-select="${escapeHtml(askKey)}"
                data-q-idx="${qIdx}"
                data-opt-idx="${oIdx}"
                data-is-multi="${q.isMulti ? "1" : "0"}"
              >
                <span class="build-ask-radio ${q.isMulti ? "is-multi" : ""}" aria-hidden="true"></span>
                <span class="build-ask-opt-text">${formatInlineMarkdown(escapeHtml(opt.label))}</span>
                ${opt.recommended ? `<span class="build-ask-rec-pill">Recommended</span>` : ""}
              </button>
            `;
          })
          .join("");
        return `
          <div class="build-ask-q">
            <div class="build-ask-q-title">
              <span class="build-ask-q-num">${qIdx + 1}.</span>
              <span>${formatInlineMarkdown(escapeHtml(q.question))}</span>
            </div>
            <div class="build-ask-opts">${optsHtml}</div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="build-ask-card" data-role="claude.ask-card" data-ask-card="${escapeHtml(askKey)}">
        <div class="build-ask-head">
          <span class="build-ask-cat">${BUILD_ASK_HEAD_ICON_SVG}</span>
          <span class="build-ask-heading">Clarifying questions</span>
          <span class="build-ask-count">${plural(questions.length, "question")}</span>
        </div>
        <div class="build-ask-body">${qBlocksHtml}</div>
        <div class="build-ask-foot">
          <input
            type="text"
            class="build-ask-note"
            data-ask-note="${escapeHtml(askKey)}"
            value="${escapeHtml(selState.note || "")}"
            placeholder="Additional notes or custom answer (optional)…"
          />
          <button type="button" class="build-ask-submit" data-ask-submit="${escapeHtml(askKey)}">Submit answers</button>
        </div>
      </div>
    `;
  }

  const BUILD_PLAN_HEAD_ICON_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.35 1.9A1.35 1.35 0 0 1 4.7 0.55h4.75L13.1 4.2v9.9a1.35 1.35 0 0 1-1.35 1.35h-7.05A1.35 1.35 0 0 1 3.35 14.1V1.9z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M9.35 0.7v3.6h3.6M5.45 7.1h5.6M5.45 9.65h5.6M5.45 12.2h3.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  const MD_CALLOUT_ICONS = {
    note: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M8 7.2v3.9M8 4.85h.01" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    tip: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8a4.35 4.35 0 0 0-2.6 7.84c.42.32.68.81.68 1.34v.47h3.84v-.47c0-.53.26-1.02.68-1.34A4.35 4.35 0 0 0 8 1.8z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M6.4 13.45h3.2" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>`,
    important: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.85 14.15 8 8 14.15 1.85 8 8 1.85z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M8 5.1v3.4M8 10.85h.01" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    warning: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.1 14.2 13.3H1.8L8 2.1z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M8 6.2v3.3M8 11.55h.01" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    caution: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M8 4.8v3.7M8 10.95h.01" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  };

  const MD_CALLOUT_LABELS = {
    note: "Note",
    tip: "Tip",
    important: "Important",
    warning: "Warning",
    caution: "Caution",
  };

  function renderBuildPlanCardHtml(planBodyHtml, rawPlanMd, hasApproval) {
    const seed = String(rawPlanMd || "approval")
      .replace(/^#+\s*/m, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 56);
    const planKey = `plan:${seed || "active"}`;
    const isOpen = uiExpandState.has(planKey) ? Boolean(uiExpandState.get(planKey)) : true;
    const collapsedCls = isOpen ? "" : "collapsed";
    const savedNote = planNoteDrafts.get(planKey) || "";
    const copyBtnHtml = rawPlanMd
      ? `<button type="button" class="copy-chip-btn build-plan-copy-btn" data-copy-id="${registerCopyPayload(rawPlanMd)}">Copy plan</button>`
      : "";

    const approvalFootHtml = hasApproval
      ? `
        <div class="build-plan-foot" data-plan-approval-foot="1">
          <div class="build-plan-foot-hint">Approve to start implementation, or enter feedback to revise the plan.</div>
          <div class="build-plan-foot-controls">
            <input
              type="text"
              class="build-plan-note"
              data-plan-note="${escapeHtml(planKey)}"
              value="${escapeHtml(savedNote)}"
              placeholder="Add revision notes or questions (optional)…"
            />
            <div class="build-plan-actions">
              <button type="button" class="build-plan-btn is-reject" data-plan-action="reject" data-plan-key="${escapeHtml(planKey)}">Reject</button>
              <button type="button" class="build-plan-btn is-revise ${savedNote.trim() ? "has-note" : ""}" data-plan-action="revise" data-plan-key="${escapeHtml(planKey)}">Revise plan</button>
              <button type="button" class="build-plan-btn is-proceed" data-plan-action="proceed" data-plan-key="${escapeHtml(planKey)}">Proceed</button>
            </div>
          </div>
        </div>
      `
      : "";

    return `
      <div class="build-plan-card ${collapsedCls}" data-role="claude.plan-card" data-expand-key="${escapeHtml(planKey)}">
        <div class="build-plan-head">
          <button type="button" class="build-plan-head-toggle" data-toggle-expand="${escapeHtml(planKey)}">
            <span class="build-plan-cat">${BUILD_PLAN_HEAD_ICON_SVG}</span>
            <span class="build-plan-heading">Implementation plan</span>
            ${hasApproval ? `<span class="build-plan-status-pill">Ready for review</span>` : ""}
            <span class="build-plan-chevron">${CHEVRON_SVG}</span>
          </button>
          ${copyBtnHtml}
        </div>
        ${planBodyHtml ? `<div class="build-plan-body prose">${planBodyHtml}</div>` : ""}
        ${approvalFootHtml}
      </div>
    `;
  }

  function renderMarkdown(rawText, sharedCodeStore = null) {
    const cleaned = stripMcpCallFences(rawText).replace(/\r\n/g, "\n");
    if (!cleaned) return "";

    const store = sharedCodeStore || { html: [], raw: [] };
    const restoreRawCodeFences = (str) =>
      String(str || "").replace(/@@CODEBLOCK_(\d+)@@/g, (_, n) => store.raw[Number(n)] || "");

    const withPlaceholders = cleaned.replace(/```([a-zA-Z0-9_+.-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const cleanCode = code.replace(/\n$/, "");
      const label = escapeHtml(lang || "code");
      const html = `<div class="studio-code-card"><div class="studio-code-head"><span>${label}</span><button type="button" class="copy-chip-btn" data-copy-code="1">Copy</button></div><pre><code>${escapeHtml(cleanCode)}</code></pre></div>`;
      const idx = store.html.push(html) - 1;
      store.raw[idx] = `\`\`\`${lang || ""}\n${cleanCode}\n\`\`\``;
      return `\n@@CODEBLOCK_${idx}@@\n`;
    });

    const lines = withPlaceholders.split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      if (trimmed === ":::build-plan-doc") {
        i++;
        const planInnerLines = [];
        while (i < lines.length && lines[i].trim() !== ":::build-plan-end") {
          planInnerLines.push(lines[i]);
          i++;
        }
        if (i < lines.length && lines[i].trim() === ":::build-plan-end") {
          i++;
        }
        let scanAfter = i;
        while (scanAfter < lines.length && lines[scanAfter].trim() === "") {
          scanAfter++;
        }
        let hasApproval = false;
        if (scanAfter < lines.length && lines[scanAfter].trim() === ":::build-plan-approval") {
          hasApproval = true;
          i = scanAfter + 1;
        }
        const planInnerJoined = planInnerLines.join("\n").trim();
        const planBodyHtml = planInnerJoined ? renderMarkdown(planInnerJoined, store) : "";
        const rawPlanMd = restoreRawCodeFences(planInnerJoined);
        out.push(renderBuildPlanCardHtml(planBodyHtml, rawPlanMd, hasApproval));
        continue;
      }

      if (trimmed === ":::build-plan-approval") {
        i++;
        out.push(renderBuildPlanCardHtml("", "", true));
        continue;
      }

      if (trimmed === ":::build-plan-end") {
        i++;
        continue;
      }

      const cbMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
      if (cbMatch) {
        out.push(store.html[Number(cbMatch[1])] || "");
        i++;
        continue;
      }

      if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
        out.push("<hr />");
        i++;
        continue;
      }

      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        out.push(`<h${level}>${formatInlineMarkdown(escapeHtml(headingMatch[2].trim()))}</h${level}>`);
        i++;
        continue;
      }

      if (
        trimmed.includes("|") &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const parseRow = (r) =>
          r
            .trim()
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => formatInlineMarkdown(escapeHtml(c.trim())));
        const headers = parseRow(lines[i]);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
          rows.push(parseRow(lines[i]));
          i++;
        }
        const thHtml = headers.map((h) => `<th>${h}</th>`).join("");
        const tbHtml = rows
          .map((r) => `<tr>${headers.map((_, cIdx) => `<td>${r[cIdx] ?? ""}</td>`).join("")}</tr>`)
          .join("");
        out.push(`<div class="table-scroll"><table class="studio-table"><thead><tr>${thHtml}</tr></thead><tbody>${tbHtml}</tbody></table></div>`);
        continue;
      }

      if (trimmed.startsWith(">")) {
        const rawQLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          rawQLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        const alertMatch = (rawQLines[0] || "").trim().match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i);
        if (alertMatch) {
          const kind = alertMatch[1].toLowerCase();
          const bodyJoined = rawQLines.slice(1).join("\n").trim();
          const bodyHtml = bodyJoined ? renderMarkdown(bodyJoined, store) : "";
          out.push(
            `<div class="md-callout is-${kind}" role="note"><div class="md-callout-head">${
              MD_CALLOUT_ICONS[kind] || MD_CALLOUT_ICONS.note
            }<span>${MD_CALLOUT_LABELS[kind] || "Note"}</span></div><div class="md-callout-body">${bodyHtml}</div></div>`
          );
          continue;
        }
        const qLines = rawQLines.map((ql) => formatInlineMarkdown(escapeHtml(ql)));
        out.push(`<blockquote>${qLines.join("<br />")}</blockquote>`);
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length) {
          if (/^\s*[-*+]\s+/.test(lines[i])) {
            const itemParts = [formatInlineMarkdown(escapeHtml(lines[i].replace(/^\s*[-*+]\s+/, "")))];
            i++;
            while (
              i < lines.length &&
              lines[i].trim() !== "" &&
              /^\s{2,}\S/.test(lines[i]) &&
              !/^\s*[-*+]\s+/.test(lines[i]) &&
              !/^\s*\d+\.\s+/.test(lines[i])
            ) {
              itemParts.push(formatInlineMarkdown(escapeHtml(lines[i].trim())));
              i++;
            }
            items.push(`<li>${itemParts.join("<br />")}</li>`);
            continue;
          }
          if (lines[i].trim() === "" && i + 1 < lines.length && /^\s*[-*+]\s+/.test(lines[i + 1])) {
            i++;
            continue;
          }
          break;
        }
        out.push(`<ul>${items.join("")}</ul>`);
        continue;
      }

      const todoBlock = extractConsecutiveBuildTodos(lines, i);
      if (todoBlock) {
        out.push(renderBuildTodoCardHtml(todoBlock.items));
        i = todoBlock.nextIndex;
        continue;
      }

      const askBlock = extractBuildAskQuestionsBlock(lines, i);
      if (askBlock) {
        out.push(renderBuildAskCardHtml(askBlock.questions));
        i = askBlock.nextIndex;
        continue;
      }

      const olStartMatch = line.match(/^\s*(\d+)\.(?:\s+(.*))?$/);
      if (olStartMatch && (olStartMatch[2] !== undefined || (i + 1 < lines.length && lines[i + 1].trim() !== ""))) {
        const startNum = parseInt(olStartMatch[1], 10) || 1;
        const items = [];
        while (i < lines.length) {
          const m = lines[i].match(/^\s*(\d+)\.(?:\s+(.*))?$/);
          if (m) {
            const itemParts = [];
            if (m[2] !== undefined && m[2].trim() !== "") {
              itemParts.push(formatInlineMarkdown(escapeHtml(m[2])));
            }
            i++;
            while (itemParts.length === 0 && i < lines.length && lines[i].trim() === "") {
              i++;
            }
            while (
              i < lines.length &&
              lines[i].trim() !== "" &&
              !/^\s*\d+\.(?:\s+|$)/.test(lines[i]) &&
              !/^(#{1,4})\s+/.test(lines[i]) &&
              !/^@@CODEBLOCK_\d+@@$/.test(lines[i].trim()) &&
              (itemParts.length === 0 || /^\s{2,}\S/.test(lines[i]) || /^\s*[-*+]\s+/.test(lines[i]))
            ) {
              const subLine = lines[i].trim();
              if (/^[-*+]\s+/.test(subLine)) {
                itemParts.push(`• ${formatInlineMarkdown(escapeHtml(subLine.replace(/^[-*+]\s+/, "")))}`);
              } else {
                itemParts.push(formatInlineMarkdown(escapeHtml(subLine)));
              }
              i++;
            }
            if (itemParts.length > 0) {
              items.push(`<li>${itemParts.join("<br />")}</li>`);
            }
            continue;
          }
          if (lines[i].trim() === "" && i + 1 < lines.length && /^\s*\d+\.(?:\s+|$)/.test(lines[i + 1])) {
            i++;
            continue;
          }
          break;
        }
        if (items.length > 0) {
          out.push(`<ol${startNum > 1 ? ` start="${startNum}"` : ""}>${items.join("")}</ol>`);
          continue;
        }
      }

      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !/^@@CODEBLOCK_\d+@@$/.test(lines[i].trim()) &&
        !/^:::build-plan-(?:doc|end|approval)$/.test(lines[i].trim()) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !lines[i].trim().startsWith(">") &&
        !/^---+$/.test(lines[i].trim())
      ) {
        pLines.push(formatInlineMarkdown(escapeHtml(lines[i])));
        i++;
      }
      out.push(`<p>${pLines.join("<br />")}</p>`);
    }

    return out.join("");
  }

  // --- Model / Submode / Tools Helpers ---
  function modelToSlug(name) {
    return String(name || "gemini-4-neon")
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, "-")
      .replace(/^-|-$/g, "");
  }

  function getActiveProvider() {
    const activeConv = conversations.find((c) => c.id === currentConvId);
    if (activeRun?.provider) return activeRun.provider;
    if (activeConv?.provider === "gemini" || activeConv?.provider === "aistudio") {
      return activeConv.provider;
    }
    if (extensionState?.provider === "gemini" || extensionState?.provider === "aistudio") {
      return extensionState.provider;
    }
    return "aistudio";
  }

  function getActiveMode(prov = getActiveProvider()) {
    if (prov === "gemini") return "chat";
    const activeConv = conversations.find((c) => c.id === currentConvId);
    if (activeConv && activeConv.provider !== "gemini" && (activeConv.mode === "chat" || activeConv.mode === "apps")) {
      return activeConv.mode;
    }
    const provInfo = extensionState?.providers?.aistudio || {};
    const m = extensionState?.mode || provInfo.mode;
    return m === "apps" ? "apps" : "chat";
  }

  function isBuildOnlySubMode(val) {
    return /^(?:default|plan|max)(?:\s+mode)?$/i.test(String(val || "").trim());
  }

  function getEffectiveChatSubMode(prov, subModes) {
    const list = Array.isArray(subModes) && subModes.length > 0 ? subModes : prov === "gemini" ? GEMINI_THINKING_LEVELS : CHAT_THINKING_LEVELS;
    const raw = String(extensionState?.subMode || "").trim();
    if (!raw || /^minimal$/i.test(raw) || isBuildOnlySubMode(raw)) {
      return list.includes("High") ? "High" : list[0];
    }
    const matched = list.find((x) => x.toLowerCase() === raw.toLowerCase());
    return matched || (list.includes("High") ? "High" : list[0]);
  }

  function normalizeBuildSubMode(raw) {
    const s = String(raw || "").replace(/\s+mode$/i, "").trim();
    if (/^max$/i.test(s)) return "Max";
    if (/^plan$/i.test(s)) return "Plan";
    return "Default";
  }

  function getAvailableModelsList() {
    const ext = extensionState || {};
    const prov = getActiveProvider();
    const activeMode = getActiveMode(prov);
    const fallbackDefault = prov === "gemini" ? "Gemini Pro" : "Gemini 4 Neon";
    const activeModel = ext.model || fallbackDefault;
    const models =
      ext.availableModels && ext.availableModels.length > 0
        ? ext.availableModels
        : prov === "gemini"
        ? DEFAULT_MODELS_GEMINI
        : activeMode === "chat"
        ? DEFAULT_MODELS_CHAT
        : DEFAULT_MODELS_APPS;
    const norm = (s) => String(s || "").replace(/(?:\s+|(?<=[a-z0-9]))New(?:\b|\s.*$)/, "").toLowerCase().replace(/^gemini\s+4\s+/i, "gemini ").trim(); const seen = new Set(); const out = []; for (const m of [...models, activeModel]) { const k = norm(m); if (k && !seen.has(k)) { seen.add(k); out.push(m); } } return out;
  }

  function normalizeSubModesForMode(mode, rawList, provider = "aistudio") {
    if (provider === "gemini") {
      return [...GEMINI_THINKING_LEVELS];
    }
    if (mode === "chat") {
      const cleaned = (rawList || [])
        .map((x) => String(x || "").trim())
        .filter((x) => x && !/^minimal$/i.test(x) && !isBuildOnlySubMode(x));
      if (cleaned.length === 0) return [...CHAT_THINKING_LEVELS];
      const rank = new Map(CHAT_THINKING_LEVELS.map((v, idx) => [v.toLowerCase(), idx]));
      return Array.from(new Set(cleaned)).sort((a, b) => {
        const ra = rank.has(a.toLowerCase()) ? rank.get(a.toLowerCase()) : 99;
        const rb = rank.has(b.toLowerCase()) ? rank.get(b.toLowerCase()) : 99;
        return ra - rb;
      });
    }
    return [...BUILD_SUBMODES];
  }

  function countEnabledMcpTools() {
    const disabledSrv = new Set(hubSettings.disabledMcpServers || []);
    const disabledTools = new Set(hubSettings.disabledMcpTools || []);
    let enabled = 0;
    let total = 0;
    for (const srv of mcpServers || []) {
      const list = srv.tools || [];
      total += list.length;
      if (disabledSrv.has(srv.name)) continue;
      for (const t of list) {
        if (!disabledTools.has(`${srv.name}:${t.name}`)) enabled += 1;
      }
    }
    if (total === 0 && mcpSummaries.length > 0) {
      total = mcpSummaries.reduce((acc, s) => acc + (s.toolCount || 0), 0);
      enabled = total;
    }
    return { enabled, total };
  }

  function getActiveModel(prov = getActiveProvider()) {
    const conv = conversations.find((c) => c.id === currentConvId);
    if (conv && conv.model) return conv.model;
    const ext = extensionState || {};
    return ext.model || (prov === "gemini" ? "Gemini Pro" : "Gemini 4 Neon");
  }

  // --- Upward-Anchored Composer Popovers ---
  function renderOpenComposerPopover() {
    if (!openPopoverKind) {
      composerPopover.hidden = true;
      composerPopover.classList.remove("is-attach-menu");
      attachFileBtn?.classList.remove("active");
      return;
    }
    composerPopover.classList.toggle("is-attach-menu", openPopoverKind === "attach");
    attachFileBtn?.classList.toggle("active", openPopoverKind === "attach");

    if (openPopoverKind === "attach") {
      composerPopover.innerHTML = `
        <button type="button" class="popover-item-btn attach-pop-item" data-pop-attach="photos">
          <span class="attach-pop-lead">
            <svg class="attach-pop-svg" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/>
              <circle cx="8.5" cy="9.5" r="1.6" fill="currentColor"/>
              <path d="M4 17l4.8-4.6a1.4 1.4 0 0 1 2 0L14 15.5l2.3-2.2a1.4 1.4 0 0 1 2 0L20 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <span class="popover-item-main">
              <span class="popover-item-title">Photos</span>
              <span class="popover-item-sub">Choose images from gallery</span>
            </span>
          </span>
        </button>
        <button type="button" class="popover-item-btn attach-pop-item" data-pop-attach="camera">
          <span class="attach-pop-lead">
            <svg class="attach-pop-svg" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h1.9l1.2-1.6a1.5 1.5 0 0 1 1.2-.6h2.4a1.5 1.5 0 0 1 1.2.6L15.6 5h1.9A2.5 2.5 0 0 1 20 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-10Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
              <circle cx="12" cy="12.5" r="3.3" fill="none" stroke="currentColor" stroke-width="1.8"/>
            </svg>
            <span class="popover-item-main">
              <span class="popover-item-title">Camera</span>
              <span class="popover-item-sub">Take a photo directly</span>
            </span>
          </span>
        </button>
        <button type="button" class="popover-item-btn attach-pop-item" data-pop-attach="files">
          <span class="attach-pop-lead">
            <svg class="attach-pop-svg" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M14 3H7a2.5 2.5 0 0 0-2.5 2.5v13A2.5 2.5 0 0 0 7 21h10a2.5 2.5 0 0 0 2.5-2.5V8.5L14 3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
              <path d="M14 3v5.5h5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
            </svg>
            <span class="popover-item-main">
              <span class="popover-item-title">Files</span>
              <span class="popover-item-sub">Code, docs, PDFs, or archives</span>
            </span>
          </span>
        </button>
      `;
      composerPopover.hidden = false;
      return;
    }

    const ext = extensionState || {};
    const prov = getActiveProvider();
    const mode = getActiveMode(prov);
    const activeModel = getActiveModel(prov);

    if (openPopoverKind === "model") {
      const models = getAvailableModelsList();
      composerPopover.innerHTML = `
        <div class="popover-section-title">Select model</div>
        ${models
          .map(
            (m) => `
            <button type="button" class="popover-item-btn ${m === activeModel ? "selected" : ""}" data-pop-model="${escapeHtml(m)}">
              <span class="popover-item-main">
                <span class="popover-item-title">${escapeHtml(m)}</span>
                <span class="popover-item-sub">${escapeHtml(modelToSlug(m))}</span>
              </span>
              ${m === activeModel ? "<span>✓</span>" : ""}
            </button>
          `
          )
          .join("")}
      `;
      composerPopover.hidden = false;
      return;
    }

    if (openPopoverKind === "submode") {
      const subModes = normalizeSubModesForMode(mode, ext.availableSubModes, prov);
      const curSub =
        mode === "apps" && prov === "aistudio"
          ? normalizeBuildSubMode(ext.subMode || "Max")
          : getEffectiveChatSubMode(prov, subModes);

      if (mode === "apps" && prov === "aistudio") {
        const buildSteps = ["Default", "Plan", "Max"];
        const stepIdx = Math.max(0, buildSteps.indexOf(curSub));
        const descMap = {
          Default: "Standard interactive Build assistant",
          Plan: "Drafts an architectural plan before coding",
          Max: "Work longer for better results",
        };
        composerPopover.innerHTML = `
          <div class="build-rainbow-card in-popover" data-pop-build-card="1" data-step="${stepIdx}">
            <div class="build-rainbow-labels">
              <button type="button" class="build-rainbow-lbl ${stepIdx === 0 ? "active" : ""}" data-pop-submode="Default">DEFAULT</button>
              <button type="button" class="build-rainbow-lbl ${stepIdx === 1 ? "active" : ""}" data-pop-submode="Plan">PLAN</button>
              <button type="button" class="build-rainbow-lbl ${stepIdx === 2 ? "active" : ""}" data-pop-submode="Max">MAX</button>
            </div>
            <div class="build-rainbow-track-wrap">
              <div class="build-rainbow-track">
                <span class="build-rainbow-fill"></span>
                <span class="build-rainbow-tick t0"></span>
                <span class="build-rainbow-tick t1"></span>
                <span class="build-rainbow-tick t2"></span>
                <span class="build-rainbow-thumb"></span>
              </div>
              <input class="build-rainbow-range" data-pop-build-range="1" type="range" min="0" max="2" step="1" value="${stepIdx}" aria-label="Build agent mode slider" />
            </div>
            <div class="build-rainbow-foot">
              <div class="build-rainbow-title" data-pop-build-title="1">${escapeHtml(curSub)} mode</div>
              <div class="build-rainbow-desc" data-pop-build-desc="1">${escapeHtml(descMap[curSub] || "")}</div>
            </div>
          </div>
        `;
        composerPopover.hidden = false;
        return;
      }

      composerPopover.innerHTML = `
        <div class="popover-section-title">Thinking level</div>
        ${subModes
          .map(
            (sm) => `
            <button type="button" class="popover-item-btn ${sm.toLowerCase() === String(curSub || "").toLowerCase() ? "selected" : ""}" data-pop-submode="${escapeHtml(sm)}">
              <span class="popover-item-main">
                <span class="popover-item-title">${escapeHtml(sm)}</span>
                <span class="popover-item-sub">${escapeHtml(THINKING_HINTS[sm] || "")}</span>
              </span>
              ${sm.toLowerCase() === String(curSub || "").toLowerCase() ? "<span>✓</span>" : ""}
            </button>
          `
          )
          .join("")}
      `;
      composerPopover.hidden = false;
      return;
    }

    if (openPopoverKind === "tools") {
      const disabledSrv = new Set(hubSettings.disabledMcpServers || []);
      const nativeSection =
        prov === "aistudio" && mode === "chat"
          ? `
          <div class="popover-section-title">Google Native Tools</div>
          <div class="popover-switch-row">
            <span class="popover-item-main">
              <span class="popover-item-title">Grounding with Google Search</span>
              <span class="popover-item-sub">Live web search citations</span>
            </span>
            <button type="button" class="m3-switch" role="switch" aria-checked="${ext.nativeTools?.googleSearch ? "true" : "false"}" data-pop-native="googleSearch"></button>
          </div>
          <div class="popover-switch-row">
            <span class="popover-item-main">
              <span class="popover-item-title">URL context</span>
              <span class="popover-item-sub">Browse URLs in prompt</span>
            </span>
            <button type="button" class="m3-switch" role="switch" aria-checked="${ext.nativeTools?.urlContext ? "true" : "false"}" data-pop-native="urlContext"></button>
          </div>
          <div class="popover-switch-row">
            <span class="popover-item-main">
              <span class="popover-item-title">Code execution</span>
              <span class="popover-item-sub">Python sandbox</span>
            </span>
            <button type="button" class="m3-switch" role="switch" aria-checked="${ext.nativeTools?.codeExecution ? "true" : "false"}" data-pop-native="codeExecution"></button>
          </div>
        `
          : "";

      const mcpRows = (mcpServers || [])
        .map((srv) => {
          const on = !disabledSrv.has(srv.name);
          const count = (srv.tools || []).length;
          const canOAuth = srv.authType !== "none" && srv.authType !== "headers" && srv.authType !== "bearer";
          const hasSavedAuth = Boolean(srv.hasOAuthToken || srv.hasBearerToken);
          const needsSignIn = Boolean(srv.authRequired) || (!srv.connected && canOAuth && !hasSavedAuth && !srv.error);
          const needsReconnect = !needsSignIn && !srv.connected && Boolean(srv.error);
          const subText = srv.authRequired
            ? "Sign in required"
            : srv.error
            ? `Reconnecting (${count} tools)`
            : `Connected · ${count} tools`;
          return `
            <div class="popover-switch-row">
              <span class="popover-item-main">
                <span class="popover-item-title">${escapeHtml(srv.name)}</span>
                <span class="popover-item-sub" style="${srv.error ? "color:var(--err)" : "color:var(--ok)"}">${escapeHtml(subText)}</span>
              </span>
              ${
                needsSignIn
                  ? `<button type="button" class="mcp-oauth-btn" data-pop-oauth="${escapeHtml(srv.name)}">Sign in</button>`
                  : needsReconnect
                  ? `<button type="button" class="mcp-oauth-btn" data-pop-reload="${escapeHtml(srv.name)}">Reconnect</button>`
                  : `<button type="button" class="m3-switch" role="switch" aria-checked="${on ? "true" : "false"}" data-pop-mcp-srv="${escapeHtml(srv.name)}"></button>`
              }
            </div>
          `;
        })
        .join("");

      composerPopover.innerHTML = `
        ${nativeSection}
        <div class="popover-section-title">Remote MCP Servers</div>
        ${mcpRows || '<div style="padding:8px 12px;font-size:12px;color:var(--text-muted)">No MCP servers configured</div>'}
        <button type="button" class="popover-footer-link" data-pop-open-settings="1">Manage / add MCP servers &amp; tools →</button>
      `;
      composerPopover.hidden = false;
    }
  }

  composerPopover.addEventListener("click", async (ev) => {
    const el = ev.target instanceof Element ? ev.target : null;
    if (!el) return;

    const attachChoice = el.closest("[data-pop-attach]");
    if (attachChoice) {
      const modeChoice = attachChoice.getAttribute("data-pop-attach");
      closeComposerPopover();
      if (modeChoice === "photos") {
        (imagePickerInput || filePickerInput)?.click();
      } else if (modeChoice === "camera") {
        (cameraPickerInput || imagePickerInput || filePickerInput)?.click();
      } else {
        filePickerInput?.click();
      }
      return;
    }

    const modelBtn = el.closest("[data-pop-model]");
    if (modelBtn) {
      const m = modelBtn.getAttribute("data-pop-model");
      closeComposerPopover();
      const currentModel = getActiveModel();
      if (m && m !== currentModel) {
        const prov = getActiveProvider();
        const targetMode = getActiveMode(prov);
        const conv = conversations.find((c) => c.id === currentConvId);
        const prev = currentModel;
        if (conv) conv.model = m;
        else extensionState.model = m;
        if (activeRun && activeRun.conversationId === currentConvId) {
          activeRun.model = m;
          const liveAuthor = chatFeed?.querySelector('.turn-block[data-is-live="1"] .claude-reply-author');
          if (liveAuthor) liveAuthor.textContent = String(m).replace(/\s*\((?:Preview|Experimental)\)\s*$/i, "");
        }
        renderStudioChromeAndSettings();
        renderQuotaCountdown();
        await invokeRemoteControl(
          "model",
          { action: "select_model", provider: prov, targetMode, model: m, ...(currentConvId ? { conversationId: currentConvId } : {}) },
          `Model: ${m}`,
          () => {
            if (conv) conv.model = prev;
            else extensionState.model = prev;
          }
        );
      }
      return;
    }

    const subBtn = el.closest("[data-pop-submode]");
    if (subBtn) {
      const sm = subBtn.getAttribute("data-pop-submode");
      closeComposerPopover();
      if (sm) {
        const prov = getActiveProvider();
        const targetMode = getActiveMode(prov);
        const prev = extensionState.subMode;
        extensionState.subMode = sm;
        renderStudioChromeAndSettings();
        await invokeRemoteControl(
          "submode",
          { action: "select_submode", provider: prov, targetMode, subMode: sm },
          `Set to ${sm}`,
          () => {
            extensionState.subMode = prev;
          }
        );
      }
      return;
    }

    const natBtn = el.closest("[data-pop-native]");
    if (natBtn) {
      const k = natBtn.getAttribute("data-pop-native");
      const labels = {
        googleSearch: "Google Search Grounding",
        urlContext: "URL context",
        codeExecution: "Code execution",
      };
      await toggleNativeTool(k, labels[k] || k);
      renderOpenComposerPopover();
      return;
    }

    const popOauthBtn = el.closest("[data-pop-oauth]");
    if (popOauthBtn) {
      const srvName = popOauthBtn.getAttribute("data-pop-oauth");
      closeComposerPopover();
      if (srvName) startMcpOAuthLogin(srvName);
      return;
    }

    const popReloadBtn = el.closest("[data-pop-reload]");
    if (popReloadBtn) {
      const srvName = popReloadBtn.getAttribute("data-pop-reload");
      if (!srvName) return;
      popReloadBtn.disabled = true;
      popReloadBtn.textContent = "Reconnecting…";
      try {
        const res = await api(`/api/mcp/servers/${encodeURIComponent(srvName)}/reload`, { method: "POST" });
        if (res.mcp) mcpSummaries = res.mcp;
        if (Array.isArray(res.mcpServers)) mcpServers = res.mcpServers;
        renderStudioChromeAndSettings();
        renderOpenComposerPopover();
        if (res.server?.connected) {
          haptic("success");
          showToast(`Reconnected ${srvName} (${res.server.toolCount} tools)`);
        } else {
          showToast(res.server?.error || `${srvName} still unreachable`, 3000);
        }
      } catch (err) {
        showToast(err.message || "Reconnect failed", 2800);
        renderOpenComposerPopover();
      }
      return;
    }

    const srvBtn = el.closest("[data-pop-mcp-srv]");
    if (srvBtn) {
      const name = srvBtn.getAttribute("data-pop-mcp-srv");
      const set = new Set(hubSettings.disabledMcpServers || []);
      if (set.has(name)) set.delete(name);
      else set.add(name);
      await saveHubSettingsPatch(
        { disabledMcpServers: Array.from(set) },
        `${name}: ${set.has(name) ? "Disabled" : "Enabled"}`
      );
      renderOpenComposerPopover();
      return;
    }

    if (el.closest("[data-pop-open-settings]")) {
      closeComposerPopover();
      if (isOverlayRight()) studioShell.classList.add("mobile-right-open");
      else {
        studioShell.classList.remove("right-collapsed");
        toggleRightBtn.classList.add("active");
      }
      syncOverlayScrollLock();
      mcpServersContainer.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });

  // Smooth live preview + commit for the Build 3-step rainbow slider inside the bottom composer popover
  const BUILD_STEP_NAMES = ["Default", "Plan", "Max"];
  const BUILD_STEP_DESCS = {
    Default: "Standard interactive Build assistant",
    Plan: "Drafts an architectural plan before coding",
    Max: "Work longer for better results",
  };

  composerPopover.addEventListener("input", (ev) => {
    const range = ev.target instanceof HTMLInputElement && ev.target.hasAttribute("data-pop-build-range") ? ev.target : null;
    if (!range) return;
    const idx = Math.max(0, Math.min(2, Number(range.value) || 0));
    const card = range.closest("[data-pop-build-card]");
    if (!card) return;
    const name = BUILD_STEP_NAMES[idx] || "Default";
    card.setAttribute("data-step", String(idx));
    card.querySelectorAll("[data-pop-submode]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-pop-submode") === name);
    });
    const titleEl = card.querySelector("[data-pop-build-title]");
    const descEl = card.querySelector("[data-pop-build-desc]");
    if (titleEl) titleEl.textContent = `${name} mode`;
    if (descEl) descEl.textContent = BUILD_STEP_DESCS[name] || "";
  });

  composerPopover.addEventListener("change", async (ev) => {
    const range = ev.target instanceof HTMLInputElement && ev.target.hasAttribute("data-pop-build-range") ? ev.target : null;
    if (!range) return;
    const idx = Math.max(0, Math.min(2, Number(range.value) || 0));
    const sm = BUILD_STEP_NAMES[idx] || "Default";
    haptic("light");
    const prev = extensionState.subMode;
    extensionState.subMode = sm;
    renderStudioChromeAndSettings();
    renderMessages();
    setTimeout(() => closeComposerPopover(), 160);
    await invokeRemoteControl(
      "submode",
      { action: "select_submode", provider: "aistudio", targetMode: "apps", subMode: sm },
      `Build mode: ${sm}`,
      () => {
        extensionState.subMode = prev;
      }
    );
  });

  const STREAM_QUIET_NOTICE_MS = 3 * 60 * 1000;
  const STREAM_STALL_WARN_MS = 8 * 60 * 1000;
  let stopAndResumeInFlight = false;

  function getActiveRunStallMs() {
    if (!activeRun || activeRun.reconnecting) return 0;
    if (activeRun.phase === "compacting" || activeRun.phase === "tool") return 0;
    if (runningTools.length > 0 || (Array.isArray(activeRun.activeTools) && activeRun.activeTools.length > 0)) {
      return 0;
    }
    const lastTs = Number(activeRun.lastActivityAt || activeRun.startedAt || 0);
    if (!lastTs) return 0;
    return Math.max(0, Date.now() - lastTs);
  }

  function getActiveRunIdleInfo() {
    if (!activeRun) return { idleMs: 0, tone: "ok", label: "", showStopResume: false };
    if (activeRun.reconnecting) {
      return { idleMs: 0, tone: "quiet", label: "reconnecting…", showStopResume: false };
    }
    const hasInFlightTool =
      runningTools.length > 0 || (Array.isArray(activeRun.activeTools) && activeRun.activeTools.length > 0);
    if (hasInFlightTool || activeRun.phase === "tool") {
      return { idleMs: 0, tone: "ok", label: "tool active", showStopResume: false };
    }
    if (activeRun.phase === "compacting") {
      return { idleMs: 0, tone: "ok", label: "compacting", showStopResume: false };
    }
    const lastTs = Number(activeRun.lastActivityAt || activeRun.startedAt || 0);
    const idleMs = lastTs > 0 ? Math.max(0, Date.now() - lastTs) : 0;
    if (idleMs >= STREAM_STALL_WARN_MS) {
      const mins = Math.max(1, Math.floor(idleMs / 60000));
      return { idleMs, tone: "stalled", label: `stalled ${mins}m — no output`, showStopResume: true };
    }
    if (idleMs >= STREAM_QUIET_NOTICE_MS) {
      return { idleMs, tone: "quiet", label: `no new output ${fmtWorkDuration(idleMs)}`, showStopResume: false };
    }
    if (idleMs >= 15000) {
      return { idleMs, tone: "muted", label: `updated ${fmtWorkDuration(idleMs)} ago`, showStopResume: false };
    }
    return { idleMs, tone: "ok", label: "active now", showStopResume: false };
  }

  async function triggerStopAndResume() {
    if (stopAndResumeInFlight || !activeRun) return;
    const convId = activeRun.conversationId || currentConvId;
    if (!convId) return;
    stopAndResumeInFlight = true;
    renderAlertBanner();
    try {
      await api("/api/cancel", {
        method: "POST",
        body: JSON.stringify({ conversationId: convId }),
      });
      const waitStart = Date.now();
      while (Date.now() - waitStart < 7000) {
        syncActiveRunAlias();
        if (!activeRun || activeRun.conversationId !== convId) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      await reconcileActiveConversationMessages();
      syncActiveRunAlias();
      if (!activeRun || activeRun.conversationId !== convId) {
        setPromptText("Continue from where you left off.");
        await sendCurrentPrompt();
        showToast("Stopped stalled stream and resumed", 2600);
      } else {
        showToast("Stop requested — send Continue once idle", 2800);
      }
    } catch (err) {
      showToast(err.message || "Failed to stop and resume", 3000);
    } finally {
      stopAndResumeInFlight = false;
      renderAlertBanner();
    }
  }

  function renderAlertBanner() {
    const ext = extensionState || {};

    if (activeRun && activeRun.reconnecting) {
      statusAlertBanner.className = "status-alert-banner tone-warn";
      statusAlertBanner.hidden = false;
      statusAlertBanner.innerHTML = `<span class="alert-inline-row">${WIFI_OFF_SVG}<span class="alert-inline-text">Reconnecting (120s grace active)…</span></span>`;
      return;
    }

    const stallMs = getActiveRunStallMs();
    if (stallMs >= STREAM_STALL_WARN_MS) {
      const mins = Math.max(1, Math.floor(stallMs / 60000));
      statusAlertBanner.className = "status-alert-banner tone-warn is-stalled";
      statusAlertBanner.hidden = false;
      statusAlertBanner.innerHTML = `
        <span class="alert-inline-row" title="No new thought, prose, or tool activity for ${mins}m — AI Studio stream may be hung">
          ${WARN_SVG}
          <span class="alert-inline-text">Stream stalled (${mins}m idle)</span>
          <button type="button" class="alert-action-btn" data-alert-action="stop-and-resume" ${
            stopAndResumeInFlight ? "disabled" : ""
          }>${stopAndResumeInFlight ? "Resuming…" : "Stop & Resume"}</button>
        </span>
      `;
      return;
    }

    if (ext.connected && ext.legacyMcpDetected) {
      statusAlertBanner.className = "status-alert-banner tone-warn";
      statusAlertBanner.hidden = false;
      statusAlertBanner.innerHTML = `<span class="alert-inline-row">${WARN_SVG}<span class="alert-inline-text" title="Disable old MCP SuperAssistant G extension in chrome://extensions">Legacy MCP extension conflict</span></span>`;
      return;
    }

    if (ext.connected && (ext.mode === "chat" || ext.provider === "gemini") && ext.temporaryChat) {
      statusAlertBanner.className = "status-alert-banner";
      statusAlertBanner.hidden = false;
      statusAlertBanner.innerHTML = `
        <span class="alert-inline-row" title="Your conversation won’t be saved automatically">
          ${INCOGNITO_SVG}
          <span class="alert-inline-text">Temporary chat</span>
          <button type="button" class="alert-action-btn" data-alert-action="disable-temp-chat">Turn off</button>
        </span>
      `;
      return;
    }

    statusAlertBanner.hidden = true;
    statusAlertBanner.innerHTML = "";
  }

  statusAlertBanner.addEventListener("click", async (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-alert-action]") : null;
    if (!btn) return;
    const action = btn.getAttribute("data-alert-action");
    if (action === "disable-temp-chat") {
      await invokeRemoteControl(
        "tempchat",
        { action: "disable_temporary_chat", provider: getActiveProvider() },
        "Turned off Temporary chat"
      );
      return;
    }
    if (action === "stop-and-resume") {
      await triggerStopAndResume();
    }
  });

  function renderMcpServersPanel() {
    const { enabled, total } = countEnabledMcpTools();
    const anyError = (mcpServers || []).some((s) => Boolean(s.error));
    enabledMcpSummary.textContent = `${enabled}/${total} MCP`;
    enabledMcpSummary.className = `mcp-count-pill ${anyError ? "warn" : "accent"}`;

    const disabledSrv = new Set(hubSettings.disabledMcpServers || []);
    const disabledTools = new Set(hubSettings.disabledMcpTools || []);
    const anySrvEnabled = (mcpServers || []).some((s) => !disabledSrv.has(s.name));
    if (mcpToggleAllBtn) {
      mcpToggleAllBtn.classList.toggle("is-on", anySrvEnabled);
      const toggleHint = anySrvEnabled ? "Disable all MCP servers" : "Enable all MCP servers & tools";
      mcpToggleAllBtn.title = toggleHint;
      mcpToggleAllBtn.setAttribute("aria-label", toggleHint);
      mcpToggleAllBtn.setAttribute("aria-pressed", anySrvEnabled ? "true" : "false");
    }

    if (!mcpServers || mcpServers.length === 0) {
      mcpServersContainer.innerHTML = `
        <div style="font-size:12px;color:var(--text-muted);padding:10px;border:1px dashed var(--border-card);border-radius:10px;text-align:center">
          No remote MCP servers configured. Click "+" above to connect one.
        </div>
      `;
      return;
    }

    mcpServersContainer.innerHTML = mcpServers
      .map((srv) => {
        const srvEnabled = !disabledSrv.has(srv.name);
        const tools = srv.tools || [];
        const enabledInSrv = srvEnabled
          ? tools.filter((t) => !disabledTools.has(`${srv.name}:${t.name}`)).length
          : 0;
        const hasErr = Boolean(srv.error);
        const needsAuth = Boolean(srv.authRequired);
        const canOAuth = srv.authType !== "none" && srv.authType !== "headers" && srv.authType !== "bearer";
        const hasSavedAuth = Boolean(srv.hasOAuthToken || srv.hasBearerToken);
        const isConnected = Boolean(srv.connected) && !needsAuth && !hasErr;
        const showSignInBtn = canOAuth && (needsAuth || (!srv.connected && !hasSavedAuth && !hasErr));
        const showReconnectBtn = !isConnected && hasErr && !showSignInBtn;
        const expanded = uiExpandState.get(`mcp-srv:${srv.name}`) === true;

        let urlShort = srv.url || "";
        try {
          const u = new URL(srv.url);
          urlShort = `${u.host}${u.pathname}`;
        } catch (_) {}

        let countPillHtml = `<span class="mcp-count-pill ${isConnected && srvEnabled ? "ok" : ""}">${enabledInSrv}/${tools.length}</span>`;
        if (needsAuth) {
          countPillHtml = `<span class="mcp-count-pill err">Sign in required</span>`;
        } else if (hasErr && tools.length === 0) {
          countPillHtml = `<span class="mcp-count-pill err">Offline</span>`;
        }

        const statusDotCls = isConnected ? "ok" : hasErr || needsAuth ? "err" : "warn";
        const statusDotTitle = isConnected ? "Connected" : needsAuth ? "Sign in required" : "Offline";

        const authBannerHtml =
          hasErr || showSignInBtn
            ? `
              <div class="mcp-auth-banner">
                <span class="mcp-auth-msg">${escapeHtml(
                  srv.error || "Authorization required to load tools from this MCP server."
                )}</span>
                ${
                  showSignInBtn
                    ? `<button type="button" class="mcp-oauth-btn" data-oauth-srv="${escapeHtml(srv.name)}">Sign in</button>`
                    : showReconnectBtn
                    ? `<button type="button" class="mcp-oauth-btn" data-reload-srv="${escapeHtml(srv.name)}">Reconnect</button>`
                    : ""
                }
              </div>
            `
            : "";

        const toolRows = tools
          .map((t) => {
            const key = `${srv.name}:${t.name}`;
            const checked = srvEnabled && !disabledTools.has(key);
            const desc = String(t.description || "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 96);
            return `
              <label class="mcp-tool-check-row">
                <input
                  type="checkbox"
                  data-mcp-tool="${escapeHtml(key)}"
                  ${checked ? "checked" : ""}
                  ${!srvEnabled ? "disabled" : ""}
                />
                <span>
                  <span class="mcp-tool-check-name">${escapeHtml(t.name)}</span>
                  ${desc ? `<span class="mcp-tool-check-desc">${escapeHtml(desc)}</span>` : ""}
                </span>
              </label>
            `;
          })
          .join("");

        return `
          <div class="mcp-server-card ${expanded ? "expanded" : ""} ${hasErr ? "has-error" : ""}" data-srv-card="${escapeHtml(srv.name)}">
            <div class="mcp-server-head">
              <button type="button" class="mcp-server-title-btn" data-toggle-srv-expand="${escapeHtml(srv.name)}">
                <span class="tw-chevron" style="${expanded ? "transform:rotate(90deg)" : ""}"><svg viewBox="0 0 24 24"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg></span>
                <span class="status-dot ${statusDotCls}" title="${statusDotTitle}"></span>
                <span>${escapeHtml(srv.name)}</span>
                ${countPillHtml}
              </button>
              <button
                type="button"
                class="m3-switch"
                role="switch"
                aria-checked="${srvEnabled ? "true" : "false"}"
                data-toggle-srv-switch="${escapeHtml(srv.name)}"
              ></button>
            </div>
            ${authBannerHtml}
            <div class="mcp-action-bar">
              ${
                isConnected
                  ? `<span class="mcp-status-inline ok">${
                      getActiveProvider() === "gemini" &&
                      hubSettings.geminiPreferNativeMcp !== false &&
                      (srv.name === "executor" || srv.name === "gemini-workspace")
                        ? "Native · 1x quota"
                        : "Connected"
                    }</span>`
                  : `<span class="mcp-status-inline err">${needsAuth ? "Not signed in" : "Disconnected"}</span>`
              }
              <span class="mcp-url-hint" title="${escapeHtml(srv.url || "")}">${escapeHtml(urlShort)}</span>
              <span class="mcp-mini-actions">
                <button type="button" class="mcp-icon-btn" data-reload-srv="${escapeHtml(srv.name)}" title="Refresh ${escapeHtml(srv.name)} tools" aria-label="Refresh ${escapeHtml(srv.name)}">${REFRESH_SVG}</button>
                <button type="button" class="mcp-icon-btn" data-edit-srv="${escapeHtml(srv.name)}" title="Edit ${escapeHtml(srv.name)}" aria-label="Edit ${escapeHtml(srv.name)}">${EDIT_SVG}</button>
              </span>
            </div>
            <div class="mcp-tools-list">${toolRows || '<div style="font-size:11.5px;color:var(--text-muted)">No tools loaded yet (check connection or sign in above).</div>'}</div>
          </div>
        `;
      })
      .join("");
  }

  function isCurrentSessionGeminiTask() {
    if (getActiveProvider() !== "gemini") return false;
    if (currentConvId && knownTaskSessionIds.has(currentConvId)) return true;
    if (!extensionState?.isTaskSession) return false;
    const activeConv = conversations.find((c) => c.id === currentConvId);
    if (!activeConv?.aistudio_url || !extensionState.url) return Boolean(extensionState.isTaskSession);
    const mA = String(activeConv.aistudio_url).match(/\/app\/([A-Za-z0-9_-]+)/);
    const mB = String(extensionState.url).match(/\/app\/([A-Za-z0-9_-]+)/);
    return Boolean(mA && mB && mA[1] === mB[1]);
  }

  function renderComposerChips() {
    const ext = extensionState || {};
    const prov = getActiveProvider();
    const mode = getActiveMode(prov);
    const model = getActiveModel(prov);
    const subModes = normalizeSubModesForMode(mode, ext.availableSubModes, prov);
    const sub =
      mode === "apps" && prov === "aistudio"
        ? normalizeBuildSubMode(ext.subMode || "Max")
        : getEffectiveChatSubMode(prov, subModes);
    const isTaskSess = isCurrentSessionGeminiTask();

    if (openPopoverKind === "tools" || (isTaskSess && openPopoverKind === "submode")) {
      closeComposerPopover();
    }

    const displayModel = model.replace(/\s*\((?:Preview|Experimental)\)\s*$/i, "");

    const chips = [
      `<button type="button" class="filter-chip ${openPopoverKind === "model" ? "active-chip" : ""}" data-popover-trigger="model" title="Select model (${escapeHtml(model)})">
        ${GEMINI_COLOR_SPARK_SVG}
        <span>${escapeHtml(displayModel)}</span>
        ${CARET_DOWN_SVG}
      </button>`,
    ];

    if (!isTaskSess) {
      chips.push(
        `<button type="button" class="filter-chip ${openPopoverKind === "submode" ? "active-chip" : ""}" data-popover-trigger="submode" title="${mode === "chat" ? "Thinking level" : "Build agent mode (Default / Plan / Max)"}">
          <span>${escapeHtml(sub)}</span>
          ${CARET_DOWN_SVG}
        </button>`
      );
    }

    composerChips.innerHTML = chips.join("");
    if (openPopoverKind) renderOpenComposerPopover();
  }

  function closeThinkingDropdown() {
    if (thinkingDropdownMenu) thinkingDropdownMenu.hidden = true;
    if (thinkingDropdownBtn) thinkingDropdownBtn.setAttribute("aria-expanded", "false");
  }

  function renderStudioChromeAndSettings() {
    syncActiveRunAlias();
    const ext = extensionState || {};
    const isRunning = Boolean(activeRun);
    const activeProvider = getActiveProvider();
    const activeMode = getActiveMode(activeProvider);
    const isBuildMode = activeProvider === "aistudio" && activeMode === "apps";
    const provLabel = activeProvider === "gemini" ? "Gemini Web" : "AI Studio";
    const activeModel = getActiveModel(activeProvider);
    const offline = !ext.connected && !ext.reconnecting;

    // Top-left brand & document title: always "Gemini Bridge"
    if (brandSubTitle) {
      brandSubTitle.textContent = "Bridge";
    }
    if (newPromptBtnLabel) {
      newPromptBtnLabel.textContent = activeProvider === "gemini" ? "New chat" : "New prompt";
    }
    updateBrowserTabTitle();
    if (promptTextarea) {
      const ph = isRunning
        ? activeRun && activeRun.conversationId === currentConvId
          ? "Type to steer current run or queue follow-up…"
          : "Type to queue message after active run…"
        : isBuildMode
        ? "Describe an app or type @ for skills & connectors"
        : activeProvider === "gemini"
        ? "Ask Gemini or type @…"
        : "Start typing a prompt or @…";
      promptTextarea.setAttribute("data-placeholder", ph);
    }
    syncRightToggleActiveState();

    // Concise Google Account Avatar + Username + Active Workspace in Left Rail Footer
    const provInfo = ext.providers?.[activeProvider] || {};
    const email = ext.accountEmail || provInfo.accountEmail || "";
    const accName = ext.accountName || provInfo.accountName || "";
    const avatar = ext.accountAvatar || provInfo.accountAvatar || "";
    const tier = ext.accountTier || provInfo.accountTier || "";
    const modeShort =
      activeProvider === "gemini"
        ? "Gemini Web"
        : activeMode === "apps"
        ? "Build"
        : "Playground";

    if (ext.connected && ext.ready) {
      chromeDot.className = "status-dot avatar-status-dot " + (ext.temporaryChat || ext.legacyMcpDetected ? "warn" : "ok");
      chromeText.textContent = modeShort;
    } else if (ext.reconnecting || (activeRun && activeRun.reconnecting)) {
      chromeDot.className = "status-dot avatar-status-dot warn";
      chromeText.textContent = "Reconnecting…";
    } else if (ext.connected) {
      chromeDot.className = "status-dot avatar-status-dot warn";
      chromeText.textContent = modeShort;
    } else {
      chromeDot.className = "status-dot avatar-status-dot err";
      chromeText.textContent = "Offline";
    }

    if (accountEmailText) {
      const displayName = accName || (email ? email.split("@")[0] : "");
      accountEmailText.textContent = displayName
        ? displayName
        : ext.connected
        ? "Connected"
        : "Disconnected";
      accountEmailText.title = email ? `${accName ? `${accName} <${email}>` : email} — click to switch account` : "Manage Google Accounts";
    }
    if (accountAvatarImg && accountAvatarFallback) {
      const initial = email ? email[0].toUpperCase() : activeProvider === "gemini" ? "G" : "A";
      accountAvatarFallback.textContent = initial;
      if (avatar && /^https?:\/\//i.test(avatar)) {
        if (accountAvatarImg.getAttribute("src") !== avatar) {
          accountAvatarImg.setAttribute("src", avatar);
        }
        accountAvatarImg.hidden = false;
        accountAvatarFallback.hidden = true;
      } else {
        accountAvatarImg.hidden = true;
        accountAvatarFallback.hidden = false;
      }
    }
    if (accountTag) {
      if (tier) {
        accountTag.textContent = tier;
        accountTag.hidden = false;
      } else {
        accountTag.hidden = true;
      }
    }

    // Workspace & Provider navigation buttons
    navGeminiBtn?.classList.toggle("active", activeProvider === "gemini");
    navPlaygroundBtn.classList.toggle("active", activeProvider === "aistudio" && activeMode === "chat");
    navBuildBtn.classList.toggle("active", activeProvider === "aistudio" && activeMode === "apps");
    segGeminiBtn?.classList.toggle("active", activeProvider === "gemini");
    segChatBtn.classList.toggle("active", activeProvider === "aistudio" && activeMode === "chat");
    segAppsBtn.classList.toggle("active", activeProvider === "aistudio" && activeMode === "apps");

    const modeNavDisabled = offline || isRunning || pendingControls.has("mode");
    if (segGeminiBtn) segGeminiBtn.disabled = modeNavDisabled;
    segChatBtn.disabled = modeNavDisabled;
    segAppsBtn.disabled = modeNavDisabled;
    if (navGeminiBtn) navGeminiBtn.disabled = modeNavDisabled;
    navPlaygroundBtn.disabled = modeNavDisabled;
    navBuildBtn.disabled = modeNavDisabled;

    // Toolbar conversation heading & model chip
    const activeConv = conversations.find((c) => c.id === currentConvId);
    toolbarConvTitle.textContent = activeConv ? activeConv.title || "Untitled prompt" : "Untitled prompt";
    const goalBar = document.getElementById("sessionGoalBar");
    const goalTxt = document.getElementById("sessionGoalText");
    const goalFullTxt = document.getElementById("sessionGoalFullText");
    const goalBody = document.getElementById("sessionGoalBody");
    const goalToggle = document.getElementById("sessionGoalToggleBtn");
    if (goalBar && goalTxt) {
      const g = String(activeConv?.goal || "").trim();
      const convChanged = goalBar.dataset.convId !== String(currentConvId || "");
      if (convChanged || !g) {
        goalBar.dataset.convId = String(currentConvId || "");
        goalBar.classList.remove("is-expanded");
        if (goalBody) goalBody.hidden = true;
        if (goalToggle) goalToggle.setAttribute("aria-expanded", "false");
      }
      goalBar.hidden = !g;
      goalTxt.textContent = g.replace(/\s+/g, " ");
      if (goalFullTxt) goalFullTxt.textContent = g;
    }
    toolbarModelSummary.textContent = `${activeModel}${ext.subMode ? ` · ${ext.subMode}` : ""}`;

    const ctxStats = computeActiveContextStatsClient(currentMessages);
    const sameBoundUrl = Boolean(
      activeConv?.aistudio_url &&
        ext.url &&
        activeConv.aistudio_url.split("?")[0] === String(ext.url).split("?")[0]
    );
    const hasOfficialPlaygroundTokens = Boolean(
      sameBoundUrl &&
        activeProvider === "aistudio" &&
        activeMode === "chat" &&
        ext.tokenCount > 0 &&
        !String(ext.tokenText || "").trim().startsWith("~")
    );
    if (hasOfficialPlaygroundTokens && currentConvId) {
      officialTokensByConv.set(currentConvId, ext.tokenCount);
    }
    const cachedOfficialTokens =
      activeMode === "chat" && currentConvId ? officialTokensByConv.get(currentConvId) || 0 : 0;
    const isEstimatedTokens = !(cachedOfficialTokens > 0);
    const liveTokens = cachedOfficialTokens > 0 ? cachedOfficialTokens : ctxStats.activeTokens;
    const compactThreshold =
      activeProvider === "gemini"
        ? Math.min(Number(hubSettings.autoCompactTokens) || 400000, 180000)
        : Number(hubSettings.autoCompactTokens) || 400000;

    if (toolbarCompactBtn) {
      toolbarCompactBtn.disabled = isRunning || !currentConvId || ctxStats.messagesSinceCompact < 2;
    }

    if (liveTokens > 0 && currentConvId && currentMessages.length > 0) {
      const ratio = liveTokens / Math.max(1, compactThreshold);
      const cls = ratio >= 1 ? "toolbar-token-chip high" : ratio >= 0.75 ? "toolbar-token-chip warn" : "toolbar-token-chip";
      toolbarTokenBadge.hidden = false;
      toolbarTokenBadge.className = cls;
      const tokPrefix = isEstimatedTokens ? "~" : "";
      toolbarTokenBadge.textContent =
        ratio >= 1 ? `${tokPrefix}${compactCount(liveTokens)} tok · Compact` : `${tokPrefix}${compactCount(liveTokens)} tok`;
      toolbarTokenBadge.title = `Active context ~${liveTokens.toLocaleString()} tokens${
        ctxStats.compactionCount > 0 ? ` (${ctxStats.compactionCount}x compacted)` : ""
      } — click to compact into a fresh tab (/compact)`;
    } else {
      toolbarTokenBadge.hidden = true;
    }

    // Right Panel Model Card & Picker
    modelCardName.textContent = activeModel;
    modelCardSlug.textContent = modelToSlug(activeModel);
    modelCardDesc.textContent =
      MODEL_DESCRIPTIONS[activeModel] ||
      (activeProvider === "gemini"
        ? "Google Gemini Web live Chat model connected to your remote MCP workspace."
        : "Google AI Studio live web model connected to your remote MCP workspace.");

    const uniqueModels = getAvailableModelsList();
    modelPickerList.innerHTML = uniqueModels
      .map(
        (m) => `
        <button type="button" class="model-opt-btn ${m === activeModel ? "selected" : ""}" data-pick-model="${escapeHtml(m)}">
          <span>${escapeHtml(m)}</span>
          ${m === activeModel ? "<span>✓</span>" : ""}
        </button>
      `
      )
      .join("");

    // Custom M3 Thinking Level Dropdown vs 3-Option Build Mode Rainbow Slider (Default / Plan / Max)
    if (isBuildMode) {
      closeThinkingDropdown();
      if (thinkingSelectRow) thinkingSelectRow.hidden = true;
      if (buildSliderWrap) {
        buildSliderWrap.hidden = false;
        const curBuild = normalizeBuildSubMode(ext.subMode || "Max");
        const stepIdx = curBuild === "Max" ? 2 : curBuild === "Plan" ? 1 : 0;
        const descMap = {
          Default: "Standard interactive Build assistant",
          Plan: "Drafts an architectural plan before coding",
          Max: "Work longer for better results",
        };
        if (buildModeSlider) buildModeSlider.setAttribute("data-step", String(stepIdx));
        if (buildModeRange) {
          buildModeRange.value = String(stepIdx);
          buildModeRange.disabled = offline || !ext.ready;
        }
        if (buildModeTitleText) buildModeTitleText.textContent = `${curBuild} mode`;
        if (buildModeHintText) {
          buildModeHintText.textContent = descMap[curBuild] || THINKING_HINTS[curBuild] || "";
        }
        buildModeSlider?.querySelectorAll("[data-build-mode]").forEach((btn) => {
          const val = btn.getAttribute("data-build-mode");
          btn.classList.toggle("active", val === curBuild);
          btn.disabled = offline || !ext.ready;
        });
      }
    } else if (isCurrentSessionGeminiTask()) {
      closeThinkingDropdown();
      if (buildSliderWrap) buildSliderWrap.hidden = true;
      if (thinkingSelectRow) thinkingSelectRow.hidden = false;
      subModeLabel.textContent = "Thinking level";
      if (thinkingDropdownValue) thinkingDropdownValue.textContent = "Auto (Task)";
      if (thinkingDropdownBtn) thinkingDropdownBtn.disabled = true;
      if (thinkingDropdownMenu) thinkingDropdownMenu.innerHTML = "";
    } else {
      if (buildSliderWrap) buildSliderWrap.hidden = true;
      if (thinkingSelectRow) thinkingSelectRow.hidden = false;
      subModeLabel.textContent = "Thinking level";
      const subModes = normalizeSubModesForMode("chat", ext.availableSubModes, activeProvider);
      const currentSub = getEffectiveChatSubMode(activeProvider, subModes);
      if (thinkingDropdownValue) thinkingDropdownValue.textContent = currentSub;
      if (thinkingDropdownBtn) thinkingDropdownBtn.disabled = offline || !ext.ready;
      if (thinkingDropdownMenu) {
        thinkingDropdownMenu.innerHTML = subModes
          .map((sm) => {
            const selected = sm.toLowerCase() === String(currentSub || "").toLowerCase();
            return `
              <button type="button" role="option" aria-selected="${selected ? "true" : "false"}" class="m3-dropdown-opt${selected ? " selected" : ""}" data-thinking-opt="${escapeHtml(sm)}">
                <span class="m3-dropdown-opt-main">
                  <span class="m3-dropdown-opt-title">${escapeHtml(sm)}</span>
                  <span class="m3-dropdown-opt-sub">${escapeHtml(THINKING_HINTS[sm] || "")}</span>
                </span>
                ${selected ? "<span>✓</span>" : ""}
              </button>
            `;
          })
          .join("");
      }
    }

    // System Instructions & Workflow settings
    if (document.activeElement !== sysInstructionsInput) {
      sysInstructionsInput.value = hubSettings.systemInstructions || "";
    }
    sysHintLabel.textContent = hubSettings.systemInstructions?.trim()
      ? `Active (${hubSettings.systemInstructions.trim().length} chars)`
      : "Built-in MCP protocol active · optional extras";

    setSwitchVisual(swFoldFinishedWork, hubSettings.foldFinishedWork !== false, false);
    if (swGeminiPreferNative) {
      setSwitchVisual(swGeminiPreferNative, hubSettings.geminiPreferNativeMcp !== false, false);
    }
    if (maxToolRoundsLabel) {
      maxToolRoundsLabel.textContent =
        activeProvider === "gemini" ? "Max Bridge rounds (Gemini)" : "Max tool rounds";
    }
    if (maxToolRoundsSub) {
      const curConvForGoal = conversations.find((c) => c.id === currentConvId);
      const goalBypassed = Boolean(String(curConvForGoal?.goal || "").trim());
      maxToolRoundsSub.textContent = goalBypassed
        ? "Bypassed while Session Goal is active (unlimited rounds)"
        : activeProvider === "gemini"
          ? "Safety cap when Bridge text loop runs on Gemini Web"
          : "Auto-synthesize summary when limit is reached";
    }
    if (document.activeElement !== maxToolRoundsInput) {
      maxToolRoundsInput.value = String(
        activeProvider === "gemini" ? hubSettings.geminiMaxToolRounds || 6 : hubSettings.maxToolRounds || 50
      );
    }
    if (swBuildSandboxHybrid) {
      setSwitchVisual(swBuildSandboxHybrid, hubSettings.buildSandboxHybrid !== false, false);
    }
    if (sysBuiltinPre) {
      const hybridActive = activeProvider === "aistudio" && activeMode === "apps" && hubSettings.buildSandboxHybrid !== false;
      if (sysBuiltinLabel) {
        sysBuiltinLabel.textContent = hybridActive
          ? "Built-in core protocol · Out-of-Band Sandbox Hybrid (mechanically gated)"
          : "Built-in core protocol · Strict MCP (auto-synced)";
      }
      sysBuiltinPre.textContent = hybridActive
        ? [
            "[Gemini Bridge Core Protocol — True Out-of-Band Sandbox Hybrid (v3.19)]",
            "Per-file MCP read/edit tools on log-dev/marble-dev are MECHANICALLY DISABLED to save 90%+ prompt quota:",
            '1. MOUNT REPO ON DISK (0 CHAT TOKENS): curl -fsSL ".../api/sandbox/wsync.cjs?..." -o /tmp/wsync.cjs && node /tmp/wsync.cjs pull "<workdir>" -> /app/applet/ws/<repo>/',
            '2. 100% NATIVE CODING & TESTING (0 EXTRA ROUNDS): Browse, search, edit, and run tests natively inside /app/applet/ws/<repo>/; inspect remote screenshots via `node /tmp/wsync.cjs pull-file "<path>" /tmp/shot.png` + native `view_file`.',
            '3. ATOMIC DIFF SYNC BACK: `node /tmp/wsync.cjs push --verify "git status -s && git diff --stat"` pushes only SHA-256 changed/deleted files.',
            '4. IN-TURN MCP & PROGRESS: `node /tmp/wsync.cjs mcp <server> <tool> \'<json>\'` and `node /tmp/wsync.cjs progress "<summary>"` invoke central memory, ADB/CI/git, and live UI progress with 0 extra prompt rounds.',
            "[/Gemini Bridge Core Protocol]",
          ].join("\n")
        : [
            "[Gemini Bridge Core Protocol]",
            "You are connected to live local/remote MCP servers via Gemini Bridge Hub.",
            '1. Invoke external/local tools by outputting fenced JSON @@MCP-CALL@@ {"id":"c1","server":"...","tool":"...","arguments":{}} @@END-MCP-CALL@@ blocks, then STOP immediately with ZERO trailing characters and wait for @@MCP-RESULT@@.',
            "2. NEVER fall back to /app/applet Linux sandbox or claim local tools are unavailable — use your connected MCP servers.",
            '3. On multi-step work, call bridge.report_progress({"summary":"..."}) in parallel with @@MCP-CALL@@ at substantive transitions (task start, confirmed root cause, before edits/builds/deploys, or blockers). Never repeat empty filler.',
            "[/Gemini Bridge Core Protocol]",
          ].join("\n");
    }
    if (swAutoCleanBuildApps) {
      setSwitchVisual(swAutoCleanBuildApps, hubSettings.autoCleanOldBuildApps !== false, false);
    }
    if (swAutoCompact) {
      setSwitchVisual(swAutoCompact, hubSettings.autoCompactEnabled !== false, false);
    }
    if (autoCompactTokensInput && document.activeElement !== autoCompactTokensInput) {
      autoCompactTokensInput.value = String(Math.round((Number(hubSettings.autoCompactTokens) || 400000) / 1000));
    }

    // Native Google Tools — ONLY visible in AI Studio Playground (hidden in Build & Gemini Web)
    const showPlaygroundNativeTools = activeProvider === "aistudio" && activeMode === "chat";
    if (nativeToolsBlock) {
      nativeToolsBlock.hidden = !showPlaygroundNativeTools;
    }
    if (showPlaygroundNativeTools) {
      const nativeDisabled = offline || !ext.ready;
      if (nativeToolsModeHint) nativeToolsModeHint.textContent = "";
      setSwitchVisual(
        swGoogleSearch,
        Boolean(ext.nativeTools?.googleSearch),
        nativeDisabled,
        pendingControls.has("native:googleSearch")
      );
      setSwitchVisual(
        swUrlContext,
        Boolean(ext.nativeTools?.urlContext),
        nativeDisabled,
        pendingControls.has("native:urlContext")
      );
      setSwitchVisual(
        swCodeExecution,
        Boolean(ext.nativeTools?.codeExecution),
        nativeDisabled,
        pendingControls.has("native:codeExecution")
      );
    }

    // Bridge & Connection toggles
    if (swDirectIntercept) setSwitchVisual(swDirectIntercept, Boolean(ext.directIntercept), offline);
    setSwitchVisual(swAutoDisableTempChat, hubSettings.autoDisableTemporaryChat !== false, false);
    if (boundTabUrlHint) {
      boundTabUrlHint.textContent = ext.url
        ? `Active tab: ${ext.url}`
        : `No active ${provLabel} tab (auto-opens on first prompt)`;
    }

    // Circular Send (↑) / Stop (■) Button + Mid-Run Steer / Run Now / Queue Pills
    const hasDraft = getPromptText().trim().length > 0 || pendingAttachments.length > 0 || pendingQuotes.length > 0;
    if (isRunning) {
      const sameConv = Boolean(activeRun && activeRun.conversationId === currentConvId);
      if (midRunActions) midRunActions.hidden = !hasDraft;
      if (steerPromptBtn) {
        steerPromptBtn.hidden = false;
        if (sameConv) {
          steerPromptBtn.textContent = "Steer";
          steerPromptBtn.title = "Inject right after current tool step (same conversation)";
        } else {
          steerPromptBtn.textContent = "Run now";
          steerPromptBtn.title = "Stop the other active run and start this conversation immediately";
        }
      }
      runOrStopBtn.className = "run-circle-btn running";
      const stopTitle = sameConv ? "Stop generation" : "Stop active run in other chat";
      runOrStopBtn.title = stopTitle;
      runOrStopBtn.setAttribute("aria-label", stopTitle);
      if (runSendSvg) runSendSvg.style.display = "none";
      if (runStopGlyph) runStopGlyph.hidden = false;
    } else {
      if (midRunActions) midRunActions.hidden = true;
      runOrStopBtn.className = "run-circle-btn" + (hasDraft && ext.connected ? " ready" : "");
      const sendLabel = isBuildMode ? "Build (Enter / Ctrl+Enter)" : "Send (Enter / Ctrl+Enter)";
      runOrStopBtn.title = sendLabel;
      runOrStopBtn.setAttribute("aria-label", sendLabel);
      if (runSendSvg) runSendSvg.style.display = "block";
      if (runStopGlyph) runStopGlyph.hidden = true;
    }

    renderPendingQueueStrip();
    renderAlertBanner();
    renderMcpServersPanel();
    renderComposerChips();
  }

  async function syncOfficialSessions(silent = false) {
    if (sessionSyncInFlight) return;
    if (!extensionState.connected) {
      if (!silent) showToast("Chrome extension is offline — connect Chrome first", 2600);
      return;
    }
    if (activeRun) {
      if (!silent) showToast("Wait for the current run to finish before syncing official history", 2600);
      return;
    }
    sessionSyncInFlight = true;
    if (syncHistoryBtn) {
      syncHistoryBtn.disabled = true;
      syncHistoryBtn.classList.add("spinning");
    }
    if (syncHistoryBtnLabel) syncHistoryBtnLabel.textContent = "Syncing…";
    if (!silent) {
      showToast(
        historyFilter === "gemini"
          ? "Scanning Gemini Web & Build sessions…"
          : "Syncing Build apps from Google AI Studio…",
        2400
      );
    }

    try {
      const res = await api("/api/sessions/sync", {
        method: "POST",
        body: JSON.stringify({
          includeGemini: historyFilter === "gemini",
          includePlayground: historyFilter === "chat",
        }),
      });
      if (Array.isArray(res?.conversations)) {
        conversations = res.conversations;
      }
      renderHistoryList();
      if (!silent) {
        const added = Number(res?.addedCount || 0);
        const total = Number(res?.discoveredCount || 0);
        showToast(
          added > 0
            ? `Synced ${added} new session${added === 1 ? "" : "s"} (${total} found across Chrome)`
            : `History up to date (${total} official session${total === 1 ? "" : "s"} checked)`,
          2800
        );
      }
    } catch (err) {
      if (!silent) showToast(err.message || "Failed to sync official sessions", 3000);
    } finally {
      sessionSyncInFlight = false;
      if (syncHistoryBtn) {
        syncHistoryBtn.disabled = false;
        syncHistoryBtn.classList.remove("spinning");
      }
      if (syncHistoryBtnLabel) syncHistoryBtnLabel.textContent = "Sync";
    }
  }

  syncHistoryBtn?.addEventListener("click", () => syncOfficialSessions(false));

  if (historyFilterBar) {
    historyFilterBar.querySelectorAll("[data-hist-filter]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-hist-filter") === historyFilter);
    });
  }
  historyFilterBar?.addEventListener("click", (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-hist-filter]") : null;
    if (!btn) return;
    historyFilter = btn.getAttribute("data-hist-filter") || "apps";
    try {
      localStorage.setItem("gb_hist_filter", historyFilter);
    } catch (_) {}
    historyFilterBar.querySelectorAll("[data-hist-filter]").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    renderHistoryList();
  });

  // --- Date-Grouped History List ---
  function renderHistoryList() {
    const q = searchQuery.trim().toLowerCase();
    const byType = conversations.filter((c) => {
      if (historyFilter === "gemini") return c.provider === "gemini";
      if (historyFilter === "chat") return c.provider !== "gemini" && c.mode === "chat";
      if (historyFilter === "apps") return c.provider !== "gemini" && c.mode !== "chat";
      return true;
    });
    const filtered = q
      ? byType.filter(
          (c) =>
            (c.title || "").toLowerCase().includes(q) ||
            (c.model || "").toLowerCase().includes(q)
        )
      : byType;

    if (filtered.length === 0) {
      historyList.innerHTML = `<div class="history-empty">${q ? "No matching prompts" : "No saved prompts yet"}</div>`;
      return;
    }

    const groups = new Map();
    for (const c of filtered) {
      const bucket = formatDateBucket(c.updated_at);
      if (!groups.has(bucket)) groups.set(bucket, []);
      groups.get(bucket).push(c);
    }

    const html = [];
    for (const [bucket, items] of groups.entries()) {
      html.push(`<div class="history-group-label">${escapeHtml(bucket)}</div>`);
      for (const c of items) {
        const activeCls = c.id === currentConvId ? "active" : "";
        const isGem = c.provider === "gemini";
        const badgeHtml = isGem
          ? `<span class="history-prov-badge gem">Gemini</span>`
          : c.mode === "apps"
          ? `<span class="history-prov-badge">Build</span>`
          : `<span class="history-prov-badge">Chat</span>`;
        const convHref = getConvRoutePath(c);
        html.push(`
          <div class="history-item ${activeCls}" data-conv-id="${escapeHtml(c.id)}">
            <a class="history-main" href="${convHref}">
              ${badgeHtml}
              <span class="history-title">${escapeHtml(c.title || "Untitled prompt")}</span>
              <span class="history-time">${escapeHtml(formatRelativeTime(c.updated_at))}</span>
            </a>
            <div class="history-actions">
              <button type="button" class="mini-icon-btn" data-rename-conv="${escapeHtml(c.id)}" title="Rename">${EDIT_SVG}</button>
              <button type="button" class="mini-icon-btn" data-delete-conv="${escapeHtml(c.id)}" title="Delete">${TRASH_SVG}</button>
            </div>
          </div>
        `);
      }
    }
    historyList.innerHTML = html.join("");
  }

  historyList.addEventListener("click", async (ev) => {
    const el = ev.target instanceof Element ? ev.target : null;
    if (!el) return;

    const renBtn = el.closest("[data-rename-conv]");
    if (renBtn) {
      ev.stopPropagation();
      const id = renBtn.getAttribute("data-rename-conv");
      const conv = conversations.find((x) => x.id === id);
      if (conv) await promptRenameConversation(conv);
      return;
    }

    const delBtn = el.closest("[data-delete-conv]");
    if (delBtn) {
      ev.stopPropagation();
      const id = delBtn.getAttribute("data-delete-conv");
      const conv = conversations.find((x) => x.id === id);
      if (conv) {
        const confirmed = await openStudioModal({
          title: "Delete conversation?",
          description: `"${conv.title || "Untitled"}" will be permanently removed from your Hub history.`,
          hasInput: false,
          confirmText: "Delete",
          cancelText: "Cancel",
          danger: true,
        });
        if (confirmed) {
          await api(`/api/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
          handleConversationDeleted(id);
        }
      }
      return;
    }

    const row = el.closest("[data-conv-id]");
    if (row) {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || ev.button !== 0) {
        return;
      }
      if (el.closest("a.history-main")) {
        ev.preventDefault();
      }
      const id = row.getAttribute("data-conv-id");
      closeAllMobileDrawers();
      await selectConversation(id);
      try {
        syncConvUrlBar(id, true);
      } catch (_) {}
    }
  });

  async function promptRenameConversation(conv) {
    const nextTitle = await openStudioModal({
      title: "Rename conversation",
      description: "Give this prompt or Gemini chat a clear title.",
      hasInput: true,
      inputValue: conv.title || "",
      placeholder: "Enter conversation title...",
      confirmText: "Save",
      cancelText: "Cancel",
    });
    if (typeof nextTitle === "string" && nextTitle.trim()) {
      const res = await api(`/api/conversations/${encodeURIComponent(conv.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ title: nextTitle.trim() }),
      });
      const idx = conversations.findIndex((x) => x.id === conv.id);
      if (idx >= 0) conversations[idx] = res.conversation;
      renderHistoryList();
      renderStudioChromeAndSettings();
    }
  }

  toolbarConvTitle.addEventListener("click", () => {
    const conv = conversations.find((c) => c.id === currentConvId);
    if (conv) promptRenameConversation(conv);
  });

  // =========================================================================
  // 1:1 Tagents 3-Layer Worklog + Interactive Conversation Timeline
  // =========================================================================
  function parseClientMcpResultChunk(rawBody, fallbackId, pendingArgs) {
    const body = String(rawBody || "").trim();
    if (!body) return null;
    let parsed = null;
    try {
      parsed = JSON.parse(body);
    } catch (_) {
      const idM = body.match(/"id"\s*:\s*"([^"]*)"/);
      const srvM = body.match(/"server"\s*:\s*"([^"]*)"/);
      const toolM = body.match(/"tool"\s*:\s*"([^"]*)"/);
      if (srvM || toolM || idM) {
        const okM = body.match(/"ok"\s*:\s*(true|false)/);
        const durM = body.match(/"durationMs"\s*:\s*(\d+)/);
        const resIdx = body.search(/"(?:result|error)"\s*:\s*"/);
        let txt = "";
        if (resIdx >= 0) {
          txt = body
            .slice(resIdx)
            .replace(/^"(?:result|error)"\s*:\s*"/, "")
            .replace(/"\s*\}\s*$/, "")
            .replace(/\\n/g, "\n")
            .replace(/\\r/g, "")
            .replace(/\\t/g, "\t")
            .replace(/\\"/g, '"')
            .replace(/\\\\/g, "\\");
        }
        const ok = okM ? okM[1] !== "false" : true;
        parsed = {
          id: idM ? idM[1] : fallbackId,
          server: srvM ? srvM[1] : "mcp",
          tool: toolM ? toolM[1] : "call",
          ok,
          ...(durM ? { durationMs: Number(durM[1]) } : {}),
          [ok ? "result" : "error"]: txt || body.slice(0, 1200),
        };
      }
    }
    if (!parsed || typeof parsed !== "object") return null;
    const cid = String(parsed.id || fallbackId);
    return {
      role: "tool",
      content: String(parsed.ok !== false ? (parsed.result ?? "") : (parsed.error ?? "")),
      meta: {
        id: cid,
        server: String(parsed.server || "mcp"),
        tool: String(parsed.tool || "call"),
        ok: parsed.ok !== false,
        ...(typeof parsed.durationMs === "number" ? { durationMs: parsed.durationMs } : {}),
        ...(pendingArgs.has(cid) ? { arguments: pendingArgs.get(cid) } : {}),
      },
    };
  }

  function normalizeMessagesForRender(rawMessages) {
    const out = [];
    let pendingCallArgs = new Map();
    let prevWasToolCallAssistant = false;

    for (let idx = 0; idx < (rawMessages || []).length; idx++) {
      const m = rawMessages[idx];
      if (!m) continue;
      const text = String(m.content ?? "");

      if (m.role === "assistant") {
        let callCount = Number(m.meta?.toolCallCount || 0);
        if (text.includes("@@MCP-CALL@@")) {
          const callRe = /@@MCP-CALL@@\s*([\s\S]*?)(?:@@END-MCP-CALL@@|@@END_MCP_CALL@@|@@\/MCP-CALL@@|$)/g;
          let cm;
          let found = 0;
          while ((cm = callRe.exec(text)) !== null) {
            const inner = String(cm[1] || "")
              .replace(/^```[a-z0-9_+.-]*\s*/i, "")
              .replace(/\s*```$/i, "")
              .trim();
            try {
              const obj = JSON.parse(inner);
              const list = Array.isArray(obj) ? obj : [obj];
              for (const it of list) {
                if (it && typeof it === "object") {
                  found += 1;
                  if (it.id) pendingCallArgs.set(String(it.id), it.arguments || it.input || {});
                }
              }
            } catch (_) {
              found += 1;
            }
          }
          if (found > callCount) callCount = found;
        }
        prevWasToolCallAssistant = callCount > 0;
        out.push({
          ...m,
          meta: {
            ...(m.meta || {}),
            toolCallCount: callCount,
            cleanProse: stripMcpCallFences(text || m.meta?.cleanProse || ""),
          },
        });
        continue;
      }

      if (m.role === "user") {
        // Recover raw or DOM-truncated @@MCP-RESULT@@ / JSON-escaped line-dump user bubbles from historical syncs
        // (Exclude [MCP Bridge Instructions] bootstrap prompts, which mention "@@MCP-RESULT@@" in their prose instructions!)
        const trimmedUser = text.trim();
        const isBootstrapUser =
          trimmedUser.startsWith("[MCP Bridge Instructions]") ||
          trimmedUser.startsWith("[MCP Bridge Toolset Updated]") ||
          trimmedUser.startsWith("[System Instructions]");
        const hasResultMarker =
          !isBootstrapUser && (text.includes("@@MCP-RESULT@@") || text.includes("@@END-MCP-RESULT@@"));
        const looksLikeEscapedToolDump =
          (prevWasToolCallAssistant || text.includes("...[Bridge truncated")) &&
          (/\\n\d{2,5}:\s/.test(text) || /^[\s\S]{0,120}"server"\s*:\s*"/.test(text));

        if (hasResultMarker || looksLikeEscapedToolDump) {
          let extractedAny = false;
          if (text.includes("@@MCP-RESULT@@")) {
            const re = /@@MCP-RESULT@@\s*([\s\S]*?)(?:@@END-MCP-RESULT@@|(?=@@MCP-RESULT@@)|\[MCP Bridge Notice:|$)/g;
            let rm;
            let subIdx = 0;
            while ((rm = re.exec(text)) !== null) {
              const toolItem = parseClientMcpResultChunk(rm[1], `${m.id}-r${subIdx++}`, pendingCallArgs);
              if (toolItem) {
                extractedAny = true;
                out.push({
                  id: `${m.id}-tool-${subIdx}`,
                  role: "tool",
                  content: toolItem.content,
                  meta: toolItem.meta,
                  created_at: m.created_at,
                });
              }
            }
          }
          if (!extractedAny) {
            const unescaped = text
              .replace(/\s*@@END-MCP-RESULT@@[\s\S]*$/, "")
              .replace(/\\n/g, "\n")
              .replace(/\\"/g, '"')
              .replace(/\\\\/g, "\\");
            out.push({
              id: `${m.id}-tool-recovered`,
              role: "tool",
              content: unescaped,
              meta: { id: `${m.id}-rec`, server: "mcp", tool: "read_file", ok: true },
              created_at: m.created_at,
            });
          }
          prevWasToolCallAssistant = false;
          pendingCallArgs = new Map();
          continue;
        }

        // Strip injected Bridge bootstrap / mention wrappers if present in synced user prompts
        let cleanUser = text
          .replace(/\[System Instructions\][\s\S]*?\[\/System Instructions\]/g, "")
          .replace(/\[MCP Bridge Instructions\][\s\S]*?\[\/MCP Bridge Instructions\]/g, "")
          .replace(/\[MCP Bridge Toolset Updated\][\s\S]*?\[\/MCP Bridge Toolset Updated\]/g, "")
          .replace(/\[Active @ Mentions Selected by User\][\s\S]*?\[\/Active @ Mentions Selected by User\]/g, "")
          .replace(/\[Connector Policy:[^\]]*\]/g, "")
          .replace(/\[MCP Bridge Notice:[\s\S]*?(?:\[\/MCP Bridge Notice\]|$)/g, "")
          .trim()
          .replace(/^User request:\s*/i, "")
          .trim();

        if (!cleanUser && text.trim()) {
          // Pure bridge notice turn — omit fake user bubble
          continue;
        }
        prevWasToolCallAssistant = false;
        pendingCallArgs = new Map();
        out.push(cleanUser !== text ? { ...m, content: cleanUser } : m);
        continue;
      }

      prevWasToolCallAssistant = false;
      out.push(m);
    }
    return out;
  }

  function groupMessagesIntoTurns(rawMessages, isRunningHere) {
    const messages = normalizeMessagesForRender(rawMessages);
    const turns = [];
    let i = 0;

    while (i < messages.length) {
      const m = messages[i];
      if (m.meta?.isCompaction) {
        turns.push({
          key: m.id,
          isCompactionTurn: true,
          compactMsg: m,
          userMsg: null,
          items: [],
          nSteps: 0,
          nThoughts: 0,
        });
        i += 1;
        continue;
      }
      if (m.role === "user") {
        const turn = {
          key: m.id,
          userMsg: m,
          items: [],
          nSteps: 0,
          nThoughts: 0,
        };
        i += 1;
        while (i < messages.length && messages[i].role !== "user" && !messages[i].meta?.isCompaction) {
          turn.items.push(messages[i]);
          i += 1;
        }
        turns.push(turn);
      } else {
        const turn = { key: m.id, userMsg: null, items: [m], nSteps: 0, nThoughts: 0 };
        i += 1;
        while (i < messages.length && messages[i].role !== "user" && !messages[i].meta?.isCompaction) {
          turn.items.push(messages[i]);
          i += 1;
        }
        turns.push(turn);
      }
    }

    if (isRunningHere && (turns.length === 0 || activeRun?.phase === "compacting")) {
      const lastTurn = turns[turns.length - 1];
      if (!lastTurn || lastTurn.isCompactionTurn || lastTurn.userMsg || lastTurn.items.length > 0) {
        turns.push({ key: "live-turn", userMsg: null, items: [], nSteps: 0, nThoughts: 0 });
      }
    }
    return turns;
  }

  function cleanThoughtBodyText(raw) {
    const t = String(raw || "").trim();
    if (!t) return "";
    if (
      /^(?:[a-z][a-z0-9_]{1,32}\s+)*(?:thinking(?:\.{0,3}|…)?|thought(?:\s+for\s+[\d.\s\w]+)?|worked\s+for\s+[\d.\s\w]+|思考(?:\.{0,3}|…)?|已思考[\d.\s\w秒分]*)(?:\s+(?:chevron_\w+|expand_\w+|keyboard_arrow_\w+))?$/i.test(
        t
      )
    ) {
      return "";
    }
    return t;
  }

  function renderClaudeThoughtCardHtml({ key, text, durationMs, isLive }) {
    const cleanText = cleanThoughtBodyText(text);
    const hasBody = cleanText.length > 0;
    if (!hasBody && !isLive) {
      if (durationMs && durationMs >= 1000) {
        return `
          <div class="claude-thought-card collapsed" data-role="claude.thinking">
            <div class="claude-thought-head is-static">
              ${THOUGHT_ICON_SVG}
              <span class="claude-thought-label">Thought for ${escapeHtml(fmtWorkDuration(durationMs))}</span>
            </div>
          </div>
        `;
      }
      return "";
    }

    const defaultOpen = hasBody && (isLive ? true : hubSettings.foldFinishedWork === false);
    const isOpen = hasBody && (uiExpandState.has(key) ? uiExpandState.get(key) : defaultOpen);
    const collapsedCls = isOpen ? "" : "collapsed";

    let labelHtml = "";
    if (isLive) {
      labelHtml = `<span class="claude-thought-label tw-shimmer">Thinking…</span>`;
    } else if (durationMs && durationMs >= 500) {
      labelHtml = `<span class="claude-thought-label">Thought for ${escapeHtml(fmtWorkDuration(durationMs))}</span>`;
    } else {
      labelHtml = `<span class="claude-thought-label">Thought process</span>`;
    }

    if (!hasBody) {
      return `
        <div class="claude-thought-card collapsed" data-role="claude.thinking">
          <div class="claude-thought-head is-static">
            ${THOUGHT_ICON_SVG}
            ${labelHtml}
          </div>
        </div>
      `;
    }

    const preview = thoughtPreview(cleanText, isLive ? 68 : 82);
    const previewHtml = preview ? `<span class="claude-thought-preview">${escapeHtml(preview)}</span>` : "";
    if (!isOpen) {
      lazyBodyRenderers.set(key, () => renderMarkdown(cleanText));
    }

    return `
      <div class="claude-thought-card ${collapsedCls}" data-role="claude.thinking" data-expand-key="${escapeHtml(key)}">
        <button type="button" class="claude-thought-head" data-toggle-expand="${escapeHtml(key)}">
          ${THOUGHT_ICON_SVG}
          ${labelHtml}
          ${previewHtml}
          ${CHEVRON_SVG}
        </button>
        <div class="claude-thought-body prose" data-lazy-key="${escapeHtml(key)}"${isOpen ? ' data-hydrated="1"' : ""}>${
          isOpen ? renderMarkdown(cleanText) : ""
        }</div>
      </div>
    `;
  }

  function renderThoughtNodeHtml({ key, text, durationMs, isLive }) {
    const cleanText = cleanThoughtBodyText(text);
    const hasBody = cleanText.length > 0;
    const defaultOpen = Boolean(isLive && hasBody);
    const isOpen = hasBody && (uiExpandState.has(key) ? uiExpandState.get(key) : defaultOpen);
    const collapsedCls = isOpen ? "" : "collapsed";

    let labelHtml = "";
    if (isLive) {
      labelHtml = `<span class="tw-thought-label tw-shimmer">Thinking…</span>`;
    } else if (durationMs && durationMs >= 500) {
      labelHtml = `<span class="tw-thought-label">Thought for ${escapeHtml(fmtWorkDuration(durationMs))}</span>`;
    } else {
      labelHtml = `<span class="tw-thought-label">Thought process</span>`;
    }

    if (!hasBody) {
      return `
        <div class="tw-thought collapsed" data-role="omp.thinking">
          <div class="tw-thought-head is-static">
            ${labelHtml}
          </div>
        </div>
      `;
    }

    const preview = !isLive ? thoughtPreview(cleanText, 86) : thoughtPreview(cleanText, 70);
    const previewHtml = preview ? `<span class="tw-thought-preview">${escapeHtml(preview)}</span>` : "";
    if (!isOpen) {
      lazyBodyRenderers.set(key, () => renderMarkdown(cleanText));
    }

    return `
      <div class="tw-thought ${collapsedCls}" data-role="omp.thinking" data-expand-key="${escapeHtml(key)}">
        <button type="button" class="tw-thought-head" data-toggle-expand="${escapeHtml(key)}">
          ${CHEVRON_SVG}
          ${labelHtml}
          ${previewHtml}
        </button>
        <div class="tw-thought-body prose" data-lazy-key="${escapeHtml(key)}"${isOpen ? ' data-hydrated="1"' : ""}>${
          isOpen ? renderMarkdown(cleanText) : ""
        }</div>
      </div>
    `;
  }

  function renderStepItemHtml(step) {
    const key = `tool:${step.key}`;
    const isOpen = uiExpandState.get(key) === true;
    const collapsedCls = isOpen ? "" : "collapsed";
    const fnName = `${step.server || "mcp"}.${step.tool || "call"}`;
    const argSummary = extractKeyArgSummary(step.server, step.tool, step.arguments);

    let statusIcon = "";
    if (step.running) {
      statusIcon = `<span class="spin-ring xs"></span>`;
    } else if (step.ok !== false) {
      statusIcon = `<span class="tw-step-status ok">✓</span>`;
    } else {
      statusIcon = `<span class="tw-step-status err">✕</span>`;
    }

    const durText = step.running ? "running…" : fmtExactDuration(step.durationMs);
    const buildDetailHtml = () => {
      const argsJson = JSON.stringify(step.arguments || {}, null, 2);
      const outText = step.running ? "Waiting for MCP server response…" : unwrapToolOutput(step.output || "");
      const copyId = !step.running ? registerCopyPayload(outText) : "";
      return `
          <div>
            <div class="tool-inspector-head">
              <span class="tool-inspector-label">Arguments</span>
            </div>
            <pre>${escapeHtml(argsJson)}</pre>
          </div>
          <div>
            <div class="tool-inspector-head">
              <span class="tool-inspector-label">Output</span>
              ${!step.running ? `<button type="button" class="copy-chip-btn" data-copy-id="${copyId}">Copy</button>` : ""}
            </div>
            <pre>${escapeHtml(outText)}</pre>
          </div>
      `;
    };
    if (!isOpen) {
      lazyBodyRenderers.set(key, buildDetailHtml);
    }

    return `
      <div class="tw-step-item ${collapsedCls}" data-expand-key="${escapeHtml(key)}">
        <button type="button" class="tw-step-row" data-toggle-expand="${escapeHtml(key)}">
          <span class="tw-step-left">
            ${statusIcon}
            <span class="tw-step-fn">${escapeHtml(fnName)}</span>
            ${argSummary ? `<span class="tw-step-arg">${escapeHtml(argSummary)}</span>` : ""}
          </span>
          <span class="tw-step-right">
            ${durText ? `<span>${escapeHtml(durText)}</span>` : ""}
            ${CHEVRON_SVG}
          </span>
        </button>
        <div class="tw-step-detail" data-lazy-key="${escapeHtml(key)}"${isOpen ? ' data-hydrated="1"' : ""}>${
          isOpen ? buildDetailHtml() : ""
        }</div>
      </div>
    `;
  }

  const STEP_CAT_SVGS = {
    bash: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14H4V8h16v10zm-13-1.41L8.41 18l4.59-4.59L8.41 8.83 7 10.24l3.17 3.17L7 16.59zM13 15h5v2h-5v-2z"/></svg>`,
    search: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>`,
    read: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/></svg>`,
    edit: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>`,
    plug: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 7V3h-2v4h-4V3H8v4h-.01C7 6.99 6 7.99 6 8.99v5.49L9.5 18v3h5v-3l3.5-3.51v-5.5c0-1-1-2-1.99-1.99H16z"/></svg>`,
  };

  // Exact port of tern-agents-ui/internal/chat/view.go classifyStep()
  function classifyToolStep(step) {
    let rawName = `${step.tool || ""}`.toLowerCase();
    if (step.server === "executor" && step.tool === "call" && step.arguments?.calls) {
      const list = Array.isArray(step.arguments.calls) ? step.arguments.calls : [step.arguments.calls];
      rawName = list.map((c) => String(c?.path || "")).join(" ").toLowerCase();
    }
    if (/search|grep|glob|find|query|lookup|recall|reflect/.test(rawName)) return "search";
    if (/edit|write|apply_edits|patch|create|delete|replace|update|capture|remember|retain|save/.test(rawName)) {
      return "edit";
    }
    if (/bash|shell|exec|run|cmd|code|browse:execute|multiline_script/.test(rawName)) return "shell";
    if (/read|list|stat|view|get|fetch|inspect|check|describe|skills|outline|slices|status|tabs|timeline/.test(rawName)) {
      return "read";
    }
    return "other";
  }

  // Exact port of tern-agents-ui/internal/chat/view.go buildStepGroup()
  function renderStepGroupHtml(steps, turnKey, groupIdx) {
    const groupKey = `steps:${steps[0]?.key || `${turnKey}-${groupIdx}`}`;
    const isOpen = uiExpandState.get(groupKey) === true;
    const collapsedCls = isOpen ? "" : "collapsed";

    let nShell = 0;
    let nSearch = 0;
    let nRead = 0;
    let nEdit = 0;
    let nOther = 0;
    let tookMs = 0;
    let hasRunning = false;
    let hasError = false;
    let activeCat = "other";
    let hasActive = false;
    let lastStep = null;

    for (const s of steps) {
      lastStep = s;
      tookMs += Number(s.durationMs || 0);
      const cat = classifyToolStep(s);
      if (cat === "shell") nShell++;
      else if (cat === "search") nSearch++;
      else if (cat === "read") nRead++;
      else if (cat === "edit") nEdit++;
      else nOther++;

      if (s.running) {
        hasRunning = true;
        activeCat = cat;
        hasActive = true;
      }
      if (s.ok === false) {
        hasError = true;
      }
    }

    const nTools = steps.length;
    let title = "";
    let iconName = "plug";

    if (hasRunning) {
      if (!hasActive && lastStep) activeCat = classifyToolStep(lastStep);
      if (activeCat === "search") {
        title = "Searching…";
        iconName = "search";
      } else if (activeCat === "read") {
        title = "Reading…";
        iconName = "read";
      } else if (activeCat === "edit") {
        title = "Editing…";
        iconName = "edit";
      } else if (activeCat === "shell") {
        title = "Running…";
        iconName = "bash";
      } else {
        title = "Working…";
        iconName = "plug";
      }
      if (nTools > 1) {
        title = `${title} (${plural(nTools, "step")})`;
      }
    } else {
      if (nSearch > 0 && nShell === 0 && nRead === 0 && nEdit === 0 && nOther === 0) {
        iconName = "search";
        title = `Ran ${plural(nSearch, "search")}`;
      } else if (nRead > 0 && nShell === 0 && nSearch === 0 && nEdit === 0 && nOther === 0) {
        iconName = "read";
        title = `Read ${plural(nRead, "file")}`;
      } else if (nEdit > 0 && nShell === 0 && nSearch === 0 && nRead === 0 && nOther === 0) {
        iconName = "edit";
        title = `Edited ${plural(nEdit, "file")}`;
      } else if (nShell > 0 && nSearch === 0 && nRead === 0 && nEdit === 0 && nOther === 0) {
        iconName = "bash";
        title = `Ran ${plural(nShell, "command")}`;
      } else if (nOther > 0 && nShell === 0 && nSearch === 0 && nRead === 0 && nEdit === 0) {
        iconName = "plug";
        title = `Used ${plural(nOther, "tool")}`;
      } else if (nShell === 0 && nEdit === 0 && nOther === 0) {
        iconName = "search";
        const parts = [];
        if (nRead > 0) parts.push(plural(nRead, "file"));
        if (nSearch > 0) parts.push(plural(nSearch, "search"));
        title = `Explored ${parts.join(", ")}`;
      } else {
        iconName = "bash";
        const parts = [];
        if (nShell > 0) parts.push(plural(nShell, "command"));
        if (nSearch > 0) parts.push(plural(nSearch, "search"));
        if (nRead > 0) parts.push(`read ${plural(nRead, "file")}`);
        if (nEdit > 0) parts.push(`edited ${plural(nEdit, "file")}`);
        if (nOther > 0) parts.push(plural(nOther, "tool"));
        title = parts.length > 0 ? `Ran ${parts.join(", ")}` : "Completed steps";
      }
    }

    let statusHtml = "";
    if (hasRunning) {
      statusHtml = `<span class="spin-ring xs"></span>`;
    } else if (hasError) {
      statusHtml = `<span class="tw-step-status err">✕</span>`;
    } else {
      statusHtml = `<span class="tw-step-status ok">✓</span>`;
    }

    const activeOrLast = steps.find((s) => s.running) || steps[steps.length - 1] || null;
    const targetPreview = activeOrLast
      ? extractKeyArgSummary(activeOrLast.server, activeOrLast.tool, activeOrLast.arguments)
      : "";
    const durText = !hasRunning && tookMs > 0 ? fmtExactDuration(tookMs) : "";

    const stepsSnapshot = [...steps];
    if (!isOpen) {
      lazyBodyRenderers.set(groupKey, () => stepsSnapshot.map(renderStepItemHtml).join(""));
    }

    return `
      <div class="tw-step-group ${collapsedCls}" data-role="agent.step-group" data-expand-key="${escapeHtml(groupKey)}">
        <button type="button" class="tw-step-group-head" data-toggle-expand="${escapeHtml(groupKey)}">
          <span class="tw-step-left">
            ${statusHtml}
            <span class="tw-step-group-cat">${STEP_CAT_SVGS[iconName] || STEP_CAT_SVGS.plug}</span>
            <span class="tw-step-group-title">${escapeHtml(title)}</span>
            ${targetPreview ? `<span class="tw-step-group-target">${escapeHtml(targetPreview)}</span>` : ""}
          </span>
          <span class="tw-step-right">
            ${durText ? `<span>${escapeHtml(durText)}</span>` : ""}
            ${CHEVRON_SVG}
          </span>
        </button>
        <div class="tw-step-group-body" data-lazy-key="${escapeHtml(groupKey)}"${isOpen ? ' data-hydrated="1"' : ""}>
          ${isOpen ? stepsSnapshot.map(renderStepItemHtml).join("") : ""}
        </div>
      </div>
    `;
  }

  function buildSingleStepInspectorHtml(step) {
    const argsJson = JSON.stringify(step.arguments || {}, null, 2);
    const outText = step.running ? "Waiting for MCP server response…" : unwrapToolOutput(step.output || "");
    const copyId = !step.running ? registerCopyPayload(outText) : "";
    return `
      <div>
        <div class="tool-inspector-head">
          <span class="tool-inspector-label">Request · ${escapeHtml(`${step.server || "mcp"}.${step.tool || "call"}`)}</span>
        </div>
        <pre>${escapeHtml(argsJson)}</pre>
      </div>
      <div>
        <div class="tool-inspector-head">
          <span class="tool-inspector-label">Response</span>
          ${!step.running ? `<button type="button" class="copy-chip-btn" data-copy-id="${copyId}">Copy</button>` : ""}
        </div>
        <pre>${escapeHtml(outText)}</pre>
      </div>
    `;
  }

  function renderClaudeToolGroupHtml(steps, turnKey, groupIdx) {
    const groupKey = `claude-steps:${steps[0]?.key || `${turnKey}-${groupIdx}`}`;
    const isOpen = uiExpandState.get(groupKey) === true;
    const collapsedCls = isOpen ? "" : "collapsed";

    let nShell = 0;
    let nSearch = 0;
    let nRead = 0;
    let nEdit = 0;
    let nOther = 0;
    let tookMs = 0;
    let hasRunning = false;
    let hasError = false;
    let activeCat = "other";

    for (const s of steps) {
      tookMs += Number(s.durationMs || 0);
      const cat = classifyToolStep(s);
      if (cat === "shell") nShell++;
      else if (cat === "search") nSearch++;
      else if (cat === "read") nRead++;
      else if (cat === "edit") nEdit++;
      else nOther++;
      if (s.running) {
        hasRunning = true;
        activeCat = cat;
      }
      if (s.ok === false) hasError = true;
    }

    const nTools = steps.length;
    let iconName = "plug";
    let title = "";
    let targetPreview = "";

    if (nTools === 1) {
      const s = steps[0];
      const cat = classifyToolStep(s);
      iconName = cat === "shell" ? "bash" : cat === "other" ? "plug" : cat;
      if (s.server === "bridge" && (s.tool === "pull_workspace" || s.tool === "push_workspace")) {
        title = s.tool === "pull_workspace" ? "Sandbox pull" : "Sandbox push";
      } else {
        title = `${s.server || "mcp"}.${s.tool || "call"}`;
      }
      targetPreview = extractKeyArgSummary(s.server, s.tool, s.arguments);
    } else {
      if (hasRunning) {
        iconName = activeCat === "shell" ? "bash" : activeCat === "other" ? "plug" : activeCat;
        title = `Running ${plural(nTools, "tool")}…`;
      } else if (nRead > 0 && !nShell && !nSearch && !nEdit && !nOther) {
        iconName = "read";
        title = `Read ${plural(nRead, "file")}`;
      } else if (nEdit > 0 && !nShell && !nSearch && !nRead && !nOther) {
        iconName = "edit";
        title = `Edited ${plural(nEdit, "file")}`;
      } else if (nSearch > 0 && !nShell && !nRead && !nEdit && !nOther) {
        iconName = "search";
        title = `Ran ${plural(nSearch, "search")}`;
      } else if (nShell > 0 && !nSearch && !nRead && !nEdit && !nOther) {
        iconName = "bash";
        title = `Ran ${plural(nShell, "command")}`;
      } else {
        iconName = nShell > 0 ? "bash" : nEdit > 0 ? "edit" : nSearch > 0 ? "search" : "plug";
        title = `Used ${plural(nTools, "tool")}`;
      }
      const previewStep = steps.find((s) => s.running) || steps[steps.length - 1];
      targetPreview = previewStep
        ? extractKeyArgSummary(previewStep.server, previewStep.tool, previewStep.arguments)
        : "";
    }

    let statusHtml = "";
    if (hasRunning) {
      statusHtml = `<span class="claude-tool-dot" aria-hidden="true"></span>`;
    } else if (hasError) {
      statusHtml = `<span class="tw-step-status err">✕</span>`;
    } else {
      statusHtml = `<span class="tw-step-status ok">✓</span>`;
    }

    const durText = hasRunning ? "running…" : tookMs > 0 ? fmtExactDuration(tookMs) : "";
    const stepsSnapshot = [...steps];
    const renderBody = () =>
      stepsSnapshot.length === 1
        ? buildSingleStepInspectorHtml(stepsSnapshot[0])
        : stepsSnapshot.map(renderStepItemHtml).join("");

    if (!isOpen) {
      lazyBodyRenderers.set(groupKey, renderBody);
    }

    return `
      <div class="claude-tool-card ${collapsedCls}" data-role="claude.tool-card" data-expand-key="${escapeHtml(groupKey)}">
        <button type="button" class="claude-tool-head" data-toggle-expand="${escapeHtml(groupKey)}">
          <span class="claude-tool-left">
            <span class="claude-tool-cat">${STEP_CAT_SVGS[iconName] || STEP_CAT_SVGS.plug}</span>
            <span class="claude-tool-title">${escapeHtml(title)}</span>
            ${targetPreview ? `<span class="claude-tool-target">${escapeHtml(targetPreview)}</span>` : ""}
          </span>
          <span class="claude-tool-right">
            ${durText ? `<span>${escapeHtml(durText)}</span>` : ""}
            ${statusHtml}
            ${CHEVRON_SVG}
          </span>
        </button>
        <div class="claude-tool-body" data-lazy-key="${escapeHtml(groupKey)}"${isOpen ? ' data-hydrated="1"' : ""}>
          ${isOpen ? renderBody() : ""}
        </div>
      </div>
    `;
  }

  function renderTurnHtml(turn, turnIdx, isLiveTurn, _prevTurnTs) {
    if (turn.isCompactionTurn && turn.compactMsg) {
      const cm = turn.compactMsg;
      const expandKey = `compact:${cm.id}`;
      const isOpen = uiExpandState.get(expandKey) === true;
      const beforeTok = Number(cm.meta?.beforeTokens || 0);
      const afterTok = Number(cm.meta?.afterTokens || 0);
      const savedPct =
        beforeTok > afterTok && beforeTok > 0 ? Math.max(1, Math.min(99, Math.round((1 - afterTok / beforeTok) * 100))) : 0;
      const modeTag = cm.meta?.autoTriggered ? "Auto-compacted" : "Context compacted";
      const statsTag =
        beforeTok > 0 && afterTok > 0
          ? ` · ${compactCount(beforeTok)} → ${compactCount(afterTok)} tok${savedPct > 0 ? ` (-${savedPct}%)` : ""}`
          : "";
      const label = `⚡ ${modeTag}${statsTag}`;
      if (!isOpen) {
        lazyBodyRenderers.set(expandKey, () => renderMarkdown(cm.content || ""));
      }
      return `
        <article class="turn-block" data-turn-idx="${turnIdx}">
          <div class="compaction-turn-wrap ${isOpen ? "" : "collapsed"}" data-expand-key="${escapeHtml(expandKey)}">
            <div class="compaction-divider-row">
              <span class="compaction-divider-line"></span>
              <button type="button" class="compaction-pill-btn" data-toggle-expand="${escapeHtml(expandKey)}" title="Click to inspect context handoff summary">
                ${CHEVRON_SVG}
                <span class="compaction-pill-label">${escapeHtml(label)}</span>
              </button>
              <span class="compaction-divider-line"></span>
            </div>
            <div class="compaction-summary-body prose" data-lazy-key="${escapeHtml(expandKey)}"${
              isOpen ? ' data-hydrated="1"' : ""
            }>${isOpen ? renderMarkdown(cm.content || "") : ""}</div>
          </div>
        </article>
      `;
    }

    const parts = [];
    const blockInner = [];

    if (turn.userMsg) {
      const u = turn.userMsg;
      const userText = String(u.content || "");
      const userCopyId = userText.trim() ? registerCopyPayload(userText) : "";
      const userAtts = Array.isArray(u.meta?.attachments) ? u.meta.attachments : [];
      let attHtml = "";
      if (userAtts.length > 0) {
        const nodes = userAtts
          .map((att) => {
            const href = escapeHtml(resolveAttachmentUrl(att.url || att.dataUrl || ""));
            const name = escapeHtml(att.name || "attachment");
            if (String(att.mimeType || "").startsWith("image/") && href) {
              return `<a class="user-att-img-link" href="${href}" target="_blank" rel="noopener noreferrer" title="${name}"><img class="user-att-img" src="${href}" alt="${name}" loading="lazy" /></a>`;
            }
            const extLabel = escapeHtml(fileExtBadge(att.name, att.mimeType));
            const sizeLabel = att.size ? `<span class="user-att-size">${escapeHtml(formatFileSize(att.size))}</span>` : "";
            return `<a class="user-att-file-link" href="${href || "#"}" target="_blank" rel="noopener noreferrer" title="${name}">
              <span class="user-att-ext">${extLabel}</span>
              <span class="user-att-meta">
                <span class="user-att-name">${name}</span>
                ${sizeLabel}
              </span>
            </a>`;
          })
          .join("");
        attHtml = `<div class="turn-user-attachments">${nodes}</div>`;
      }
      const splitLeadingUserQuotes = (raw) => {
        const src = String(raw || "").replace(/\r\n/g, "\n");
        if (!src.startsWith(">")) return { quotes: [], body: src };
        const lines = src.split("\n");
        const quotes = [];
        let idx = 0;
        while (idx < lines.length && /^>\s?/.test(lines[idx])) {
          const block = [];
          while (idx < lines.length && /^>\s?/.test(lines[idx])) {
            block.push(lines[idx].replace(/^>\s?/, ""));
            idx++;
          }
          const qText = block.join("\n").trim();
          if (qText) quotes.push(qText);
          while (idx < lines.length && lines[idx].trim() === "") idx++;
        }
        if (quotes.length === 0) return { quotes: [], body: src };
        return { quotes, body: lines.slice(idx).join("\n").trim() };
      };
      const parsedUser = splitLeadingUserQuotes(userText);
      const userQuoteHtml =
        parsedUser.quotes.length > 0
          ? `<div class="turn-user-quotes">${parsedUser.quotes
              .map(
                (q) => `
                  <div class="turn-user-quote" title="${escapeHtml(q)}">
                    <span class="turn-user-quote-icon" aria-hidden="true">↳</span>
                    <span class="turn-user-quote-text">${escapeHtml(q)}</span>
                  </div>
                `
              )
              .join("")}</div>`
          : "";
      const bodyForBubble = parsedUser.quotes.length > 0 ? parsedUser.body : userText;
      const formattedUserHtml = escapeHtml(bodyForBubble).replace(
        /(^|[\s([{，。！？、；：])@([A-Za-z][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_-]+)*)/g,
        '$1<span class="user-mention-pill">@$2</span>'
      );
      const bubbleHtml = bodyForBubble.trim()
        ? `<div class="turn-user-bubble"><span class="turn-user-text">${formattedUserHtml}</span></div>`
        : "";
      blockInner.push(`
        <div class="turn-user">
          <div class="turn-user-tools">
            <span>#${turnIdx + 1}</span>
            <span>·</span>
            <span>${escapeHtml(formatClockTime(u.created_at))}</span>
            ${
              userCopyId
                ? `<span>·</span><button type="button" class="copy-chip-btn" data-copy-id="${userCopyId}">Copy</button>`
                : ""
            }
          </div>
          ${attHtml}
          ${userQuoteHtml}
          ${bubbleHtml}
        </div>
      `);
    }

    let finalAssistantMsg = null;
    if (!isLiveTurn && turn.items.length > 0) {
      const last = turn.items[turn.items.length - 1];
      if (last.role === "assistant" && (last.meta?.toolCallCount || 0) === 0 && !last.meta?.isProgressUpdate) {
        finalAssistantMsg = last;
      }
    }

    const workEntries = [];
    let pendingStepGroup = [];
    let stepGroupCounter = 0;
    let nSteps = 0;
    let nThoughts = 0;
    let computedDurationMs = 0;
    let turnModel =
      (isLiveTurn ? activeRun?.model || getActiveModel() : getActiveModel()) ||
      extensionState.model ||
      "Gemini Neon";
    let errorBannerMsg = "";

    const flushStepGroup = () => {
      if (pendingStepGroup.length === 0) return;
      workEntries.push({ kind: "steps", steps: [...pendingStepGroup], groupIdx: stepGroupCounter++ });
      pendingStepGroup = [];
    };

    for (const item of turn.items) {
      if (item === finalAssistantMsg) {
        if (item.meta?.model) turnModel = item.meta.model;
        const cleanedFinalThought = cleanThoughtBodyText(item.meta?.thought);
        if (cleanedFinalThought || (item.meta?.thoughtDurationMs && item.meta.thoughtDurationMs >= 1000)) {
          flushStepGroup();
          nThoughts += 1;
          workEntries.push({
            kind: "thought",
            key: `thought:${item.id}`,
            text: cleanedFinalThought,
            durationMs: item.meta?.thoughtDurationMs,
            isLive: false,
          });
        }
        if (item.meta?.turnDurationMs) {
          computedDurationMs = item.meta.turnDurationMs;
        } else if (item.meta?.durationMs) {
          computedDurationMs += item.meta.durationMs;
        }
        continue;
      }

      if (item.role === "assistant") {
        if (item.meta?.model) turnModel = item.meta.model;
        if (item.meta?.durationMs) computedDurationMs += item.meta.durationMs;

        const cleanedStepThought = cleanThoughtBodyText(item.meta?.thought);
        if (cleanedStepThought || (item.meta?.thoughtDurationMs && item.meta.thoughtDurationMs >= 1000)) {
          flushStepGroup();
          nThoughts += 1;
          workEntries.push({
            kind: "thought",
            key: `thought:${item.id}`,
            text: cleanedStepThought,
            durationMs: item.meta?.thoughtDurationMs,
            isLive: false,
          });
        }

        const commentary = stripMcpCallFences(item.content || item.meta?.cleanProse || "");
        if (commentary) {
          flushStepGroup();
          workEntries.push({ kind: "commentary", text: commentary });
        }
        continue;
      }

      if (item.role === "tool") {
        if (item.meta?.server === "bridge" && item.meta?.tool === "error") {
          errorBannerMsg = item.content;
          continue;
        }
        nSteps += 1;
        if (item.meta?.durationMs) computedDurationMs += item.meta.durationMs;
        pendingStepGroup.push({
          key: item.id,
          server: item.meta?.server || "mcp",
          tool: item.meta?.tool || "call",
          arguments: item.meta?.arguments || {},
          output: item.content,
          ok: item.meta?.ok !== false,
          durationMs: item.meta?.durationMs || 0,
          running: false,
        });
      }
    }

    let liveFinalStreamingMd = "";
    let livePhaseSuffix = "";

    if (isLiveTurn) {
      if (activeRun?.reconnecting) {
        livePhaseSuffix = "Reconnecting…";
      } else if (activeRun?.phase === "preparing") {
        livePhaseSuffix =
          (activeRun?.provider || getActiveProvider()) === "gemini"
            ? "Aligning Gemini Web tab…"
            : "Aligning AI Studio tab…";
      } else if (activeRun?.phase === "compacting") {
        livePhaseSuffix = "Compacting context into fresh session…";
      } else if (activeRun?.phase === "synthesizing") {
        livePhaseSuffix = "Synthesizing final summary…";
      }

      if (streamPreview) {
        const rawLiveForTodo = String(streamPreview.text || "").trim();
        const isBuildTodoOnly = isUnfinishedBuildTodoBlock(rawLiveForTodo);
        if (streamPreview.thought) {
          flushStepGroup();
          nThoughts += 1;
          workEntries.push({
            kind: "thought",
            key: `thought:live-${turn.key}-${activeRun?.round || 1}`,
            text: streamPreview.thought,
            durationMs: 0,
            isLive: !streamPreview.text || isBuildTodoOnly,
          });
        }

        const rawLive = String(streamPreview.text || "");
        const hasPendingMcpFence =
          rawLive.includes("@@MCP-CALL@@") ||
          /@@MCP-[A-Z_-]*$/.test(rawLive) ||
          /```(?:json|jsonl)?\s*@@MCP/i.test(rawLive);
        if (hasPendingMcpFence) {
          const preCallCommentary = stripMcpCallFences(rawLive);
          if (preCallCommentary) {
            flushStepGroup();
            workEntries.push({ kind: "commentary", text: preCallCommentary });
          }
          if (!runningTools.length) {
            livePhaseSuffix = "Preparing MCP tool call…";
          }
        } else if (rawLive.trim()) {
          liveFinalStreamingMd = stripMcpCallFences(rawLive);
        }
      }

      if (runningTools.length > 0) {
        const completedToolIds = new Set(
          turn.items
            .filter((it) => it && it.role === "tool" && it.meta?.id)
            .map((it) => String(it.meta.id))
        );
        const liveRunning = runningTools.filter((rt) => rt && (!rt.id || !completedToolIds.has(String(rt.id))));
        if (liveRunning.length !== runningTools.length) {
          runningTools = liveRunning;
        }
        if (liveRunning.length > 0) {
          for (const rt of liveRunning) {
            nSteps += 1;
            pendingStepGroup.push({
              key: `live-${rt.id || nSteps}`,
              server: rt.server || "mcp",
              tool: rt.tool || "call",
              arguments: rt.arguments || {},
              output: "",
              ok: true,
              durationMs: 0,
              running: true,
            });
          }
          livePhaseSuffix = liveRunning.map((t) => `${t.server}.${t.tool}`).join(", ");
        }
      }
    }

    flushStepGroup();
    turn.nSteps = nSteps;
    turn.nThoughts = nThoughts;
    turn.isLive = isLiveTurn;

    const finalMdText = isLiveTurn
      ? liveFinalStreamingMd
      : finalAssistantMsg
      ? stripMcpCallFences(finalAssistantMsg.content || finalAssistantMsg.meta?.cleanProse || "")
      : "";

    const modelNodes = [];
    const isClaudeReplyFormat = currentUiStyle === "claude";

    if (isClaudeReplyFormat) {
      const hasAnyAssistantContent =
        workEntries.length > 0 || Boolean(finalMdText) || isLiveTurn || Boolean(errorBannerMsg);

      if (hasAnyAssistantContent) {
        const cleanModelBadge = escapeHtml(
          String(turnModel || "Gemini").replace(/\s*\((?:Preview|Experimental)\)\s*$/i, "")
        );
        modelNodes.push(`
          <div class="claude-reply-head">
            ${GEMINI_COLOR_SPARK_SVG}
            <span class="claude-reply-author">${cleanModelBadge || "Gemini"}</span>
          </div>
        `);

        for (const e of workEntries) {
          if (e.kind === "thought") {
            const thHtml = renderClaudeThoughtCardHtml(e);
            if (thHtml) modelNodes.push(thHtml);
          } else if (e.kind === "commentary") {
            modelNodes.push(`<div class="claude-interleaved-prose prose">${renderMarkdown(e.text)}</div>`);
          } else if (e.kind === "steps") {
            modelNodes.push(renderClaudeToolGroupHtml(e.steps, turn.key, e.groupIdx));
          }
        }

        if (finalMdText) {
          modelNodes.push(`<div class="turn-final-prose prose">${renderMarkdown(finalMdText)}</div>`);
        }

        if (isLiveTurn) {
          const startedAt = activeRun?.startedAt || turn.userMsg?.created_at || Date.now();
          const elapsedStr = fmtWorkDuration(Date.now() - startedAt);
          const liveRawTrim = String(liveFinalStreamingMd || "").trim();
          const isBuildTodoStatus = isUnfinishedBuildTodoBlock(liveRawTrim);
          let latestThoughtStep = "";
          if (streamPreview?.thought) {
            const boldMatches = Array.from(String(streamPreview.thought).matchAll(/\*\*([^*\n]{3,90})\*\*/g));
            if (boldMatches.length > 0) {
              latestThoughtStep = boldMatches[boldMatches.length - 1][1].replace(/\s+/g, " ").trim();
            } else {
              latestThoughtStep = thoughtPreview(streamPreview.thought, 62);
            }
          }
          const nativeStep = String(streamPreview?.nativeStep || activeRun?.nativeStep || "").trim();
          const nativeStepCount = Number(streamPreview?.nativeStepCount || activeRun?.nativeStepCount || 0);
          const nativeStepDisplay = nativeStep
            ? nativeStepCount > 1 && !/\b\d+\s+(?:files?|steps?|commands?)\b/i.test(nativeStep)
              ? `Build (${nativeStepCount}): ${nativeStep}`
              : `Build: ${nativeStep}`
            : "";

          let lastToolBrief = "";
          if (!livePhaseSuffix && !nativeStepDisplay) {
            for (let ti = turn.items.length - 1; ti >= 0; ti--) {
              const it = turn.items[ti];
              if (it && it.role === "tool" && !(it.meta?.server === "bridge" && it.meta?.tool === "error")) {
                const fn = `${it.meta?.server || "mcp"}.${it.meta?.tool || "call"}`;
                const argS = extractKeyArgSummary(it.meta?.server, it.meta?.tool, it.meta?.arguments);
                const rawBrief = argS ? `${it.meta?.tool || fn}: ${argS}` : fn;
                lastToolBrief = rawBrief.length > 52 ? rawBrief.slice(0, 52) + "…" : rawBrief;
                break;
              }
            }
          }

          const statusLabel = livePhaseSuffix
            ? livePhaseSuffix
            : activeRun?.phase === "compacting"
            ? "Compacting context…"
            : nativeStepDisplay
            ? nativeStepDisplay
            : isBuildTodoStatus
            ? latestThoughtStep
              ? `Working: ${latestThoughtStep}`
              : "Working through Build steps…"
            : liveFinalStreamingMd
            ? "Generating response…"
            : latestThoughtStep
            ? `Thinking: ${latestThoughtStep}`
            : "Thinking…";

          const idleInfo = getActiveRunIdleInfo();
          const statusStateCls =
            idleInfo.tone === "stalled" ? " is-stalled" : idleInfo.tone === "quiet" ? " is-quiet" : "";

          modelNodes.push(`
            <div class="claude-live-status${statusStateCls}" data-role="agent.claude-live">
              <span class="claude-live-dot" aria-hidden="true"></span>
              <span class="claude-live-main tw-shimmer" title="${escapeHtml(statusLabel)}">${escapeHtml(statusLabel)}</span>
              ${
                lastToolBrief
                  ? `<span class="claude-live-sep">·</span><span class="claude-live-last-tool" title="Most recent tool step: ${escapeHtml(
                      lastToolBrief
                    )}">last: ${escapeHtml(lastToolBrief)}</span>`
                  : ""
              }
              <span class="claude-live-sep">·</span>
              <span class="claude-live-freshness tone-${escapeHtml(idleInfo.tone)}" data-live-freshness="1">${escapeHtml(
                idleInfo.label || "active now"
              )}</span>
              <button type="button" class="alert-action-btn claude-live-stall-btn" data-inline-stop-resume="1" ${
                idleInfo.showStopResume ? "" : "hidden "
              }${stopAndResumeInFlight ? "disabled" : ""}>${
                stopAndResumeInFlight ? "Resuming…" : "Stop & Resume"
              }</button>
              <span class="claude-live-sep">·</span>
              <span class="tw-live-timer" data-live-started-at="${startedAt}">${escapeHtml(elapsedStr)}</span>
            </div>
          `);
        }
      }

      if (errorBannerMsg) {
        modelNodes.push(`
          <div class="turn-error-card" data-role="omp.error">
            <span>✕ ${escapeHtml(errorBannerMsg)}</span>
            ${
              turn.userMsg
                ? `<button type="button" class="alert-action-btn" data-retry-prompt="${encodeURIComponent(
                    turn.userMsg.content
                  )}">Retry</button>`
                : ""
            }
          </div>
        `);
      }

      if (!isLiveTurn && (finalAssistantMsg || nSteps > 0)) {
        const durMs =
          finalAssistantMsg?.meta?.turnDurationMs ||
          computedDurationMs ||
          (finalAssistantMsg
            ? Math.max(
                0,
                (finalAssistantMsg.created_at || 0) - (turn.userMsg?.created_at || finalAssistantMsg.created_at || 0)
              )
            : 0);
        const tokCount = finalAssistantMsg?.meta?.tokenCount || 0;
        const usageParts = [];
        if (durMs > 0) usageParts.push(fmtExactDuration(durMs));
        if (tokCount > 0) usageParts.push(`${compactCount(tokCount)} tok`);
        else if (nSteps > 0) usageParts.push(plural(nSteps, "step"));
        let usageLine = usageParts.length > 0 ? usageParts.join(" · ") : "";
        if (finalAssistantMsg?.meta?.synthesizedAfterMaxRounds) {
          usageLine += `${usageLine ? " · " : ""}synthesized at ${finalAssistantMsg.meta.maxToolRounds || 50}-round limit`;
        }
        const lastCommentary = [...workEntries].reverse().find((x) => x.kind === "commentary")?.text || "";
        const copyableReplyText = finalMdText || lastCommentary;
        const replyCopyId = copyableReplyText ? registerCopyPayload(copyableReplyText) : "";

        if (replyCopyId || usageLine) {
          modelNodes.push(`
            <div class="claude-turn-actions" data-role="omp.turn.usage" title="${escapeHtml(
              finalAssistantMsg?.meta?.tokenText || turnModel
            )}">
              <div>
                ${
                  replyCopyId
                    ? `<button type="button" class="claude-copy-btn" data-copy-id="${replyCopyId}" title="Copy response">${COPY_ICON_SVG}<span class="copy-btn-label">Copy</span></button>`
                    : ""
                }
              </div>
              ${usageLine ? `<span class="turn-usage-stats">${escapeHtml(usageLine)}</span>` : ""}
            </div>
          `);
        }
      }

      if (modelNodes.length > 0) {
        blockInner.push(`<div class="turn-model claude-turn-model">${modelNodes.join("")}</div>`);
      }
      parts.push(`<article class="turn-block" data-turn-idx="${turnIdx}">${blockInner.join("")}</article>`);
      return parts.join("");
    }

    const hasWorkTree = workEntries.length > 0 || isLiveTurn;

    if (hasWorkTree) {
      const workKey = `work:${turn.key}`;
      const hasCompletedAnswer = Boolean(
        finalAssistantMsg && stripMcpCallFences(finalAssistantMsg.content || finalAssistantMsg.meta?.cleanProse || "")
      );
      const defaultOpen = isLiveTurn || (!hasCompletedAnswer && !errorBannerMsg)
        ? true
        : hubSettings.foldFinishedWork === false;
      const isOpen = uiExpandState.has(workKey) ? uiExpandState.get(workKey) : defaultOpen;
      const collapsedCls = isOpen ? "" : "collapsed";

      const renderWorkBodyHtml = () =>
        workEntries
          .map((e) => {
            if (e.kind === "thought") return renderThoughtNodeHtml(e);
            if (e.kind === "commentary") return `<div class="tw-commentary prose">${renderMarkdown(e.text)}</div>`;
            if (e.kind === "steps") return renderStepGroupHtml(e.steps, turn.key, e.groupIdx);
            return "";
          })
          .join("");

      if (!isOpen && workEntries.length > 0) {
        lazyBodyRenderers.set(workKey, renderWorkBodyHtml);
      }

      let headInner = "";
      if (isLiveTurn) {
        const startedAt = activeRun?.startedAt || turn.userMsg?.created_at || Date.now();
        const elapsedStr = fmtWorkDuration(Date.now() - startedAt);
        const liveModelLabel = String(turnModel || "Model").replace(/\s*\((?:Preview|Experimental)\)\s*$/i, "");
        const workingVerb = activeRun?.phase === "compacting" ? "is compacting context…" : "is working…";
        headInner = `
          ${CHEVRON_SVG}
          <span class="tw-shimmer">${escapeHtml(liveModelLabel)} ${workingVerb}</span>
          <span class="tw-live-timer" data-live-started-at="${startedAt}">${escapeHtml(elapsedStr)}</span>
          ${livePhaseSuffix ? `<span class="tw-live-phase">· ${escapeHtml(livePhaseSuffix)}</span>` : ""}
        `;
      } else {
        if (!computedDurationMs && turn.userMsg && finalAssistantMsg) {
          computedDurationMs = Math.max(0, (finalAssistantMsg.created_at || 0) - (turn.userMsg.created_at || 0));
        }
        const summaryStr = buildTurnWorkSummaryText(turnModel, computedDurationMs, nSteps, nThoughts);
        headInner = `
          ${CHEVRON_SVG}
          <span class="tw-summary-text">${escapeHtml(summaryStr)}</span>
        `;
      }

      modelNodes.push(`
        <div
          class="turn-work ${collapsedCls}"
          data-role="${isLiveTurn ? "agent.turn-work.live" : "agent.turn-work"}"
          data-expand-key="${escapeHtml(workKey)}"
        >
          <button type="button" class="tw-head" data-toggle-expand="${escapeHtml(workKey)}">
            ${headInner}
          </button>
          <div class="tw-body" data-lazy-key="${escapeHtml(workKey)}"${isOpen ? ' data-hydrated="1"' : ""}>${
            isOpen && workEntries.length > 0 ? renderWorkBodyHtml() : ""
          }</div>
        </div>
      `);
    }

    if (finalMdText) {
      modelNodes.push(`<div class="turn-final-prose prose">${renderMarkdown(finalMdText)}</div>`);
    }

    if (errorBannerMsg) {
      modelNodes.push(`
        <div class="turn-error-card" data-role="omp.error">
          <span>✕ ${escapeHtml(errorBannerMsg)}</span>
          ${
            turn.userMsg
              ? `<button type="button" class="alert-action-btn" data-retry-prompt="${encodeURIComponent(
                  turn.userMsg.content
                )}">Retry</button>`
              : ""
          }
        </div>
      `);
    }

    if (!isLiveTurn && finalAssistantMsg && finalMdText) {
      const durMs =
        finalAssistantMsg.meta?.turnDurationMs ||
        computedDurationMs ||
        Math.max(0, (finalAssistantMsg.created_at || 0) - (turn.userMsg?.created_at || finalAssistantMsg.created_at || 0));
      const tokCount = finalAssistantMsg.meta?.tokenCount || 0;
      const usageParts = [];
      if (durMs > 0) usageParts.push(fmtExactDuration(durMs));
      if (tokCount > 0) usageParts.push(`${compactCount(tokCount)} tok`);
      else if (nSteps > 0) usageParts.push(plural(nSteps, "step"));
      let usageLine = usageParts.length > 0 ? `${usageParts.join(" · ")} this turn` : `${turnModel}`;
      if (finalAssistantMsg.meta?.synthesizedAfterMaxRounds) {
        usageLine += ` · synthesized at ${finalAssistantMsg.meta.maxToolRounds || 50}-round limit`;
      }
      const replyCopyId = registerCopyPayload(finalMdText);

      modelNodes.push(`
        <div class="turn-usage-footer" data-role="omp.turn.usage" title="${escapeHtml(
          finalAssistantMsg.meta?.tokenText || turnModel
        )}">
          <span class="turn-usage-stats">${escapeHtml(usageLine)}</span>
          <button type="button" class="copy-chip-btn" data-copy-id="${replyCopyId}">Copy</button>
        </div>
      `);
    }

    if (modelNodes.length > 0) {
      blockInner.push(`<div class="turn-model">${modelNodes.join("")}</div>`);
    }

    parts.push(`<article class="turn-block" data-turn-idx="${turnIdx}">${blockInner.join("")}</article>`);
    return parts.join("");
  }

  // --- Interactive Right-Edge Conversation Timeline Renderer & Scroll Spy ---
  function renderTurnTimeline(turns, startTurnIdx = 0) {
    currentTurnsCache = turns || [];
    if (!turns || turns.length === 0) {
      turnTimeline.style.display = "none";
      turnTimelineTrack.innerHTML = "";
      turnTimelineCard.hidden = true;
      return;
    }

    turnTimeline.style.display = "flex";
    if (activeTimelineIdx < startTurnIdx || activeTimelineIdx >= turns.length) {
      activeTimelineIdx = turns.length - 1;
    }

    const itemsHtml = [];
    for (let idx = startTurnIdx; idx < turns.length; idx++) {
      const t = turns[idx];
      const cls = [
        "tl-tick-btn",
        idx === activeTimelineIdx ? "active" : "",
        t.isLive ? "live" : "",
        t.isCompactionTurn ? "compact" : "",
      ]
        .filter(Boolean)
        .join(" ");
      itemsHtml.push(
        `<button type="button" class="${cls}" data-tl-idx="${idx}" aria-label="Jump to turn ${idx + 1}"><span class="tl-tick-bar"></span></button>`
      );
    }
    turnTimelineTrack.innerHTML = itemsHtml.join("");
  }

  function getDocScrollMetrics() {
    const el = document.scrollingElement || document.documentElement;
    const scrollTop = window.scrollY ?? el.scrollTop ?? 0;
    const scrollHeight = el.scrollHeight || 0;
    const clientHeight = window.innerHeight || el.clientHeight || 0;
    return { el, scrollTop, scrollHeight, clientHeight };
  }

  function scrollToChatBottom(smooth = false) {
    const { el } = getDocScrollMetrics();
    window.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "instant" });
  }

  function lockScrollToBottom(durationMs = 2200) {
    stickToBottom = true;
    forceStickUntil = Date.now() + durationMs;
    if (jumpBottomBtn) jumpBottomBtn.style.display = "none";
    scrollToChatBottom(false);
    requestAnimationFrame(() => {
      scrollToChatBottom(false);
      setTimeout(() => {
        if (stickToBottom) scrollToChatBottom(false);
      }, 90);
    });
  }

  function updateTimelineActiveFromScroll() {
    const blocks = chatColumn.querySelectorAll("article.turn-block[data-turn-idx]");
    if (blocks.length === 0) return;
    const thresholdY = (window.innerHeight || 800) * 0.38;
    let bestIdx = Number(blocks[0].getAttribute("data-turn-idx")) || 0;
    for (let i = 0; i < blocks.length; i++) {
      const rect = blocks[i].getBoundingClientRect();
      if (rect.top <= thresholdY) bestIdx = Number(blocks[i].getAttribute("data-turn-idx")) || bestIdx;
      else break;
    }
    if (bestIdx !== activeTimelineIdx) {
      activeTimelineIdx = bestIdx;
      turnTimelineTrack.querySelectorAll("[data-tl-idx]").forEach((btn) => {
        btn.classList.toggle("active", Number(btn.getAttribute("data-tl-idx")) === bestIdx);
      });
    }
  }

  turnTimelineTrack.addEventListener("mouseover", (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-tl-idx]") : null;
    if (!btn) return;
    const idx = Number(btn.getAttribute("data-tl-idx"));
    const t = currentTurnsCache[idx];
    if (!t) return;

    const ts = t.compactMsg?.created_at || t.userMsg?.created_at || t.items[0]?.created_at || 0;
    const promptTxt = t.isCompactionTurn
      ? "⚡ Context compacted (fresh tab handoff)"
      : (t.userMsg?.content || "Assistant output").replace(/\s+/g, " ").trim();
    const metaBadges = [];
    if (t.isLive) metaBadges.push("Working…");
    else {
      if (t.nSteps > 0) metaBadges.push(plural(t.nSteps, "step"));
      if (t.nThoughts > 0) metaBadges.push(plural(t.nThoughts, "thought"));
    }

    turnTimelineCard.innerHTML = `
      <div class="tl-card-meta">
        <span>Turn #${idx + 1}</span>
        <span>${escapeHtml(formatClockTime(ts))}</span>
      </div>
      <div class="tl-card-prompt">${escapeHtml(promptTxt)}</div>
      ${metaBadges.length > 0 ? `<div class="tl-card-sub">${escapeHtml(metaBadges.join(" · "))}</div>` : ""}
    `;
    turnTimelineCard.hidden = false;
  });

  turnTimeline.addEventListener("mouseleave", () => {
    turnTimelineCard.hidden = true;
  });

  turnTimelineTrack.addEventListener("click", (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-tl-idx]") : null;
    if (!btn) return;
    const idx = Number(btn.getAttribute("data-tl-idx"));
    const targetEl = chatColumn.querySelector(`[data-turn-idx="${idx}"]`);
    if (targetEl) {
      stickToBottom = idx === currentTurnsCache.length - 1;
      const top = Math.max(0, (window.scrollY || 0) + targetEl.getBoundingClientRect().top - 66);
      window.scrollTo({ top, behavior: "smooth" });
      targetEl.classList.add("flash-jump");
      setTimeout(() => targetEl.classList.remove("flash-jump"), 900);
    }
  });

  function renderMessages() {
    const isRunningHere = Boolean(activeRun && activeRun.conversationId === currentConvId);

    if (hydratingConvId === currentConvId && currentMessages.length === 0 && !isRunningHere) {
      renderTurnTimeline([]);
      const conv = conversations.find((c) => c.id === currentConvId);
      const srcLabel =
        conv?.provider === "gemini"
          ? "Gemini Web"
          : conv?.mode === "chat"
          ? "Google AI Studio Playground"
          : "Google AI Studio Build";
      chatColumn.innerHTML = `
        <div class="zero-state">
          <div class="zero-model-pill">Syncing official session…</div>
          <h1 class="zero-heading">Loading conversation from ${escapeHtml(srcLabel)}</h1>
          <p class="zero-desc">Fetching existing messages from your signed-in Chrome session so you can read and continue seamlessly with MCP tools.</p>
        </div>
      `;
      return;
    }

    const activeConvObj = conversations.find((c) => c.id === currentConvId);
    if (
      currentMessages.length === 0 &&
      !isRunningHere &&
      activeConvObj?.aistudio_url &&
      hydratedBuildWorkspaceIds.has(currentConvId)
    ) {
      renderTurnTimeline([]);
      const { enabled } = countEnabledMcpTools();
      chatColumn.innerHTML = `
        <div class="zero-state build-hero">
          <div class="build-neon-badge">
            <span class="build-neon-orb">✓</span>
            <span>Connected to Build App · ${enabled} MCP tools ready</span>
          </div>
          <h1 class="zero-heading">${escapeHtml(activeConvObj.title || "AI Studio Build App")}</h1>
          <p class="zero-desc">
            This existing Google AI Studio Build project is loaded and ready to continue. Send any prompt below to inspect or modify it with full MCP tool access.
          </p>
        </div>
      `;
      return;
    }

    if (currentMessages.length === 0 && !isRunningHere) {
      renderTurnTimeline([]);
      const prov = getActiveProvider();
      const uiMode = getActiveMode(prov);
      const activeMode = prov === "gemini" ? "Gemini Web Chat" : uiMode === "chat" ? "Playground" : "Build (Apps)";
      const isBuildMode = prov === "aistudio" && uiMode === "apps";
      const activeModel = getActiveModel(prov);
      const { enabled } = countEnabledMcpTools();

      const startersHtml = STARTERS.map(
        (s, idx) => `
          <button type="button" class="starter-pill" data-starter-idx="${idx}">
            <span class="starter-pill-title">${escapeHtml(s.title)}</span>
            <span class="starter-pill-sub">${escapeHtml(s.sub)}</span>
          </button>
        `
      ).join("");

      if (isBuildMode) {
        const curBuild = normalizeBuildSubMode(extensionState.subMode || "Max");
        chatColumn.innerHTML = `
          <div class="zero-state build-hero">
            <div class="build-neon-badge">
              <span class="build-neon-orb">4</span>
              <span>${escapeHtml(activeModel)} is here · ${escapeHtml(curBuild)} · ${enabled} MCP</span>
            </div>
            <h1 class="zero-heading">Build your ideas with Gemini</h1>
            <p class="zero-desc">
              Full Default / Plan / Max agent control bridged directly to your connected remote MCP servers.
            </p>
            <div class="starter-list">${startersHtml}</div>
          </div>
        `;
        return;
      }

      const heroTitle =
        prov === "gemini"
          ? "Orchestrate with Google Gemini Web"
          : "Build &amp; orchestrate with Google AI Studio";
      const heroDesc =
        prov === "gemini"
          ? `Connected directly to <code>gemini.google.com</code> Chat mode with native 1x-quota MCP routing and optional Bridge MCP orchestration.`
          : `Connected directly to Google AI Studio Playground &amp; your configured MCP servers with reconnect resilience and collapsible tool worklogs.`;

      chatColumn.innerHTML = `
        <div class="zero-state">
          <div class="zero-model-pill">${escapeHtml(activeModel)} · ${escapeHtml(activeMode)} · ${enabled} MCP tools</div>
          <h1 class="zero-heading">${heroTitle}</h1>
          <p class="zero-desc">${heroDesc}</p>
          <div class="starter-list">${startersHtml}</div>
        </div>
      `;
      return;
    }

    lazyBodyRenderers.clear();
    copyPayloadMap.clear();
    copyPayloadSeq = 0;

    const turns = groupMessagesIntoTurns(currentMessages, isRunningHere);
    const startIdx = Math.max(0, turns.length - visibleTurnLimit);
    let prevTs =
      startIdx > 0 ? turns[startIdx - 1].userMsg?.created_at || turns[startIdx - 1].items[0]?.created_at || 0 : 0;

    const htmlBlocks = [];
    if (startIdx > 0 || currentConvHasOlder) {
      const mountedCount = turns.length - startIdx;
      const olderTurnsCount = startIdx;
      const olderMsgsCount = Math.max(0, currentConvTotalMessages - currentMessages.length);
      const summaryLabel =
        olderTurnsCount > 0
          ? `Showing latest ${mountedCount} of ${turns.length} loaded turns${
              olderMsgsCount > 0 ? ` (+${olderMsgsCount.toLocaleString()} archived messages)` : ""
            }`
          : `Showing latest ${mountedCount} turns (${olderMsgsCount.toLocaleString()} earlier messages archived)`;
      htmlBlocks.push(`
        <div class="older-turns-banner">
          <span>${escapeHtml(summaryLabel)}</span>
          <button type="button" class="older-turns-btn" data-load-older-turns="30">Show earlier turns</button>
          ${
            currentConvHasOlder
              ? `<button type="button" class="older-turns-btn" data-load-older-turns="all">Load all</button>`
              : ""
          }
        </div>
      `);
    }

    for (let idx = startIdx; idx < turns.length; idx++) {
      const t = turns[idx];
      const isLast = idx === turns.length - 1;
      htmlBlocks.push(renderTurnHtml(t, idx, isRunningHere && isLast, prevTs));
      prevTs = t.userMsg?.created_at || t.items[0]?.created_at || prevTs;
    }

    chatColumn.innerHTML = htmlBlocks.join("");
    if (isRunningHere) {
      const liveTailEl = chatColumn.lastElementChild;
      if (liveTailEl) {
        for (const tb of liveTailEl.querySelectorAll(".claude-thought-body, .tw-thought-body")) {
          tb.scrollTop = tb.scrollHeight;
        }
      }
    }
    renderTurnTimeline(turns, startIdx);

    if (stickToBottom) {
      scrollToChatBottom(false);
    } else {
      updateTimelineActiveFromScroll();
    }
  }

  // O(1) Incremental Live Turn Patcher: updates ONLY the last turn DOM element during streaming / tool steps
  function patchLiveTurnDom() {
    if (livePatchRafId) {
      cancelAnimationFrame(livePatchRafId);
      livePatchRafId = 0;
    }
    if (livePatchTimerId) {
      clearTimeout(livePatchTimerId);
      livePatchTimerId = 0;
    }
    lastLivePatchAt = performance.now();

    const isRunningHere = Boolean(activeRun && activeRun.conversationId === currentConvId);
    const turns = groupMessagesIntoTurns(currentMessages, isRunningHere);
    if (turns.length === 0) {
      renderMessages();
      return;
    }
    currentTurnsCache = turns;
    const lastIdx = turns.length - 1;
    const existingEl = chatColumn.querySelector(`article.turn-block[data-turn-idx="${lastIdx}"]`);
    if (!existingEl) {
      renderMessages();
      return;
    }
    const savedThoughtScroll = new Map();
    for (const tb of existingEl.querySelectorAll(".claude-thought-body[data-lazy-key], .tw-thought-body[data-lazy-key]")) {
      const k = tb.getAttribute("data-lazy-key") || "";
      if (!k) continue;
      const nearBottom = tb.scrollHeight - tb.scrollTop - tb.clientHeight <= 56;
      savedThoughtScroll.set(k, { top: tb.scrollTop, nearBottom });
    }
    const prevTs =
      lastIdx > 0 ? turns[lastIdx - 1].userMsg?.created_at || turns[lastIdx - 1].items[0]?.created_at || 0 : 0;
    existingEl.outerHTML = renderTurnHtml(turns[lastIdx], lastIdx, isRunningHere, prevTs);
    const updatedEl = chatColumn.querySelector(`article.turn-block[data-turn-idx="${lastIdx}"]`);
    if (updatedEl) {
      for (const tb of updatedEl.querySelectorAll(".claude-thought-body[data-lazy-key], .tw-thought-body[data-lazy-key]")) {
        const k = tb.getAttribute("data-lazy-key") || "";
        const prev = k ? savedThoughtScroll.get(k) : null;
        if (!prev || prev.nearBottom) {
          tb.scrollTop = tb.scrollHeight;
        } else {
          tb.scrollTop = prev.top;
        }
      }
    }

    if (stickToBottom) {
      scrollToChatBottom(false);
    }
  }

  function scheduleLiveStreamPatch() {
    if (livePatchRafId || livePatchTimerId) return;
    const elapsed = performance.now() - lastLivePatchAt;
    const run = () => {
      livePatchRafId = requestAnimationFrame(() => {
        livePatchRafId = 0;
        patchLiveTurnDom();
      });
    };
    if (elapsed >= 45) {
      run();
    } else {
      livePatchTimerId = setTimeout(() => {
        livePatchTimerId = 0;
        run();
      }, Math.max(8, 45 - elapsed));
    }
  }

  setInterval(() => {
    if (!activeRun) return;
    const tailEl = chatColumn.lastElementChild;
    if (tailEl) {
      const nodes = tailEl.querySelectorAll("[data-live-started-at]");
      for (const el of nodes) {
        const started = Number(el.getAttribute("data-live-started-at"));
        if (started > 0) {
          el.textContent = fmtWorkDuration(Date.now() - started);
        }
      }
      const liveBar = tailEl.querySelector(".claude-live-status");
      if (liveBar) {
        const idleInfo = getActiveRunIdleInfo();
        liveBar.classList.toggle("is-quiet", idleInfo.tone === "quiet");
        liveBar.classList.toggle("is-stalled", idleInfo.tone === "stalled");
        const freshEl = liveBar.querySelector("[data-live-freshness]");
        if (freshEl) {
          freshEl.textContent = idleInfo.label || "active now";
          freshEl.className = `claude-live-freshness tone-${idleInfo.tone}`;
        }
        const stallBtn = liveBar.querySelector("[data-inline-stop-resume]");
        if (stallBtn) {
          stallBtn.hidden = !idleInfo.showStopResume;
          stallBtn.disabled = Boolean(stopAndResumeInFlight);
          stallBtn.textContent = stopAndResumeInFlight ? "Resuming…" : "Stop & Resume";
        }
      }
    }
    if (getActiveRunStallMs() >= STREAM_STALL_WARN_MS || statusAlertBanner.classList.contains("is-stalled")) {
      renderAlertBanner();
    }
  }, 1000);

  // --- In-App Image Lightbox (prevents standalone PWA from navigating away to raw image URL) ---
  const imageLightbox = document.getElementById("imageLightbox");
  const imageLightboxImg = document.getElementById("imageLightboxImg");
  const imageLightboxTitle = document.getElementById("imageLightboxTitle");
  const imageLightboxDownload = document.getElementById("imageLightboxDownload");
  const imageLightboxClose = document.getElementById("imageLightboxClose");
  const imageLightboxStage = document.getElementById("imageLightboxStage");
  let lightboxOpen = false;
  let lightboxPushedHistory = false;

  function openImageLightbox(src, title = "Image") {
    if (!imageLightbox || !imageLightboxImg || !src) return;
    imageLightboxImg.src = src;
    imageLightboxImg.alt = title || "Image";
    if (imageLightboxTitle) imageLightboxTitle.textContent = title || "Image";
    if (imageLightboxDownload) {
      imageLightboxDownload.href = src;
      imageLightboxDownload.setAttribute("download", title && title !== "Image" ? title : "image.png");
    }
    imageLightbox.hidden = false;
    lightboxOpen = true;
    try {
      window.history.pushState({ ...(window.history.state || {}), __gbLightbox: true }, "");
      lightboxPushedHistory = true;
    } catch (_) {
      lightboxPushedHistory = false;
    }
  }

  function closeImageLightbox(fromPopState = false) {
    if (!lightboxOpen || !imageLightbox) return;
    lightboxOpen = false;
    imageLightbox.hidden = true;
    if (imageLightboxImg) imageLightboxImg.src = "";
    if (!fromPopState && lightboxPushedHistory) {
      lightboxPushedHistory = false;
      try {
        if (window.history.state?.__gbLightbox) window.history.back();
      } catch (_) {}
    } else {
      lightboxPushedHistory = false;
    }
  }

  imageLightboxClose?.addEventListener("click", () => closeImageLightbox(false));
  imageLightboxStage?.addEventListener("click", (ev) => {
    if (ev.target === imageLightboxStage) closeImageLightbox(false);
  });
  window.addEventListener("popstate", () => {
    if (lightboxOpen) closeImageLightbox(true);
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && lightboxOpen) {
      ev.preventDefault();
      closeImageLightbox(false);
    }
  });

  // --- Event Delegation on Chat Stream ---
  chatColumn.addEventListener("click", (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;

    const attImgLink = target.closest("a.user-att-img-link");
    if (attImgLink) {
      ev.preventDefault();
      const imgEl = attImgLink.querySelector("img");
      const src = attImgLink.getAttribute("href") || imgEl?.getAttribute("src") || "";
      const title = attImgLink.getAttribute("title") || imgEl?.getAttribute("alt") || "Image";
      if (src) openImageLightbox(src, title);
      return;
    }

    const mdImg = target.closest(".turn-md img");
    if (mdImg && mdImg.getAttribute("src")) {
      ev.preventDefault();
      openImageLightbox(mdImg.getAttribute("src"), mdImg.getAttribute("alt") || "Image");
      return;
    }

    const loadOlderBtn = target.closest("[data-load-older-turns]");
    if (loadOlderBtn && currentConvId) {
      const mode = loadOlderBtn.getAttribute("data-load-older-turns");
      const { scrollHeight: prevH, scrollTop: prevTop } = getDocScrollMetrics();
      const bottomOffset = prevH - prevTop;
      loadOlderBtn.disabled = true;
      loadOlderBtn.textContent = "Loading…";
      (async () => {
        if (mode === "all") {
          visibleTurnLimit = 100000;
          if (currentConvHasOlder) {
            const fullData = await api(`/api/conversations/${encodeURIComponent(currentConvId)}?all=1`).catch(() => null);
            if (fullData?.messages) {
              currentMessages = fullData.messages;
              currentConvTotalMessages = Number(fullData.totalMessageCount) || currentMessages.length;
              currentConvHasOlder = false;
              currentFetchLimit = currentMessages.length;
            }
          }
        } else {
          visibleTurnLimit += 30;
          const allTurnsNow = groupMessagesIntoTurns(currentMessages, Boolean(activeRun && activeRun.conversationId === currentConvId));
          if (visibleTurnLimit >= allTurnsNow.length && currentConvHasOlder) {
            currentFetchLimit += 360;
            const moreData = await api(
              `/api/conversations/${encodeURIComponent(currentConvId)}?limit=${currentFetchLimit}`
            ).catch(() => null);
            if (moreData?.messages) {
              currentMessages = moreData.messages;
              currentConvTotalMessages = Number(moreData.totalMessageCount) || currentMessages.length;
              currentConvHasOlder = Boolean(moreData.hasOlderMessages);
            }
          }
        }
        stickToBottom = false;
        renderMessages();
        const { el } = getDocScrollMetrics();
        window.scrollTo({ top: Math.max(0, (el.scrollHeight || 0) - bottomOffset), behavior: "instant" });
      })();
      return;
    }

    const toggleBtn = target.closest("[data-toggle-expand]");
    if (toggleBtn) {
      const key = toggleBtn.getAttribute("data-toggle-expand");
      const host = chatColumn.querySelector(`[data-expand-key="${CSS.escape(key)}"]`);
      if (host && key) {
        if (host.classList.contains("collapsed")) {
          const lazyEl = host.querySelector(`[data-lazy-key="${CSS.escape(key)}"]`);
          if (lazyEl && !lazyEl.dataset.hydrated && lazyBodyRenderers.has(key)) {
            lazyEl.innerHTML = lazyBodyRenderers.get(key)();
            lazyEl.dataset.hydrated = "1";
          }
        }
        const nowCollapsed = host.classList.toggle("collapsed");
        uiExpandState.set(key, !nowCollapsed);
      }
      return;
    }

    const starterBtn = target.closest("[data-starter-idx]");
    if (starterBtn) {
      const idx = Number(starterBtn.getAttribute("data-starter-idx"));
      const item = STARTERS[idx];
      if (item) {
        setPromptText(item.prompt);
        sendCurrentPrompt();
      }
      return;
    }

    const inlineStallBtn = target.closest("[data-inline-stop-resume]");
    if (inlineStallBtn) {
      triggerStopAndResume();
      return;
    }

    const retryBtn = target.closest("[data-retry-prompt]");
    if (retryBtn) {
      setPromptText(decodeURIComponent(retryBtn.getAttribute("data-retry-prompt") || ""));
      sendCurrentPrompt();
      return;
    }

    const askOptBtn = target.closest("[data-ask-select]");
    if (askOptBtn) {
      const askKey = askOptBtn.getAttribute("data-ask-select") || "";
      const qIdx = Number(askOptBtn.getAttribute("data-q-idx"));
      const oIdx = Number(askOptBtn.getAttribute("data-opt-idx"));
      const isMulti = askOptBtn.getAttribute("data-is-multi") === "1";
      const questions = askCardRegistry.get(askKey);
      if (questions && Number.isFinite(qIdx) && Number.isFinite(oIdx)) {
        const st = askCardSelections.get(askKey) || { picks: [], note: "" };
        if (isMulti) {
          const prevArr = Array.isArray(st.picks[qIdx]) ? [...st.picks[qIdx]] : [];
          const pos = prevArr.indexOf(oIdx);
          if (pos >= 0 && prevArr.length > 1) prevArr.splice(pos, 1);
          else if (pos < 0) prevArr.push(oIdx);
          st.picks[qIdx] = prevArr.sort((a, b) => a - b);
        } else {
          st.picks[qIdx] = oIdx;
        }
        askCardSelections.set(askKey, st);
        const cardEl = askOptBtn.closest(".build-ask-card");
        if (cardEl) {
          for (const b of cardEl.querySelectorAll(`[data-ask-select][data-q-idx="${qIdx}"]`)) {
            const bi = Number(b.getAttribute("data-opt-idx"));
            const on = Array.isArray(st.picks[qIdx]) ? st.picks[qIdx].includes(bi) : st.picks[qIdx] === bi;
            b.classList.toggle("is-selected", on);
          }
        }
      }
      return;
    }

    const askSubmitBtn = target.closest("[data-ask-submit]");
    if (askSubmitBtn) {
      const askKey = askSubmitBtn.getAttribute("data-ask-submit") || "";
      const questions = askCardRegistry.get(askKey);
      if (questions && questions.length > 0) {
        const st = askCardSelections.get(askKey) || { picks: [], note: "" };
        const cardEl = askSubmitBtn.closest(".build-ask-card");
        const noteEl = cardEl?.querySelector(".build-ask-note");
        const noteTxt = String(noteEl ? noteEl.value : st.note || "").trim();
        st.note = noteTxt;
        askCardSelections.set(askKey, st);
        const ansLines = questions.map((q, qIdx) => {
          const pick = st.picks[qIdx];
          if (Array.isArray(pick)) {
            const labels = pick.map((i) => q.options[i]?.label).filter(Boolean);
            return `${qIdx + 1}. ${labels.join("; ") || q.options[0]?.label || ""}`;
          }
          const chosen = q.options[typeof pick === "number" ? pick : 0] || q.options[0];
          return `${qIdx + 1}. ${chosen?.label || ""}`;
        });
        const finalAns = noteTxt ? `${ansLines.join("\n")}\n\n${noteTxt}` : ansLines.join("\n");
        setPromptText(finalAns);
        sendCurrentPrompt();
      }
      return;
    }

    const planActionBtn = target.closest("[data-plan-action]");
    if (planActionBtn) {
      const action = planActionBtn.getAttribute("data-plan-action") || "";
      const planKey = planActionBtn.getAttribute("data-plan-key") || "";
      const cardEl = planActionBtn.closest(".build-plan-card");
      const noteEl = cardEl?.querySelector(".build-plan-note");
      const noteTxt = String(noteEl ? noteEl.value : planNoteDrafts.get(planKey) || "").trim();
      if (action === "proceed") {
        setPromptText("Proceed");
        sendCurrentPrompt();
      } else if (action === "reject") {
        setPromptText("Reject plan");
        sendCurrentPrompt();
      } else if (action === "revise") {
        if (noteTxt) {
          planNoteDrafts.set(planKey, "");
          if (noteEl) noteEl.value = "";
          setPromptText(noteTxt);
          sendCurrentPrompt();
        } else if (noteEl) {
          noteEl.focus();
        } else {
          promptInput?.focus();
        }
      }
      return;
    }

    const copyBtn = target.closest("[data-copy-id], [data-copy-code], [data-copy-encoded]");
    if (copyBtn) {
      let raw = "";
      if (copyBtn.hasAttribute("data-copy-code")) {
        raw = copyBtn.closest(".studio-code-card")?.querySelector("pre code")?.textContent || "";
      } else if (copyBtn.hasAttribute("data-copy-id")) {
        raw = copyPayloadMap.get(copyBtn.getAttribute("data-copy-id") || "") || "";
      } else {
        raw = decodeURIComponent(copyBtn.getAttribute("data-copy-encoded") || "");
      }
      navigator.clipboard?.writeText(raw).then(() => {
        const labelEl = copyBtn.querySelector(".copy-btn-label");
        if (labelEl) {
          const prev = labelEl.textContent;
          labelEl.textContent = "Copied";
          setTimeout(() => {
            labelEl.textContent = prev;
          }, 1300);
        } else {
          const prev = copyBtn.textContent;
          copyBtn.textContent = "Copied";
          setTimeout(() => {
            copyBtn.textContent = prev;
          }, 1300);
        }
      });
    }
  });

  chatColumn.addEventListener("input", (e) => {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    const askKey = target.getAttribute("data-ask-note");
    if (askKey) {
      const st = askCardSelections.get(askKey) || { picks: [], note: "" };
      st.note = target.value;
      askCardSelections.set(askKey, st);
      return;
    }
    const planKey = target.getAttribute("data-plan-note");
    if (planKey) {
      planNoteDrafts.set(planKey, target.value);
      const revBtn = target.closest(".build-plan-card")?.querySelector('.build-plan-btn.is-revise');
      if (revBtn) revBtn.classList.toggle("has-note", Boolean(target.value.trim()));
    }
  });

  chatColumn.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.hasAttribute("data-plan-note")) {
      const val = target.value.trim();
      if (!val) return;
      e.preventDefault();
      const planKey = target.getAttribute("data-plan-note") || "";
      planNoteDrafts.set(planKey, "");
      target.value = "";
      setPromptText(val);
      sendCurrentPrompt();
      return;
    }
    if (target.hasAttribute("data-ask-note")) {
      e.preventDefault();
      const submitBtn = target.closest(".build-ask-card")?.querySelector("[data-ask-submit]");
      submitBtn?.click();
    }
  });

  window.addEventListener(
    "scroll",
    () => {
      if (scrollRafPending) return;
      scrollRafPending = true;
      requestAnimationFrame(() => {
        scrollRafPending = false;
        const { scrollTop, scrollHeight, clientHeight } = getDocScrollMetrics();
        const dist = scrollHeight - scrollTop - clientHeight;
        if (Date.now() < forceStickUntil) {
          stickToBottom = true;
        } else {
          stickToBottom = dist < 120;
        }
        jumpBottomBtn.style.display = stickToBottom ? "none" : "inline-flex";
        updateTimelineActiveFromScroll();
      });
    },
    { passive: true }
  );

  jumpBottomBtn.addEventListener("click", () => {
    stickToBottom = true;
    scrollToChatBottom(true);
    jumpBottomBtn.style.display = "none";
  });

  // --- Conversation Lifecycle ---
  async function selectConversation(id) {
    const mySeq = ++selectConvSeq;
    const isSwitchingConv = currentConvId !== id;
    currentConvId = id;
    activeTimelineIdx = -1;
    const conv = conversations.find((c) => c.id === id);
    if (conv) syncConvUrlBar(conv, false);
    if (conv && !activeRun) {
      const targetProv = conv.provider === "gemini" ? "gemini" : "aistudio";
      extensionState.provider = targetProv;
      if (targetProv === "gemini") extensionState.mode = "chat";
      else if (conv.mode) extensionState.mode = conv.mode;
    }
    if (isSwitchingConv) {
      currentMessages = [];
      if (pendingQuotes.length > 0) {
        pendingQuotes = [];
        renderQuoteStrip();
      }
      hideSelectionQuoteBtn();
      visibleTurnLimit = DEFAULT_VISIBLE_TURNS;
      currentFetchLimit = DEFAULT_FETCH_LIMIT;
      currentConvTotalMessages = Number(conv?.message_count || 0);
      currentConvHasOlder = false;
      cachedCtxStatsKey = "";
      cachedCtxStatsVal = null;
      if (conv && Number(conv.message_count || 0) > 0) {
        chatColumn.innerHTML = `
          <div class="zero-state">
            <div class="zero-model-pill">Loading session…</div>
            <h1 class="zero-heading">${escapeHtml(conv.title || "Loading…")}</h1>
          </div>
        `;
      }
    }
    renderHistoryList();
    renderStudioChromeAndSettings();

    const data = await api(`/api/conversations/${encodeURIComponent(id)}?limit=${currentFetchLimit}`);
    if (mySeq !== selectConvSeq || currentConvId !== id) return;
    currentMessages = data.messages || [];
    currentConvTotalMessages = Number(data.totalMessageCount) || currentMessages.length;
    currentConvHasOlder = Boolean(data.hasOlderMessages);
    hydrateQuotaFromMessagesIfEmpty(currentMessages);
    stickToBottom = true;
    renderStudioChromeAndSettings();

    // If this is a synced official conversation whose messages haven't been pulled into Hub yet, auto-hydrate now!
    if (
      currentMessages.length === 0 &&
      data.conversation?.aistudio_url &&
      !hydratedBuildWorkspaceIds.has(id) &&
      extensionState.connected &&
      !activeRun
    ) {
      hydratingConvId = id;
      renderMessages();
      try {
        const hyd = await api(`/api/conversations/${encodeURIComponent(id)}/hydrate`, {
          method: "POST",
        });
        if (mySeq !== selectConvSeq || currentConvId !== id) return;
        currentMessages = hyd.messages || [];
        if (hyd.hasBuildWorkspace) hydratedBuildWorkspaceIds.add(id);
        if (hyd.isTaskSession) knownTaskSessionIds.add(id);
        if (hyd.conversation) {
          const idx = conversations.findIndex((c) => c.id === id);
          if (idx >= 0) conversations[idx] = hyd.conversation;
        }
      } catch (err) {
        showToast(err.message || "Could not load official session history", 2800);
      } finally {
        if (hydratingConvId === id) hydratingConvId = null;
      }
      renderHistoryList();
      renderStudioChromeAndSettings();
    }

    renderMessages();
  }

  function handleConversationDeleted(deletedId) {
    conversations = conversations.filter((x) => x.id !== deletedId);
    if (currentConvId === deletedId) {
      currentConvId = conversations[0]?.id || null;
      if (currentConvId) {
        selectConversation(currentConvId).catch(() => {});
      } else {
        currentMessages = [];
        renderMessages();
      }
    }
    renderHistoryList();
    renderStudioChromeAndSettings();
  }

  async function createNewConversation(openFreshTab = true) {
    const prov = getActiveProvider();
    const currentMode = getActiveMode(prov);
    const created = await api("/api/conversations", {
      method: "POST",
      body: JSON.stringify({
        title: prov === "gemini" ? "New chat" : "Untitled prompt",
        provider: prov,
        mode: currentMode,
        openFreshTab,
      }),
    });
    conversations = [created.conversation, ...conversations.filter((c) => c.id !== created.conversation.id)];
    currentConvId = created.conversation.id;
    currentMessages = [];
    activeTimelineIdx = -1;
    closeAllMobileDrawers();
    renderHistoryList();
    renderStudioChromeAndSettings();
    renderMessages();
    promptTextarea.focus();
  }

  newChatRailBtn.addEventListener("click", () => createNewConversation(true));
  toolbarNewChatBtn.addEventListener("click", () => createNewConversation(true));
  convSearchInput.addEventListener("input", () => {
    searchQuery = convSearchInput.value;
    renderHistoryList();
  });

  // --- Contenteditable Prompt Helpers + Image/File Paste (Android Gboard + Desktop) & Upload ---
  function getPromptText() {
    if (!promptTextarea) return "";
    let raw = String(promptTextarea.innerText ?? promptTextarea.textContent ?? "");
    raw = raw.replace(/\r\n/g, "\n").replace(/\u00a0/g, " ");
    if (raw.endsWith("\n")) raw = raw.slice(0, -1);
    return raw;
  }

  function syncPromptEmptyState() {
    if (!promptTextarea) return;
    const txt = getPromptText();
    const hasEmbeddedImg = Boolean(promptTextarea.querySelector("img"));
    if (txt.length === 0 && !hasEmbeddedImg && promptTextarea.innerHTML !== "") {
      promptTextarea.innerHTML = "";
    }
    promptTextarea.classList.toggle("is-empty", txt.length === 0 && !hasEmbeddedImg);
  }

  function setPromptText(str) {
    if (!promptTextarea) return;
    const val = String(str ?? "");
    promptTextarea.textContent = val;
    syncPromptEmptyState();
    renderStudioChromeAndSettings();
  }

  function insertPlainTextAtCursor(text) {
    if (!promptTextarea || !text) return;
    promptTextarea.focus();
    const sel = window.getSelection?.();
    if (sel && sel.rangeCount > 0 && promptTextarea.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const node = document.createTextNode(text);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      promptTextarea.appendChild(document.createTextNode(text));
    }
    autoResizePrompt();
  }

  // --- AI Studio Voice-to-Text (Microphone Recording + Live Audio Meter + Hub STT Transcription) ---
  let voiceRecorder = null;
  let voiceMediaStream = null;
  let voiceAudioCtx = null;
  let voiceAnalyser = null;
  let voiceMeterRaf = 0;
  let voiceTimerInterval = 0;
  let voiceStartedAt = 0;
  let voiceChunks = [];
  let voiceCancelled = false;
  let voiceTranscribing = false;
  let savedVoiceCaretRange = null;

  function teardownVoiceHardware() {
    if (voiceMeterRaf) {
      cancelAnimationFrame(voiceMeterRaf);
      voiceMeterRaf = 0;
    }
    if (voiceTimerInterval) {
      clearInterval(voiceTimerInterval);
      voiceTimerInterval = 0;
    }
    if (voiceMediaStream) {
      try {
        voiceMediaStream.getTracks().forEach((t) => t.stop());
      } catch (_) {}
      voiceMediaStream = null;
    }
    if (voiceAudioCtx) {
      try {
        voiceAudioCtx.close();
      } catch (_) {}
      voiceAudioCtx = null;
      voiceAnalyser = null;
    }
    voiceRecorder = null;
  }

  function syncVoiceUiState(state = "idle") {
    if (!voiceMicBtn) return;
    const isRec = state === "recording";
    const isBusy = state === "transcribing";
    voiceMicBtn.classList.toggle("is-recording", isRec);
    voiceMicBtn.classList.toggle("is-transcribing", isBusy);
    if (voiceRecBar) voiceRecBar.hidden = !isRec;
    const targetSvg = isRec ? VOICE_DONE_SVG : isBusy ? VOICE_WAVE_SVG : VOICE_MIC_OUTLINE_SVG;
    if (voiceMicBtn.dataset.voiceIconState !== state) {
      voiceMicBtn.innerHTML = targetSvg;
      voiceMicBtn.dataset.voiceIconState = state;
    }
    voiceMicBtn.title = isRec
      ? "Finish & transcribe (Alt+M)"
      : isBusy
      ? "Transcribing voice…"
      : "Voice input (Alt+M)";
    voiceMicBtn.setAttribute("aria-label", voiceMicBtn.title);
  }

  function insertTranscribedVoiceText(rawTranscript) {
    const clean = String(rawTranscript || "").trim();
    if (!clean || !promptTextarea) return;
    promptTextarea.focus();
    const sel = window.getSelection?.();
    if (savedVoiceCaretRange && sel && promptTextarea.contains(savedVoiceCaretRange.startContainer)) {
      try {
        sel.removeAllRanges();
        sel.addRange(savedVoiceCaretRange);
      } catch (_) {}
    } else if (sel) {
      const endRange = document.createRange();
      endRange.selectNodeContents(promptTextarea);
      endRange.collapse(false);
      sel.removeAllRanges();
      sel.addRange(endRange);
    }
    const existing = getPromptText();
    const needLeadSpace =
      existing.length > 0 &&
      /[A-Za-z0-9]$/.test(existing) &&
      /^[A-Za-z0-9]/.test(clean);
    insertPlainTextAtCursor((needLeadSpace ? " " : "") + clean);
    savedVoiceCaretRange = null;
  }

  async function startVoiceRecording() {
    if (voiceTranscribing || voiceRecorder) return;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      showToast("Microphone access requires HTTPS or localhost.", 3000);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      voiceMediaStream = stream;
      voiceChunks = [];
      voiceCancelled = false;

      const mimeCandidates = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg;codecs=opus",
      ];
      const chosenMime =
        typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
          ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || ""
          : "";
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      voiceRecorder = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) voiceChunks.push(ev.data);
      };

      recorder.onstop = async () => {
        const wasCancelled = voiceCancelled;
        const mimeType = recorder.mimeType || chosenMime || "audio/webm";
        const blob = new Blob(voiceChunks, { type: mimeType });
        voiceChunks = [];
        teardownVoiceHardware();

        if (wasCancelled || blob.size < 100) {
          syncVoiceUiState("idle");
          return;
        }

        voiceTranscribing = true;
        syncVoiceUiState("transcribing");
        try {
          const headers = { "Content-Type": mimeType };
          if (bridgeToken) headers.Authorization = `Bearer ${bridgeToken}`;
          const res = await fetch("/api/audio/transcribe", {
            method: "POST",
            headers,
            body: blob,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.ok === false) {
            throw new Error(data.error || `HTTP ${res.status}`);
          }
          if (data.text && String(data.text).trim()) {
            insertTranscribedVoiceText(data.text);
          } else {
            showToast("No speech detected.", 1800);
          }
        } catch (err) {
          showToast(`Voice transcription failed: ${err?.message || err}`, 3200);
        } finally {
          voiceTranscribing = false;
          syncVoiceUiState("idle");
        }
      };

      recorder.start(200);
      voiceStartedAt = Date.now();
      if (voiceRecTimer) voiceRecTimer.textContent = "0:00";
      syncVoiceUiState("recording");

      voiceTimerInterval = setInterval(() => {
        if (!voiceRecTimer) return;
        const sec = Math.max(0, Math.floor((Date.now() - voiceStartedAt) / 1000));
        const m = Math.floor(sec / 60);
        const s = String(sec % 60).padStart(2, "0");
        voiceRecTimer.textContent = `${m}:${s}`;
      }, 500);

      // Live 4-bar audio level visualizer
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx && voiceRecMeter) {
          voiceAudioCtx = new AudioCtx();
          const srcNode = voiceAudioCtx.createMediaStreamSource(stream);
          voiceAnalyser = voiceAudioCtx.createAnalyser();
          voiceAnalyser.fftSize = 64;
          srcNode.connect(voiceAnalyser);
          const bins = new Uint8Array(voiceAnalyser.frequencyBinCount);
          const bars = Array.from(voiceRecMeter.querySelectorAll("span"));
          const tickMeter = () => {
            if (!voiceAnalyser) return;
            voiceAnalyser.getByteFrequencyData(bins);
            for (let b = 0; b < bars.length; b++) {
              const val = bins[b * 2 + 1] || 0;
              const h = Math.max(3, Math.min(14, Math.round(3 + (val / 255) * 11)));
              bars[b].style.height = `${h}px`;
            }
            voiceMeterRaf = requestAnimationFrame(tickMeter);
          };
          voiceMeterRaf = requestAnimationFrame(tickMeter);
        }
      } catch (_) {}
    } catch (err) {
      teardownVoiceHardware();
      syncVoiceUiState("idle");
      showToast(`Microphone unavailable: ${err?.message || "Permission denied"}`, 3200);
    }
  }

  function stopVoiceRecording(cancel = false) {
    if (!voiceRecorder) return;
    voiceCancelled = Boolean(cancel);
    try {
      if (voiceRecorder.state !== "inactive") {
        voiceRecorder.stop();
      } else {
        teardownVoiceHardware();
        syncVoiceUiState("idle");
      }
    } catch (_) {
      teardownVoiceHardware();
      syncVoiceUiState("idle");
    }
  }

  voiceMicBtn?.addEventListener("pointerdown", () => {
    const sel = window.getSelection?.();
    if (sel && sel.rangeCount > 0 && promptTextarea?.contains(sel.anchorNode)) {
      savedVoiceCaretRange = sel.getRangeAt(0).cloneRange();
    }
  });

  voiceMicBtn?.addEventListener("click", () => {
    if (voiceTranscribing) return;
    if (voiceRecorder) {
      stopVoiceRecording(false);
    } else {
      startVoiceRecording();
    }
  });

  voiceCancelBtn?.addEventListener("click", () => {
    if (voiceRecorder) stopVoiceRecording(true);
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && voiceRecorder) {
      ev.preventDefault();
      stopVoiceRecording(true);
      return;
    }
    if (ev.altKey && (ev.key === "m" || ev.key === "M") && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      if (!voiceTranscribing) {
        if (voiceRecorder) stopVoiceRecording(false);
        else startVoiceRecording();
      }
    }
  });

  function formatFileSize(bytes) {
    const n = Number(bytes || 0);
    if (n <= 0) return "";
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fileExtBadge(name, mimeType) {
    const m = String(name || "").match(/\.([A-Za-z0-9]{1,6})$/);
    if (m) return m[1].toUpperCase();
    const mime = String(mimeType || "").toLowerCase();
    if (mime.includes("pdf")) return "PDF";
    if (mime.startsWith("image/")) return mime.slice(6).toUpperCase().slice(0, 4);
    if (mime.startsWith("text/")) return "TXT";
    return "FILE";
  }

  function resolveAttachmentUrl(rawUrl) {
    const u = String(rawUrl || "");
    if (!u) return "";
    if (u.startsWith("data:") || u.startsWith("blob:")) return u;
    if (u.startsWith("/api/uploads/") && bridgeToken) {
      const sep = u.includes("?") ? "&" : "?";
      return `${u}${sep}token=${encodeURIComponent(bridgeToken)}`;
    }
    return u;
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error(`Failed to read ${file.name || "file"}`));
      reader.readAsDataURL(file);
    });
  }

  function renderQuoteStrip() {
    if (!quoteStrip) return;
    if (pendingQuotes.length === 0) {
      quoteStrip.hidden = true;
      quoteStrip.innerHTML = "";
      updateComposerSendButtonFast();
      return;
    }
    quoteStrip.hidden = false;
    quoteStrip.innerHTML = pendingQuotes
      .map(
        (q) => `
          <div class="quote-chip" data-quote-id="${escapeHtml(q.id)}" title="${escapeHtml(q.text)}">
            <span class="quote-chip-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="9 14 4 9 9 4" />
                <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
              </svg>
            </span>
            <span class="quote-chip-text">${escapeHtml(q.text.replace(/\s*\n+\s*/g, " "))}</span>
            <button type="button" class="quote-remove-btn" data-remove-quote="${escapeHtml(q.id)}" aria-label="Remove quote">×</button>
          </div>
        `
      )
      .join("");
    updateComposerSendButtonFast();
  }

  function addPendingQuote(rawText) {
    const cleaned = String(rawText || "")
      .replace(/\r\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!cleaned) return false;
    const clipped = cleaned.length > 2400 ? `${cleaned.slice(0, 2400)}…` : cleaned;
    if (!pendingQuotes.some((q) => q.text === clipped)) {
      if (pendingQuotes.length >= MAX_PENDING_QUOTES) {
        pendingQuotes.shift();
      }
      pendingQuotes.push({ id: `q-${Date.now()}-${nextQuoteSeq++}`, text: clipped });
    }
    renderQuoteStrip();
    renderStudioChromeAndSettings();
    promptTextarea?.focus();
    try {
      const sel = window.getSelection();
      if (sel && promptTextarea) {
        const r = document.createRange();
        r.selectNodeContents(promptTextarea);
        r.collapse(false);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    } catch (_) {}
    return true;
  }

  function hideSelectionQuoteBtn() {
    activeSelectionQuoteText = "";
    if (selectionQuoteBtn) selectionQuoteBtn.hidden = true;
  }

  function updateSelectionQuotePopover() {
    if (!selectionQuoteBtn || !chatColumn) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      hideSelectionQuoteBtn();
      return;
    }
    const rawSelected = sel.toString().replace(/\r\n/g, "\n").trim();
    if (!rawSelected || rawSelected.length < 2) {
      hideSelectionQuoteBtn();
      return;
    }
    const range = sel.getRangeAt(0);
    const commonNode = range.commonAncestorContainer;
    const hostEl = commonNode.nodeType === Node.ELEMENT_NODE ? commonNode : commonNode.parentElement;
    if (!hostEl || !chatColumn.contains(hostEl)) {
      hideSelectionQuoteBtn();
      return;
    }
    if (hostEl.closest("input, textarea, [contenteditable='true'], button, .turn-user-tools, .claude-turn-actions, .turn-usage-footer")) {
      hideSelectionQuoteBtn();
      return;
    }
    const rects = range.getClientRects();
    const rect = rects.length > 0 ? rects[0] : range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      hideSelectionQuoteBtn();
      return;
    }

    activeSelectionQuoteText = rawSelected;
    selectionQuoteBtn.hidden = false;
    const btnW = selectionQuoteBtn.offsetWidth || 86;
    const btnH = selectionQuoteBtn.offsetHeight || 34;
    const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
    const vh = window.innerHeight || document.documentElement.clientHeight || 768;
    const centerX = rect.left + rect.width / 2;
    const left = Math.max(10, Math.min(vw - btnW - 10, Math.round(centerX - btnW / 2)));
    let top = Math.round(rect.top - btnH - 10);
    if (top < 62) {
      const lastRect = rects.length > 0 ? rects[rects.length - 1] : rect;
      top = Math.min(vh - btnH - 16, Math.round(lastRect.bottom + 10));
    }
    selectionQuoteBtn.style.left = `${left}px`;
    selectionQuoteBtn.style.top = `${top}px`;
  }

  function scheduleSelectionQuoteUpdate(delayMs = 30) {
    if (selectionQuoteTimer) clearTimeout(selectionQuoteTimer);
    selectionQuoteTimer = setTimeout(() => {
      selectionQuoteTimer = null;
      updateSelectionQuotePopover();
    }, delayMs);
  }

  quoteStrip?.addEventListener("click", (ev) => {
    const rmBtn = ev.target instanceof Element ? ev.target.closest("[data-remove-quote]") : null;
    if (!rmBtn) return;
    const qid = rmBtn.getAttribute("data-remove-quote");
    pendingQuotes = pendingQuotes.filter((q) => q.id !== qid);
    renderQuoteStrip();
    renderStudioChromeAndSettings();
  });

  selectionQuoteBtn?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
  });

  selectionQuoteBtn?.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const toQuote = activeSelectionQuoteText || window.getSelection()?.toString()?.trim() || "";
    hideSelectionQuoteBtn();
    try {
      window.getSelection()?.removeAllRanges();
    } catch (_) {}
    if (toQuote) {
      haptic("light");
      addPendingQuote(toQuote);
    }
  });

  document.addEventListener("mouseup", (ev) => {
    if (ev.target instanceof Node && selectionQuoteBtn?.contains(ev.target)) return;
    scheduleSelectionQuoteUpdate(20);
  });

  document.addEventListener("touchend", (ev) => {
    if (ev.target instanceof Node && selectionQuoteBtn?.contains(ev.target)) return;
    scheduleSelectionQuoteUpdate(140);
  });

  document.addEventListener("selectionchange", () => {
    scheduleSelectionQuoteUpdate(120);
  });

  document.addEventListener("mousedown", (ev) => {
    if (selectionQuoteBtn && !selectionQuoteBtn.hidden) {
      if (!(ev.target instanceof Node && selectionQuoteBtn.contains(ev.target))) {
        hideSelectionQuoteBtn();
      }
    }
  });

  window.addEventListener(
    "scroll",
    () => {
      if (selectionQuoteBtn && !selectionQuoteBtn.hidden) {
        hideSelectionQuoteBtn();
      }
    },
    { passive: true, capture: true }
  );

  function renderAttachmentStrip() {
    if (!attachmentStrip) return;
    if (pendingAttachments.length === 0) {
      attachmentStrip.hidden = true;
      attachmentStrip.innerHTML = "";
      return;
    }
    attachmentStrip.hidden = false;
    attachmentStrip.innerHTML = pendingAttachments
      .map((att) => {
        const safeName = escapeHtml(att.name);
        const removeBtn = `<button type="button" class="att-remove-btn" data-remove-att="${escapeHtml(att.id)}" title="Remove ${safeName}" aria-label="Remove ${safeName}">×</button>`;
        if (String(att.mimeType || "").startsWith("image/")) {
          return `
            <div class="att-chip is-image" title="${safeName} (${escapeHtml(formatFileSize(att.size))})">
              <img class="att-chip-thumb" src="${escapeHtml(att.dataUrl)}" alt="${safeName}" />
              ${removeBtn}
            </div>
          `;
        }
        return `
          <div class="att-chip is-file" title="${safeName}">
            <span class="user-att-ext">${escapeHtml(fileExtBadge(att.name, att.mimeType))}</span>
            <span class="user-att-meta">
              <span class="user-att-name">${safeName}</span>
              <span class="user-att-size">${escapeHtml(formatFileSize(att.size))}</span>
            </span>
            ${removeBtn}
          </div>
        `;
      })
      .join("");
  }

  async function addAttachmentFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f instanceof Blob && f.size > 0);
    if (files.length === 0) return;

    let currentTotal = pendingAttachments.reduce((acc, a) => acc + (a.size || 0), 0);
    let addedCount = 0;

    for (const file of files) {
      if (pendingAttachments.length >= MAX_ATTACH_FILES) {
        showToast(`Up to ${MAX_ATTACH_FILES} files per message`, 2400);
        break;
      }
      if (currentTotal + file.size > MAX_ATTACH_TOTAL_BYTES) {
        showToast("Total attachment size limit (30 MB) exceeded", 2800);
        break;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const mimeType = file.type || "application/octet-stream";
        let name = file.name || "";
        if (!name || /^image(\.[a-z]+)?$/i.test(name)) {
          const ext = mimeType.includes("png")
            ? "png"
            : mimeType.includes("jpeg") || mimeType.includes("jpg")
            ? "jpg"
            : mimeType.includes("webp")
            ? "webp"
            : mimeType.includes("gif")
            ? "gif"
            : "bin";
          name = `pasted-image-${nextAttachSeq}.${ext}`;
        }
        pendingAttachments.push({
          id: `att-${Date.now()}-${nextAttachSeq++}`,
          name,
          mimeType,
          size: file.size,
          dataUrl,
        });
        currentTotal += file.size;
        addedCount += 1;
      } catch (err) {
        showToast(err.message || "Could not attach file", 2400);
      }
    }

    if (addedCount > 0) {
      haptic("tap");
      renderAttachmentStrip();
      renderStudioChromeAndSettings();
      promptTextarea?.focus();
    }
  }

  async function extractEmbeddedImagesFromComposer() {
    if (!promptTextarea) return;
    const imgs = Array.from(promptTextarea.querySelectorAll("img"));
    if (imgs.length === 0) return;
    const extractedFiles = [];
    for (const img of imgs) {
      const src = img.getAttribute("src") || "";
      img.remove();
      if (!src) continue;
      try {
        const resp = await fetch(src);
        const blob = await resp.blob();
        if (blob && blob.size > 0) {
          const ext = (blob.type || "image/png").split("/")[1]?.split("+")[0] || "png";
          extractedFiles.push(new File([blob], `clipboard-image-${nextAttachSeq}.${ext}`, { type: blob.type || "image/png" }));
        }
      } catch (_) {}
    }
    syncPromptEmptyState();
    if (extractedFiles.length > 0) {
      await addAttachmentFiles(extractedFiles);
    }
  }

  function extractFilesFromClipboardData(cd) {
    if (!cd) return [];
    const out = [];
    const seen = new Set();
    if (cd.items) {
      for (const item of Array.from(cd.items)) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f && f.size > 0) {
            const sig = `${f.name}:${f.size}:${f.type}`;
            if (!seen.has(sig)) {
              seen.add(sig);
              out.push(f);
            }
          }
        }
      }
    }
    if (out.length === 0 && cd.files) {
      for (const f of Array.from(cd.files)) {
        if (f && f.size > 0) out.push(f);
      }
    }
    return out;
  }

  // --- Upward-Anchored @ Mention Autocomplete Menu (Skills & Connectors) ---
  let mentionFilter = "all"; // "all" | "skill" | "connector"
  let mentionActiveIdx = 0;
  let mentionMatches = [];
  let activeMentionAnchor = null; // { node, startOffset, endOffset, query }
  let lastValidMentionAnchor = null;
  let suppressedMentionAnchorKey = "";

  const FALLBACK_MENTIONS = [];

  function getEffectiveMentionCatalog() {
    const activeProv = getActiveProvider();
    const baseList = Array.isArray(mentionCatalog) && mentionCatalog.length > 0 ? mentionCatalog : [...FALLBACK_MENTIONS];
    const seen = new Set(baseList.map((x) => String(x.handle || "").toLowerCase()));
    const combined = [...baseList];
    for (const srv of mcpServers || []) {
      const key = String(srv.name || "").toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        combined.push({
          id: `mcp-server:${srv.name}`,
          handle: srv.name,
          label: srv.name,
          kind: "connector",
          source: "mcp-server",
          server: srv.name,
          description: `Remote MCP connector (${srv.toolCount || 0} tools)`,
        });
      }
    }
    return combined.filter((item) => {
      if (item.providerOnly && item.providerOnly !== activeProv) return false;
      if (activeProv === "aistudio" && (item.source === "user-skill" || item.source === "gemini-extension")) {
        return false;
      }
      return true;
    });
  }

  function isMentionPopoverOpen() {
    return Boolean(mentionPopover && !mentionPopover.hidden && mentionMatches.length > 0);
  }

  const SLASH_COMMANDS = [
    {
      kind: "command",
      handle: "goal",
      aliases: ["target", "objective"],
      label: "[goal text | clear]",
      badge: "Goal",
      description: "Set or clear the persistent North-Star goal for this session (preserved across compactions)",
    },
    {
      kind: "command",
      handle: "reinject",
      aliases: ["inject", "mcp"],
      label: "[optional prompt]",
      badge: "MCP",
      description: "Force re-inject MCP protocol & tool catalog and continue execution",
    },
    {
      kind: "command",
      handle: "compact",
      aliases: ["compress", "handoff"],
      label: "[optional focus]",
      badge: "Session",
      description: "Compact active context and seamlessly hand off into a fresh session",
    },
    {
      kind: "command",
      handle: "new",
      aliases: ["clear"],
      label: "",
      badge: "Action",
      description: "Start a new blank conversation",
      action: () => createNewConversation(true),
    },
    {
      kind: "command",
      handle: "sync",
      aliases: ["refresh"],
      label: "",
      badge: "Sync",
      description: "Sync official sessions from Google AI Studio / Gemini Web",
      action: () => syncOfficialSessions(false),
    },
  ];

  function closeMentionPopover(suppressCurrent = false) {
    if (suppressCurrent && activeMentionAnchor) {
      suppressedMentionAnchorKey = `${activeMentionAnchor.trigger || "@"}:${activeMentionAnchor.startOffset}:${activeMentionAnchor.query}`;
    }
    if (mentionPopover) mentionPopover.hidden = true;
    mentionMatches = [];
    activeMentionAnchor = null;
  }

  function detectMentionAtCaret() {
    if (!promptTextarea || document.activeElement !== promptTextarea) return null;
    const sel = window.getSelection?.();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
    let node = sel.anchorNode;
    let offset = sel.anchorOffset;
    if (!node || !promptTextarea.contains(node)) return null;

    if (node.nodeType === Node.ELEMENT_NODE) {
      if (offset > 0 && node.childNodes[offset - 1]?.nodeType === Node.TEXT_NODE) {
        node = node.childNodes[offset - 1];
        offset = node.nodeValue?.length || 0;
      } else {
        return null;
      }
    }
    if (node.nodeType !== Node.TEXT_NODE) return null;

    const before = String(node.nodeValue || "").slice(0, offset);

    // 1. Slash command at the very start of the prompt (e.g. "/", "/re", "/comp")
    const slashMatch = before.match(/^\s*\/([A-Za-z0-9_-]{0,30})$/);
    if (slashMatch) {
      // Ensure there is no prior text before this node inside promptTextarea
      let hasPriorText = false;
      let cur = node;
      while (cur && cur !== promptTextarea) {
        let prev = cur.previousSibling;
        while (prev) {
          if (String(prev.textContent || "").trim()) {
            hasPriorText = true;
            break;
          }
          prev = prev.previousSibling;
        }
        if (hasPriorText) break;
        cur = cur.parentNode;
      }
      if (!hasPriorText) {
        const query = slashMatch[1] || "";
        const startOffset = offset - 1 - query.length;
        if (startOffset >= 0) {
          return { trigger: "/", node, startOffset, endOffset: offset, query };
        }
      }
    }

    // 2. @ Mention anywhere after whitespace/punctuation
    const m = before.match(/(?:^|[\s([{，。！？、；：])@([A-Za-z0-9_/-]{0,40})$/);
    if (!m) return null;
    const query = m[1] || "";
    const startOffset = offset - 1 - query.length;
    if (startOffset < 0) return null;
    return { trigger: "@", node, startOffset, endOffset: offset, query };
  }

  function scoreMentionItem(item, q) {
    if (!q) return 10;
    const handle = String(item.handle || "").toLowerCase();
    const label = String(item.label || "").toLowerCase();
    const desc = String(item.description || "").toLowerCase();
    if (handle === q) return 120;
    if (handle.startsWith(q)) return 100;
    if (label.startsWith(q)) return 85;
    if (handle.includes(q)) return 70;
    if (label.includes(q)) return 55;
    if (desc.includes(q)) return 30;
    return 0;
  }

  function sourceBadgeText(item, disabledSet) {
    if (item.server && disabledSet.has(item.server)) return { text: "Auto-enables", auto: true };
    if (item.source === "user-skill") return { text: "Skill", auto: false };
    if (item.source === "executor-skill") return { text: "Executor skill", auto: false };
    if (item.source === "mcp-server") return { text: "MCP", auto: false };
    if (item.source === "executor-app") return { text: "Executor", auto: false };
    if (item.source === "gemini-extension") return { text: "Google", auto: false };
    return { text: item.kind === "skill" ? "Skill" : "Connector", auto: false };
  }

  function renderMentionPopover() {
    if (!mentionPopover) return;
    const anchor = detectMentionAtCaret();
    if (!anchor) {
      suppressedMentionAnchorKey = "";
      closeMentionPopover(false);
      return;
    }
    const anchorKey = `${anchor.trigger || "@"}:${anchor.startOffset}:${anchor.query}`;
    if (suppressedMentionAnchorKey && suppressedMentionAnchorKey === anchorKey) {
      return;
    }
    suppressedMentionAnchorKey = "";
    activeMentionAnchor = anchor;
    lastValidMentionAnchor = anchor;

    const q = anchor.query.toLowerCase();

    if (anchor.trigger === "/") {
      const filteredCmds = SLASH_COMMANDS.map((cmd) => {
        if (!q) return { item: cmd, score: 10 };
        const h = cmd.handle.toLowerCase();
        const aliases = (cmd.aliases || []).map((a) => a.toLowerCase());
        const d = (cmd.description || "").toLowerCase();
        let score = 0;
        if (h === q || aliases.includes(q)) score = 120;
        else if (h.startsWith(q)) score = 100;
        else if (aliases.some((a) => a.startsWith(q))) score = 90;
        else if (h.includes(q) || aliases.some((a) => a.includes(q))) score = 70;
        else if (d.includes(q)) score = 30;
        return { item: cmd, score };
      })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score);

      mentionMatches = filteredCmds.map((x) => x.item);
      if (mentionActiveIdx >= mentionMatches.length) mentionActiveIdx = 0;
      if (mentionActiveIdx < 0) mentionActiveIdx = 0;

      if (openPopoverKind) closeComposerPopover();

      const listHtml =
        mentionMatches.length === 0
          ? `<div class="mention-empty">No matching command for "/${escapeHtml(anchor.query)}"</div>`
          : mentionMatches
              .map(
                (it, idx) => `
                  <button type="button" role="option" aria-selected="${idx === mentionActiveIdx ? "true" : "false"}" class="mention-item${idx === mentionActiveIdx ? " active" : ""}" data-mention-idx="${idx}">
                    <span class="mention-icon is-skill">${SPARKLE_SVG}</span>
                    <span class="mention-body">
                      <span class="mention-title-row">
                        <span class="mention-handle">/${escapeHtml(it.handle)}</span>
                        ${it.label ? `<span class="mention-label">${escapeHtml(it.label)}</span>` : ""}
                        <span class="mention-badge">${escapeHtml(it.badge || "Command")}</span>
                      </span>
                      ${it.description ? `<span class="mention-desc">${escapeHtml(it.description)}</span>` : ""}
                    </span>
                  </button>
                `
              )
              .join("");

      mentionPopover.innerHTML = `
        <div class="mention-head">
          <div class="mention-filter-tabs">
            <span class="mention-filter-btn active" style="cursor:default">Commands</span>
          </div>
          <span class="mention-kbd-hint">↑↓ Navigate · ↵ Insert</span>
        </div>
        <div class="mention-list">${listHtml}</div>
      `;
      mentionPopover.hidden = false;
      return;
    }
    const catalog = getEffectiveMentionCatalog();
    const filtered = catalog
      .filter((it) => (mentionFilter === "all" ? true : it.kind === mentionFilter))
      .map((it) => ({ item: it, score: scoreMentionItem(it, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    mentionMatches = filtered.map((x) => x.item);
    if (mentionActiveIdx >= mentionMatches.length) mentionActiveIdx = 0;
    if (mentionActiveIdx < 0) mentionActiveIdx = 0;

    if (openPopoverKind) closeComposerPopover();

    const disabledSet = new Set(hubSettings.disabledMcpServers || []);
    const tabsHtml = [
      { id: "all", label: "All" },
      { id: "skill", label: "Skills" },
      { id: "connector", label: "Connectors" },
    ]
      .map(
        (t) =>
          `<button type="button" class="mention-filter-btn${mentionFilter === t.id ? " active" : ""}" data-mention-filter="${t.id}">${t.label}</button>`
      )
      .join("");

    const listHtml =
      mentionMatches.length === 0
        ? `<div class="mention-empty">No matching skills or connectors for "@${escapeHtml(anchor.query)}"</div>`
        : mentionMatches
            .map((it, idx) => {
              const isSkill = it.kind === "skill";
              const badge = sourceBadgeText(it, disabledSet);
              return `
                <button type="button" role="option" aria-selected="${idx === mentionActiveIdx ? "true" : "false"}" class="mention-item${idx === mentionActiveIdx ? " active" : ""}" data-mention-idx="${idx}">
                  <span class="mention-icon ${isSkill ? "is-skill" : "is-connector"}">${isSkill ? SPARKLE_SVG : WIDGETS_SVG}</span>
                  <span class="mention-body">
                    <span class="mention-title-row">
                      <span class="mention-handle">@${escapeHtml(it.handle)}</span>
                      <span class="mention-label">${escapeHtml(it.label || "")}</span>
                      <span class="mention-badge${badge.auto ? " is-auto" : ""}">${escapeHtml(badge.text)}</span>
                    </span>
                    ${it.description ? `<span class="mention-desc">${escapeHtml(it.description)}</span>` : ""}
                  </span>
                </button>
              `;
            })
            .join("");

    mentionPopover.innerHTML = `
      <div class="mention-head">
        <div class="mention-filter-tabs">${tabsHtml}</div>
        <span class="mention-kbd-hint">↑↓ Navigate · ↵ Insert</span>
      </div>
      <div class="mention-list">${listHtml}</div>
    `;
    mentionPopover.hidden = false;
  }

  function moveMentionSelection(delta) {
    if (!mentionPopover || mentionPopover.hidden || mentionMatches.length === 0) return;
    mentionActiveIdx = (mentionActiveIdx + delta + mentionMatches.length) % mentionMatches.length;
    const buttons = Array.from(mentionPopover.querySelectorAll("[data-mention-idx]"));
    buttons.forEach((btn, idx) => {
      const active = idx === mentionActiveIdx;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
      if (active) btn.scrollIntoView({ block: "nearest" });
    });
  }

  function selectMentionByIndex(idx) {
    const item = mentionMatches[idx];
    const anchor = activeMentionAnchor || lastValidMentionAnchor || detectMentionAtCaret();
    if (!item || !anchor || !promptTextarea) return false;
    try {
      promptTextarea.focus({ preventScroll: true });
      const range = document.createRange();
      const maxLen = anchor.node.nodeValue?.length || 0;
      const s = Math.min(anchor.startOffset, maxLen);
      const e = Math.min(anchor.endOffset, maxLen);
      range.setStart(anchor.node, s);
      range.setEnd(anchor.node, e);
      range.deleteContents();
      if (anchor.trigger === "/" && typeof item.action === "function") {
        setPromptText("");
        lastValidMentionAnchor = null;
        closeMentionPopover(false);
        syncPromptEmptyState();
        item.action();
        return true;
      }
      const prefix = anchor.trigger === "/" ? "/" : "@";
      const tokenNode = document.createTextNode(`${prefix}${item.handle} `);
      range.insertNode(tokenNode);
      range.setStartAfter(tokenNode);
      range.collapse(true);
      const sel = window.getSelection?.();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
      lastValidMentionAnchor = null;
      closeMentionPopover(false);
      syncPromptEmptyState();
      renderStudioChromeAndSettings();
      return true;
    } catch (_) {
      closeMentionPopover(false);
      return false;
    }
  }

  // Prevent desktop mouse click from stealing composer focus, while leaving touch events completely free for drag-scrolling!
  mentionPopover?.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
  });

  // Handle selection & tab filter ONLY on click (never fires during a touch drag-scroll!)
  mentionPopover?.addEventListener("click", (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    const filterBtn = target.closest("[data-mention-filter]");
    if (filterBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      mentionFilter = filterBtn.getAttribute("data-mention-filter") || "all";
      mentionActiveIdx = 0;
      haptic("tap");
      promptTextarea?.focus({ preventScroll: true });
      renderMentionPopover();
      return;
    }
    const itemBtn = target.closest("[data-mention-idx]");
    if (itemBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const idx = Number(itemBtn.getAttribute("data-mention-idx"));
      if (!Number.isNaN(idx)) {
        haptic("tap");
        selectMentionByIndex(idx);
      }
    }
  });

  document.addEventListener("pointerdown", (ev) => {
    if (!mentionPopover || mentionPopover.hidden) return;
    const t = ev.target instanceof Node ? ev.target : null;
    if (t && (mentionPopover.contains(t) || promptTextarea?.contains(t))) return;
    closeMentionPopover(false);
  });

  document.addEventListener("selectionchange", () => {
    if (document.activeElement === promptTextarea) {
      if (mentionPopover && !mentionPopover.hidden) {
        renderMentionPopover();
      }
    }
  });

  function updateComposerSendButtonFast() {
    if (!promptTextarea || !runOrStopBtn) return;
    const rawText = String(promptTextarea.textContent || "");
    const hasImg = promptTextarea.getElementsByTagName("img").length > 0;
    const isEmpty = rawText.length === 0 && !hasImg;
    if (isEmpty && promptTextarea.innerHTML !== "") promptTextarea.innerHTML = "";
    promptTextarea.classList.toggle("is-empty", isEmpty);
    const hasDraft = rawText.trim().length > 0 || hasImg || pendingAttachments.length > 0 || pendingQuotes.length > 0;
    const isRunning = Boolean(activeRun);
    if (isRunning) {
      if (midRunActions) midRunActions.hidden = !hasDraft;
    } else {
      runOrStopBtn.classList.toggle("ready", Boolean(hasDraft && extensionState.connected));
    }
  }

  function autoResizePrompt() {
    if (promptTextarea && promptTextarea.getElementsByTagName("img").length > 0) {
      extractEmbeddedImagesFromComposer();
    }
    updateComposerSendButtonFast();
    const rawText = String(promptTextarea?.textContent || "");
    if ((mentionPopover && !mentionPopover.hidden) || rawText.includes("@") || rawText.trimStart().startsWith("/")) {
      renderMentionPopover();
    }
  }
  promptTextarea.addEventListener("input", autoResizePrompt);

  // Layer 1: Android Gboard commitContent / Rich Paste beforeinput interception
  promptTextarea.addEventListener("beforeinput", (ev) => {
    if (
      (ev.inputType === "insertFromPaste" || ev.inputType === "insertFromDrop") &&
      ev.dataTransfer &&
      ev.dataTransfer.files &&
      ev.dataTransfer.files.length > 0
    ) {
      ev.preventDefault();
      addAttachmentFiles(ev.dataTransfer.files);
    }
  });

  // Layer 2: Clipboard Paste (images/files + clean plain-text paste without external HTML styling)
  promptTextarea.addEventListener("paste", (ev) => {
    const files = extractFilesFromClipboardData(ev.clipboardData);
    if (files.length > 0) {
      ev.preventDefault();
      addAttachmentFiles(files);
      return;
    }
    const plain = ev.clipboardData?.getData("text/plain");
    if (typeof plain === "string") {
      ev.preventDefault();
      insertPlainTextAtCursor(plain);
    }
  });

  // Global document paste fallback when pasting an image while promptTextarea isn't focused
  document.addEventListener("paste", (ev) => {
    const active = document.activeElement;
    if (
      active === promptTextarea ||
      (active instanceof Element && active.matches("input, textarea, [contenteditable='true']"))
    ) {
      return;
    }
    const files = extractFilesFromClipboardData(ev.clipboardData);
    if (files.length > 0) {
      ev.preventDefault();
      addAttachmentFiles(files);
    }
  });

  // "+" Button & Native Photo Picker / Camera / File Menu
  attachFileBtn?.addEventListener("click", (ev) => {
    if (ev.shiftKey) {
      closeComposerPopover();
      filePickerInput?.click();
      return;
    }
    if (openPopoverKind === "attach") {
      closeComposerPopover();
      return;
    }
    openPopoverKind = "attach";
    const anchorRect = composerPopover.parentElement.getBoundingClientRect();
    const btnRect = attachFileBtn.getBoundingClientRect();
    const maxLeft = Math.max(0, anchorRect.width - 248);
    const relLeft = Math.min(maxLeft, Math.max(0, btnRect.left - anchorRect.left));
    composerPopover.style.left = `${Math.round(relLeft)}px`;
    renderOpenComposerPopover();
    renderComposerChips();
  });

  for (const pickerEl of [imagePickerInput, cameraPickerInput, filePickerInput]) {
    pickerEl?.addEventListener("change", () => {
      if (pickerEl.files && pickerEl.files.length > 0) {
        addAttachmentFiles(pickerEl.files);
      }
      pickerEl.value = "";
    });
  }

  attachmentStrip?.addEventListener("click", (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    const btn = target?.closest("[data-remove-att]") || null;
    if (btn) {
      const id = btn.getAttribute("data-remove-att");
      pendingAttachments = pendingAttachments.filter((a) => a.id !== id);
      renderAttachmentStrip();
      renderStudioChromeAndSettings();
      return;
    }
    const thumb = target?.closest("img.att-chip-thumb");
    if (thumb && thumb.getAttribute("src")) {
      openImageLightbox(thumb.getAttribute("src"), thumb.getAttribute("alt") || "Image");
    }
  });

  // Drag & Drop Images / Files onto Composer Box
  let dragDepth = 0;
  promptBox?.addEventListener("dragenter", (ev) => {
    if (ev.dataTransfer?.types?.includes("Files")) {
      ev.preventDefault();
      dragDepth += 1;
      promptBox.classList.add("drag-over");
    }
  });
  promptBox?.addEventListener("dragover", (ev) => {
    if (ev.dataTransfer?.types?.includes("Files")) {
      ev.preventDefault();
      ev.dataTransfer.dropEffect = "copy";
      promptBox.classList.add("drag-over");
    }
  });
  promptBox?.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) promptBox.classList.remove("drag-over");
  });
  promptBox?.addEventListener("drop", (ev) => {
    dragDepth = 0;
    promptBox.classList.remove("drag-over");
    if (ev.dataTransfer?.files && ev.dataTransfer.files.length > 0) {
      ev.preventDefault();
      addAttachmentFiles(ev.dataTransfer.files);
    }
  });

  const optimisticQueueItems = new Map();

  function renderPendingQueueStrip() {
    if (!pendingQueueStrip) return;
    const steers = (pendingQueueState?.steers || []).filter((x) => !currentConvId || x.conversationId === currentConvId);
    const queued = (pendingQueueState?.queued || []).filter((x) => !currentConvId || x.conversationId === currentConvId);
    const confirmedKeys = new Set(
      [
        ...steers.map((x) => `steer:${x.conversationId || ""}:${String(x.text || "")}`),
        ...queued.map((x) => `queue:${x.conversationId || ""}:${String(x.text || "")}`),
      ]
    );
    const optForHere = [];
    for (const opt of optimisticQueueItems.values()) {
      if (currentConvId && opt.conversationId && opt.conversationId !== currentConvId) continue;
      const matchKey = `${opt.mode === "queue" ? "queue" : "steer"}:${opt.conversationId || ""}:${String(opt.text || "")}`;
      if (confirmedKeys.has(matchKey)) continue;
      optForHere.push(opt);
    }
    const all = [
      ...steers.map((x) => ({ ...x, mode: "steer" })),
      ...optForHere.filter((x) => x.mode !== "queue"),
      ...queued.map((x) => ({ ...x, mode: "queue" })),
      ...optForHere.filter((x) => x.mode === "queue"),
    ];
    if (all.length === 0) {
      pendingQueueStrip.hidden = true;
      pendingQueueStrip.innerHTML = "";
      return;
    }
    pendingQueueStrip.hidden = false;
    pendingQueueStrip.innerHTML = all
      .map((item) => {
        const attNote = item.attachmentCount > 0 ? ` [${item.attachmentCount} file${item.attachmentCount > 1 ? "s" : ""}]` : "";
        const label = (item.text || "(attachment)") + attNote;
        const badgeLabel = item.mode === "interrupt" ? "Interrupt" : item.mode === "steer" ? "Steer" : "Queued";
        const badgeCls = item.mode === "queue" ? "queue" : "steer";
        if (item.optimisticSending) {
          return `
            <div class="pending-queue-item is-sending" data-q-id="${escapeHtml(item.id)}">
              <span class="pending-queue-badge ${badgeCls}">${badgeLabel}</span>
              <span class="pending-queue-text" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
              <span class="pending-queue-sending"><span class="spin-ring xs"></span>Sending…</span>
            </div>
          `;
        }
        const hintTitle =
          item.mode === "steer"
            ? "Injects automatically on the next tool step or turn boundary — click Run now to interrupt immediately"
            : "Queued to run automatically after the current run finishes";
        return `
          <div class="pending-queue-item" data-q-id="${escapeHtml(item.id)}" title="${escapeHtml(hintTitle)}">
            <span class="pending-queue-badge ${badgeCls}">${badgeLabel}</span>
            <span class="pending-queue-text" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
            <button type="button" class="pending-queue-now" data-interrupt-queue="${escapeHtml(item.id)}" title="Stop current generation immediately and send this now">Run now</button>
            <button type="button" class="pending-queue-edit" data-edit-queue="${escapeHtml(item.id)}" title="Pull back into input to edit">Edit</button>
            <button type="button" class="pending-queue-del" data-del-queue="${escapeHtml(item.id)}" title="Cancel">✕</button>
          </div>
        `;
      })
      .join("");
  }

  pendingQueueStrip?.addEventListener("click", async (ev) => {
    const el = ev.target instanceof Element ? ev.target : null;
    if (!el) return;
    const interruptBtn = el.closest("[data-interrupt-queue]");
    if (interruptBtn) {
      const intId = interruptBtn.getAttribute("data-interrupt-queue");
      if (!intId) return;
      interruptBtn.disabled = true;
      try {
        const res = await api(`/api/queue/${encodeURIComponent(intId)}/interrupt`, { method: "POST" });
        if (res.queue) pendingQueueState = res.queue;
        showToast("Interrupting current step and sending your message now…", 2400);
        renderStudioChromeAndSettings();
      } catch (err) {
        interruptBtn.disabled = false;
        showToast(err.message || "Failed to interrupt run", 2600);
      }
      return;
    }
    const editBtn = el.closest("[data-edit-queue]");
    const delBtn = el.closest("[data-del-queue]");
    const targetId = editBtn?.getAttribute("data-edit-queue") || delBtn?.getAttribute("data-del-queue");
    if (!targetId) return;
    try {
      const res = await api(`/api/queue/${encodeURIComponent(targetId)}`, { method: "DELETE" });
      if (res.queue) pendingQueueState = res.queue;
      if (editBtn && res.removed?.text) {
        const cur = getPromptText().trim();
        setPromptText(cur ? `${res.removed.text}\n${cur}` : res.removed.text);
        promptTextarea.focus();
      }
      renderStudioChromeAndSettings();
    } catch (err) {
      showToast(err.message || "Failed to update queue", 2600);
    }
  });

  async function sendCurrentPrompt(explicitMidRunMode = null) {
    const rawUserText = getPromptText().trim();
    const quotesToSend = pendingQuotes.map((q) => q.text).filter(Boolean);
    const quotePrefix =
      quotesToSend.length > 0
        ? quotesToSend
            .map((q) =>
              q
                .split("\n")
                .map((l) => `> ${l}`)
                .join("\n")
            )
            .join("\n\n")
        : "";
    const text = quotePrefix ? (rawUserText ? `${quotePrefix}\n\n${rawUserText}` : quotePrefix) : rawUserText;
    const savedQuotes = pendingQuotes.map((q) => ({ ...q }));
    const savedAttachments = pendingAttachments.map((a) => ({ ...a }));
    const attachmentsToSend = pendingAttachments.map(({ name, mimeType, size, dataUrl }) => ({
      name,
      mimeType,
      size,
      dataUrl,
    }));
    if (!text && attachmentsToSend.length === 0) return;

    let sendMode = "normal";
    if (activeRun) {
      const sameConv = activeRun.conversationId === currentConvId;
      sendMode = explicitMidRunMode || (sameConv ? "steer" : "queue");
    }

    closeComposerPopover();
    let optimisticQueueId = null;
    let clearedComposer = false;
    try {
      if (!currentConvId) {
        await createNewConversation(false);
      }
      closeMentionPopover(false);
      hideSelectionQuoteBtn();
      setPromptText("");
      pendingQuotes = [];
      renderQuoteStrip();
      pendingAttachments = [];
      renderAttachmentStrip();
      clearedComposer = true;
      lockScrollToBottom(2400);

      let optimisticMsgId = null;
      if (sendMode === "normal" && currentConvId) {
        optimisticMsgId = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        currentMessages.push({
          id: optimisticMsgId,
          conversation_id: currentConvId,
          role: "user",
          content: text,
          created_at: Date.now(),
          meta: {
            optimistic: true,
            source: "bridge-pwa",
            ...(attachmentsToSend.length > 0
              ? {
                  attachments: attachmentsToSend.map((a) => ({
                    name: a.name,
                    mimeType: a.mimeType,
                    size: a.size,
                    url: a.dataUrl,
                  })),
                }
              : {}),
          },
        });
        renderMessages();
      } else if (sendMode !== "normal" && currentConvId) {
        // Instant 0ms visual feedback in #pendingQueueStrip so Steer / Queue never disappears into a multi-second void!
        optimisticQueueId = `optq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        optimisticQueueItems.set(optimisticQueueId, {
          id: optimisticQueueId,
          conversationId: currentConvId,
          text,
          mode: sendMode,
          attachmentCount: attachmentsToSend.length,
          createdAt: Date.now(),
          optimisticSending: true,
        });
        renderPendingQueueStrip();
      }

      const res = await api(`/api/conversations/${encodeURIComponent(currentConvId)}/send`, {
        method: "POST",
        body: JSON.stringify({
          text,
          attachments: attachmentsToSend,
          ...(sendMode !== "normal" ? { mode: sendMode } : {}),
        }),
      });
      if (optimisticQueueId) {
        optimisticQueueItems.delete(optimisticQueueId);
      }
      if (optimisticMsgId && (res?.enqueued || res?.interrupted)) {
        const optIdx = currentMessages.findIndex((x) => x.id === optimisticMsgId);
        if (optIdx >= 0) {
          currentMessages.splice(optIdx, 1);
          renderMessages();
        }
      }
      if (res?.interrupted) {
        showToast("Stopped previous run — starting this conversation now…", 2400);
      } else if (res?.enqueued) {
        if (res.queue) pendingQueueState = res.queue;
        showToast(
          res.mode === "steer"
            ? "Steered — will inject on next tool step (or click Run now)"
            : res.queuedBehindOtherConv
            ? "Queued behind another active session — will run automatically when it finishes"
            : "Queued — will run automatically when current turn finishes",
          2800
        );
      }
      renderPendingQueueStrip();
      renderStudioChromeAndSettings();
    } catch (err) {
      if (optimisticQueueId) {
        optimisticQueueItems.delete(optimisticQueueId);
        renderPendingQueueStrip();
      }
      if (currentMessages.some((x) => x.meta?.optimistic)) {
        currentMessages = currentMessages.filter((x) => !x.meta?.optimistic);
        renderMessages();
      }
      if (clearedComposer) {
        if (rawUserText) {
          const curDraft = getPromptText().trim();
          setPromptText(curDraft ? `${rawUserText}\n${curDraft}` : rawUserText);
        }
        if (savedQuotes.length > 0) {
          pendingQuotes = [...savedQuotes, ...pendingQuotes];
          renderQuoteStrip();
        }
        if (savedAttachments.length > 0) {
          pendingAttachments = [...savedAttachments, ...pendingAttachments];
          renderAttachmentStrip();
        }
      }
      showToast(err.message || "Failed to send — restored your draft", 3400);
    }
  }

  steerPromptBtn?.addEventListener("click", () => {
    const sameConv = Boolean(activeRun && activeRun.conversationId === currentConvId);
    sendCurrentPrompt(sameConv ? "steer" : "interrupt");
  });
  queuePromptBtn?.addEventListener("click", () => sendCurrentPrompt("queue"));

  runOrStopBtn.addEventListener("click", () => {
    syncActiveRunAlias();
    if (activeRun) {
      api("/api/cancel", {
        method: "POST",
        body: JSON.stringify({ conversationId: activeRun.conversationId || currentConvId }),
      }).catch(() => {});
    } else {
      sendCurrentPrompt();
    }
  });

  promptTextarea.addEventListener("keydown", (ev) => {
    if (ev.isComposing || ev.keyCode === 229) return;
    if (mentionPopover && !mentionPopover.hidden) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeMentionPopover(true);
        return;
      }
      if (mentionMatches.length > 0) {
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          moveMentionSelection(1);
          return;
        }
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          moveMentionSelection(-1);
          return;
        }
        if ((ev.key === "Enter" || ev.key === "Tab") && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
          if (selectMentionByIndex(mentionActiveIdx)) {
            ev.preventDefault();
            return;
          }
        }
      }
    }
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && ev.shiftKey && activeRun) {
      ev.preventDefault();
      sendCurrentPrompt("queue");
      return;
    }
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      sendCurrentPrompt();
      return;
    }
    if (ev.key === "Enter" && !ev.shiftKey && !ev.altKey && !isMobileLeft()) {
      ev.preventDefault();
      sendCurrentPrompt();
    }
  });

  // --- Non-Blocking Remote Control & Optimistic Run Settings ---
  async function invokeRemoteControl(lockKey, payload, successMsg, onRollback) {
    if (pendingControls.has(lockKey)) return;
    pendingControls.add(lockKey);
    controlGraceUntil = Math.max(controlGraceUntil, Date.now() + 2500);
    renderStudioChromeAndSettings();
    try {
      const res = await api("/api/control", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (res.extension) {
        extensionState = res.extension;
        controlGraceUntil = Date.now() + 2200;
      }
      if (successMsg) showToast(successMsg);
    } catch (err) {
      controlGraceUntil = 0;
      if (typeof onRollback === "function") onRollback();
      const rawErrMsg = String(err?.message || "Control command failed");
      if (/^MAX_LOCKED_NEW_APP_ONLY:/i.test(rawErrMsg)) {
        const cleanReason = rawErrMsg.replace(/^MAX_LOCKED_NEW_APP_ONLY:\s*/i, "").trim();
        pendingControls.delete(lockKey);
        renderStudioChromeAndSettings();
        renderMessages();
        const conv = conversations.find((c) => c.id === currentConvId);
        const hasExistingApp = Boolean(currentConvId && (currentMessages.length > 0 || conv?.aistudio_url));
        if (hasExistingApp && !activeRun) {
          const confirmed = await openStudioModal({
            title: "Activate Max mode via Compact?",
            description: `${cleanReason} Compacting will migrate this conversation's context into a fresh Max-mode Build tab while keeping all chat history above intact.`,
            hasInput: false,
            confirmText: "Compact into Max mode",
            cancelText: "Stay in Default",
          });
          if (confirmed) {
            try {
              stickToBottom = true;
              await api(`/api/conversations/${encodeURIComponent(currentConvId)}/compact`, {
                method: "POST",
                body: JSON.stringify({ targetSubMode: "Max" }),
              });
              showToast("⚡ Compacting into a fresh Max-mode Build tab…", 2600);
            } catch (compactErr) {
              showToast(compactErr.message || "Compaction failed", 3200);
            }
          }
        } else if (!hasExistingApp && !activeRun) {
          try {
            await api("/api/control", {
              method: "POST",
              body: JSON.stringify({ action: "new_session", provider: "aistudio", targetMode: "apps" }),
            });
            const retryRes = await api("/api/control", {
              method: "POST",
              body: JSON.stringify({ action: "select_submode", provider: "aistudio", targetMode: "apps", subMode: "Max" }),
            });
            if (retryRes.extension) extensionState = retryRes.extension;
            renderStudioChromeAndSettings();
            showToast("Build mode: Max");
          } catch (_) {
            showToast(cleanReason, 3600);
          }
        } else {
          showToast(cleanReason, 3600);
        }
        return;
      }
      showToast(rawErrMsg, 3200);
    } finally {
      pendingControls.delete(lockKey);
      renderStudioChromeAndSettings();
      renderMessages();
    }
  }

  async function saveHubSettingsPatch(patch, toastMsg = "") {
    try {
      const res = await api("/api/settings", {
        method: "PUT",
        body: JSON.stringify(patch),
      });
      if (res.hubSettings) hubSettings = res.hubSettings;
      renderStudioChromeAndSettings();
      renderMessages();
      if (toastMsg) showToast(toastMsg);
    } catch (err) {
      showToast(err.message || "Failed to save settings", 3000);
    }
  }

  async function switchProviderAndMode(targetProvider, targetMode = "chat") {
    const curProv = getActiveProvider();
    const effectiveMode = targetProvider === "gemini" ? "chat" : targetMode === "chat" ? "chat" : "apps";
    if (activeRun && targetProvider === "aistudio" && (activeRun.provider || "aistudio") !== "gemini") {
      showToast("AI Studio task is running — wait or Stop before switching Playground / Build", 3200);
      return;
    }
    const remoteStudioMode = extensionState?.providers?.aistudio?.mode || extensionState?.mode;
    if (
      curProv === targetProvider &&
      (targetProvider === "gemini" ||
        (getActiveMode(curProv) === effectiveMode && remoteStudioMode === effectiveMode))
    ) {
      return;
    }

    const label =
      targetProvider === "gemini"
        ? "Gemini Web"
        : effectiveMode === "chat"
        ? "AI Studio · Playground"
        : "AI Studio · Build";

    const prevProv = extensionState.provider;
    const prevMode = extensionState.mode;
    extensionState.provider = targetProvider;
    extensionState.mode = effectiveMode;
    renderStudioChromeAndSettings();
    renderMessages();

    showToast(`Switching Chrome to ${label}...`);
    if (targetProvider === "gemini") {
      await invokeRemoteControl(
        "mode",
        { action: "switch_provider", targetProvider: "gemini", targetMode: "chat" },
        `Switched to ${label}`
      );
    } else {
      await invokeRemoteControl(
        "mode",
        { action: "switch_workspace_mode", provider: "aistudio", targetMode: effectiveMode },
        `Switched to ${label}`
      );
    }

    const activeConv = conversations.find((c) => c.id === currentConvId);
    if (activeConv && Number(activeConv.message_count || 0) === 0 && currentMessages.length === 0) {
      const res = await api(`/api/conversations/${encodeURIComponent(currentConvId)}`, {
        method: "PATCH",
        body: JSON.stringify({ provider: targetProvider, mode: effectiveMode }),
      }).catch(() => null);
      if (res?.conversation) {
        const idx = conversations.findIndex((c) => c.id === currentConvId);
        if (idx >= 0) conversations[idx] = res.conversation;
        renderHistoryList();
      }
    } else if (
      activeConv &&
      (activeConv.provider !== targetProvider || (targetProvider === "aistudio" && activeConv.mode !== effectiveMode))
    ) {
      await createNewConversation(false);
    }
  }

  segGeminiBtn?.addEventListener("click", () => switchProviderAndMode("gemini", "chat"));
  segChatBtn.addEventListener("click", () => switchProviderAndMode("aistudio", "chat"));
  segAppsBtn.addEventListener("click", () => switchProviderAndMode("aistudio", "apps"));
  navGeminiBtn?.addEventListener("click", () => {
    closeAllMobileDrawers();
    switchProviderAndMode("gemini", "chat");
  });
  navPlaygroundBtn.addEventListener("click", () => {
    closeAllMobileDrawers();
    switchProviderAndMode("aistudio", "chat");
  });
  navBuildBtn.addEventListener("click", () => {
    closeAllMobileDrawers();
    switchProviderAndMode("aistudio", "apps");
  });

  // Right Panel Model Picker
  modelCardHead.addEventListener("click", () => {
    modelPickerList.classList.toggle("open");
  });

  modelPickerList.addEventListener("click", async (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-pick-model]") : null;
    if (!btn) return;
    ev.stopPropagation();
    const targetModel = btn.getAttribute("data-pick-model");
    modelPickerList.classList.remove("open");
    const currentModel = getActiveModel();
    if (!targetModel || targetModel === currentModel) return;
    const prov = getActiveProvider();
    const targetMode = getActiveMode(prov);
    const conv = conversations.find((c) => c.id === currentConvId);
    const prev = currentModel;
    if (conv) conv.model = targetModel;
    else extensionState.model = targetModel;
    if (activeRun && activeRun.conversationId === currentConvId) {
      activeRun.model = targetModel;
      const liveAuthor = chatFeed?.querySelector('.turn-block[data-is-live="1"] .claude-reply-author');
      if (liveAuthor) liveAuthor.textContent = String(targetModel).replace(/\s*\((?:Preview|Experimental)\)\s*$/i, "");
    }
    renderStudioChromeAndSettings();
    renderQuotaCountdown();
    await invokeRemoteControl(
      "model",
      {
        action: "select_model",
        provider: prov,
        targetMode,
        model: targetModel,
        ...(currentConvId ? { conversationId: currentConvId } : {}),
      },
      `Model: ${targetModel}`,
      () => {
        if (conv) conv.model = prev;
        else extensionState.model = prev;
      }
    );
  });

  sysCardHeader.addEventListener("click", () => {
    const open = sysEditorWrap.style.display === "none";
    sysEditorWrap.style.display = open ? "block" : "none";
    if (open) sysInstructionsInput.focus();
  });

  let sysSaveTimer = null;
  sysInstructionsInput.addEventListener("input", () => {
    if (sysSaveTimer) clearTimeout(sysSaveTimer);
    sysSaveTimer = setTimeout(() => {
      saveHubSettingsPatch({ systemInstructions: sysInstructionsInput.value });
    }, 550);
  });

  thinkingDropdownBtn?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (!thinkingDropdownMenu || thinkingDropdownBtn.disabled) return;
    const willOpen = thinkingDropdownMenu.hidden;
    thinkingDropdownMenu.hidden = !willOpen;
    thinkingDropdownBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
  });

  thinkingDropdownMenu?.addEventListener("click", async (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-thinking-opt]") : null;
    if (!btn) return;
    ev.stopPropagation();
    const val = btn.getAttribute("data-thinking-opt");
    closeThinkingDropdown();
    if (!val) return;
    const prov = getActiveProvider();
    const prev = extensionState.subMode;
    extensionState.subMode = val;
    renderStudioChromeAndSettings();
    await invokeRemoteControl(
      "submode",
      { action: "select_submode", provider: prov, targetMode: "chat", subMode: val },
      `Thinking level: ${val}`,
      () => {
        extensionState.subMode = prev;
      }
    );
  });

  document.addEventListener("click", (ev) => {
    if (!thinkingDropdownMenu || thinkingDropdownMenu.hidden) return;
    const t = ev.target instanceof Node ? ev.target : null;
    if (t && thinkingDropdownWrap?.contains(t)) return;
    closeThinkingDropdown();
  });

  async function commitBuildModeChange(val) {
    if (!val) return;
    const prev = extensionState.subMode;
    extensionState.subMode = val;
    renderStudioChromeAndSettings();
    renderMessages();
    await invokeRemoteControl(
      "submode",
      { action: "select_submode", provider: "aistudio", targetMode: "apps", subMode: val },
      `Build mode: ${val}`,
      () => {
        extensionState.subMode = prev;
      }
    );
  }

  buildModeSlider?.addEventListener("click", async (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-build-mode]") : null;
    if (!btn || btn.disabled) return;
    const val = btn.getAttribute("data-build-mode");
    if (!val) return;
    await commitBuildModeChange(val);
  });

  buildModeRange?.addEventListener("input", () => {
    const idx = Math.max(0, Math.min(2, Number(buildModeRange.value) || 0));
    const val = BUILD_STEP_NAMES[idx] || "Default";
    if (buildModeSlider) buildModeSlider.setAttribute("data-step", String(idx));
    if (buildModeTitleText) buildModeTitleText.textContent = `${val} mode`;
    if (buildModeHintText) buildModeHintText.textContent = BUILD_STEP_DESCS[val] || "";
    buildModeSlider?.querySelectorAll("[data-build-mode]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-build-mode") === val);
    });
  });

  buildModeRange?.addEventListener("change", async () => {
    const idx = Math.max(0, Math.min(2, Number(buildModeRange.value) || 0));
    const val = BUILD_STEP_NAMES[idx] || "Default";
    haptic("light");
    await commitBuildModeChange(val);
  });

  swFoldFinishedWork.addEventListener("click", () => {
    const next = swFoldFinishedWork.getAttribute("aria-checked") !== "true";
    for (const k of Array.from(uiExpandState.keys())) {
      if (k.startsWith("work:") || k.startsWith("thought:")) uiExpandState.delete(k);
    }
    saveHubSettingsPatch(
      { foldFinishedWork: next },
      next ? "Fold finished work: ON" : "Fold finished work: OFF"
    );
  });

  // --- PWA Web Push Completion Notifications ---
  const swPushNotify = document.getElementById("swPushNotify");
  const pushNotifySub = document.getElementById("pushNotifySub");
  const testPushNotifyBtn = document.getElementById("testPushNotifyBtn");
  let pushSwReg = null;

  function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = atob(base64);
    const out = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) out[i] = rawData.charCodeAt(i);
    return out;
  }

  function updatePushUiState(subscribed, statusText = "") {
    if (swPushNotify) swPushNotify.setAttribute("aria-checked", subscribed ? "true" : "false");
    if (testPushNotifyBtn) testPushNotifyBtn.hidden = !subscribed;
    if (pushNotifySub && statusText) pushNotifySub.textContent = statusText;
  }

  async function initPushNotifications() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      updatePushUiState(false, "Push notifications are not supported in this browser");
      return;
    }
    try {
      pushSwReg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      navigator.serviceWorker.addEventListener("message", (event) => {
        const msg = event?.data;
        if (msg && msg.type === "open_conversation" && msg.conversationId) {
          selectConversation(msg.conversationId).catch(() => {});
        }
      });
      const existing = await pushSwReg.pushManager.getSubscription();
      if (existing) {
        updatePushUiState(true, "Push alerts enabled on this device");
        // Ensure server has latest subscription (e.g. after server restart/migration)
        api("/api/push/subscribe", {
          method: "POST",
          body: JSON.stringify({ subscription: existing.toJSON() }),
        }).catch(() => {});
      } else if (Notification.permission === "denied") {
        updatePushUiState(false, "Blocked in browser settings — allow notifications to enable");
      } else {
        updatePushUiState(false, "Web Push alerts when a run finishes (works in background PWA)");
      }
    } catch (err) {
      updatePushUiState(false, `Push init failed: ${err?.message || err}`);
    }
  }

  swPushNotify?.addEventListener("click", async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      showToast("Push notifications require HTTPS + a modern browser/PWA.", 3200);
      return;
    }
    const isCurrentlyOn = swPushNotify.getAttribute("aria-checked") === "true";
    try {
      if (!pushSwReg) {
        pushSwReg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      }
      await navigator.serviceWorker.ready;

      if (isCurrentlyOn) {
        const existing = await pushSwReg.pushManager.getSubscription();
        if (existing) {
          const endpoint = existing.endpoint;
          await existing.unsubscribe();
          await api("/api/push/unsubscribe", {
            method: "POST",
            body: JSON.stringify({ endpoint }),
          }).catch(() => {});
        }
        updatePushUiState(false, "Web Push alerts disabled on this device");
        showToast("Completion notifications: OFF", 2200);
        return;
      }

      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        updatePushUiState(false, "Notification permission denied");
        showToast("Notification permission was not granted.", 2800);
        return;
      }

      const keyRes = await api("/api/push/vapid-public-key");
      const appServerKey = urlBase64ToUint8Array(keyRes.publicKey);
      let sub = await pushSwReg.pushManager.getSubscription();
      if (!sub) {
        sub = await pushSwReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        });
      }
      await api("/api/push/subscribe", {
        method: "POST",
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
      updatePushUiState(true, "Push alerts enabled on this device");
      showToast("Completion notifications: ON", 2400);
    } catch (err) {
      showToast(`Push toggle failed: ${err?.message || err}`, 3400);
    }
  });

  testPushNotifyBtn?.addEventListener("click", async () => {
    try {
      const res = await api("/api/push/test", { method: "POST", body: "{}" });
      showToast(`Test push sent (${res.sent || 0} device${res.sent === 1 ? "" : "s"})`, 2400);
    } catch (err) {
      showToast(`Test push failed: ${err?.message || err}`, 3200);
    }
  });

  swGeminiPreferNative?.addEventListener("click", () => {
    const next = swGeminiPreferNative.getAttribute("aria-checked") !== "true";
    saveHubSettingsPatch(
      { geminiPreferNativeMcp: next },
      next ? "Gemini Web native MCP: ON (1x quota)" : "Gemini Web native MCP: OFF (Bridge loop)"
    );
  });

  swBuildSandboxHybrid?.addEventListener("click", () => {
    const next = swBuildSandboxHybrid.getAttribute("aria-checked") !== "true";
    saveHubSettingsPatch(
      { buildSandboxHybrid: next },
      next
        ? "Build sandbox hybrid: ON (sandbox coding + MCP sync/memory)"
        : "Build sandbox hybrid: OFF (strict MCP-only)"
    );
  });

  swAutoCompact?.addEventListener("click", () => {
    const next = swAutoCompact.getAttribute("aria-checked") !== "true";
    saveHubSettingsPatch(
      { autoCompactEnabled: next },
      next ? "Auto-compact context: ON" : "Auto-compact context: OFF"
    );
  });

  autoCompactTokensInput?.addEventListener("change", () => {
    const kVal = Math.max(50, Math.min(950, Number(autoCompactTokensInput.value) || 400));
    autoCompactTokensInput.value = String(kVal);
    saveHubSettingsPatch(
      { autoCompactTokens: kVal * 1000 },
      `Auto-compact threshold set to ${kVal}K tokens`
    );
  });

  async function triggerConversationCompact() {
    if (!currentConvId) return;
    if (activeRun) {
      showToast("Wait for the active run to finish or click Stop before compacting.", 2800);
      return;
    }
    const ctxStats = computeActiveContextStatsClient(currentMessages);
    if (ctxStats.messagesSinceCompact < 2) {
      showToast("Conversation is already compact — need at least 1 completed turn first.", 2600);
      return;
    }
    const focusInput = await openStudioModal({
      title: "Compact conversation context",
      description: `Summarizes prior history (~${compactCount(
        ctxStats.activeTokens
      )} tokens across ${ctxStats.messagesSinceCompact} messages) and rolls seamlessly into a fresh underlying tab while keeping all chat history above intact.`,
      hasInput: true,
      inputValue: "",
      placeholder: "Optional: specific details to focus on preserving (leave blank for full summary)…",
      confirmText: "Compact now",
      cancelText: "Cancel",
    });
    if (focusInput === null) return;
    try {
      stickToBottom = true;
      await api(`/api/conversations/${encodeURIComponent(currentConvId)}/compact`, {
        method: "POST",
        body: JSON.stringify({ focusHint: String(focusInput || "").trim() }),
      });
      showToast("⚡ Compacting context into a fresh tab…", 2400);
    } catch (err) {
      showToast(err.message || "Compaction failed", 3200);
    }
  }

  toolbarCompactBtn?.addEventListener("click", () => {
    triggerConversationCompact();
  });

  const dismissQuotaCountdown = () => {
    quotaResetState = null;
    renderQuotaCountdown();
    api("/api/quota-reset", { method: "DELETE" }).catch(() => {});
  };
  toolbarQuotaBadge?.addEventListener("click", dismissQuotaCountdown);
  quotaCooldownDismissBtn?.addEventListener("click", dismissQuotaCountdown);
  quotaCooldownBanner?.addEventListener("click", async (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest("[data-quota-switch-model]") : null;
    if (!btn) return;
    const nextModel = btn.getAttribute("data-quota-switch-model");
    if (!nextModel) return;
    btn.disabled = true;
    try {
      await api("/api/control", {
        method: "POST",
        body: JSON.stringify({
          action: "select_model",
          provider: "aistudio",
          targetMode: "apps",
          conversationId: currentConvId || undefined,
          model: nextModel,
        }),
      });
      const conv = conversations.find((c) => c.id === currentConvId);
      if (conv) conv.model = nextModel;
      extensionState.model = nextModel;
      renderStudioChromeAndSettings();
      showToast(`Switched to ${nextModel}`, 2400);
    } catch (err) {
      showToast(err.message || `Failed to switch to ${nextModel}`, 2800);
    } finally {
      btn.disabled = false;
    }
  });

  swAutoCleanBuildApps?.addEventListener("click", () => {
    const next = swAutoCleanBuildApps.getAttribute("aria-checked") !== "true";
    saveHubSettingsPatch(
      { autoCleanOldBuildApps: next },
      next ? "Auto-clean old Build apps: ON" : "Auto-clean old Build apps: OFF"
    );
  });

  cleanBuildAppsBtn?.addEventListener("click", async () => {
    cleanBuildAppsBtn.disabled = true;
    const origLabel = cleanBuildAppsBtn.textContent;
    cleanBuildAppsBtn.textContent = "Cleaning Untitled & old Build apps…";
    try {
      const res = await api("/api/sessions/cleanup-build", {
        method: "POST",
        body: JSON.stringify({ purgeUntitled: true, removeEmptyGemini: true, autoRename: true }),
      });
      if (Array.isArray(res?.conversations)) {
        conversations = res.conversations;
      }
      renderHistoryList();
      renderStudioChromeAndSettings();
      const delHub = Number(res?.deletedInHub || 0);
      const delStudio = Number(res?.deletedInStudio || 0);
      const ren = Array.isArray(res?.renamed) ? res.renamed.length : 0;
      showToast(
        `Cleanup complete: removed ${delStudio} old/Untitled Studio apps · pruned ${delHub} entries · renamed ${ren}`,
        3600
      );
    } catch (err) {
      showToast(err.message || "Cleanup failed", 3000);
    } finally {
      cleanBuildAppsBtn.disabled = false;
      cleanBuildAppsBtn.textContent = origLabel;
    }
  });
  window.addEventListener("popstate", () => {
    const nextId = extractConvIdFromLocation();
    if (nextId && nextId !== currentConvId && conversations.some((c) => c.id === nextId)) {
      selectConversation(nextId).catch(() => {});
    }
  });
  toolbarTokenBadge?.addEventListener("click", () => {
    triggerConversationCompact();
  });

  maxToolRoundsInput.addEventListener("change", () => {
    const isGem = getActiveProvider() === "gemini";
    const defVal = isGem ? 6 : 50;
    const n = Math.max(1, Math.min(100, Number(maxToolRoundsInput.value) || defVal));
    maxToolRoundsInput.value = String(n);
    if (isGem) {
      saveHubSettingsPatch({ geminiMaxToolRounds: n }, `Gemini Bridge max rounds set to ${n}`);
    } else {
      saveHubSettingsPatch({ maxToolRounds: n }, `Max tool rounds set to ${n}`);
    }
  });

  // Optimistic, Always-Clickable Native Google Tools Switches (even while model is streaming!)
  async function toggleNativeTool(toolKey, label) {
    if (getActiveProvider() === "gemini") return;
    const cur = Boolean(extensionState.nativeTools?.[toolKey]);
    const next = !cur;
    extensionState.nativeTools = { ...(extensionState.nativeTools || {}), [toolKey]: next };
    renderStudioChromeAndSettings();
    await invokeRemoteControl(
      `native:${toolKey}`,
      { action: "set_native_tool", provider: "aistudio", targetMode: "chat", toolKey, enabled: next },
      `${label}: ${next ? "ON" : "OFF"}`,
      () => {
        extensionState.nativeTools = { ...(extensionState.nativeTools || {}), [toolKey]: cur };
      }
    );
  }

  swGoogleSearch.addEventListener("click", () => toggleNativeTool("googleSearch", "Google Search Grounding"));
  swUrlContext.addEventListener("click", () => toggleNativeTool("urlContext", "URL context"));
  swCodeExecution.addEventListener("click", () => toggleNativeTool("codeExecution", "Code execution"));

  mcpToggleAllBtn?.addEventListener("click", () => {
    const disabledSrv = new Set(hubSettings.disabledMcpServers || []);
    const allSrvNames = (mcpServers || []).map((s) => s.name);
    const anySrvEnabled = allSrvNames.some((n) => !disabledSrv.has(n));
    haptic("medium");
    if (anySrvEnabled) {
      saveHubSettingsPatch({ disabledMcpServers: allSrvNames }, "Disabled all MCP servers");
    } else {
      saveHubSettingsPatch({ disabledMcpServers: [], disabledMcpTools: [] }, "Enabled all MCP servers & tools");
    }
  });

  // --- Dynamic MCP Server Add / Edit / Delete + Web OAuth 2.1 Login ---
  let editingMcpServerName = null;

  function syncMcpModalAuthFields() {
    const t = mcpFormAuthType?.value || "auto";
    if (mcpBearerRow) mcpBearerRow.hidden = t !== "bearer" && t !== "auto";
    if (mcpScopesRow) mcpScopesRow.hidden = t !== "oauth2" && t !== "auto";
    if (mcpHeadersRow) mcpHeadersRow.hidden = t !== "headers";
  }
  mcpFormAuthType?.addEventListener("change", syncMcpModalAuthFields);

  function openMcpModal(existingSrv = null) {
    if (!mcpModalBackdrop) return;
    editingMcpServerName = existingSrv ? existingSrv.name : null;
    mcpModalTitle.textContent = existingSrv ? `Edit MCP server · ${existingSrv.name}` : "Add remote MCP server";
    mcpFormName.value = existingSrv ? existingSrv.name : "";
    mcpFormUrl.value = existingSrv ? existingSrv.url || "" : "";
    mcpFormAuthType.value = existingSrv ? existingSrv.authType || "auto" : "auto";
    mcpFormBearer.value = "";
    mcpFormBearer.placeholder =
      existingSrv && existingSrv.hasBearerToken
        ? "Saved Bearer token (leave blank to keep)"
        : "Optional static Bearer token";
    mcpFormScopes.value = existingSrv ? existingSrv.oauthScopes || "" : "";
    mcpFormHeaders.value =
      existingSrv && existingSrv.headers && Object.keys(existingSrv.headers).length > 0
        ? JSON.stringify(existingSrv.headers, null, 2)
        : "";
    if (mcpModalDeleteBtn) mcpModalDeleteBtn.hidden = !existingSrv;
    if (mcpModalReauthBtn) {
      const canOAuth =
        existingSrv &&
        existingSrv.authType !== "none" &&
        existingSrv.authType !== "headers" &&
        existingSrv.authType !== "bearer";
      mcpModalReauthBtn.hidden = !canOAuth;
    }
    syncMcpModalAuthFields();
    mcpModalBackdrop.hidden = false;
    syncOverlayScrollLock();
    requestAnimationFrame(() => (existingSrv ? mcpFormUrl : mcpFormName)?.focus());
  }

  function closeMcpModal() {
    if (mcpModalBackdrop) mcpModalBackdrop.hidden = true;
    editingMcpServerName = null;
    syncOverlayScrollLock();
  }

  addMcpServerBtn?.addEventListener("click", () => openMcpModal(null));
  mcpModalCloseBtn?.addEventListener("click", closeMcpModal);
  mcpModalCancelBtn?.addEventListener("click", closeMcpModal);
  // Do not close Edit/Add MCP form modal on accidental backdrop click or drag-select release (use Cancel, ×, or Esc).

  mcpModalReauthBtn?.addEventListener("click", async () => {
    const targetName = editingMcpServerName;
    if (!targetName) return;
    closeMcpModal();
    await startMcpOAuthLogin(targetName);
  });

  mcpModalSaveBtn?.addEventListener("click", async () => {
    const name = mcpFormName.value.trim();
    const url = mcpFormUrl.value.trim();
    const authType = mcpFormAuthType.value || "auto";
    const bearerToken = mcpFormBearer.value.trim();
    const oauthScopes = mcpFormScopes.value.trim();
    let headers = {};
    if (authType === "headers" && mcpFormHeaders.value.trim()) {
      try {
        headers = JSON.parse(mcpFormHeaders.value.trim());
      } catch (_) {
        showToast("Custom HTTP headers must be a valid JSON object", 2800);
        return;
      }
    }
    if (!name || !url) {
      showToast("Please enter both MCP server name and URL", 2400);
      return;
    }

    mcpModalSaveBtn.disabled = true;
    const prevTxt = mcpModalSaveBtn.textContent;
    mcpModalSaveBtn.textContent = "Connecting…";
    try {
      const payload = {
        name,
        url,
        authType,
        oauthScopes,
        headers,
      };
      if (bearerToken) payload.bearerToken = bearerToken;

      const res = editingMcpServerName
        ? await api(`/api/mcp/servers/${encodeURIComponent(editingMcpServerName)}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await api("/api/mcp/servers", {
            method: "POST",
            body: JSON.stringify(payload),
          });

      if (res.mcp) mcpSummaries = res.mcp;
      if (Array.isArray(res.mcpServers)) mcpServers = res.mcpServers;
      closeMcpModal();
      renderStudioChromeAndSettings();
      haptic("medium");

      if (res.server?.authRequired) {
        showToast(`${name} requires OAuth sign-in — opening authorization…`, 2600);
        await startMcpOAuthLogin(res.server.name);
      } else if (res.server?.connected) {
        showToast(`Connected ${res.server.name} (${res.server.toolCount} tools)`, 2200);
      } else {
        showToast(`Saved ${name}`, 1800);
      }
    } catch (err) {
      showToast(err.message || "Failed to save MCP server", 3200);
    } finally {
      mcpModalSaveBtn.disabled = false;
      mcpModalSaveBtn.textContent = prevTxt;
    }
  });

  mcpModalDeleteBtn?.addEventListener("click", async () => {
    const targetName = editingMcpServerName;
    if (!targetName) return;
    closeMcpModal();
    const confirmed = await openStudioModal({
      title: `Delete MCP server "${targetName}"?`,
      description: "This removes the server and its saved OAuth credentials from Hub. You can add it back anytime.",
      hasInput: false,
      confirmText: "Delete",
      cancelText: "Cancel",
      danger: true,
    });
    if (!confirmed) return;
    try {
      const res = await api(`/api/mcp/servers/${encodeURIComponent(targetName)}`, { method: "DELETE" });
      if (res.mcp) mcpSummaries = res.mcp;
      if (Array.isArray(res.mcpServers)) mcpServers = res.mcpServers;
      if (res.hubSettings) hubSettings = res.hubSettings;
      renderStudioChromeAndSettings();
      renderMessages();
      showToast(`Removed MCP server ${targetName}`);
    } catch (err) {
      showToast(err.message || "Failed to delete server", 2800);
    }
  });

  async function startMcpOAuthLogin(serverName) {
    try {
      showToast(`Starting OAuth 2.1 sign-in for ${serverName}…`, 2000);
      const res = await api(`/api/mcp/servers/${encodeURIComponent(serverName)}/oauth/start`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (!res.authorizationUrl) throw new Error("No authorization URL returned");

      const w = 520;
      const h = 680;
      const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2));
      const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2));
      const popup = window.open(
        res.authorizationUrl,
        `mcp_oauth_${serverName}`,
        `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`
      );
      if (!popup) {
        window.location.href = res.authorizationUrl;
      }
    } catch (err) {
      showToast(err.message || "Failed to start OAuth sign-in", 3400);
    }
  }

  window.addEventListener("message", async (ev) => {
    const data = ev.data;
    if (!data || data.type !== "mcp_oauth_complete") return;
    if (data.ok) {
      haptic("success");
      showToast(`Connected ${data.serverName} (${data.toolCount} tools active)`, 2800);
      const fresh = await api("/api/state").catch(() => null);
      if (fresh) {
        mcpSummaries = fresh.mcp || mcpSummaries;
        if (Array.isArray(fresh.mcpServers)) mcpServers = fresh.mcpServers;
        renderStudioChromeAndSettings();
        renderMessages();
      }
    } else {
      haptic("warn");
      showToast(data.error || "OAuth sign-in was not completed", 3200);
    }
  });

  mcpServersContainer.addEventListener("click", async (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;

    const oauthBtn = target.closest("[data-oauth-srv]");
    if (oauthBtn) {
      ev.stopPropagation();
      const name = oauthBtn.getAttribute("data-oauth-srv");
      if (name) await startMcpOAuthLogin(name);
      return;
    }

    const reloadBtn = target.closest("[data-reload-srv]");
    if (reloadBtn) {
      ev.stopPropagation();
      const name = reloadBtn.getAttribute("data-reload-srv");
      if (!name) return;
      reloadBtn.classList.add("spinning");
      try {
        const res = await api(`/api/mcp/servers/${encodeURIComponent(name)}/reload`, { method: "POST" });
        if (res.mcp) mcpSummaries = res.mcp;
        if (Array.isArray(res.mcpServers)) mcpServers = res.mcpServers;
        renderStudioChromeAndSettings();
        if (res.server?.connected) {
          haptic("success");
          showToast(`Refreshed ${name} (${res.server.toolCount} tools)`);
        } else {
          showToast(res.server?.error || `${name} connection failed`, 3000);
        }
      } catch (err) {
        showToast(err.message || "Refresh failed", 2800);
      } finally {
        reloadBtn.classList.remove("spinning");
      }
      return;
    }

    const editBtn = target.closest("[data-edit-srv]");
    if (editBtn) {
      ev.stopPropagation();
      const name = editBtn.getAttribute("data-edit-srv");
      const srv = (mcpServers || []).find((x) => x.name === name);
      if (srv) openMcpModal(srv);
      return;
    }

    const expandBtn = target.closest("[data-toggle-srv-expand]");
    if (expandBtn) {
      const name = expandBtn.getAttribute("data-toggle-srv-expand");
      const key = `mcp-srv:${name}`;
      uiExpandState.set(key, !uiExpandState.get(key));
      renderMcpServersPanel();
      return;
    }

    const swBtn = target.closest("[data-toggle-srv-switch]");
    if (swBtn) {
      const name = swBtn.getAttribute("data-toggle-srv-switch");
      const set = new Set(hubSettings.disabledMcpServers || []);
      if (set.has(name)) set.delete(name);
      else set.add(name);
      saveHubSettingsPatch(
        { disabledMcpServers: Array.from(set) },
        `${name}: ${set.has(name) ? "Disabled" : "Enabled"}`
      );
    }
  });

  mcpServersContainer.addEventListener("change", (ev) => {
    const input = ev.target instanceof HTMLInputElement ? ev.target : null;
    if (!input || !input.hasAttribute("data-mcp-tool")) return;
    const toolKey = input.getAttribute("data-mcp-tool");
    const set = new Set(hubSettings.disabledMcpTools || []);
    if (input.checked) set.delete(toolKey);
    else set.add(toolKey);
    saveHubSettingsPatch({ disabledMcpTools: Array.from(set) });
  });

  // Bottom Composer Chips -> Open Anchored Upward Popovers (NEVER open right sidebar!)
  composerChips.addEventListener("click", (ev) => {
    const el = ev.target instanceof Element ? ev.target : null;
    if (!el) return;

    const nativeBtn = el.closest("[data-chip-native]");
    if (nativeBtn) {
      const k = nativeBtn.getAttribute("data-chip-native");
      const names = {
        googleSearch: "Google Search Grounding",
        urlContext: "URL context",
        codeExecution: "Code execution",
      };
      toggleNativeTool(k, names[k] || k);
      return;
    }

    const popTrigger = el.closest("[data-popover-trigger]");
    if (popTrigger) {
      const kind = popTrigger.getAttribute("data-popover-trigger");
      if (openPopoverKind === kind) {
        closeComposerPopover();
      } else {
        openPopoverKind = kind;
        // Align popover left edge near the clicked chip within prompt-box-anchor
        const anchorRect = composerPopover.parentElement.getBoundingClientRect();
        const btnRect = popTrigger.getBoundingClientRect();
        const maxLeft = Math.max(0, anchorRect.width - 328);
        const relLeft = Math.min(maxLeft, Math.max(0, btnRect.left - anchorRect.left));
        composerPopover.style.left = `${Math.round(relLeft)}px`;
        renderOpenComposerPopover();
      }
      renderComposerChips();
    }
  });

  toolbarSyncBtn.addEventListener("click", () => {
    performFullSyncRefresh();
  });

  // --- Google Multi-Account Switcher & Default Account Pinning ---
  function collectKnownAccountsForUi() {
    const map = new Map();
    for (const acc of extensionState.accounts || []) {
      if (acc && acc.email) {
        map.set(acc.email.toLowerCase(), { ...acc });
      }
    }
    const activeProv = getActiveProvider();
    for (const provKey of ["gemini", "aistudio"]) {
      const p = extensionState.providers?.[provKey];
      if (p?.accountEmail) {
        const em = p.accountEmail.toLowerCase();
        const prev = map.get(em) || { email: em, name: "", avatar: "", tier: "", prefixes: {} };
        map.set(em, {
          email: em,
          name: p.accountName || prev.name || em.split("@")[0],
          avatar: p.accountAvatar || prev.avatar || "",
          tier: p.accountTier || prev.tier || "",
          prefixes: { ...(prev.prefixes || {}), [provKey]: p.accountPrefix || "/u/0" },
        });
      }
    }
    if (extensionState.accountEmail) {
      const em = extensionState.accountEmail.toLowerCase();
      const prev = map.get(em) || { email: em, name: "", avatar: "", tier: "", prefixes: {} };
      map.set(em, {
        email: em,
        name: extensionState.accountName || prev.name || em.split("@")[0],
        avatar: extensionState.accountAvatar || prev.avatar || "",
        tier: extensionState.accountTier || prev.tier || "",
        prefixes: { ...(prev.prefixes || {}), [activeProv]: extensionState.accountPrefix || "/u/0" },
      });
    }
    return Array.from(map.values());
  }

  function renderAccountModalList() {
    if (!accountListContainer) return;
    const activeProv = getActiveProvider();
    const curEmail = String(
      extensionState.accountEmail || extensionState.providers?.[activeProv]?.accountEmail || ""
    ).toLowerCase();
    const defEmail = String(hubSettings.defaultAccountEmail || "").toLowerCase();
    const list = collectKnownAccountsForUi();

    if (list.length === 0) {
      accountListContainer.innerHTML = `
        <div style="padding:16px;text-align:center;color:var(--text-muted);font-size:13px">
          ${
            extensionState.connected
              ? 'No signed-in Google accounts scanned yet. Click "Scan signed-in Chrome accounts" below.'
              : "Chrome extension is currently offline. Ensure Chrome is running on your host PC."
          }
        </div>
      `;
      return;
    }

    accountListContainer.innerHTML = list
      .map((acc) => {
        const em = acc.email.toLowerCase();
        const isCurrent = em === curEmail;
        const isDefault = em === defEmail;
        const prefixBadge = acc.prefixes?.[activeProv] || acc.prefixes?.gemini || acc.prefixes?.aistudio || "/u/0";
        const initial = (acc.name || acc.email || "G")[0].toUpperCase();
        const avatarNode =
          acc.avatar && /^https?:\/\//i.test(acc.avatar)
            ? `<img class="account-row-avatar" src="${escapeHtml(acc.avatar)}" alt="" referrerpolicy="no-referrer" />`
            : `<span class="account-row-avatar">${escapeHtml(initial)}</span>`;

        return `
          <div class="account-row-card ${isCurrent ? "current" : ""}">
            <div class="account-row-main" data-switch-account="${escapeHtml(acc.email)}" data-switch-prefix="${escapeHtml(prefixBadge)}" title="Switch active workspace to this Google Account">
              ${avatarNode}
              <div class="account-row-info">
                <div class="account-row-title">
                  <span>${escapeHtml(acc.name || acc.email.split("@")[0])}</span>
                  <span class="history-prov-badge">${escapeHtml(prefixBadge)}</span>
                  ${acc.tier ? `<span class="ultra-tag">${escapeHtml(acc.tier)}</span>` : ""}
                  ${isCurrent ? `<span class="history-prov-badge gem">Active</span>` : ""}
                </div>
                <div class="account-row-email">${escapeHtml(acc.email)}</div>
              </div>
            </div>
            <div class="account-row-btns">
              <button
                type="button"
                class="account-default-pill ${isDefault ? "is-default" : ""}"
                data-pin-default-account="${escapeHtml(acc.email)}"
                title="${isDefault ? "Click to unpin default account" : "Pin as default Google Account for new sessions"}"
              >
                ${isDefault ? "★ Default" : "Set default"}
              </button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  async function openAccountModal() {
    if (!accountModalBackdrop) return;
    closeAllMobileDrawers();
    renderAccountModalList();
    accountModalBackdrop.hidden = false;
    syncOverlayScrollLock();

    if (extensionState.connected && collectKnownAccountsForUi().length < 2 && !pendingControls.has("discover-acc")) {
      triggerScanChromeAccounts(true);
    }
  }

  async function triggerScanChromeAccounts(silent = false) {
    if (!extensionState.connected) {
      showToast("Chrome extension offline — cannot scan accounts", 2400);
      return;
    }
    if (scanAccountsBtn) {
      scanAccountsBtn.disabled = true;
      scanAccountsBtn.textContent = "Scanning /u/0…/u/5…";
    }
    try {
      await invokeRemoteControl(
        "discover-acc",
        { action: "discover_accounts" },
        silent ? "" : "Updated signed-in Chrome accounts"
      );
      renderAccountModalList();
    } finally {
      if (scanAccountsBtn) {
        scanAccountsBtn.disabled = false;
        scanAccountsBtn.textContent = "Scan signed-in Chrome accounts";
      }
    }
  }

  chromeBadge.addEventListener("click", () => openAccountModal());
  openAccountModalBtn?.addEventListener("click", () => openAccountModal());
  accountModalCloseBtn?.addEventListener("click", () => {
    accountModalBackdrop.hidden = true;
    syncOverlayScrollLock();
  });
  accountModalDoneBtn?.addEventListener("click", () => {
    accountModalBackdrop.hidden = true;
    syncOverlayScrollLock();
  });
  accountModalBackdrop?.addEventListener("click", (ev) => {
    if (ev.target === accountModalBackdrop) {
      accountModalBackdrop.hidden = true;
      syncOverlayScrollLock();
    }
  });
  scanAccountsBtn?.addEventListener("click", () => triggerScanChromeAccounts(false));

  accountListContainer?.addEventListener("click", async (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    if (!t) return;

    const pinBtn = t.closest("[data-pin-default-account]");
    if (pinBtn) {
      ev.stopPropagation();
      const email = pinBtn.getAttribute("data-pin-default-account") || "";
      const curDef = String(hubSettings.defaultAccountEmail || "").toLowerCase();
      const nextDef = curDef === email.toLowerCase() ? "" : email;
      await saveHubSettingsPatch(
        { defaultAccountEmail: nextDef },
        nextDef ? `Default account set to ${nextDef}` : "Cleared default account pin"
      );
      renderAccountModalList();
      return;
    }

    const switchRow = t.closest("[data-switch-account]");
    if (switchRow) {
      const email = switchRow.getAttribute("data-switch-account") || "";
      const prefix = switchRow.getAttribute("data-switch-prefix") || "";
      if (!email) return;
      accountModalBackdrop.hidden = true;
      syncOverlayScrollLock();
      haptic("medium");
      showToast(`Switching to ${email}…`, 2400);
      await invokeRemoteControl(
        "switch-account",
        {
          action: "switch_account",
          provider: getActiveProvider(),
          email,
          prefix,
        },
        `Switched account to ${email}`
      );
      await createNewConversation(false);
    }
  });

  swDirectIntercept?.addEventListener("click", () => {
    const next = swDirectIntercept.getAttribute("aria-checked") !== "true";
    invokeRemoteControl(
      "intercept",
      { action: "set_direct_intercept", enabled: next },
      next ? "Native AI Studio MCP intercept: ON" : "Native AI Studio MCP intercept: OFF"
    );
  });

  swAutoDisableTempChat.addEventListener("click", () => {
    const next = swAutoDisableTempChat.getAttribute("aria-checked") !== "true";
    saveHubSettingsPatch(
      { autoDisableTemporaryChat: next },
      `Auto-disable Temporary chat: ${next ? "ON" : "OFF"}`
    );
  });

  reloadMcpServersBtn.addEventListener("click", async () => {
    reloadMcpServersBtn.textContent = "Reloading...";
    try {
      const res = await api("/api/mcp/reload", { method: "POST" });
      mcpSummaries = res.mcp || mcpSummaries;
      mcpServers = res.mcpServers || mcpServers;
      if (Array.isArray(res.mentions)) mentionCatalog = res.mentions;
      renderStudioChromeAndSettings();
      showToast("MCP tool list refreshed");
    } catch (err) {
      showToast(err.message, 3000);
    } finally {
      reloadMcpServersBtn.textContent = "Reload MCP";
    }
  });

  reloadChromeExtBtn.addEventListener("click", async () => {
    await invokeRemoteControl("reload-ext", { action: "reload_extension" }, "Reloading home Chrome extension...");
  });

  saveTokenBtn.addEventListener("click", () => {
    bridgeToken = tokenField.value.trim();
    localStorage.setItem("bridge_token", bridgeToken);
    location.reload();
  });

  // --- Real-Time WebSocket Client + Mobile Background/Foreground Reconciliation ---
  let wsEverOpened = false;
  let reconcileInFlight = null;
  let lastWsActivityAt = Date.now();
  let lastReconcileAt = 0;

  async function reconcileActiveConversationMessages() {
    if (reconcileInFlight) return reconcileInFlight;
    lastReconcileAt = Date.now();
    reconcileInFlight = (async () => {
      try {
        const wasStuckToBottom = stickToBottom;
        const beforeMetrics = getDocScrollMetrics();
        const prevOffsetFromBottom = Math.max(0, (beforeMetrics.scrollHeight || 0) - (beforeMetrics.scrollTop || 0));
        const [freshState, convData] = await Promise.all([
          api("/api/state").catch(() => null),
          currentConvId
            ? api(`/api/conversations/${encodeURIComponent(currentConvId)}?limit=${currentFetchLimit}`).catch(() => null)
            : Promise.resolve(null),
        ]);
        const hadRunBefore = Boolean(activeRun);
        if (freshState) {
          applyIncomingExtensionState(freshState.extension);
          mcpSummaries = freshState.mcp || mcpSummaries;
          if (Array.isArray(freshState.mcpServers)) mcpServers = freshState.mcpServers;
          if (Array.isArray(freshState.mentions)) mentionCatalog = freshState.mentions;
          hubSettings = freshState.hubSettings || hubSettings;
          setActiveRunsFromPayload(freshState);
          if (freshState.queue) pendingQueueState = freshState.queue;
          let runningToolsChanged = false;
          if (!activeRun) {
            if (runningTools.length > 0 || streamPreview) runningToolsChanged = true;
            streamPreview = null;
            runningTools = [];
          } else if (Array.isArray(activeRun.activeTools)) {
            const prevIds = runningTools.map((t) => t?.id || "").join(",");
            const nextTools = activeRun.activeTools.map((t) => ({ ...t }));
            const nextIds = nextTools.map((t) => t?.id || "").join(",");
            if (prevIds !== nextIds) {
              runningTools = nextTools;
              runningToolsChanged = true;
            }
          }
          if (Array.isArray(freshState.conversations)) conversations = freshState.conversations;
          var _rtChanged = runningToolsChanged;
        }
        let messagesChanged = hadRunBefore !== Boolean(activeRun) || Boolean(typeof _rtChanged !== "undefined" && _rtChanged);
        if (convData?.messages && convData.conversation?.id === currentConvId) {
          const nextMsgs = convData.messages;
          const prevLastId = currentMessages[currentMessages.length - 1]?.id || "";
          const nextLastId = nextMsgs[nextMsgs.length - 1]?.id || "";
          if (nextMsgs.length !== currentMessages.length || prevLastId !== nextLastId) {
            currentMessages = nextMsgs;
            currentConvTotalMessages = Number(convData.totalMessageCount) || nextMsgs.length;
            currentConvHasOlder = Boolean(convData.hasOlderMessages);
            messagesChanged = true;
          }
          if (runningTools.length > 0) {
            const doneIds = new Set(
              currentMessages.filter((m) => m && m.role === "tool" && m.meta?.id).map((m) => String(m.meta.id))
            );
            const pruned = runningTools.filter((rt) => rt && (!rt.id || !doneIds.has(String(rt.id))));
            if (pruned.length !== runningTools.length) {
              runningTools = pruned;
              messagesChanged = true;
            }
          }
        }
        renderHistoryList();
        renderStudioChromeAndSettings();
        if (messagesChanged) {
          renderMessages();
          if (wasStuckToBottom) {
            scrollToChatBottom(false);
          } else {
            const afterEl = getDocScrollMetrics().el;
            window.scrollTo({
              top: Math.max(0, (afterEl.scrollHeight || 0) - prevOffsetFromBottom),
              behavior: "instant",
            });
          }
        }
      } finally {
        reconcileInFlight = null;
      }
    })();
    return reconcileInFlight;
  }

  function triggerForegroundSync() {
    if (!ws || (ws.readyState !== WebSocket.OPEN && ws.readyState !== WebSocket.CONNECTING)) {
      connectWs();
    }
    reconcileActiveConversationMessages();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncThemeMetaAndControls(true);
      triggerForegroundSync();
    }
  });
  window.addEventListener("focus", () => {
    syncThemeMetaAndControls(false);
    if (activeRuns.length > 0 || Date.now() - lastWsActivityAt > 10000) {
      triggerForegroundSync();
    }
  });
  window.addEventListener("online", () => {
    triggerForegroundSync();
  });

  // Watchdog: only reconcile over HTTP when WebSocket frames have genuinely stalled (>8s quiet during active run)
  setInterval(() => {
    const now = Date.now();
    if (activeRuns.length > 0) {
      const wsQuietMs = now - lastWsActivityAt;
      const sinceLastHttpMs = now - lastReconcileAt;
      if (wsQuietMs > 8000 && sinceLastHttpMs > 8000) {
        reconcileActiveConversationMessages();
      }
    }
  }, 4000);

  function connectWs() {
    if (ws) {
      try {
        ws.close();
      } catch (_) {}
    }
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const qs = bridgeToken ? `?token=${encodeURIComponent(bridgeToken)}` : "";
    const sock = new WebSocket(`${proto}//${location.host}/ws/client${qs}`);
    ws = sock;

    let pingTimer = null;
    sock.onopen = () => {
      lastWsActivityAt = Date.now();
      const isReconnect = wsEverOpened;
      wsEverOpened = true;
      if (isReconnect) {
        reconcileActiveConversationMessages();
      }
      pingTimer = setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) {
          if (Date.now() - lastWsActivityAt > 34000) {
            try {
              sock.close();
            } catch (_) {}
            return;
          }
          sock.send(JSON.stringify({ type: "ping", ts: Date.now() }));
        }
      }, 15000);
    };

    sock.onmessage = (ev) => {
      lastWsActivityAt = Date.now();
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "pong") return;

        if (msg.type === "bridge_state") {
          const hadActiveRun = Boolean(getRunForConv(currentConvId));
          applyIncomingExtensionState(msg.extension);
          mcpSummaries = msg.mcp || mcpSummaries;
          if (Array.isArray(msg.mcpServers)) {
            mcpServers = msg.mcpServers;
          }
          if (Array.isArray(msg.mentions)) {
            mentionCatalog = msg.mentions;
          }
          if (msg.hubSettings) hubSettings = msg.hubSettings;
          setActiveRunsFromPayload(msg);
          const nowActiveRun = Boolean(getRunForConv(currentConvId));
          if (msg.queue) pendingQueueState = msg.queue;
          if (hadActiveRun && !nowActiveRun) {
            reconcileActiveConversationMessages();
          }
          renderStudioChromeAndSettings();
          if (hadActiveRun !== nowActiveRun) {
            renderMessages();
          }
          return;
        }

        if (msg.type === "queue_updated") {
          pendingQueueState = {
            steers: Array.isArray(msg.steers) ? msg.steers : [],
            queued: Array.isArray(msg.queued) ? msg.queued : [],
          };
          renderStudioChromeAndSettings();
          return;
        }

        if (msg.type === "hub_settings_updated" && msg.hubSettings) {
          hubSettings = msg.hubSettings;
          if (hubSettings.uiStyle && hubSettings.uiStyle !== currentUiStyle) {
            applyUiStyle(hubSettings.uiStyle, false);
          }
          renderStudioChromeAndSettings();
          renderMessages();
          return;
        }

        if (msg.type === "bridge_reconnecting") {
          for (const r of activeRuns) r.reconnecting = true;
          syncActiveRunAlias();
          extensionState.reconnecting = true;
          renderStudioChromeAndSettings();
          renderMessages();
          return;
        }

        if (msg.type === "bridge_reconnected") {
          for (const r of activeRuns) r.reconnecting = false;
          syncActiveRunAlias();
          extensionState.reconnecting = false;
          renderStudioChromeAndSettings();
          renderMessages();
          return;
        }

        if (msg.type === "conversation_updated" && msg.conversation) {
          const idx = conversations.findIndex((c) => c.id === msg.conversation.id);
          if (idx >= 0) conversations[idx] = msg.conversation;
          else conversations.unshift(msg.conversation);
          conversations.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
          if (!currentConvId) {
            selectConversation(msg.conversation.id).catch(() => {});
          }
          renderHistoryList();
          renderStudioChromeAndSettings();
          return;
        }

        if (msg.type === "quota_reset_updated") {
          quotaResetState = msg.quotaReset || null;
          renderQuotaCountdown();
          return;
        }

        if (msg.type === "conversation_deleted" && msg.conversationId) {
          handleConversationDeleted(msg.conversationId);
          return;
        }

        if (msg.type === "run_started") {
          const initPhase = msg.phase || "thinking";
          const newRunObj = {
            conversationId: msg.conversationId,
            provider: msg.provider || getActiveProvider(),
            round: 1,
            maxToolRounds: msg.maxToolRounds || hubSettings.maxToolRounds || 50,
            phase: initPhase,
            startedAt: msg.startedAt || Date.now(),
            reconnecting: false,
          };
          activeRuns = activeRuns.filter((r) => r && r.conversationId !== msg.conversationId);
          activeRuns.push(newRunObj);
          if (!currentConvId) currentConvId = msg.conversationId;
          syncActiveRunAlias();
          if (msg.conversationId === currentConvId) {
            streamPreview = { round: 1, phase: initPhase, text: "", thought: "" };
            runningTools = [];
            lockScrollToBottom(2200);
          }
          renderStudioChromeAndSettings();
          renderMessages();
          return;
        }

        if (msg.type === "compaction_started") {
          const targetRun = getRunForConv(msg.conversationId) || activeRun;
          if (targetRun) {
            targetRun.phase = "compacting";
          }
          syncActiveRunAlias();
          if (!msg.conversationId || msg.conversationId === currentConvId) {
            runningTools = [];
            streamPreview = { round: 1, phase: "compacting", text: "", thought: "" };
          }
          renderStudioChromeAndSettings();
          renderMessages();
          return;
        }

        if (msg.type === "synthesis_started") {
          const targetRun = getRunForConv(msg.conversationId) || activeRun;
          if (targetRun) {
            targetRun.round = msg.round;
            targetRun.phase = "synthesizing";
          }
          syncActiveRunAlias();
          if (!msg.conversationId || msg.conversationId === currentConvId) {
            runningTools = [];
            streamPreview = { round: msg.round, phase: "synthesizing", text: "", thought: "" };
            patchLiveTurnDom();
          }
          return;
        }

        if (msg.type === "stream_chunk") {
          const targetRun = getRunForConv(msg.conversationId);
          if (targetRun) {
            targetRun.phase = msg.phase || "streaming";
            targetRun.round = msg.round || targetRun.round || 1;
            targetRun.reconnecting = false;
            if (msg.nativeStep !== undefined) targetRun.nativeStep = msg.nativeStep || "";
            if (typeof msg.nativeStepCount === "number") targetRun.nativeStepCount = msg.nativeStepCount;
            if (typeof msg.lastActivityAt === "number" && msg.lastActivityAt > 0) {
              targetRun.lastActivityAt = msg.lastActivityAt;
            } else {
              const prevLen = Number(targetRun._lastTextLen || 0);
              const prevThLen = Number(targetRun._lastThoughtLen || 0);
              const curLen = String(msg.text || "").length;
              const curThLen = String(msg.thought || "").length;
              if (curLen !== prevLen || curThLen !== prevThLen) {
                targetRun._lastTextLen = curLen;
                targetRun._lastThoughtLen = curThLen;
                targetRun.lastActivityAt = Date.now();
              }
            }
          }
          syncActiveRunAlias();
          if (typeof msg.tokenCount === "number" && msg.tokenCount > 0) {
            extensionState.tokenCount = msg.tokenCount;
            if (msg.tokenText) extensionState.tokenText = msg.tokenText;
          }
          if (msg.conversationId === currentConvId) {
            runningTools = runningTools.filter((rt) => rt.outOfBandSandbox);
            streamPreview = {
              round: msg.round || 1,
              phase: msg.phase || "streaming",
              text: msg.text || "",
              thought: msg.thought || "",
              nativeStep: msg.nativeStep || targetRun?.nativeStep || "",
              nativeStepCount:
                typeof msg.nativeStepCount === "number" ? msg.nativeStepCount : targetRun?.nativeStepCount || 0,
            };
            if (statusAlertBanner.classList.contains("is-stalled")) renderAlertBanner();
            scheduleLiveStreamPatch();
          }
          return;
        }

        if (msg.type === "tool_running") {
          const targetRun = getRunForConv(msg.conversationId);
          if (targetRun) {
            targetRun.phase = "tool";
            targetRun.round = msg.round || targetRun.round;
            targetRun.lastActivityAt = Date.now();
          }
          syncActiveRunAlias();
          if (msg.conversationId === currentConvId) {
            const incomingCalls = Array.isArray(msg.calls) ? msg.calls : [];
            if (msg.outOfBandSandbox) {
              // Out-of-band Build wsync calls run MID-TURN while streamPreview holds live Tasks & Thinking — NEVER wipe streamPreview!
              const incomingIds = new Set(incomingCalls.map((c) => c.id));
              runningTools = [
                ...runningTools.filter((rt) => rt.outOfBandSandbox && !incomingIds.has(rt.id)),
                ...incomingCalls.map((c) => ({ ...c, outOfBandSandbox: true })),
              ];
            } else {
              streamPreview = null;
              runningTools = incomingCalls;
            }
            if (statusAlertBanner.classList.contains("is-stalled")) renderAlertBanner();
            patchLiveTurnDom();
          }
          return;
        }

        if (msg.type === "message_added" && msg.message) {
          if (msg.message.meta?.isCompaction && msg.conversationId) {
            officialTokensByConv.delete(msg.conversationId);
            if (msg.conversationId === currentConvId) {
              extensionState.tokenCount = Number(msg.message.meta?.afterTokens) || 0;
              extensionState.tokenText = extensionState.tokenCount ? `~${extensionState.tokenCount}` : "";
            }
          }
          if (msg.conversationId === currentConvId) {
            if (msg.message.role === "assistant" && !msg.message.meta?.isProgressUpdate) {
              streamPreview = null;
            } else if (msg.message.role === "tool") {
              const doneToolId = msg.message.meta?.id;
              if (doneToolId) {
                runningTools = runningTools.filter((rt) => rt.id !== doneToolId);
              } else {
                runningTools = [];
              }
            }
            if (!currentMessages.some((x) => x.id === msg.message.id)) {
              const optIdx =
                msg.message.role === "user"
                  ? currentMessages.findIndex(
                      (x) => x.meta?.optimistic && x.role === "user" && String(x.content || "") === String(msg.message.content || "")
                    )
                  : -1;
              if (optIdx >= 0) {
                currentMessages[optIdx] = msg.message;
              } else {
                currentMessages.push(msg.message);
              }
              currentConvTotalMessages += 1;
            }
            if (msg.message.role === "user") {
              lockScrollToBottom(2200);
            } else if (msg.message.role === "assistant") {
              hydrateQuotaFromMessagesIfEmpty([msg.message]);
            }
            if (msg.message.meta?.isCompaction) {
              renderStudioChromeAndSettings();
              renderMessages();
            } else if (activeRun && activeRun.conversationId === currentConvId && msg.message.role !== "user") {
              patchLiveTurnDom();
            } else {
              renderMessages();
              if (msg.message.role === "user") lockScrollToBottom(2200);
            }
          }
          return;
        }

        if (msg.type === "run_finished") {
          if (msg.conversationId) {
            activeRuns = activeRuns.filter((r) => r && r.conversationId !== msg.conversationId);
          } else {
            activeRuns = [];
          }
          syncActiveRunAlias();
          if (!msg.conversationId || msg.conversationId === currentConvId) {
            streamPreview = null;
            runningTools = [];
          }
          if (typeof msg.tokenCount === "number" && msg.tokenCount > 0) {
            extensionState.tokenCount = msg.tokenCount;
            if (msg.tokenText) extensionState.tokenText = msg.tokenText;
          }
          if (document.visibilityState === "visible") {
            haptic(msg.error ? "warn" : "success");
          }
          renderStudioChromeAndSettings();
          if (msg.compacted && !msg.error) {
            showToast(
              `⚡ Context compacted (${compactCount(msg.beforeTokens)} → ${compactCount(msg.afterTokens)} tok)`,
              2800
            );
          }
          if (msg.error && msg.conversationId === currentConvId) {
            currentMessages.push({
              id: "err-" + Date.now(),
              role: "tool",
              content: msg.error,
              meta: { server: "bridge", tool: "error", ok: false },
            });
            showToast(msg.error, 3400);
          } else if (msg.conversationId === currentConvId) {
            const lastMsg = currentMessages[currentMessages.length - 1];
            if (!lastMsg || lastMsg.role !== "assistant" || (lastMsg.meta?.toolCallCount || 0) > 0) {
              reconcileActiveConversationMessages();
            }
          }
          renderMessages();
        }
      } catch (_) {}
    };

    sock.onclose = () => {
      if (pingTimer) clearInterval(pingTimer);
      if (ws === sock) {
        setTimeout(connectWs, 1800);
      }
    };
  }

  // --- Initial Bootstrap ---
  (async () => {
    tokenField.value = bridgeToken;
    let init;
    try {
      init = await api("/api/state");
    } catch (err) {
      try {
        renderStudioChromeAndSettings();
      } catch (_) {}
      chatColumn.innerHTML = `
        <div class="zero-state">
          <h1 class="zero-heading">Authentication required</h1>
          <p class="zero-desc">${escapeHtml(err.message)}</p>
          <button type="button" class="modal-btn primary" id="inlineOpenTokenBtn">Configure BRIDGE_TOKEN</button>
        </div>
      `;
      document.getElementById("inlineOpenTokenBtn")?.addEventListener("click", () => {
        bridgeConnectionDetails.open = true;
        if (isOverlayRight()) studioShell.classList.add("mobile-right-open");
        else studioShell.classList.remove("right-collapsed");
        syncOverlayScrollLock();
        tokenField.focus();
      });
      return;
    }

    extensionState = init.extension || extensionState;
    mcpSummaries = init.mcp || [];
    mcpServers = init.mcpServers || [];
    if (Array.isArray(init.mentions)) mentionCatalog = init.mentions;
    hubSettings = init.hubSettings || hubSettings;
    if (!localStorage.getItem(UI_STYLE_STORAGE_KEY) && hubSettings.uiStyle) {
      applyUiStyle(hubSettings.uiStyle, false);
    }
    setActiveRunsFromPayload(init);
    if (init.queue) pendingQueueState = init.queue;
    conversations = init.conversations || [];

    renderHistoryList();
    try {
      renderStudioChromeAndSettings();
    } catch (uiErr) {
      console.error("[Gemini Bridge] renderStudioChromeAndSettings failed:", uiErr);
    }
    connectWs();
    initPushNotifications();

    const deepConvId = extractConvIdFromLocation();
    const firstBuildConv = conversations.find((c) => c.provider !== "gemini" && c.mode !== "chat");
    const initialConvId =
      deepConvId && conversations.some((c) => c.id === deepConvId)
        ? deepConvId
        : firstBuildConv?.id || conversations[0]?.id || null;

    if (initialConvId) {
      await selectConversation(initialConvId).catch((selErr) => {
        console.error("[Gemini Bridge] selectConversation failed:", selErr);
        renderMessages();
      });
    } else {
      renderMessages();
    }
    // Build-First: do NOT auto-run syncOfficialSessions on every page load (prevents background Gemini Web scraping)
    // --- Session Goal Bar Controls ---
    const handleToggleGoalBar = () => {
      const goalBar = document.getElementById("sessionGoalBar");
      const goalBody = document.getElementById("sessionGoalBody");
      const goalToggle = document.getElementById("sessionGoalToggleBtn");
      if (!goalBar || !goalBody) return;
      const nextExpanded = !goalBar.classList.contains("is-expanded");
      goalBar.classList.toggle("is-expanded", nextExpanded);
      goalBody.hidden = !nextExpanded;
      if (goalToggle) goalToggle.setAttribute("aria-expanded", nextExpanded ? "true" : "false");
    };
    const handleEditGoal = async () => {
      const conv = conversations.find((c) => c.id === currentConvId);
      if (!conv) return;
      const next = await openStudioModal({ title: "Session Goal", description: "Pinned to every turn and auto-compaction handoff so the model stays on target.", hasInput: true, defaultValue: conv.goal || "", placeholder: "Describe the goal and acceptance criteria...", confirmText: "Save Goal" });
      if (next === null) return;
      const res = await api("/api/conversations/" + encodeURIComponent(conv.id) + "/goal", { method: "PATCH", body: JSON.stringify({ goal: String(next || "").trim() }) }).catch((e) => { showToast(e.message || "Failed to save goal", 2600); return null; });
      if (res?.conversation) { conv.goal = res.conversation.goal || ""; renderStudioChromeAndSettings(); showToast(conv.goal ? "Session goal updated" : "Session goal cleared", 2000); }
    };
    const handleClearGoal = async () => {
      const conv = conversations.find((c) => c.id === currentConvId);
      if (!conv) return;
      const res = await api("/api/conversations/" + encodeURIComponent(conv.id) + "/goal", { method: "PATCH", body: JSON.stringify({ goal: "" }) }).catch(() => null);
      if (res?.conversation) { conv.goal = ""; renderStudioChromeAndSettings(); showToast("Session goal cleared", 1800); }
    };
    document.getElementById("sessionGoalToggleBtn")?.addEventListener("click", handleToggleGoalBar);
    document.getElementById("sessionGoalEditBtn")?.addEventListener("click", handleEditGoal);
    document.getElementById("sessionGoalClearBtn")?.addEventListener("click", handleClearGoal);
    document.getElementById("sessionGoalEditBtnBody")?.addEventListener("click", handleEditGoal);
    document.getElementById("sessionGoalClearBtnBody")?.addEventListener("click", handleClearGoal);

    // --- Hub Installed Skills Manager ---
    let installedSkills = [];
    let editingSkillSlug = null;
    const installedSkillsList = document.getElementById("installedSkillsList");
    const skillModalBackdrop = document.getElementById("skillModalBackdrop");
    const skillModalTitle = document.getElementById("skillModalTitle");
    const skillFormUrl = document.getElementById("skillFormUrl");
    const skillFormName = document.getElementById("skillFormName");
    const skillFormDesc = document.getElementById("skillFormDesc");
    const skillFormContent = document.getElementById("skillFormContent");
    const skillFormFile = document.getElementById("skillFormFile");
    const skillModalDeleteBtn = document.getElementById("skillModalDeleteBtn");
    const skillModalSaveBtn = document.getElementById("skillModalSaveBtn");
    function renderInstalledSkills() {
      if (!installedSkillsList) return;
      if (!installedSkills.length) {
        installedSkillsList.innerHTML = '<div class="skills-empty-hint">No Hub skills installed yet. Click + Install to add from GitHub / SKILL.md URL, then invoke via @skill-name.</div>';
        return;
      }
      installedSkillsList.innerHTML = installedSkills.map((sk) => `<div class="skill-row" data-skill-slug="${escapeHtml(sk.slug)}"><div class="skill-row-main"><div class="skill-row-name">@${escapeHtml(sk.slug)}${sk.name && sk.name !== sk.slug ? ` · ${escapeHtml(sk.name)}` : ""}</div><div class="skill-row-desc">${escapeHtml(sk.description || "Installed skill")}</div></div><div class="skill-row-actions"><button type="button" class="mini-icon-btn" data-edit-skill="${escapeHtml(sk.slug)}" title="Edit">✎</button><label class="m3-switch sm"><input type="checkbox" data-toggle-skill="${escapeHtml(sk.slug)}" ${sk.enabled ? "checked" : ""} /><span class="m3-slider"></span></label></div></div>`).join("");
    }
    async function refreshInstalledSkills() {
      try { const res = await api("/api/skills"); if (Array.isArray(res?.skills)) { installedSkills = res.skills; renderInstalledSkills(); } } catch (_) {}
    }
    function openSkillModal(existing = null) {
      editingSkillSlug = existing ? existing.slug : null;
      if (skillModalTitle) skillModalTitle.textContent = existing ? `Edit Skill · @${existing.slug}` : "Install Skill";
      if (skillFormUrl) { skillFormUrl.value = existing?.sourceUrl || ""; skillFormUrl.disabled = Boolean(existing); }
      if (skillFormName) { skillFormName.value = existing?.name || existing?.slug || ""; skillFormName.disabled = Boolean(existing); }
      if (skillFormDesc) skillFormDesc.value = existing?.description || "";
      if (skillFormContent) skillFormContent.value = existing?.content || "";
      if (skillFormFile) skillFormFile.value = "";
      if (skillModalDeleteBtn) skillModalDeleteBtn.hidden = !existing;
      if (skillModalSaveBtn) skillModalSaveBtn.textContent = existing ? "Save Changes" : "Install Skill";
      if (skillModalBackdrop) { skillModalBackdrop.hidden = false; syncOverlayScrollLock(); }
    }
    function closeSkillModal() { if (skillModalBackdrop) { skillModalBackdrop.hidden = true; syncOverlayScrollLock(); } }
    document.getElementById("installSkillBtn")?.addEventListener("click", () => openSkillModal(null));
    document.getElementById("skillModalCloseBtn")?.addEventListener("click", closeSkillModal);
    document.getElementById("skillModalCancelBtn")?.addEventListener("click", closeSkillModal);
    skillFormFile?.addEventListener("change", async () => {
      const f = skillFormFile.files?.[0]; if (!f) return;
      const txt = await f.text();
      if (skillFormContent) skillFormContent.value = txt;
      if (skillFormName && !skillFormName.value.trim()) skillFormName.value = f.name.replace(/\.(md|txt)$/i, "");
    });
    skillModalSaveBtn?.addEventListener("click", async () => {
      try {
        if (editingSkillSlug) {
          const res = await api(`/api/skills/${encodeURIComponent(editingSkillSlug)}`, { method: "PATCH", body: JSON.stringify({ description: skillFormDesc?.value || "", content: skillFormContent?.value || "" }) });
          if (Array.isArray(res?.skills)) { installedSkills = res.skills; renderInstalledSkills(); }
          if (Array.isArray(res?.mentions)) mentionCatalog = res.mentions;
          showToast("Skill updated", 2000);
        } else {
          const url = String(skillFormUrl?.value || "").trim();
          const payload = url ? { url, slug: String(skillFormName?.value || "").trim() } : { name: String(skillFormName?.value || "").trim(), description: String(skillFormDesc?.value || "").trim(), content: String(skillFormContent?.value || "").trim() };
          const res = await api("/api/skills/install", { method: "POST", body: JSON.stringify(payload) });
          if (Array.isArray(res?.skills)) { installedSkills = res.skills; renderInstalledSkills(); }
          if (Array.isArray(res?.mentions)) mentionCatalog = res.mentions;
          showToast(`Installed @${res?.skill?.slug || "skill"}`, 2200);
        }
        closeSkillModal();
      } catch (err) { showToast(err.message || "Failed to save skill", 3200); }
    });
    skillModalDeleteBtn?.addEventListener("click", async () => {
      if (!editingSkillSlug) return;
      try {
        const res = await api(`/api/skills/${encodeURIComponent(editingSkillSlug)}`, { method: "DELETE" });
        if (Array.isArray(res?.skills)) { installedSkills = res.skills; renderInstalledSkills(); }
        if (Array.isArray(res?.mentions)) mentionCatalog = res.mentions;
        closeSkillModal(); showToast("Skill uninstalled", 2000);
      } catch (err) { showToast(err.message || "Failed to uninstall skill", 2800); }
    });
    installedSkillsList?.addEventListener("click", (ev) => {
      const btn = ev.target instanceof Element ? ev.target.closest("[data-edit-skill]") : null;
      if (!btn) return;
      const sk = installedSkills.find((x) => x.slug === btn.getAttribute("data-edit-skill"));
      if (sk) openSkillModal(sk);
    });
    installedSkillsList?.addEventListener("change", async (ev) => {
      const inp = ev.target instanceof HTMLInputElement ? ev.target.closest("[data-toggle-skill]") : null;
      if (!inp) return;
      const slug = inp.getAttribute("data-toggle-skill");
      try {
        const res = await api(`/api/skills/${encodeURIComponent(slug)}`, { method: "PATCH", body: JSON.stringify({ enabled: inp.checked }) });
        if (Array.isArray(res?.skills)) { installedSkills = res.skills; renderInstalledSkills(); }
        if (Array.isArray(res?.mentions)) mentionCatalog = res.mentions;
      } catch (err) { showToast(err.message || "Toggle failed", 2400); }
    });
    refreshInstalledSkills();
  })();
})();
