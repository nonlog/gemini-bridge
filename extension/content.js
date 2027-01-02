// AI Studio Remote Bridge v1.2.0 - Content Script
// Verified against live Google AI Studio DOM (Chat /prompts & Build /apps):
// - Retains in-flight requestId & recentCompletedTurns across MV3 WS reconnects (reconcile_request)
// - Streams <ms-agent-activity-steps> & <ms-thought-chunk> + clean prose + thoughtDurationMs + <ms-token-count>
// - Switches Models, Thinking Level (Extra High / High / Medium / Low), Build modes (Max / Plan / Default)
// - Bidirectional sync for Grounding with Google Search, URL context, and Code execution
// - Non-destructive MutationObserver DOM Masking for MCP prompts, @@MCP-CALL@@, and @@MCP-RESULT@@
// - Detects #mcp-button-wrapper legacy plugin conflict & Temporary chat (with one-click / auto disable)

(() => {
  const INSTANCE_ID = "ab-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
  try {
    document.documentElement?.setAttribute("data-aistudio-bridge-cs-id", INSTANCE_ID);
    document.dispatchEvent(new CustomEvent("__aistudio_bridge_supersede", { detail: INSTANCE_ID }));
  } catch (_) {}
  if (typeof window.__aistudioRemoteBridgeCleanup === "function") {
    try {
      window.__aistudioRemoteBridgeCleanup();
    } catch (_) {}
  }
  function isInstanceAlive() {
    try {
      return (
        Boolean(chrome?.runtime?.id) &&
        document.documentElement?.getAttribute("data-aistudio-bridge-cs-id") === INSTANCE_ID
      );
    } catch (_) {
      return false;
    }
  }

  function isZhLocale() {
    try {
      const uiLang =
        (typeof chrome !== "undefined" && chrome.i18n && typeof chrome.i18n.getUILanguage === "function"
          ? chrome.i18n.getUILanguage()
          : "") ||
        (typeof navigator !== "undefined"
          ? navigator.language || (Array.isArray(navigator.languages) ? navigator.languages[0] : "")
          : "") ||
        "en";
      return /^zh\b/i.test(String(uiLang));
    } catch (_) {
      return false;
    }
  }
  function gbT(zh, en) {
    return isZhLocale() ? zh : en;
  }

  const STOP_WORD_RE = /(?:^|\s)(stop|cancel|停止|中止)(?=\s|$|ctrl|cmd|⌘|⌃)/i;
  const THOUGHT_HEADER_RE =
    /^(?:[a-z][a-z0-9_]{1,32}\s+)*(?:thought(?:\s+for\s+\d|\s*$|\s+(?:chevron|expand|keyboard_arrow))|thinking(?:\.{0,3}|…)?(?:\s|$)|worked\s+for\s+\d|思考|已思考)/i;
  const APPS_ROUTE_RE = /^\/(?:u\/\d+\/)?(?:app\/)?apps(?:\/|$)/i;
  const APPS_CONCRETE_RE = /^\/(?:u\/\d+\/)?(?:app\/)?apps\/[^/]+/i;
  const BRIDGE_MARKER_RE =
    /\[System Instructions\]|\[MCP Bridge Instructions\]|\[MCP Bridge Toolset Updated\]|\[Context Compaction & Session Handoff\]|\[MCP Bridge Update:|\[MCP Bridge Notice:|@@MCP-CALL@@|@@MCP-RESULT@@/;

  const DEFAULT_APPS_MODELS = [
    "Gemini Neon",
    "Gemini Helium",
    "Gemini Hydrogen",
    "Gemini Carbon",
    "Gemini 3.5 Flash Lite",
    "Gemini Flash Latest",
    "Gemini Flash-Lite Latest",
  ];
  const DEFAULT_CHAT_MODELS = [
    "Gemini Neon",
    "Gemini Helium",
    "Gemini Hydrogen",
    "Gemini Carbon",
    "Gemini 3.5 Flash Lite",
    "Gemini Flash Latest",
    "Gemini Flash-Lite Latest",
  ];
  const CANONICAL_CHAT_SUBMODES = ["Extra High", "High", "Medium", "Low"];

  const NATIVE_TOOL_ARIA = {
    googleSearch: "Grounding with Google Search",
    urlContext: "Browse the url context",
    codeExecution: "Code execution",
  };

  let activeRun = null;
  // Map<requestId, TurnCompleteOrErrorPayload> retained on page so WS reconnects never drop completed turns
  const recentCompletedTurns = new Map();
  const MAX_RECENT_TURNS = 20;

  let isProgrammaticSubmit = false;
  let wsConnected = true;
  let directIntercept = true;
  let wideBuildChat = true;
  let bridgeChatUi = true;
  const turnMetricsMap = new WeakMap();
  const cachedUserTurnMap = new WeakMap();
  const cachedModelTurnMap = new WeakMap();
  const cachedStageAssistantNormMap = new WeakMap();
  const cachedStageUserNormMap = new WeakMap();
  const stageExpandState = new Map();
  let stageDirtyWhileHidden = false;
  let liveTurnStartedAt = 0;
  let liveStageTickTimer = null;
  let cachedAppsModel = "Gemini Neon";
  let explicitAppsModelOverride = "";
  let explicitAppsModelTurnBaseline = -1;
  let cachedAppsModels = [...DEFAULT_APPS_MODELS];
  let cachedChatModels = [...DEFAULT_CHAT_MODELS];
  let cachedChatSubModes = [...CANONICAL_CHAT_SUBMODES];
  let cachedAppsSubModes = null;
  let domMaskTimer = null;
  let foldObserver = null;
  let lastNativeUserDraft = "";
  let nativeDraftSafetyTimer = null;
  let nativeDispatchPending = false;
  function setOptimisticNativeUserDraft(text) {
    if (nativeDraftSafetyTimer) {
      clearTimeout(nativeDraftSafetyTimer);
      nativeDraftSafetyTimer = null;
    }
    lastNativeUserDraft = String(text || "");
    if (lastNativeUserDraft) {
      nativeDraftSafetyTimer = setTimeout(() => {
        nativeDraftSafetyTimer = null;
        if (lastNativeUserDraft) {
          lastNativeUserDraft = "";
          if (bridgeChatUi) scheduleDomMasking();
        }
      }, 12000);
    }
  }
  let hubActiveRun = null;
  let hubPendingItems = [];
  let hubStatusSynced = false;
  const contentBootedAt = Date.now();
  let lastKnownHref = location.href;
  let lastRouteChangedAt = contentBootedAt;
  function refreshRouteChangeClock() {
    if (location.href !== lastKnownHref) {
      lastKnownHref = location.href;
      lastRouteChangedAt = Date.now();
    }
    return lastRouteChangedAt;
  }

  function isConcreteExistingStudioUrl(mode = detectMode()) {
    const cleanPath = String(location.pathname || "")
      .replace(/^\/u\/\d+(?=\/)/, "")
      .replace(/^\/app(?=\/(?:apps|prompts)\/)/i, "")
      .replace(/\/+$/, "");
    if (mode === "apps" || /^\/apps\//i.test(cleanPath)) {
      const m = cleanPath.match(/^\/apps\/((?:drive\/)?[A-Za-z0-9_.-]+)$/i);
      if (!m) return false;
      const sub = m[1].toLowerCase();
      return (
        sub !== "gallery" &&
        sub !== "showcase" &&
        sub !== "wrapped" &&
        sub !== "bundled" &&
        !sub.startsWith("bundled/")
      );
    }
    const pm = cleanPath.match(/^\/prompts\/([A-Za-z0-9_.-]+)$/i);
    return Boolean(pm && !/^(?:new|new_chat|new-chat)$/i.test(pm[1]));
  }

  function isConcreteSessionHydrating(mode, modelTurnCount, userTurnCount) {
    if (activeRun) return false;
    if (!isConcreteExistingStudioUrl(mode)) return false;
    if (modelTurnCount > 0 || userTurnCount > 0) return false;
    const sinceNavMs = Date.now() - Math.max(contentBootedAt, refreshRouteChangeClock());
    if (mode === "apps") {
      const chat = document.querySelector("ms-code-assistant-chat");
      if (!chat) return sinceNavMs < 12000;
      const loadingIndicator = chat.querySelector(
        "mat-spinner, mat-progress-spinner, mat-progress-bar, [role='progressbar'], .loading-spinner, .chat-loading"
      );
      if (loadingIndicator && isVisible(loadingIndicator)) return sinceNavMs < 15000;
      return sinceNavMs < 3200;
    }
    const chatSpinner = document.querySelector(
      "ms-playground mat-spinner, ms-playground mat-progress-spinner, ms-playground mat-progress-bar, main mat-spinner, main mat-progress-spinner"
    );
    if (chatSpinner && isVisible(chatSpinner)) return sinceNavMs < 12000;
    return sinceNavMs < 2200;
  }
  let mcpHandoffGraceUntil = 0;
  let mcpHandoffGraceTimer = null;
  let chatTurnsMutationSeq = 0;
  let cachedAppsTurnNodes = null;
  let cachedAppsTurnNodesChat = null;
  let cachedAppsTurnNodesSeq = -1;
  let cachedAppsTurnNodesAt = 0;
  let lastUserTypingAt = 0;

  function serializeHubRunKey(run) {
    if (!run || typeof run !== "object") return "";
    const tools = Array.isArray(run.activeTools)
      ? run.activeTools.map((t) => `${t?.server || ""}.${t?.tool || ""}`).join(",")
      : "";
    return `${run.conversationId || ""}|${run.requestId || ""}|${run.round || 0}|${run.phase || ""}|${tools}`;
  }

  function serializePendingItemsKey(items) {
    if (!Array.isArray(items) || items.length === 0) return "";
    return items.map((it) => `${it?.id || ""}:${it?.mode || ""}:${String(it?.text || "").slice(0, 32)}`).join("|");
  }

  function applyHubActiveRunUpdate(nextRun, nextPendingItems = undefined) {
    hubStatusSynced = true;
    const normalized = nextRun && typeof nextRun === "object" ? nextRun : null;
    if (normalized) {
      mcpHandoffGraceUntil = 0;
      if (mcpHandoffGraceTimer) {
        clearTimeout(mcpHandoffGraceTimer);
        mcpHandoffGraceTimer = null;
      }
    }
    const prevKey = serializeHubRunKey(hubActiveRun);
    const nextKey = serializeHubRunKey(normalized);
    hubActiveRun = normalized;

    let queueChanged = false;
    if (nextPendingItems !== undefined) {
      const normList = Array.isArray(nextPendingItems) ? nextPendingItems : [];
      const prevQKey = serializePendingItemsKey(hubPendingItems);
      const nextQKey = serializePendingItemsKey(normList);
      hubPendingItems = normList;
      queueChanged = prevQKey !== nextQKey;
    }

    if (prevKey !== nextKey || queueChanged) {
      updateFloatingBar();
      syncPendingQueueBar();
      syncBridgeIsolatedComposer();
      scheduleDomMasking();
    }
  }

  chrome.storage?.local?.get(["cachedAppsModel", "wideBuildChat", "bridgeChatUi"], (res) => {
    if (res?.cachedAppsModel) {
      const sanitized = cleanModelLabel(res.cachedAppsModel);
      if (sanitized) {
        cachedAppsModel = sanitized;
        if (sanitized !== res.cachedAppsModel) {
          chrome.storage?.local?.set({ cachedAppsModel: sanitized });
        }
      }
    }
    if (typeof res?.wideBuildChat === "boolean") {
      wideBuildChat = res.wideBuildChat;
    }
    if (typeof res?.bridgeChatUi === "boolean") {
      bridgeChatUi = res.bridgeChatUi;
    }
    applyWideBuildModeDom();
    applyBridgeUiModeDom();
    scheduleDomMasking();
  });

  function makeHeaderSvgIcon(kind) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("gb-hdr-btn-svg");
    const path = document.createElementNS(NS, "path");
    if (kind === "sparkle") {
      path.setAttribute(
        "d",
        "M12 2.5c.42 5.1 4.4 9.08 9.5 9.5-5.1.42-9.08 4.4-9.5 9.5-.42-5.1-4.4-9.08-9.5-9.5 5.1-.42 9.08-4.4 9.5-9.5z"
      );
    } else if (kind === "compact") {
      path.setAttribute(
        "d",
        "M4 7h16v2H4V7zm3 4h10v2H7v-2zm3 4h4v2h-4v-2z"
      );
    } else if (kind === "mcp") {
      path.setAttribute(
        "d",
        "M16 7V3h-2v4h-4V3H8v4H6v4.5C6 14.19 7.79 16.43 10.25 16.9V21h3.5v-4.1C16.21 16.43 18 14.19 18 11.5V7h-2zm0 4.5c0 1.93-1.57 3.5-3.5 3.5h-1C9.57 15 8 13.43 8 11.5V9h8v2.5z"
      );
    } else {
      path.setAttribute(
        "d",
        "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm0 2v10h9V7H4zm11 0v10h5V7h-5z"
      );
    }
    svg.appendChild(path);
    return svg;
  }

  function setHeaderBtnLabel(btn, iconKind, text) {
    if (!btn) return;
    let labelSpan = btn.querySelector(".gb-hdr-btn-label");
    if (!labelSpan) {
      while (btn.firstChild) btn.removeChild(btn.firstChild);
      btn.appendChild(makeHeaderSvgIcon(iconKind));
      labelSpan = document.createElement("span");
      labelSpan.className = "gb-hdr-btn-label";
      btn.appendChild(labelSpan);
    }
    if (labelSpan.textContent !== text) {
      labelSpan.textContent = text;
    }
  }

  function applyWideBuildModeDom() {
    try {
      const root = document.documentElement;
      if (root) {
        const cur = root.getAttribute("data-gb-wide-build");
        if (wideBuildChat && cur !== "1") {
          root.setAttribute("data-gb-wide-build", "1");
        } else if (!wideBuildChat && cur !== null) {
          root.removeAttribute("data-gb-wide-build");
        }
      }
      if (wideBuildChat && detectMode() === "apps" && document.querySelector("ms-code-assistant-chat")) {
        ensureComposerDockTag("apps");
      } else if (!bridgeChatUi || !document.querySelector("ms-code-assistant-chat, ms-playground")) {
        document.querySelectorAll("[data-gb-composer-dock]").forEach((el) => {
          el.removeAttribute("data-gb-composer-dock");
        });
      }
      const btn = document.getElementById("gb-toggle-build-preview-btn");
      if (btn) {
        const nextLabel = wideBuildChat ? gbT("预览", "Preview") : gbT("宽屏对话", "Wide Chat");
        setHeaderBtnLabel(btn, "pane", nextLabel);
        btn.classList.toggle("active", !wideBuildChat);
        const nextTitle = wideBuildChat
          ? gbT("当前为宽屏对话模式（右侧预览已隐藏），点击展开预览与代码面板。", "Currently in Wide Chat mode (right Preview hidden). Click to show Preview & Code.")
          : gbT("点击隐藏右侧预览面板，以宽屏模式展开 Build 对话。", "Click to hide right Preview pane and expand Build chat like Playground.");
        if (btn.title !== nextTitle) btn.title = nextTitle;
      }
    } catch (_) {}
  }

  function applyBridgeUiModeDom() {
    try {
      const root = document.documentElement;
      if (root) {
        const cur = root.getAttribute("data-gb-bridge-ui");
        if (bridgeChatUi && cur !== "1") {
          root.setAttribute("data-gb-bridge-ui", "1");
        } else if (!bridgeChatUi && cur !== null) {
          root.removeAttribute("data-gb-bridge-ui");
        }
      }
      const btn = document.getElementById("gb-toggle-bridge-ui-btn");
      if (btn) {
        const nextLabel = bridgeChatUi ? "Bridge UI" : gbT("原生视图", "Raw UI");
        setHeaderBtnLabel(btn, "sparkle", nextLabel);
        btn.classList.toggle("active", bridgeChatUi);
        const nextTitle = bridgeChatUi
          ? gbT("正在使用 Bridge UI 三层工作流与折叠视图，点击切换回原生 AI Studio 界面。", "Rendering chat in Bridge UI 3-layer worklog & prose format. Click to view raw AI Studio DOM.")
          : gbT("正在查看原生 AI Studio 界面，点击切换回 Bridge UI 视图。", "Viewing raw AI Studio DOM. Click to switch to Bridge UI format.");
        if (btn.title !== nextTitle) btn.title = nextTitle;
      }
      if (!bridgeChatUi) {
        const stage = document.getElementById("gb-bridge-chat-stage");
        if (stage) stage.hidden = true;
        document
          .querySelectorAll("[data-gb-stage-mounted]")
          .forEach((el) => el.removeAttribute("data-gb-stage-mounted"));
        if (!wideBuildChat) {
          clearBridgeComposerAttrs();
        }
        if (liveStageTickTimer) {
          clearInterval(liveStageTickTimer);
          liveStageTickTimer = null;
        }
      }
    } catch (_) {}
  }

  function createBridgeUiToggleBtn() {
    const btn = document.createElement("button");
    btn.id = "gb-toggle-bridge-ui-btn";
    btn.type = "button";
    btn.className = "gb-header-preview-toggle" + (bridgeChatUi ? " active" : "");
    setHeaderBtnLabel(btn, "sparkle", bridgeChatUi ? "Bridge UI" : gbT("原生视图", "Raw UI"));
    btn.title = bridgeChatUi
      ? gbT("正在使用 Bridge UI 三层工作流与折叠视图，点击切换回原生 AI Studio 界面。", "Rendering chat in Bridge UI 3-layer worklog & prose format. Click to view raw AI Studio DOM.")
      : gbT("正在查看原生 AI Studio 界面，点击切换回 Bridge UI 视图。", "Viewing raw AI Studio DOM. Click to switch to Bridge UI format.");
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      bridgeChatUi = !bridgeChatUi;
      applyBridgeUiModeDom();
      scheduleDomMasking();
      try {
        chrome.storage?.local?.set({ bridgeChatUi });
        chrome.runtime?.sendMessage({ type: "content_toggle_bridge_ui", enabled: bridgeChatUi });
      } catch (_) {}
    });
    return btn;
  }

  const MCP_UI_SVG_PATHS = {
    refresh:
      "M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
    plus: "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z",
    search:
      "M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z",
    chevron: "M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z",
    edit:
      "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z",
    trash:
      "M16 9v10H8V9h8m-1.5-6h-5l-1 1H5v2h14V4h-3.5l-1-1zM18 7H6v12c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7z",
    key:
      "M21 10h-8.35C11.83 7.67 9.61 6 7 6c-3.31 0-6 2.69-6 6s2.69 6 6 6c2.61 0 4.83-1.67 5.65-4H13l2 2 2-2 2 2 4-4.04L21 10zM7 15c-1.65 0-3-1.35-3-3s1.35-3 3-3 3 1.35 3 3-1.35 3-3 3z",
    check: "M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
    warn:
      "M11 15h2v2h-2zm0-8h2v6h-2zm.99-5C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z",
  };

  function makeUiSvgIcon(name, cls = "gb-mp-svg") {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    if (cls) svg.setAttribute("class", cls);
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", MCP_UI_SVG_PATHS[name] || MCP_UI_SVG_PATHS.check);
    svg.appendChild(path);
    return svg;
  }

  function makeM3SwitchBtn(checked, small = false, title = "") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "gb-m3-switch" + (small ? " sm" : "");
    btn.setAttribute("role", "switch");
    btn.setAttribute("aria-checked", checked ? "true" : "false");
    if (title) btn.title = title;
    return btn;
  }

  function formatShortMcpUrl(rawUrl) {
    const s = String(rawUrl || "").trim();
    if (!s) return "";
    try {
      const u = new URL(s);
      const p = u.pathname === "/" ? "" : u.pathname;
      return `${u.host}${p}`;
    } catch (_) {
      return s;
    }
  }

  function closeCompactPopover() {
    document.getElementById("gb-compact-popover")?.remove();
    document.getElementById("gb-header-compact-btn")?.classList.remove("active");
  }

  function closeMcpPopover() {
    document.getElementById("gb-mcp-popover")?.remove();
    document.getElementById("gb-header-mcp-btn")?.classList.remove("active");
  }

  function openCompactPopover(anchorBtn) {
    closeMcpPopover();
    const existing = document.getElementById("gb-compact-popover");
    if (existing) {
      closeCompactPopover();
      return;
    }
    const mode = detectMode();
    const activeHubPageUrl = String(hubActiveRun?.pageUrl || "").split("#")[0].split("?")[0];
    const currentPageUrl = String(location.href || "").split("#")[0].split("?")[0];
    const isThisTabHubRun = Boolean(wsConnected && hubActiveRun && (!activeHubPageUrl || activeHubPageUrl === currentPageUrl));
    const isBusy = Boolean(activeRun || isThisTabHubRun || isNativePageGenerating(mode));
    if (isBusy) {
      showBridgeToast(
        gbT(
          "当前有任务正在执行，请等本轮结束或点击 Stop 后再执行 Compact。",
          "A run is currently in progress. Wait for it to finish or click Stop before compacting."
        ),
        "warn"
      );
      return;
    }

    const theme = detectStageTheme();
    document.documentElement?.setAttribute("data-gb-theme", theme);
    anchorBtn.classList.add("active");

    const rect = anchorBtn.getBoundingClientRect();
    const pop = document.createElement("div");
    pop.id = "gb-compact-popover";
    pop.className = "gb-compact-popover";
    pop.setAttribute("data-gb-theme", theme);
    pop.style.top = `${Math.round(rect.bottom + 8)}px`;
    pop.style.right = `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`;

    const titleEl = document.createElement("div");
    titleEl.className = "gb-cp-title";
    titleEl.textContent = gbT("压缩上下文 (Compact)", "Compact Context");
    pop.appendChild(titleEl);

    const descEl = document.createElement("div");
    descEl.className = "gb-cp-desc";
    descEl.textContent = gbT(
      "后台静默自动压缩已永久关闭。请选择压缩方式（严格保持当前 Build / Playground 模式与所选模型不变）：",
      "Silent auto-compaction is permanently off. Choose how to compact (strictly preserves your current Build / Playground mode and model):"
    );
    pop.appendChild(descEl);

    const focusInput = document.createElement("input");
    focusInput.type = "text";
    focusInput.className = "gb-cp-input";
    focusInput.placeholder = gbT(
      "可选：重点保留的文件路径、结论或下一步目标",
      "Optional: file paths, findings, or next steps to preserve"
    );
    pop.appendChild(focusInput);

    const actionsRow = document.createElement("div");
    actionsRow.className = "gb-cp-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "gb-cp-btn gb-cp-btn-ghost";
    cancelBtn.textContent = gbT("取消", "Cancel");
    cancelBtn.addEventListener("click", () => closeCompactPopover());

    const inPlaceBtn = document.createElement("button");
    inPlaceBtn.type = "button";
    inPlaceBtn.className = "gb-cp-btn gb-cp-btn-secondary";
    inPlaceBtn.textContent = gbT("仅在当前会话总结", "Summarize Here");
    inPlaceBtn.title = gbT(
      "不开新会话、不跳转页面，直接在当前会话发送结构化阶段总结提示词",
      "Send a structured handoff summary prompt in this conversation without opening a new tab"
    );
    inPlaceBtn.addEventListener("click", () => {
      const hint = focusInput.value.trim();
      closeCompactPopover();
      const promptLines = isZhLocale()
        ? [
            "[Context Compaction — Summary Only, No Tools]",
            "我们正在压缩当前会话，以便后续（或新会话中的代理）在没有完整聊天记录的情况下无缝接续工作。",
            "【严禁执行任何动作】请立刻停止当前任务，本轮仅允许输出一份纯文本结构化交接单：严禁调用任何工具、严禁输出 @@MCP-CALL@@、严禁运行命令或修改文件、严禁顺手执行交接单里的“待办下一步”。",
            "",
            "核心规则：",
            "- 用户消息为最高权威：完整保留原始目标、每一条约束、偏好、中途纠偏与改口（写明旧要求→变更后最终口径），严禁让助手计划覆盖用户原话。",
            "- 区分工具实测与口头计划：明确标注哪些已通过工具修改并验证，哪些只是口头提过或计划中尚未落地。",
            "- 保留因果链与精确标识：完整保留文件路径、函数/符号名、版本号、端口、commit hash、命令与报错原文；保留「报错现象 → 根因 → 已试过但失败的路线 → 最终改动 → 验证结果」链路。",
            "- 关键状态前置、篇幅自适应：常规控制在 2,000–6,000 字（复杂多分支最多 8,000 字），直奔干货、无寒暄套话，不确定的内容直接标注而不编造。",
            "",
            "请按以下结构输出（空段可省略）：",
            "1. TASK — 原始总目标（按用户口径）",
            "2. USER SPECIFICATION — 全部明确需求、约束、偏好与历次改口后的最终口径",
            "3. CURRENT STATE — 当前实时状态（仓库/分支/脏工作区、线上与本机运行进程、最新观察现象）",
            "4. DONE — 已完成并经工具验证的改动（附具体验证证据）",
            "5. IN PROGRESS — 已开始但未收尾的工作及精确停驻点",
            "6. PLANNED / DECIDED — 已拍板但尚未动手执行的任务",
            "7. FAILED / UNRESOLVED — 未解决的报错/缺陷、原文与已排除的死路",
            "8. FILES & CODE — 涉及的关键文件路径、改动摘要、核心符号/行号或关键代码片段",
            "9. VERIFICATION & ENVIRONMENT — 关键命令、测试结果、版本、端口与运行环境",
            "10. PENDING NEXT STEP — 待办下一步（本轮严禁执行，仅记录供下一轮用户发出指令后参考；如适用可原样引用用户最新指示）",
            hint ? `\n本次压缩重点保留：${hint}` : "",
            "",
            "【硬性终止指令】本轮只允许输出上述纯文本交接单。严禁调用任何外部或内置工具、严禁输出 @@MCP-CALL@@、严禁动手执行“待办下一步”中的任何命令或改代码。写完交接单后立刻结束回复，等待用户下一条指令。",
          ]
            .filter((x) => x !== "")
            .join("\n")
        : [
            "[Context Compaction — Summary Only, No Tools]",
            "We are compacting this conversation so a fresh agent with zero prior memory can seamlessly continue the work.",
            "HARD RULE: Stop whatever you were doing and output ONLY a dense, plain-text operational handoff brief. Do NOT call any tools, do NOT emit @@MCP-CALL@@, do NOT run commands or edit files, and do NOT start executing the PENDING NEXT STEP.",
            "",
            "Rules:",
            "- Treat the user's messages as the highest-authority specification. Preserve the original goal, every constraint, preference, and later correction (explicitly state old requirement -> final position). Never let an assistant plan override what the user said.",
            "- Distinguish tool-verified facts from verbal claims: state clearly what tool evidence confirms as done vs. what was only discussed or planned.",
            "- Preserve causal links and exact identifiers verbatim: file paths, symbol/function names, versions, ports, commit hashes, commands, and raw error text. Keep failure -> root cause -> tried-and-failed approaches -> fix -> verification chains intact.",
            "- Put continuation-critical state first with adaptive length (target 2,000-6,000 tokens normally, up to 8,000 for complex multi-branch sessions). Dense bullets, zero preamble or fluff; state uncertainty plainly instead of inventing details.",
            "",
            "Structure (omit empty sections):",
            "1. TASK — original goal in the user's terms",
            "2. USER SPECIFICATION — all explicit requirements, constraints, preferences, and final positions after corrections",
            "3. CURRENT STATE — live repo/dirty-tree state, versions, running processes, and latest observed behavior",
            "4. DONE — completed and verified changes with concrete evidence",
            "5. IN PROGRESS — started work and the exact point where it stopped",
            "6. PLANNED / DECIDED — agreed next work not yet implemented",
            "7. FAILED / UNRESOLVED — open bugs, exact errors, and dead ends already tried",
            "8. FILES & CODE — touched/inspected paths, key symbols/line regions, and critical code snippets",
            "9. VERIFICATION & ENVIRONMENT — exact test/build commands, results, versions, ports, and host setup",
            "10. PENDING NEXT STEP — record only (DO NOT EXECUTE NOW; for the next user turn only; quote the user's latest instruction verbatim if applicable)",
            hint ? `\nCompaction focus (prioritize preserving): ${hint}` : "",
            "",
            "[HARD STOP] Output ONLY the plain-text handoff brief above and stop immediately. Do NOT call any tools, do NOT emit @@MCP-CALL@@, do NOT run commands, do NOT edit files, and do NOT execute anything listed under PENDING NEXT STEP. Wait for the user's next message.",
          ]
            .filter((x) => x !== "")
            .join("\n");
      triggerOnDemandMcpSubmit(promptLines);
    });

    const freshBtn = document.createElement("button");
    freshBtn.type = "button";
    freshBtn.className = "gb-cp-btn gb-cp-btn-primary";
    freshBtn.textContent = gbT("总结并开新会话接续", "Compact to New Chat");
    freshBtn.title = gbT(
      "提取当前历史并在同模式、同模型的新会话首轮生成交接摘要，彻底清零旧上下文 Token",
      "Extract history and start a fresh chat with the same mode and model to reset token usage"
    );
    freshBtn.addEventListener("click", () => {
      const hint = focusInput.value.trim();
      closeCompactPopover();
      triggerOnDemandMcpSubmit(hint ? `/compact ${hint}` : "/compact");
    });

    actionsRow.appendChild(cancelBtn);
    actionsRow.appendChild(inPlaceBtn);
    actionsRow.appendChild(freshBtn);
    pop.appendChild(actionsRow);

    document.body.appendChild(pop);
    setTimeout(() => focusInput.focus(), 20);

    const onOutsideClick = (ev) => {
      if (!document.body.contains(pop)) {
        document.removeEventListener("mousedown", onOutsideClick, true);
        return;
      }
      if (pop.contains(ev.target) || anchorBtn.contains(ev.target)) return;
      closeCompactPopover();
      document.removeEventListener("mousedown", onOutsideClick, true);
    };
    document.addEventListener("mousedown", onOutsideClick, true);
  }

  function createCompactHeaderBtn() {
    const btn = document.createElement("button");
    btn.id = "gb-header-compact-btn";
    btn.type = "button";
    btn.className = "gb-header-preview-toggle";
    setHeaderBtnLabel(btn, "compact", gbT("压缩", "Compact"));
    btn.title = gbT(
      "手动压缩上下文（可选仅在当前会话总结，或开同模型新会话清零旧 Token）",
      "Compact context (summarize in-place or start a fresh chat with the same model)"
    );
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openCompactPopover(btn);
    });
    return btn;
  }

  let mcpPopoverState = {
    servers: [],
    hubSettings: { disabledMcpServers: [], disabledMcpTools: [], maxToolRounds: 30 },
    searchQuery: "",
    expandedServers: new Set(),
    pendingDeleteTimers: new Map(),
    editingServer: null,
    editorOpen: false,
  };
  let refreshOpenMcpPopoverFn = null;

  function sendMcpAdminFromContent(action, payload = {}, openTab = true) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: "mcp_admin_request",
            action,
            payload,
            openTab,
          },
          (res) => {
            if (chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message });
              return;
            }
            resolve(res || { ok: false, error: gbT("未收到扩展后台响应。", "No response from extension background.") });
          }
        );
      } catch (err) {
        resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    });
  }

  function openMcpPopover(anchorBtn) {
    closeCompactPopover();
    const existing = document.getElementById("gb-mcp-popover");
    if (existing) {
      closeMcpPopover();
      refreshOpenMcpPopoverFn = null;
      return;
    }

    const theme = detectStageTheme();
    document.documentElement?.setAttribute("data-gb-theme", theme);
    anchorBtn.classList.add("active");

    const rect = anchorBtn.getBoundingClientRect();
    const pop = document.createElement("div");
    pop.id = "gb-mcp-popover";
    pop.className = "gb-mcp-popover";
    pop.setAttribute("data-gb-theme", theme);
    pop.style.top = `${Math.round(rect.bottom + 8)}px`;
    pop.style.right = `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`;

    // Header row
    const head = document.createElement("div");
    head.className = "gb-mp-head";

    const titleWrap = document.createElement("div");
    titleWrap.className = "gb-mp-title-wrap";
    const titleEl = document.createElement("span");
    titleEl.className = "gb-mp-title";
    titleEl.textContent = gbT("MCP 服务", "MCP Servers");
    const summaryBadge = document.createElement("span");
    summaryBadge.className = "gb-mp-badge";
    summaryBadge.textContent = gbT("同步中…", "Syncing…");
    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(summaryBadge);
    head.appendChild(titleWrap);

    const headBtns = document.createElement("div");
    headBtns.className = "gb-mp-head-btns";

    const reloadAllBtn = document.createElement("button");
    reloadAllBtn.type = "button";
    reloadAllBtn.className = "gb-mp-icon-btn";
    reloadAllBtn.title = gbT("刷新全部 MCP 服务与工具列表", "Refresh all MCP servers & tools");
    reloadAllBtn.setAttribute("aria-label", gbT("刷新全部 MCP 服务", "Refresh all MCP servers"));
    reloadAllBtn.appendChild(makeUiSvgIcon("refresh"));

    const addSrvBtn = document.createElement("button");
    addSrvBtn.type = "button";
    addSrvBtn.className = "gb-mp-btn gb-mp-btn-primary";
    addSrvBtn.appendChild(makeUiSvgIcon("plus"));
    const addSrvLbl = document.createElement("span");
    addSrvLbl.textContent = gbT("新增", "Add");
    addSrvBtn.appendChild(addSrvLbl);

    headBtns.appendChild(reloadAllBtn);
    headBtns.appendChild(addSrvBtn);
    head.appendChild(headBtns);
    pop.appendChild(head);

    // Search row with leading SVG icon
    const searchWrap = document.createElement("div");
    searchWrap.className = "gb-mp-search-wrap";
    searchWrap.appendChild(makeUiSvgIcon("search", "gb-mp-search-icon"));
    const searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "gb-mp-search-input";
    searchInput.placeholder = gbT("搜索服务、工具名或功能描述…", "Search servers, tools, or descriptions…");
    searchInput.value = mcpPopoverState.searchQuery || "";
    searchWrap.appendChild(searchInput);
    pop.appendChild(searchWrap);

    // Feedback bar
    const feedbackEl = document.createElement("div");
    feedbackEl.className = "gb-mp-feedback";
    feedbackEl.hidden = true;
    pop.appendChild(feedbackEl);

    function setFeedback(msg, tone = "info") {
      while (feedbackEl.firstChild) feedbackEl.removeChild(feedbackEl.firstChild);
      if (!msg) {
        feedbackEl.hidden = true;
        return;
      }
      feedbackEl.hidden = false;
      feedbackEl.className = "gb-mp-feedback" + (tone === "err" ? " err" : tone === "ok" ? " ok" : "");
      feedbackEl.appendChild(makeUiSvgIcon(tone === "err" ? "warn" : "check", "gb-mp-svg sm"));
      const span = document.createElement("span");
      span.textContent = String(msg);
      feedbackEl.appendChild(span);
    }

    // Inline Add/Edit drawer
    const editorBox = document.createElement("div");
    editorBox.className = "gb-mp-editor";
    editorBox.hidden = true;

    const edTitle = document.createElement("div");
    edTitle.className = "gb-mp-ed-title";
    edTitle.textContent = gbT("新增远程 MCP 服务", "Add Remote MCP Server");
    editorBox.appendChild(edTitle);

    const edName = document.createElement("input");
    edName.type = "text";
    edName.className = "gb-mp-input";
    edName.placeholder = gbT("服务名称（如 executor、github）", "Server name (e.g. executor, github)");
    editorBox.appendChild(edName);

    const edUrl = document.createElement("input");
    edUrl.type = "url";
    edUrl.className = "gb-mp-input";
    edUrl.placeholder = gbT("远程 MCP URL（https://example.com/mcp）", "Remote MCP URL (https://example.com/mcp)");
    editorBox.appendChild(edUrl);

    const edAuth = document.createElement("select");
    edAuth.className = "gb-mp-input";
    for (const [val, label] of [
      ["auto", gbT("认证：自动探测 (OAuth 2.1 / Bearer)", "Auth: Auto-detect (OAuth 2.1 / Bearer)")],
      ["oauth2", gbT("认证：OAuth 2.1 网页登录 (PKCE)", "Auth: OAuth 2.1 Browser Sign-in (PKCE)")],
      ["bearer", gbT("认证：静态 Bearer Token", "Auth: Static Bearer Token")],
      ["headers", gbT("认证：自定义 HTTP Headers (JSON)", "Auth: Custom HTTP Headers (JSON)")],
      ["none", gbT("认证：公开接口 (无认证)", "Auth: Public Endpoint (No Auth)")],
    ]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      edAuth.appendChild(opt);
    }
    editorBox.appendChild(edAuth);

    const edBearer = document.createElement("input");
    edBearer.type = "password";
    edBearer.className = "gb-mp-input";
    edBearer.placeholder = gbT("可选静态 Bearer Token（留空保持原值）", "Optional static Bearer Token (leave blank to keep)");
    editorBox.appendChild(edBearer);

    const edScopes = document.createElement("input");
    edScopes.type = "text";
    edScopes.className = "gb-mp-input";
    edScopes.placeholder = gbT("可选 OAuth Scopes（留空自动发现）", "Optional OAuth scopes (blank = auto-discover)");
    editorBox.appendChild(edScopes);

    const edHeaders = document.createElement("textarea");
    edHeaders.className = "gb-mp-input gb-mp-textarea";
    edHeaders.placeholder = '{"X-API-Key": "..."}';
    edHeaders.hidden = true;
    editorBox.appendChild(edHeaders);

    const edActions = document.createElement("div");
    edActions.className = "gb-mp-ed-actions";

    const edReauthBtn = document.createElement("button");
    edReauthBtn.type = "button";
    edReauthBtn.className = "gb-mp-btn gb-mp-btn-tonal";
    edReauthBtn.style.marginRight = "auto";
    edReauthBtn.hidden = true;
    edReauthBtn.appendChild(makeUiSvgIcon("key", "gb-mp-svg sm"));
    const edReauthLbl = document.createElement("span");
    edReauthLbl.textContent = gbT("重新 OAuth 授权", "Re-authorize OAuth");
    edReauthBtn.appendChild(edReauthLbl);

    const edCancelBtn = document.createElement("button");
    edCancelBtn.type = "button";
    edCancelBtn.className = "gb-mp-btn";
    edCancelBtn.textContent = gbT("取消", "Cancel");

    const edSaveBtn = document.createElement("button");
    edSaveBtn.type = "button";
    edSaveBtn.className = "gb-mp-btn gb-mp-btn-primary";
    edSaveBtn.textContent = gbT("保存并连接", "Save & Connect");

    edActions.appendChild(edReauthBtn);
    edActions.appendChild(edCancelBtn);
    edActions.appendChild(edSaveBtn);
    editorBox.appendChild(edActions);
    pop.appendChild(editorBox);

    function syncEdAuthVisibility() {
      const m = edAuth.value || "auto";
      edBearer.hidden = !(m === "auto" || m === "bearer");
      edScopes.hidden = !(m === "auto" || m === "oauth2");
      edHeaders.hidden = m !== "headers";
      edReauthBtn.hidden = !(mcpPopoverState.editingServer && (m === "auto" || m === "oauth2"));
    }
    edAuth.addEventListener("change", syncEdAuthVisibility);

    edReauthBtn.addEventListener("click", async () => {
      const targetName = mcpPopoverState.editingServer;
      if (!targetName) return;
      edReauthBtn.disabled = true;
      const ack = await sendMcpAdminFromContent("start_oauth", { name: targetName }, true);
      edReauthBtn.disabled = false;
      if (ack && ack.ok) {
        closeEditor();
        setFeedback(
          gbT(`已打开 "${targetName}" 的 OAuth 2.1 授权页。`, `Opened OAuth 2.1 sign-in page for "${targetName}".`),
          "ok"
        );
      } else {
        setFeedback(ack?.error || gbT("启动 OAuth 授权失败", "Failed to start OAuth sign-in"), "err");
      }
    });

    function openEditor(srv = null) {
      mcpPopoverState.editingServer = srv ? srv.name : "";
      mcpPopoverState.editorOpen = true;
      edTitle.textContent = srv
        ? gbT(`编辑 MCP 服务 · ${srv.name}`, `Edit MCP Server · ${srv.name}`)
        : gbT("新增远程 MCP 服务", "Add Remote MCP Server");
      edName.value = srv ? srv.name : "";
      edUrl.value = srv ? srv.url || "" : "";
      edAuth.value = srv ? srv.authType || "auto" : "auto";
      edBearer.value = "";
      edBearer.placeholder =
        srv && srv.hasBearerToken
          ? gbT("已配置 Token（留空保持不变）", "Token saved (leave blank to keep)")
          : gbT("可选静态 Bearer Token", "Optional static Bearer Token");
      edScopes.value = srv ? srv.oauthScopes || "" : "";
      edHeaders.value =
        srv && srv.headers && Object.keys(srv.headers).length > 0 ? JSON.stringify(srv.headers, null, 2) : "";
      syncEdAuthVisibility();
      editorBox.hidden = false;
      edName.focus();
    }

    function closeEditor() {
      mcpPopoverState.editorOpen = false;
      mcpPopoverState.editingServer = "";
      editorBox.hidden = true;
    }

    addSrvBtn.addEventListener("click", () => {
      if (!editorBox.hidden && !mcpPopoverState.editingServer) closeEditor();
      else openEditor(null);
    });
    edCancelBtn.addEventListener("click", () => closeEditor());

    // List container
    const listBox = document.createElement("div");
    listBox.className = "gb-mp-list";
    pop.appendChild(listBox);

    function applyAckAndRender(ack) {
      if (ack && Array.isArray(ack.mcpServers)) {
        mcpPopoverState.servers = ack.mcpServers;
      }
      if (ack && ack.hubSettings && typeof ack.hubSettings === "object") {
        mcpPopoverState.hubSettings = {
          ...mcpPopoverState.hubSettings,
          ...ack.hubSettings,
          disabledMcpServers: Array.isArray(ack.hubSettings.disabledMcpServers)
            ? ack.hubSettings.disabledMcpServers
            : [],
          disabledMcpTools: Array.isArray(ack.hubSettings.disabledMcpTools)
            ? ack.hubSettings.disabledMcpTools
            : [],
        };
      }
      renderList();
    }

    function renderList() {
      while (listBox.firstChild) listBox.removeChild(listBox.firstChild);
      const disabledServers = new Set(mcpPopoverState.hubSettings.disabledMcpServers || []);
      const disabledTools = new Set(mcpPopoverState.hubSettings.disabledMcpTools || []);
      const q = (mcpPopoverState.searchQuery || "").trim().toLowerCase();

      let enabledSrvCount = 0;
      let enabledToolTotal = 0;
      let allToolTotal = 0;
      let anyErrorOrAuth = false;
      for (const s of mcpPopoverState.servers) {
        const sOn = !disabledServers.has(s.name);
        if (sOn && s.connected && !s.authRequired && !s.error) enabledSrvCount += 1;
        if (sOn && (s.authRequired || s.error)) anyErrorOrAuth = true;
        const ts = Array.isArray(s.tools) ? s.tools : [];
        for (const t of ts) {
          const tn = typeof t === "string" ? t : t?.name || "";
          if (!tn) continue;
          allToolTotal += 1;
          if (sOn && !disabledTools.has(`${s.name}:${tn}`)) enabledToolTotal += 1;
        }
      }
      summaryBadge.textContent = gbT(
        `${enabledSrvCount}/${mcpPopoverState.servers.length} 在线 · ${enabledToolTotal}/${allToolTotal} 工具`,
        `${enabledSrvCount}/${mcpPopoverState.servers.length} online · ${enabledToolTotal}/${allToolTotal} tools`
      );
      summaryBadge.className = "gb-mp-badge" + (anyErrorOrAuth ? " warn" : "");

      if (mcpPopoverState.servers.length === 0) {
        const empty = document.createElement("div");
        empty.className = "gb-mp-empty";
        empty.textContent = gbT(
          "暂无已配置 MCP 服务，点击右上角「新增」即可直接添加。",
          "No MCP servers configured yet. Click \"Add\" above to add one."
        );
        listBox.appendChild(empty);
        return;
      }

      let rendered = 0;
      for (const srv of mcpPopoverState.servers) {
        const normTools = (Array.isArray(srv.tools) ? srv.tools : [])
          .map((t) =>
            typeof t === "string"
              ? { name: t, description: "" }
              : { name: t?.name || "", description: t?.description || "" }
          )
          .filter((t) => t.name);

        const srvMatch = !q || srv.name.toLowerCase().includes(q) || String(srv.url || "").toLowerCase().includes(q);
        const toolMatches = q
          ? normTools.filter((t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q))
          : normTools;

        if (q && !srvMatch && toolMatches.length === 0) continue;
        rendered += 1;

        const srvEnabled = !disabledServers.has(srv.name);
        const enabledToolsHere = srvEnabled
          ? normTools.filter((t) => !disabledTools.has(`${srv.name}:${t.name}`)).length
          : 0;

        const needsAuth = Boolean(srv.authRequired);
        const hasErr = Boolean(srv.error);
        const canOAuth = srv.authType !== "none" && srv.authType !== "headers" && srv.authType !== "bearer";
        const hasSavedAuth = Boolean(srv.hasOAuthToken || srv.hasBearerToken);
        const isConnected = Boolean(srv.connected) && !needsAuth && !hasErr;
        const showSignInBtn = canOAuth && (needsAuth || (!srv.connected && !hasSavedAuth && !hasErr));
        const expanded = mcpPopoverState.expandedServers.has(srv.name) || (Boolean(q) && toolMatches.length > 0);

        const card = document.createElement("div");
        card.className =
          "gb-mp-card" +
          (srvEnabled ? "" : " is-disabled") +
          (expanded ? " is-expanded" : "") +
          (!isConnected && srvEnabled ? " has-issue" : "");

        // Row 1: Expandable Left Title + Right Icon Actions & M3 Switch
        const topRow = document.createElement("div");
        topRow.className = "gb-mp-card-top";

        const titleBtn = document.createElement("button");
        titleBtn.type = "button";
        titleBtn.className = "gb-mp-title-btn";
        titleBtn.title =
          normTools.length > 0 ? gbT("点击展开或收起子工具开关", "Click to expand or collapse tool toggles") : srv.url || srv.name;
        titleBtn.addEventListener("click", () => {
          if (normTools.length === 0) return;
          if (mcpPopoverState.expandedServers.has(srv.name)) mcpPopoverState.expandedServers.delete(srv.name);
          else mcpPopoverState.expandedServers.add(srv.name);
          renderList();
        });

        const chevWrap = document.createElement("span");
        chevWrap.className = "gb-mp-chev" + (normTools.length === 0 ? " hidden-chev" : "");
        chevWrap.appendChild(makeUiSvgIcon("chevron", "gb-mp-svg"));
        titleBtn.appendChild(chevWrap);

        const dot = document.createElement("span");
        dot.className = "gb-mp-dot " + (isConnected ? "ok" : showSignInBtn ? "warn" : "err");
        titleBtn.appendChild(dot);

        const nm = document.createElement("span");
        nm.className = "gb-mp-srv-name";
        nm.textContent = srv.name;
        titleBtn.appendChild(nm);

        const cnt = document.createElement("span");
        cnt.className =
          "gb-mp-chip" + (isConnected && srvEnabled ? " ok" : showSignInBtn ? " warn" : !isConnected ? " err" : "");
        cnt.textContent = showSignInBtn
          ? gbT("待授权", "Auth needed")
          : !isConnected && normTools.length === 0
            ? gbT("离线", "Offline")
            : `${enabledToolsHere}/${normTools.length}`;
        titleBtn.appendChild(cnt);
        topRow.appendChild(titleBtn);

        const rightCluster = document.createElement("div");
        rightCluster.className = "gb-mp-right-cluster";

        const rlBtn = document.createElement("button");
        rlBtn.type = "button";
        rlBtn.className = "gb-mp-icon-btn sm";
        rlBtn.title = gbT("重新连接并刷新工具", "Reconnect and refresh tools");
        rlBtn.setAttribute("aria-label", gbT("刷新服务", "Refresh server"));
        rlBtn.appendChild(makeUiSvgIcon("refresh"));
        rlBtn.addEventListener("click", async () => {
          rlBtn.disabled = true;
          rlBtn.classList.add("spinning");
          const ack = await sendMcpAdminFromContent("reload_server", { name: srv.name });
          rlBtn.disabled = false;
          rlBtn.classList.remove("spinning");
          if (ack && ack.ok) {
            applyAckAndRender(ack);
            setFeedback(
              gbT(
                `"${srv.name}" 已同步 (${ack.server?.toolCount || 0} 个工具)`,
                `"${srv.name}" synced (${ack.server?.toolCount || 0} tools)`
              ),
              "ok"
            );
          } else {
            setFeedback(ack?.error || gbT("重连失败", "Reconnect failed"), "err");
          }
        });
        rightCluster.appendChild(rlBtn);

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "gb-mp-icon-btn sm";
        editBtn.title = gbT("编辑服务配置 / 重新授权", "Edit server config / Re-authorize");
        editBtn.setAttribute("aria-label", gbT("编辑服务", "Edit server"));
        editBtn.appendChild(makeUiSvgIcon("edit"));
        editBtn.addEventListener("click", () => openEditor(srv));
        rightCluster.appendChild(editBtn);

        const confirming = mcpPopoverState.pendingDeleteTimers.has(srv.name);
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        if (confirming) {
          delBtn.className = "gb-mp-mini-btn danger";
          delBtn.textContent = gbT("确认删除", "Confirm");
        } else {
          delBtn.className = "gb-mp-icon-btn sm danger-hover";
          delBtn.title = gbT("删除此 MCP 服务", "Remove this MCP server");
          delBtn.setAttribute("aria-label", gbT("删除服务", "Remove server"));
          delBtn.appendChild(makeUiSvgIcon("trash"));
        }
        delBtn.addEventListener("click", async () => {
          if (!mcpPopoverState.pendingDeleteTimers.has(srv.name)) {
            const t = setTimeout(() => {
              mcpPopoverState.pendingDeleteTimers.delete(srv.name);
              renderList();
            }, 3500);
            mcpPopoverState.pendingDeleteTimers.set(srv.name, t);
            renderList();
            return;
          }
          clearTimeout(mcpPopoverState.pendingDeleteTimers.get(srv.name));
          mcpPopoverState.pendingDeleteTimers.delete(srv.name);
          delBtn.disabled = true;
          const ack = await sendMcpAdminFromContent("delete_server", { name: srv.name });
          if (ack && ack.ok) {
            mcpPopoverState.expandedServers.delete(srv.name);
            applyAckAndRender(ack);
            setFeedback(gbT(`已移除 "${srv.name}"`, `Removed "${srv.name}"`), "ok");
          } else {
            setFeedback(ack?.error || gbT("删除失败", "Failed to remove"), "err");
            renderList();
          }
        });
        rightCluster.appendChild(delBtn);

        const sw = makeM3SwitchBtn(
          srvEnabled,
          false,
          srvEnabled ? gbT("点击停用此 MCP 服务", "Disable this MCP server") : gbT("点击启用此 MCP 服务", "Enable this MCP server")
        );
        sw.addEventListener("click", async () => {
          const nextEnabled = sw.getAttribute("aria-checked") !== "true";
          const next = new Set(mcpPopoverState.hubSettings.disabledMcpServers || []);
          if (nextEnabled) next.delete(srv.name);
          else next.add(srv.name);
          mcpPopoverState.hubSettings.disabledMcpServers = Array.from(next);
          renderList();
          const ack = await sendMcpAdminFromContent("update_settings", {
            disabledMcpServers: mcpPopoverState.hubSettings.disabledMcpServers,
          });
          if (ack && ack.ok) applyAckAndRender(ack);
          else setFeedback(ack?.error || gbT("更新服务开关失败", "Failed to update server toggle"), "err");
        });
        rightCluster.appendChild(sw);

        topRow.appendChild(rightCluster);
        card.appendChild(topRow);

        // Row 2: Subtle explicit Auth Status + Short URL
        const metaRow = document.createElement("div");
        metaRow.className = "gb-mp-meta-row";

        const statusTag = document.createElement("span");
        if (!srvEnabled) {
          statusTag.className = "gb-mp-auth-status muted";
          statusTag.textContent = gbT("已停用", "Disabled");
        } else if (isConnected) {
          statusTag.className = "gb-mp-auth-status ok";
          statusTag.appendChild(makeUiSvgIcon("check", "gb-mp-svg xs"));
          const stTxt = document.createElement("span");
          stTxt.textContent = srv.hasOAuthToken
            ? gbT("OAuth 已授权", "OAuth authorized")
            : srv.hasBearerToken
              ? gbT("Token 已认证", "Token verified")
              : srv.authType === "headers"
                ? gbT("Headers 已连接", "Headers connected")
                : gbT("已连接", "Connected");
          statusTag.appendChild(stTxt);
        } else if (showSignInBtn) {
          statusTag.className = "gb-mp-auth-status warn";
          statusTag.textContent = gbT("未完成 OAuth 授权", "OAuth sign-in required");
        } else {
          statusTag.className = "gb-mp-auth-status err";
          statusTag.textContent = gbT("连接失败", "Connection failed");
        }
        metaRow.appendChild(statusTag);

        const shortUrl = formatShortMcpUrl(srv.url);
        if (shortUrl) {
          const urlSpan = document.createElement("span");
          urlSpan.className = "gb-mp-url-hint";
          urlSpan.textContent = shortUrl;
          urlSpan.title = srv.url || "";
          metaRow.appendChild(urlSpan);
        }
        card.appendChild(metaRow);

        // Conditional Callout Banner ONLY when authorization is actually required or connection errored!
        if (showSignInBtn || (!isConnected && hasErr)) {
          const banner = document.createElement("div");
          banner.className = "gb-mp-callout " + (showSignInBtn ? "warn" : "err");

          const bMsg = document.createElement("span");
          bMsg.className = "gb-mp-callout-msg";
          bMsg.textContent = showSignInBtn
            ? gbT("需要完成 OAuth 2.1 登录以加载该服务的工具", "OAuth 2.1 sign-in is required to load tools for this server")
            : String(srv.error || gbT("连接远程 MCP 服务失败", "Failed to connect to remote MCP server"));
          banner.appendChild(bMsg);

          if (showSignInBtn) {
            const oaBtn = document.createElement("button");
            oaBtn.type = "button";
            oaBtn.className = "gb-mp-btn gb-mp-btn-primary sm";
            oaBtn.appendChild(makeUiSvgIcon("key", "gb-mp-svg sm"));
            const oaLbl = document.createElement("span");
            oaLbl.textContent = gbT("去授权", "Sign in");
            oaBtn.appendChild(oaLbl);
            oaBtn.addEventListener("click", async () => {
              oaBtn.disabled = true;
              const ack = await sendMcpAdminFromContent("start_oauth", { name: srv.name }, true);
              oaBtn.disabled = false;
              if (ack && ack.ok)
                setFeedback(
                  gbT(`已打开 "${srv.name}" OAuth 授权页，授权后自动生效。`, `Opened OAuth sign-in for "${srv.name}". Tools will sync automatically.`),
                  "ok"
                );
              else setFeedback(ack?.error || gbT("启动 OAuth 失败", "Failed to start OAuth"), "err");
            });
            banner.appendChild(oaBtn);
          }
          card.appendChild(banner);
        }

        // Expandable Tools Drawer
        if (expanded && normTools.length > 0) {
          const drawer = document.createElement("div");
          drawer.className = "gb-mp-tools";

          const batchRow = document.createElement("div");
          batchRow.className = "gb-mp-tools-head";
          const batchLbl = document.createElement("span");
          batchLbl.textContent = q
            ? gbT(`匹配 ${toolMatches.length}/${normTools.length} 个工具`, `Matched ${toolMatches.length}/${normTools.length} tools`)
            : gbT(`工具列表 (${enabledToolsHere}/${normTools.length} 已启用)`, `Tools (${enabledToolsHere}/${normTools.length} enabled)`);
          batchRow.appendChild(batchLbl);

          const bBtns = document.createElement("div");
          bBtns.style.display = "flex";
          bBtns.style.gap = "4px";
          for (const [enableAll, txt] of [
            [true, gbT("全开", "All on")],
            [false, gbT("全关", "All off")],
          ]) {
            const bb = document.createElement("button");
            bb.type = "button";
            bb.className = "gb-mp-mini-btn";
            bb.textContent = txt;
            bb.addEventListener("click", async () => {
              const set = new Set(mcpPopoverState.hubSettings.disabledMcpTools || []);
              for (const tool of normTools) {
                const k = `${srv.name}:${tool.name}`;
                if (enableAll) set.delete(k);
                else set.add(k);
              }
              mcpPopoverState.hubSettings.disabledMcpTools = Array.from(set);
              renderList();
              const ack = await sendMcpAdminFromContent("update_settings", {
                disabledMcpTools: mcpPopoverState.hubSettings.disabledMcpTools,
              });
              if (ack && ack.ok) applyAckAndRender(ack);
            });
            bBtns.appendChild(bb);
          }
          batchRow.appendChild(bBtns);
          drawer.appendChild(batchRow);

          const showTools = q && toolMatches.length > 0 ? toolMatches : normTools;
          for (const tool of showTools) {
            const tRow = document.createElement("div");
            tRow.className = "gb-mp-tool-row";
            tRow.title = tool.description ? `${tool.name}\n${tool.description}` : tool.name;

            const tTxt = document.createElement("div");
            tTxt.className = "gb-mp-tool-txt";
            const tNm = document.createElement("div");
            tNm.className = "gb-mp-tool-name";
            tNm.textContent = tool.name;
            tTxt.appendChild(tNm);
            if (tool.description) {
              const tDs = document.createElement("div");
              tDs.className = "gb-mp-tool-desc";
              tDs.textContent = tool.description;
              tTxt.appendChild(tDs);
            }
            tRow.appendChild(tTxt);

            const toolOn = srvEnabled && !disabledTools.has(`${srv.name}:${tool.name}`);
            const tSw = makeM3SwitchBtn(toolOn, true);
            tSw.disabled = !srvEnabled;
            tSw.addEventListener("click", async () => {
              if (!srvEnabled) return;
              const nextToolOn = tSw.getAttribute("aria-checked") !== "true";
              const set = new Set(mcpPopoverState.hubSettings.disabledMcpTools || []);
              const k = `${srv.name}:${tool.name}`;
              if (nextToolOn) set.delete(k);
              else set.add(k);
              mcpPopoverState.hubSettings.disabledMcpTools = Array.from(set);
              renderList();
              const ack = await sendMcpAdminFromContent("update_settings", {
                disabledMcpTools: mcpPopoverState.hubSettings.disabledMcpTools,
              });
              if (ack && ack.ok) applyAckAndRender(ack);
            });
            tRow.appendChild(tSw);
            drawer.appendChild(tRow);
          }
          card.appendChild(drawer);
        }

        listBox.appendChild(card);
      }

      if (rendered === 0) {
        const empty = document.createElement("div");
        empty.className = "gb-mp-empty";
        empty.textContent = gbT(`未找到匹配 "${q}" 的 MCP 服务或工具。`, `No MCP servers or tools matching "${q}".`);
        listBox.appendChild(empty);
      }
    }

    searchInput.addEventListener("input", () => {
      mcpPopoverState.searchQuery = searchInput.value || "";
      renderList();
    });

    reloadAllBtn.addEventListener("click", async () => {
      reloadAllBtn.disabled = true;
      reloadAllBtn.classList.add("spinning");
      setFeedback("");
      const ack = await sendMcpAdminFromContent("reload_all");
      reloadAllBtn.disabled = false;
      reloadAllBtn.classList.remove("spinning");
      if (ack && ack.ok) {
        applyAckAndRender(ack);
        setFeedback(gbT("已刷新全部 MCP 服务与工具", "Refreshed all MCP servers & tools"), "ok");
      } else {
        setFeedback(ack?.error || gbT("刷新失败", "Refresh failed"), "err");
      }
    });

    edSaveBtn.addEventListener("click", async () => {
      const name = (edName.value || "").trim();
      const url = (edUrl.value || "").trim();
      const authType = edAuth.value || "auto";
      const bearerToken = (edBearer.value || "").trim();
      const oauthScopes = (edScopes.value || "").trim();
      let headers = {};
      if (!name || !url) {
        setFeedback(gbT("请填写服务名称与 URL。", "Please enter server name and URL."), "err");
        return;
      }
      if (authType === "headers" && (edHeaders.value || "").trim()) {
        try {
          headers = JSON.parse(edHeaders.value.trim());
        } catch (_) {
          setFeedback(gbT("Headers 必须是合法 JSON 对象。", "Headers must be a valid JSON object."), "err");
          return;
        }
      }
      edSaveBtn.disabled = true;
      edSaveBtn.textContent = gbT("连接中…", "Connecting…");
      const act = mcpPopoverState.editingServer ? "update_server" : "create_server";
      const ack = await sendMcpAdminFromContent(act, {
        existingName: mcpPopoverState.editingServer || undefined,
        name,
        url,
        authType,
        bearerToken,
        headers,
        oauthScopes,
      });
      edSaveBtn.disabled = false;
      edSaveBtn.textContent = gbT("保存并连接", "Save & Connect");
      if (ack && ack.ok) {
        closeEditor();
        applyAckAndRender(ack);
        setFeedback(gbT(`已保存 "${name}"`, `Saved "${name}"`), "ok");
      } else {
        setFeedback(ack?.error || gbT("保存失败", "Failed to save"), "err");
      }
    });

    refreshOpenMcpPopoverFn = applyAckAndRender;
    document.body.appendChild(pop);

    if (mcpPopoverState.servers.length > 0) {
      renderList();
    }
    sendMcpAdminFromContent("get_state").then((ack) => {
      if (!document.body.contains(pop)) return;
      if (ack && ack.ok) {
        applyAckAndRender(ack);
      } else {
        summaryBadge.textContent = gbT("未连接", "Offline");
        setFeedback(ack?.error || gbT("无法从 Hub 获取 MCP 列表", "Failed to load MCP servers from Hub"), "err");
      }
    });

    const onOutsideClick = (ev) => {
      if (!document.body.contains(pop)) {
        refreshOpenMcpPopoverFn = null;
        document.removeEventListener("mousedown", onOutsideClick, true);
        return;
      }
      if (pop.contains(ev.target) || anchorBtn.contains(ev.target)) return;
      closeMcpPopover();
      refreshOpenMcpPopoverFn = null;
      document.removeEventListener("mousedown", onOutsideClick, true);
    };
    document.addEventListener("mousedown", onOutsideClick, true);
  }

  function createMcpHeaderBtn() {
    const btn = document.createElement("button");
    btn.id = "gb-header-mcp-btn";
    btn.type = "button";
    btn.className = "gb-header-preview-toggle";
    setHeaderBtnLabel(btn, "mcp", "MCP");
    btn.title = gbT(
      "直接管理远程 MCP 服务、OAuth 授权与单个工具开关（无需打开网页端）",
      "Manage remote MCP servers, OAuth sign-in, and individual tool toggles"
    );
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openMcpPopover(btn);
    });
    return btn;
  }

  function ensureBuildHeaderToggleButton() {
    try {
      const liveTheme = detectStageTheme();
      if (document.documentElement && document.documentElement.getAttribute("data-gb-theme") !== liveTheme) {
        document.documentElement.setAttribute("data-gb-theme", liveTheme);
      }
      const openMcpPop = document.getElementById("gb-mcp-popover");
      if (openMcpPop && openMcpPop.getAttribute("data-gb-theme") !== liveTheme) {
        openMcpPop.setAttribute("data-gb-theme", liveTheme);
      }
      const openCmpPop = document.getElementById("gb-compact-popover");
      if (openCmpPop && openCmpPop.getAttribute("data-gb-theme") !== liveTheme) {
        openCmpPop.setAttribute("data-gb-theme", liveTheme);
      }
      applyWideBuildModeDom();
      applyBridgeUiModeDom();
      const buildHeader = document.querySelector("ms-console-embed .page-header, .page-header");
      if (buildHeader) {
        const anchorBtn =
          buildHeader.querySelector(
            'button[aria-label="Copy app" i], button[aria-label*="sharing" i], button[aria-label*="publish" i], button[aria-label="Settings" i]'
          ) || null;
        if (anchorBtn && anchorBtn.parentElement) {
          if (!document.getElementById("gb-toggle-bridge-ui-btn")) {
            anchorBtn.parentElement.insertBefore(createBridgeUiToggleBtn(), anchorBtn);
          }
          if (!document.getElementById("gb-header-mcp-btn")) {
            anchorBtn.parentElement.insertBefore(createMcpHeaderBtn(), anchorBtn);
          }
          if (!document.getElementById("gb-header-compact-btn")) {
            anchorBtn.parentElement.insertBefore(createCompactHeaderBtn(), anchorBtn);
          }
          if (!document.getElementById("gb-toggle-build-preview-btn")) {
            const btn = document.createElement("button");
            btn.id = "gb-toggle-build-preview-btn";
            btn.type = "button";
            btn.className = "gb-header-preview-toggle" + (!wideBuildChat ? " active" : "");
            setHeaderBtnLabel(btn, "pane", wideBuildChat ? gbT("预览", "Preview") : gbT("宽屏对话", "Wide Chat"));
            btn.title = wideBuildChat
              ? gbT("当前为宽屏对话模式（右侧预览已隐藏），点击展开预览与代码面板。", "Currently in Wide Chat mode (right Preview hidden). Click to show Preview & Code.")
              : gbT("点击隐藏右侧预览面板，以宽屏模式展开 Build 对话。", "Click to hide right Preview pane and expand Build chat like Playground.");
            btn.addEventListener("click", (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              wideBuildChat = !wideBuildChat;
              applyWideBuildModeDom();
              try {
                chrome.storage?.local?.set({ wideBuildChat });
                chrome.runtime?.sendMessage({ type: "content_toggle_wide_build", enabled: wideBuildChat });
              } catch (_) {}
            });
            anchorBtn.parentElement.insertBefore(btn, anchorBtn);
          }
        }
        return;
      }

      const pgToolbar = document.querySelector("ms-playground-toolbar");
      if (pgToolbar) {
        const rightBox = pgToolbar.querySelector(".toolbar-right");
        const firstBtn =
          rightBox?.querySelector("button") ||
          pgToolbar.querySelector(
            'button[aria-label*="Make this an app" i], button[aria-label*="Share" i], button[aria-label*="New chat" i], button[aria-label*="View more" i]'
          );
        if (firstBtn && firstBtn.parentElement) {
          if (!document.getElementById("gb-toggle-bridge-ui-btn")) {
            firstBtn.parentElement.insertBefore(createBridgeUiToggleBtn(), firstBtn);
          }
          if (!document.getElementById("gb-header-mcp-btn")) {
            firstBtn.parentElement.insertBefore(createMcpHeaderBtn(), firstBtn);
          }
          if (!document.getElementById("gb-header-compact-btn")) {
            firstBtn.parentElement.insertBefore(createCompactHeaderBtn(), firstBtn);
          }
        }
      }
    } catch (_) {}
  }

  // Isolated-world sleep registry flushed by MV3 Service Worker `bridge_tick` pulses (every 75ms)
  // so Chrome's 5-minute Intensive Background Timer Throttling never freezes prompt submission!
  const pendingSleeps = new Set();
  function flushDueSleeps() {
    if (pendingSleeps.size === 0) return;
    const now = Date.now();
    for (const entry of Array.from(pendingSleeps)) {
      if (now >= entry.dueAt) {
        pendingSleeps.delete(entry);
        clearTimeout(entry.timer);
        entry.resolve();
      }
    }
  }
  function clearAllPendingSleeps() {
    for (const entry of Array.from(pendingSleeps)) {
      pendingSleeps.delete(entry);
      clearTimeout(entry.timer);
    }
  }
  function sleep(ms) {
    const delay = Math.max(0, Number(ms) || 0);
    return new Promise((resolve) => {
      const entry = {
        dueAt: Date.now() + delay,
        timer: 0,
        resolve,
      };
      entry.timer = setTimeout(() => {
        if (pendingSleeps.delete(entry)) {
          resolve();
        }
      }, delay);
      pendingSleeps.add(entry);
    });
  }

  function rememberCompletedTurn(requestId, payload) {
    if (!requestId) return;
    recentCompletedTurns.set(requestId, payload);
    while (recentCompletedTurns.size > MAX_RECENT_TURNS) {
      const oldestKey = recentCompletedTurns.keys().next().value;
      recentCompletedTurns.delete(oldestKey);
    }
  }

  function getAccountPrefix() {
    const m = location.pathname.match(/^\/u\/\d+(?=\/|$)/);
    return m ? m[0] : "";
  }

  let cachedAccountEmail = "";
  let cachedAccountName = "";
  let cachedAccountAvatar = "";
  let cachedAccountTier = "";

  function detectAccountProfile() {
    let email = "";
    let name = "";
    let avatar = "";
    let tier = "";

    const switcherBtns = document.querySelectorAll(
      "button.account-switcher-button, ms-navbar [aria-label*='@'], [aria-label*='Google Account' i], [aria-label*='Google 账号'], a[href*='SignOutOptions']"
    );
    for (const el of switcherBtns) {
      const aria = el.getAttribute("aria-label") || "";
      const txt = (el.textContent || "").trim();
      const combined = `${aria} ${txt}`;
      const nm = aria.match(/Google\s*(?:Account|账号)\s*:\s*([^\n(]+?)\s*\(/i);
      if (nm && !name) name = nm[1].trim();
      const m = combined.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
      if (m && !email) {
        email = m[1].toLowerCase();
      }
      if (!avatar) {
        const innerImg = el.querySelector?.("img[src*='googleusercontent.com'], img[src*='lh3.google.com'], img.avatar");
        if (innerImg?.src && !/gstatic\.com\/gb\/images\/|\/images\/ring\//i.test(innerImg.src)) {
          avatar = innerImg.src;
        }
      }
    }

    if (!avatar) {
      const avatarImg = document.querySelector(
        "ms-navbar img.avatar, button.account-switcher-button img, img.avatar[src*='googleusercontent.com'], img[src*='googleusercontent.com/a/'], img[src*='googleusercontent.com/ogw/']"
      );
      if (avatarImg?.src && !/gstatic\.com\/gb\/images\/|\/images\/ring\//i.test(avatarImg.src)) avatar = avatarImg.src;
    }

    const navText = document.querySelector("ms-navbar")?.innerText || "";
    if (/\bULTRA\b/i.test(navText) || document.querySelector("img[src*='gstatic.com/gb/images/ring/pr_']")) {
      tier = "ULTRA";
    } else if (/\bPRO\b/i.test(navText)) {
      tier = "PRO";
    }
    if (!email && navText) {
      const m = navText.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
      if (m) email = m[1].toLowerCase();
    }

    if (email) cachedAccountEmail = email;
    if (name) cachedAccountName = name;
    if (avatar) cachedAccountAvatar = avatar;
    if (tier) cachedAccountTier = tier;

    return {
      accountEmail: email || cachedAccountEmail || "",
      accountName: name || cachedAccountName || "",
      accountAvatar: avatar || cachedAccountAvatar || "",
      accountTier: tier || cachedAccountTier || "",
    };
  }

  function cleanModelLabel(raw) {
    if (!raw) return "";
    let s = String(raw).replace(/\s+/g, " ").trim();
    s = s.replace(/^(?:spark|auto_awesome)\s+/i, "");
    // Guard against mat-select concatenating trigger value + hidden mat-option labels (e.g. "Gemini 4 CarbonGemini 4 Neon...")
    const secondGeminiIdx = s.slice(6).search(/Gemini\s+(?:\d|Flash|Pro|Ultra|Nano|Decision|Neon|Helium|Hydrogen|Carbon|Argon|Lithium)/i);
    if (secondGeminiIdx >= 0) {
      s = s.slice(0, 6 + secondGeminiIdx).trim();
    }
    s = s.replace(/\s*\(default\)/gi, "");
    s = s.replace(/(?:\s+|(?<=[a-z0-9]))New(?:\b|\s.*$)/, "");
    s = s.replace(/\s+gemini-[a-z0-9.-]+.*$/i, "");
    s = s.replace(/\s+info\s+.*$/i, "");
    return s.trim();
  }

  function cleanSubModeLabel(raw) {
    if (!raw) return "";
    return String(raw)
      .replace(/\b(keyboard_arrow_down|expand_more|arrow_drop_down|check)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeChatSubModeList(list) {
    const filtered = (list || [])
      .map((x) => cleanSubModeLabel(x))
      .filter((x) => x && !/^minimal$/i.test(x));
    if (filtered.length === 0) return [...CANONICAL_CHAT_SUBMODES];
    const orderMap = new Map(CANONICAL_CHAT_SUBMODES.map((name, idx) => [name.toLowerCase(), idx]));
    return Array.from(new Set(filtered)).sort((a, b) => {
      const ia = orderMap.has(a.toLowerCase()) ? orderMap.get(a.toLowerCase()) : 99;
      const ib = orderMap.has(b.toLowerCase()) ? orderMap.get(b.toLowerCase()) : 99;
      return ia - ib;
    });
  }

  function detectMode() {
    if (APPS_ROUTE_RE.test(location.pathname) || document.querySelector("ms-code-assistant-chat, ms-applet-generator-form")) {
      return "apps";
    }
    if (document.querySelector("ms-prompt-box, .prompt-box-container, [data-turn-role]")) {
      return "chat";
    }
    return "unknown";
  }

  function isVisible(el) {
    if (!el || !el.isConnected || el.hidden || el.closest("[hidden]")) return false;
    const st = window.getComputedStyle(el);
    return st.display !== "none" && st.visibility !== "hidden" && st.visibility !== "collapse";
  }

  function isButtonEnabled(btn) {
    return (
      isVisible(btn) &&
      !btn.disabled &&
      btn.getAttribute("aria-disabled") !== "true" &&
      !btn.classList.contains("disabled") &&
      !btn.classList.contains("mat-mdc-button-disabled")
    );
  }

  function detectTemporaryChat(mode = detectMode()) {
    if (mode !== "chat") return false;
    const ind = document.querySelector("ms-incognito-mode-indicator");
    if (!ind || !isVisible(ind)) return false;
    const txt = (ind.textContent || "").replace(/\s+/g, " ").trim();
    return /Temporary chat/i.test(txt);
  }

  function detectLegacyMcpConflict() {
    if (document.getElementById("mcp-button-wrapper")) return true;
    const legacyBtn = document.querySelector(".mcp-aistudio-button-base");
    return Boolean(legacyBtn && isVisible(legacyBtn));
  }

  let compactWarnedTierByUrl = new Map();

  function formatCompactTokenCount(n) {
    const num = Number(n || 0);
    if (!Number.isFinite(num) || num <= 0) return "";
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
    if (num >= 10_000) return `${Math.round(num / 1000)}K`;
    if (num >= 1_000) return `${(num / 1000).toFixed(1)}K`;
    return String(Math.round(num));
  }

  function updateCompactHeaderTokenBadge(tok) {
    const btn = document.getElementById("gb-header-compact-btn");
    if (!btn) return;
    const count = Number(tok?.tokenCount || 0);
    const isEst = Boolean(tok?.estimated);
    const shortStr = count >= 20_000 ? `${isEst ? "~" : ""}${formatCompactTokenCount(count)}` : "";
    const baseLabel = gbT("压缩", "Compact");
    const nextLabel = shortStr ? `${baseLabel} · ${shortStr}` : baseLabel;
    setHeaderBtnLabel(btn, "compact", nextLabel);

    const isDanger = count >= 800_000;
    const isWarn = !isDanger && count >= 400_000;
    btn.classList.toggle("gb-compact-danger", isDanger);
    btn.classList.toggle("gb-compact-warn", isWarn);

    const nextTitle =
      count > 0
        ? gbT(
            `当前上下文${isEst ? "约 " : ""}${formatCompactTokenCount(count)} tokens${isDanger ? "（严重偏大，建议立即压缩！）" : isWarn ? "（偏大，建议适时压缩）" : ""} — 点击打开上下文压缩菜单`,
            `Context: ${isEst ? "~" : ""}${formatCompactTokenCount(count)} tokens${isDanger ? " (very large — compact now!)" : isWarn ? " (large — consider compacting)" : ""} — Click to compact`
          )
        : gbT(
            "手动压缩上下文（可选仅在当前会话总结，或开同模型新会话清零旧 Token）",
            "Compact context (summarize in-place or start a fresh chat with the same model)"
          );
    if (btn.title !== nextTitle) btn.title = nextTitle;

    // One-time per-session toast notification at 600K and 1M tokens so users never miss context bloat
    const urlKey = location.pathname || "/";
    const prevTier = compactWarnedTierByUrl.get(urlKey) || 0;
    const tier = count >= 1_000_000 ? 2 : count >= 600_000 ? 1 : 0;
    if (tier > prevTier) {
      compactWarnedTierByUrl.set(urlKey, tier);
      if (tier === 2) {
        showBridgeToast(
          gbT(
            `上下文已达 ${isEst ? "~" : ""}${formatCompactTokenCount(count)} tokens，点击顶部「${nextLabel}」可一键压缩并切换新会话。`,
            `Context reached ${isEst ? "~" : ""}${formatCompactTokenCount(count)} tokens — click "${nextLabel}" in the header to compact.`
          ),
          "err"
        );
      } else {
        showBridgeToast(
          gbT(
            `上下文已达 ${isEst ? "~" : ""}${formatCompactTokenCount(count)} tokens，建议适时点击顶部「${nextLabel}」压缩。`,
            `Context reached ${isEst ? "~" : ""}${formatCompactTokenCount(count)} tokens — consider compacting from the header.`
          ),
          "warn"
        );
      }
    }
  }

  function detectTokenUsage() {
    const tc = document.querySelector("ms-token-count");
    if (tc && isVisible(tc)) {
      const raw = (tc.textContent || "").replace(/\s+/g, " ").trim();
      if (raw) {
        const m = raw.match(/([\d,]+)\s*(?:\/\s*[\d,]+|\btokens?\b)/i) || raw.match(/([\d,]+)/);
        if (m) {
          const n = Number(m[1].replace(/,/g, ""));
          if (Number.isFinite(n) && n > 0) {
            return { tokenCount: n, tokenText: raw, estimated: false };
          }
        }
      }
    }
    // Build mode does not render <ms-token-count>; estimate from live conversation container text
    const container =
      document.querySelector("ms-code-assistant-chat .turn-container") ||
      document.getElementById("gb-bridge-chat-stage");
    if (container) {
      const rawLen = (container.textContent || "").length;
      if (rawLen > 400) {
        const est = Math.round(rawLen / 3.4);
        return {
          tokenCount: est,
          tokenText: `~${formatCompactTokenCount(est)} tokens`,
          estimated: true,
        };
      }
    }
    return { tokenCount: 0, tokenText: "", estimated: false };
  }

  function detectCurrentModel(mode = detectMode()) {
    if (mode === "chat") {
      const titleEl = document.querySelector("ms-model-selector .title, button.model-selector-card .title");
      if (titleEl) {
        const cleaned = cleanModelLabel(titleEl.textContent || "");
        if (cleaned) return cleaned;
      }
      const card = document.querySelector("button.model-selector-card");
      if (card) {
        const cleaned = cleanModelLabel(card.textContent || "");
        if (cleaned) return cleaned;
      }
      return "Gemini 4 Neon";
    }

    if (mode === "apps") {
      const openSelect = document.querySelector("mat-select[aria-label='Select the model for chat' i]");
      if (openSelect) {
        const valNode = openSelect.querySelector(
          ".mat-mdc-select-value-text .model-name-text, .mat-mdc-select-value-text, .mat-select-value-text, .mat-mdc-select-min-line"
        );
        const cleaned = cleanModelLabel(valNode ? valNode.textContent || "" : openSelect.textContent || "");
        if (cleaned) {
          cachedAppsModel = cleaned;
          return cleaned;
        }
      }
      const curModelTurns = getModelTurnElements("apps");
      if (explicitAppsModelOverride && curModelTurns.length <= explicitAppsModelTurnBaseline) {
        return explicitAppsModelOverride;
      }
      if (curModelTurns.length > 0) {
        const floorIdx = Math.max(0, curModelTurns.length - 4);
        for (let idx = curModelTurns.length - 1; idx >= floorIdx; idx--) {
          const hdrModel = curModelTurns[idx].querySelector?.(".turn-header .model-name");
          const hdrCleaned = cleanModelLabel(hdrModel ? hdrModel.textContent || "" : "");
          if (hdrCleaned) {
            cachedAppsModel = hdrCleaned;
            return hdrCleaned;
          }
        }
      }
      return cachedAppsModel || "Gemini 4 Neon";
    }

    return "";
  }

  function normalizeAppsSubModeName(raw) {
    const s = cleanSubModeLabel(raw).replace(/\s+mode$/i, "").trim();
    if (/^max$/i.test(s)) return "Max";
    if (/^plan$/i.test(s)) return "Plan";
    if (/^default$/i.test(s)) return "Default";
    return s;
  }

  function detectSubMode(mode = detectMode()) {
    if (mode === "apps") {
      const btn = document.querySelector(
        "ms-code-assistant-chat button.mode-selector-button, ms-applet-generator-form button.mode-selector-button, button.mode-selector-button, ms-mode-selector button"
      );
      if (btn) {
        const label = normalizeAppsSubModeName(btn.textContent || "");
        if (label) return label;
      }
      return APPS_CONCRETE_RE.test(location.pathname) ? "Max" : "Default";
    }
    if (mode === "chat") {
      const thinkSel = document.querySelector("mat-select[aria-label='Thinking Level' i]");
      if (thinkSel && isVisible(thinkSel)) {
        const label = cleanSubModeLabel(thinkSel.textContent || "");
        if (label && !/^minimal$/i.test(label)) return label;
      }
      return "High";
    }
    return "";
  }

  function getAvailableSubModes(mode = detectMode()) {
    if (mode === "chat") {
      return normalizeChatSubModeList(cachedChatSubModes);
    }
    if (mode === "apps") {
      return ["Default", "Plan", "Max"];
    }
    return [];
  }

  function detectNativeTools(mode = detectMode()) {
    const state = {
      googleSearch: false,
      urlContext: false,
      codeExecution: false,
    };
    if (mode !== "chat") return state;

    for (const [key, aria] of Object.entries(NATIVE_TOOL_ARIA)) {
      const sw = document.querySelector(
        `ms-run-settings button[aria-label="${aria}" i], ms-prompt-run-settings button[aria-label="${aria}" i], button.mdc-switch[aria-label="${aria}" i]`
      );
      if (sw) {
        state[key] =
          sw.getAttribute("aria-checked") === "true" || sw.classList.contains("mdc-switch--checked");
      } else {
        const chipRe =
          key === "googleSearch"
            ? /Grounding with Google Search/i
            : key === "urlContext"
            ? /URL context|Browse/i
            : /Code execution/i;
        state[key] = Array.from(document.querySelectorAll(".tool-chip-button")).some((b) =>
          chipRe.test(b.textContent || "")
        );
      }
    }
    return state;
  }

  function findComposerInput(mode = detectMode()) {
    if (mode === "apps") {
      const selectors = [
        "ms-code-assistant-chat .input-container textarea",
        "ms-code-assistant-chat textarea",
        'ms-code-assistant-chat [role="textbox"][contenteditable]',
        "ms-plan-approval-curtain textarea",
        'ms-plan-approval-curtain [role="textbox"][contenteditable]',
        "ms-input-curtain textarea",
        'ms-input-curtain [role="textbox"][contenteditable]',
        ".bottom-container textarea",
        '.bottom-container [role="textbox"][contenteditable]',
        'ms-applet-generator-form ms-autocomplete-textarea [role="textbox"][contenteditable]',
        "ms-applet-generator-form .prompt-textarea[contenteditable]",
        'ms-applet-generator-form [role="textbox"][contenteditable]',
        "ms-applet-generator-form textarea",
        'ms-autocomplete-textarea [role="textbox"][contenteditable]',
      ];
      for (const sel of selectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (el.id === "gb-bridge-user-input" || el.closest(".monaco-editor")) continue;
          return el;
        }
      }
    }

    const chatSelectors = [
      'textarea.textarea[aria-label="Enter a prompt"]',
      'textarea.textarea[placeholder^="Start typing a prompt"]',
      ".prompt-box-container textarea.textarea",
      'textarea.textarea[placeholder="Type something"]',
      'textarea[placeholder="Ask follow-up"]',
      'textarea[placeholder*="Ask"]',
      "ms-prompt-box textarea",
      'ms-prompt-box [contenteditable="true"]',
    ];
    for (const sel of chatSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.id === "gb-bridge-user-input" || el.closest(".monaco-editor")) continue;
        return el;
      }
    }
    return null;
  }

  function findUserComposerInput(mode = detectMode()) {
    const isolated = document.getElementById("gb-bridge-user-input");
    if (isolated && isolated.isConnected && !isolated.hidden) {
      return isolated;
    }
    return findComposerInput(mode);
  }

  function readInputDraft(input) {
    if (!input) return "";
    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      return input.value || "";
    }
    return input.innerText || input.textContent || "";
  }

  function isEffectivelyVisible(el) {
    if (!isVisible(el)) return false;
    const st = window.getComputedStyle(el);
    return parseFloat(st.opacity || "1") > 0.05;
  }

  function hasVisibleSpinner(el) {
    if (!el) return false;
    return Array.from(
      el.querySelectorAll(
        ".spin, .spinner, .running-spinner, .stop-square, mat-progress-spinner, mat-spinner, [role='progressbar']"
      )
    ).some((s) => isEffectivelyVisible(s));
  }

  function isButtonShowingStop(btn) {
    // An active Stop control must be visible AND enabled (idle empty-composer .send-button is aria-disabled="true")
    if (!btn || !isButtonEnabled(btn)) return false;
    const aria = (
      (btn.getAttribute("aria-label") || "") +
      " " +
      (btn.getAttribute("title") || "") +
      " " +
      (btn.getAttribute("mattooltip") || "")
    ).trim();
    // Never mistake Voice input / Microphone (which embeds a hidden recording-stop swap layer!), Attach, or Mode buttons for generation Stop!
    if (
      btn.classList.contains("composer-mic-button") ||
      btn.classList.contains("add-media-menu-button") ||
      btn.classList.contains("mode-selector-button") ||
      /\b(voice|mic|microphone|speech|dictat|audio|insert\s+files|attach|upload|select\s+mode|settings|share|copy|remix|publish)\b/i.test(
        aria
      )
    ) {
      return false;
    }
    if (
      hasVisibleSpinner(btn) ||
      btn.classList.contains("running") ||
      btn.classList.contains("stop-button") ||
      btn.classList.contains("stop-generating")
    ) {
      return true;
    }
    if (/stop|cancel|abort|停止|中止|取消/i.test(aria)) return true;

    // Detect SVG square stop icon (<rect>) inside circular send/stop button (new AI Studio Build UI)
    const rects = btn.querySelectorAll("svg rect");
    for (const r of rects) {
      if (!isEffectivelyVisible(r)) continue;
      const w = parseFloat(r.getAttribute("width") || "0");
      const h = parseFloat(r.getAttribute("height") || "0");
      if (w >= 6 && w <= 18 && Math.abs(w - h) <= 2) {
        return true;
      }
    }
    for (const p of btn.querySelectorAll("svg path")) {
      if (!isEffectivelyVisible(p)) continue;
      const d = (p.getAttribute("d") || "").trim();
      // Material square stop icon path: M6 6h12v12H6z or M8 8h8v8H8z
      if (/^M[678]\s+[678]h(?:8|10|12)v(?:8|10|12)H[678]/i.test(d)) {
        return true;
      }
    }

    for (const child of btn.querySelectorAll("span, mat-icon, div")) {
      if (!isEffectivelyVisible(child)) continue;
      if (child.children.length > 0) continue;
      const t = (child.textContent || "").trim();
      if (/^(stop|stop_circle|square|progress_activity|cancel|停止|中止)$/i.test(t)) {
        return true;
      }
    }

    const visibleTxt = (btn.innerText || "").replace(/\s+/g, " ").trim();
    return /(?:^|\s|stop_circle|progress_activity)(stop|cancel|停止|中止)(?=\s|$|ctrl|cmd|⌘|⌃)/i.test(visibleTxt);
  }

  function hasStopControl(mode = detectMode()) {
    if (mode === "chat") {
      const runHost = document.querySelector("ms-run-button");
      if (runHost && isVisible(runHost)) {
        const btn = runHost.querySelector("button");
        if (isButtonShowingStop(btn)) {
          return btn;
        }
      }
    }

    const input = mode === "apps" ? findComposerInput("apps") : null;
    const scope =
      mode === "apps"
        ? findTightAppsComposerBox(input) ||
          document.querySelector("ms-code-assistant-chat .input-container, ms-applet-generator-form") ||
          null
        : document.querySelector(".prompt-box-container, ms-prompt-box") || document;

    if (!scope) return null;
    for (const btn of scope.querySelectorAll("button")) {
      if (isButtonShowingStop(btn)) {
        return btn;
      }
    }
    return null;
  }

  function isChatRunButtonIdle() {
    const runHost = document.querySelector("ms-run-button");
    if (!runHost || !isVisible(runHost)) return true;
    const btn = runHost.querySelector("button") || runHost;
    if (isButtonShowingStop(btn)) return false;
    const inner = (runHost.innerText || runHost.textContent || "").replace(/\s+/g, " ").trim();
    return /^Run(?:\s|Ctrl|Cmd|⌘|⌃|$)/i.test(inner);
  }

  // Unified page-generating detector: AI Studio Build replaces its ⏹ Stop button with an ↑ Queue-Send button
  // whenever the composer textarea contains text during an active generation! Never rely solely on hasStopControl!
  function isNativePageGenerating(mode = detectMode()) {
    if (hasStopControl(mode)) return true;
    if (mode === "chat") return !isChatRunButtonIdle();
    if (mode === "apps") {
      const chatRoot = document.querySelector("ms-code-assistant-chat");
      if (!chatRoot) return false;
      const input = findComposerInput("apps");
      const hasDraftInNativeComposer = Boolean(input && readInputDraft(input).trim().length > 0);
      const dock =
        input?.closest("[data-gb-composer-dock='1'], .input-container, ms-applet-generator-form") || chatRoot;
      const hasNativeQueueBanner = Array.from(dock.querySelectorAll("div, span, p")).some((el) => {
        if (el.children.length > 2) return false;
        const t = (el.textContent || "").trim();
        return /^\d+\s+queued\s+messages?$/i.test(t);
      });
      if (hasNativeQueueBanner) return true;
      const turns = getModelTurnElements("apps");
      if (turns.length > 0) {
        const tailTurn = turns[turns.length - 1];
        const ext = extractModelTurn(tailTurn, false);
        if (ext.isProvenTickingAppsRun && !ext.hasCompletedAppsDuration) {
          return true;
        }
        // When Stop button is absent, native composer is empty, and "Running for ..." is NOT actively ticking,
        // AI Studio Build is idle or aborted — never spin on frozen DOM left behind after user clicks Stop!
        if (!hasDraftInNativeComposer) return false;
        const hdrTxt = (tailTurn.querySelector(".turn-header")?.textContent || "").replace(/\s+/g, " ").trim();
        if (/\bRunning\s+for\s+\d/i.test(hdrTxt)) {
          return true;
        }
        if (ext.stillThinking && !ext.hasCompletedAppsDuration) {
          return true;
        }
      }
    }
    return false;
  }

  function getButtonLabelWithoutIcons(btn) {
    if (!btn) return "";
    try {
      const clone = btn.cloneNode(true);
      clone.querySelectorAll("svg, mat-icon, .material-icons, .material-symbols-outlined, .material-symbols-rounded").forEach((n) => n.remove());
      return (clone.textContent || "").replace(/\s+/g, " ").trim();
    } catch (_) {
      return (btn.innerText || btn.textContent || "").replace(/\s+/g, " ").trim();
    }
  }

  function findTightAppsComposerBox(input) {
    if (!input) return null;
    // Note: AI Studio Build wraps <textarea> in a buttonless .input-wrapper while buttons live in sibling .actions-bar!
    // Always require the chosen composer container to actually contain at least one <button>.
    const direct = input.closest(
      ".prompt-box, .prompt-box-container, .input-container, .prompt-input-container, .chat-input-container, .composer-container, form"
    );
    if (direct && !direct.matches("ms-code-assistant-chat") && direct.querySelector("button")) {
      return direct;
    }
    let cur = input.parentElement;
    let best = null;
    for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
      if (cur.matches("ms-code-assistant-chat, main, section")) break;
      const rect = cur.getBoundingClientRect?.();
      if (rect && rect.height > 320) break;
      if (cur.querySelector("button")) {
        best = cur;
        break;
      }
      cur = cur.parentElement;
    }
    return best;
  }

  function findSendButton(mode = detectMode()) {
    const input = findComposerInput(mode);
    const scope =
      mode === "apps"
        ? findTightAppsComposerBox(input) ||
          document.querySelector("ms-code-assistant-chat .input-container, ms-applet-generator-form") ||
          null
        : document.querySelector(".prompt-box-container, ms-prompt-box") || document;

    const selectors =
      mode === "apps"
        ? [
            "button.send-button",
            "button.build-button",
            'button[aria-label="Send" i]',
            'button[aria-label="Build" i]',
            'button[aria-label*="Send prompt" i]',
            'button[aria-label*="Send message" i]',
            'button[aria-label*="Submit" i]',
            'button[mattooltip="Send" i]',
            'button[mattooltip*="Send" i]',
            'button[aria-label="发送" i]',
            'button[aria-label="提交" i]',
            'button[type="submit"]',
          ]
        : [
            "ms-run-button button",
            'button[aria-label="Run" i]',
            'button[aria-label="Send" i]',
            'button[aria-label="Submit" i]',
            "button.send-button",
            'button[type="submit"]',
          ];

    const primaryScope =
      scope ||
      (mode === "apps"
        ? document.querySelector("ms-code-assistant-chat, ms-applet-generator-form") || document
        : document);

    for (const sel of selectors) {
      for (const btn of primaryScope.querySelectorAll(sel)) {
        if (btn.id === "gb-bridge-send-btn") continue;
        if (!isVisible(btn)) continue;
        if (isButtonShowingStop(btn)) continue;
        if (
          btn.closest(
            ".suggestions, .starter-prompts, .templates, .chips, mat-chip-set, mat-chip-listbox, .example-prompts, .prompt-suggestions"
          )
        ) {
          continue;
        }
        const label = ((btn.getAttribute("aria-label") || "") + " " + (btn.getAttribute("title") || "")).trim();
        if (/feedback|thumb|share|copy|voice|mic|attach|upload|add\s+file|mode/i.test(label)) continue;
        if (mode === "apps") {
          const nonIconText = getButtonLabelWithoutIcons(btn);
          if (
            nonIconText &&
            !/^(?:send|build|run|submit|revise(?:\s+plan)?|send\s+feedback|update\s+plan|发送|提交|↑)$/i.test(nonIconText)
          ) {
            continue;
          }
        }
        return btn;
      }
    }

    // Structural fallback for AI Studio Build's icon-only circular/rounded upward-arrow submit button.
    // Strictly scoped to the immediate composer box around the input — NEVER scans ms-applet-generator-form
    // or page-level starter template chips (e.g. "Build an Android app").
    if (mode === "apps") {
      const composerBox = findTightAppsComposerBox(input);
      if (!composerBox) return null;
      const geomInput = document.getElementById("gb-bridge-user-input") || input;
      const inputRect = geomInput?.getBoundingClientRect?.() || null;
      const candidates = [];
      for (const btn of composerBox.querySelectorAll("button")) {
        if (btn.id === "gb-bridge-send-btn") continue;
        if (!isVisible(btn) || isButtonShowingStop(btn)) continue;
        if (
          btn.classList.contains("mode-selector-button") ||
          btn.classList.contains("ifl-button") ||
          btn.classList.contains("chevron-btn") ||
          btn.classList.contains("remove-file-button") ||
          btn.closest("ms-mode-selector, mat-select")
        ) {
          continue;
        }
        if (btn.closest(".bubble, [data-turn-role]")) continue;
        if (
          btn.closest(
            ".suggestions, .starter-prompts, .templates, .chips, mat-chip-set, mat-chip-listbox, .example-prompts, .prompt-suggestions, [role='listbox']"
          )
        ) {
          continue;
        }
        const rect = btn.getBoundingClientRect?.() || { left: 0, top: 0, width: 0, height: 0 };
        if (rect.width > 120 || rect.height > 72) continue;
        if (inputRect && rect.top > inputRect.bottom + 90) continue;

        const nonIconText = getButtonLabelWithoutIcons(btn);
        if (nonIconText && !/^(?:send|build|run|submit|发送|提交|↑)$/i.test(nonIconText)) continue;

        const ariaAndTitle = (
          (btn.getAttribute("aria-label") || "") +
          " " +
          (btn.getAttribute("title") || "") +
          " " +
          (btn.getAttribute("mattooltip") || "")
        ).trim();
        const rawTxt = (btn.innerText || btn.textContent || "").replace(/\s+/g, " ").trim();
        if (
          /^(?:\+|add|add_circle|add_circle_outline|attach_file|upload|mic|mic_none|keyboard_voice|graphic_eq|voice|default|plan|max|close|clear|cancel|delete|history|more_vert|settings|back|edit|copy|thumb_up|thumb_down)$/i.test(
            rawTxt
          )
        ) {
          continue;
        }
        if (
          /\b(?:add|attach|upload|insert|file|image|media|mic|microphone|voice|dictat|speech|audio|mode|model|setting|close|clear|back|feedback|thumb|copy|share|menu|template|example|suggestion)\b/i.test(
            ariaAndTitle
          )
        ) {
          continue;
        }
        const hasSendIcon =
          /^(?:arrow_upward|arrow_upward_alt|north|send|auto_awesome|bolt|play_arrow|subdirectory_arrow_left|↑)$/i.test(
            rawTxt
          ) || Boolean(btn.querySelector("svg, mat-icon"));
        if (!hasSendIcon) continue;
        candidates.push({ btn, left: rect.left || 0, top: rect.top || 0 });
      }
      if (candidates.length > 0) {
        candidates.sort((a, b) => b.left - a.left || b.top - a.top);
        return candidates[0].btn;
      }
    }

    return null;
  }

  function setComposerText(input, text, options = {}) {
    const normalized = String(text ?? "").replace(/\r\n/g, "\n");
    const preserveFocus = Boolean(options && options.preserveFocus);

    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      const proto =
        input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(input, normalized);
      else input.value = normalized;

      input.dispatchEvent(
        typeof InputEvent !== "undefined"
          ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: normalized })
          : new Event("input", { bubbles: true })
      );
      input.dispatchEvent(new Event("change", { bubbles: true }));
      if (!preserveFocus) {
        input.focus();
      }
      return true;
    }

    // Delegate contenteditable DIV inputs (e.g. AI Studio Build ms-autocomplete-textarea)
    // to MAIN-world page-main.js so execCommand/paste/InputEvent fire inside Angular's NgZone.
    try {
      const root = document.documentElement;
      root.removeAttribute("data-bridge-studio-prompt-ack");
      root.setAttribute(
        "data-bridge-studio-prompt-payload",
        JSON.stringify({ text: normalized, preserveFocus })
      );
      window.dispatchEvent(new CustomEvent("__bridge_set_studio_prompt"));
      const ack = root.getAttribute("data-bridge-studio-prompt-ack") || "";
      root.removeAttribute("data-bridge-studio-prompt-ack");
      window.__lastStudioPromptAck = ack || "no-listener";
      if (!Array.isArray(window.__studioPromptAckLog)) window.__studioPromptAckLog = [];
      window.__studioPromptAckLog.push({ inLen: normalized.length, ack: ack || "no-listener", ts: Date.now() });
      if (window.__studioPromptAckLog.length > 8) window.__studioPromptAckLog.shift();
      if (ack.startsWith("ok:")) {
        return true;
      }
    } catch (_) {}

    input.focus();
    let ok = false;
    try {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(input);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      if (typeof document.execCommand === "function") {
        ok = normalized === "" ? document.execCommand("delete", false) : document.execCommand("insertText", false, normalized);
      }
    } catch (_) {
      ok = false;
    }

    const afterExecText = (input.innerText || input.textContent || "").trim();
    if (!ok || (normalized ? !afterExecText : afterExecText.length > 0)) {
      input.textContent = normalized;
    }
    input.dispatchEvent(
      typeof InputEvent !== "undefined"
        ? new InputEvent("input", {
            bubbles: true,
            composed: true,
            inputType: normalized ? "insertText" : "deleteContentBackward",
            data: normalized || null,
          })
        : new Event("input", { bubbles: true, composed: true })
    );
    input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    return true;
  }

  function triggerKeyboardSubmit(input, mode = detectMode()) {
    input.focus();
    const isMac = /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "");
    if (mode === "apps") {
      // AI Studio Build composer submits on plain Enter (without Shift/Ctrl) or enclosing form submit
      const form = input.closest?.("form");
      if (form && typeof form.requestSubmit === "function") {
        try {
          form.requestSubmit();
          return;
        } catch (_) {}
      }
      for (const type of ["keydown", "keypress", "keyup"]) {
        input.dispatchEvent(
          new KeyboardEvent(type, {
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            which: 13,
            ctrlKey: false,
            metaKey: false,
            shiftKey: false,
            bubbles: true,
            cancelable: true,
          })
        );
      }
      return;
    }
    for (const type of ["keydown", "keypress", "keyup"]) {
      input.dispatchEvent(
        new KeyboardEvent(type, {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          which: 13,
          ctrlKey: !isMac,
          metaKey: isMac,
          bubbles: true,
          cancelable: true,
        })
      );
    }
  }

  function getNativeUserTurnElements(mode = detectMode()) {
    if (mode === "apps") {
      const chat = document.querySelector("ms-code-assistant-chat");
      if (!chat) return [];
      return Array.from(
        chat.querySelectorAll(".bubble.user, [data-turn-role='User' i], [data-turn-role='user' i]")
      ).filter((el) => !el.closest("#gb-bridge-chat-stage"));
    }
    return Array.from(document.querySelectorAll("[data-turn-role]")).filter((el) => {
      if (el.closest("#gb-bridge-chat-stage")) return false;
      const role = (el.getAttribute("data-turn-role") || "").toLowerCase();
      return role === "user";
    });
  }

  function getUserTurnCount(mode = detectMode()) {
    return getNativeUserTurnElements(mode).length;
  }

  function getLastUserTurnElement(mode = detectMode()) {
    const list = getNativeUserTurnElements(mode);
    return list.length > 0 ? list[list.length - 1] : null;
  }

  function getLastUserTurnRawText(mode = detectMode()) {
    const lastEl = getLastUserTurnElement(mode);
    if (!lastEl) return "";
    try {
      const extracted = extractStudioUserTurnText(lastEl);
      const raw = (lastEl.textContent || "").replace(/\s+/g, " ").trim();
      return extracted ? `${extracted}\n${raw}` : raw;
    } catch (_) {
      return (lastEl.textContent || "").replace(/\s+/g, " ").trim();
    }
  }

  function doesDomUserTurnMatchOutbound(
    mode,
    outboundText,
    baselineUserEl,
    baselineCount = 0,
    baselineUserCount = 0
  ) {
    const list = getNativeUserTurnElements(mode);
    const curEl = list.length > 0 ? list[list.length - 1] : null;
    if (!curEl || curEl === baselineUserEl) return false;
    if (baselineCount === 0 && baselineUserCount === 0 && list.length >= 2 && isConcreteExistingStudioUrl(mode)) {
      const modelTurnsNow = getModelTurnElements(mode);
      if (modelTurnsNow.length >= 1) {
        const lastExtracted = extractModelTurn(modelTurnsNow[modelTurnsNow.length - 1], true);
        if (lastExtracted.hasCompletedAppsDuration) return false;
      }
    }
    const trimmedOut = String(outboundText || "").trim();
    if (!trimmedOut) return true;
    const domCombined = getLastUserTurnRawText(mode);
    if (!domCombined) return false;

    const normSpace = (s) => String(s || "").replace(/\s+/g, " ").trim();
    const stripAlnumCjk = (s) => String(s || "").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

    const domNorm = normSpace(domCombined);
    const domStrip = stripAlnumCjk(domCombined);
    if (/@@MCP-RESULT@@/i.test(trimmedOut)) {
      return /@@MCP-RESULT@@|mcpresult/i.test(domCombined) || domStrip.includes("mcpresult");
    }

    const reqMatch = trimmedOut.match(/User request:\s*([\s\S]+)$/i);
    const corePrompt = reqMatch ? reqMatch[1].trim() : trimmedOut;
    const coreStrip = stripAlnumCjk(corePrompt);
    if (coreStrip.length > 0) {
      const headProbe = coreStrip.slice(0, 42);
      const tailProbe = coreStrip.slice(-42);
      return domStrip.includes(headProbe) || domStrip.includes(tailProbe);
    }
    const coreNorm = normSpace(corePrompt);
    return coreNorm.length > 0 ? domNorm.includes(coreNorm.slice(0, 42)) : true;
  }

  function detectStudioErrorBannerText(runRef = null) {
    const preAlerts = runRef?.preExistingAlerts || null;
    const preChatChildren = runRef?.preExistingChatChildren || null;
    const nodes = document.querySelectorAll(
      "mat-snack-bar-container, simple-snack-bar, .mat-mdc-snack-bar-label, [role='alert'], mat-dialog-container"
    );
    for (const el of nodes) {
      if (!isVisible(el)) continue;
      if (preAlerts && el.tagName?.toLowerCase() !== "mat-dialog-container" && preAlerts.has(el)) continue;
      if (el.closest(".bubble, [data-turn-role]")) continue;
      const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      if (!txt) continue;
      if (/rename\s+app|edit\s+app\s+name/i.test(txt)) continue;
      if (
        /rate\s*limit|quota|resource\s*exhausted|\b429\b|too\s*many\s*requests|api\s*key|permission\s*denied|something\s*went\s*wrong|internal\s*error|failed\s*to\s*generate/i.test(
          txt
        )
      ) {
        return txt.slice(0, 280);
      }
    }
    // Inspect ONLY newly inserted children in AI Studio Build chat (never re-trigger on historical error cards from yesterday/prior turns!)
    try {
      const chat = document.querySelector("ms-code-assistant-chat");
      if (chat) {
        const tc = chat.querySelector(".turn-container") || chat;
        const rawChildren = Array.from(tc.children);
        const candidateEls = preChatChildren
          ? rawChildren.filter((el) => !preChatChildren.has(el)).reverse()
          : rawChildren.slice(-1);
        for (const el of candidateEls) {
          if (!isVisible(el)) continue;
          const clone = el.cloneNode(true);
          clone.querySelectorAll?.(".bubble.user, [data-turn-role='user'], .user-bubble")?.forEach((n) => n.remove());
          const txt = (clone.textContent || "").replace(/\s+/g, " ").trim();
          if (!txt) continue;
          const m = txt.match(
            /(?:Link an API key to continue[\s\S]{0,220}|You[’']ve reached your [^.!?\n]{0,160}limit[^.!?\n]{0,160}(?:\(resets in [^)]+\))?|Quota limits exceeded[^.!?\n]{0,180})/i
          );
          if (m) return m[0].replace(/\s+/g, " ").trim().slice(0, 280);
          break;
        }
      }
    } catch (_) {}
    return "";
  }

  function getSendButtonDisabledReason(btn) {
    if (!btn) return "";
    try {
      const descIds = String(btn.getAttribute("aria-describedby") || "")
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const id of descIds) {
        const el = document.getElementById(id);
        const txt = String(el?.textContent || "").replace(/\s+/g, " ").trim();
        if (txt) return txt;
      }
      for (const attr of ["mattooltip", "title", "data-tooltip"]) {
        const txt = String(btn.getAttribute(attr) || "").replace(/\s+/g, " ").trim();
        if (txt) return txt;
      }
    } catch (_) {}
    return "";
  }

  function isQuotaDisabledReason(reason) {
    return /\b(daily\s+quota|quota\s+limit|rate\s+limit|usage\s+limit|limit\s+reached|out\s+of\s+quota|quota\s+exceeded)\b|今日额度|每日配额|额度已用完|配额已用完/i.test(
      String(reason || "")
    );
  }

  function diagnoseExactStudioBlocker(mode, elapsedMs, userTurnAccepted, runRef = null) {
    const curModel = detectCurrentModel(mode) || "当前模型";
    const banner = detectStudioErrorBannerText(runRef);
    if (banner) {
      if (/reached your .* limit|quota|rate[- ]?limit|resets in/i.test(banner)) {
        return `Google AI Ultra 配额已达上限（${curModel}）：${banner}`;
      }
      return `AI Studio 页面报错（${curModel}）：${banner}`;
    }
    if (/accounts\.google\.com|\/signin/i.test(location.href || "")) {
      return "Google 登录态已过期（页面已跳转至登录页），请在宿主浏览器重新登录。";
    }
    const openDlg = document.querySelector("mat-dialog-container, .cdk-overlay-container [role='dialog']");
    if (openDlg && isVisible(openDlg)) {
      const dlgHeading =
        (openDlg.querySelector("h1, h2, h3, [mat-dialog-title], .mat-mdc-dialog-title")?.textContent || openDlg.textContent || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 90) || "未知弹窗";
      return `AI Studio 页面被弹窗遮挡阻塞（"${dlgHeading}"），导致无法发送或开始生成。`;
    }
    const inp = findComposerInput(mode);
    const draftLen = inp ? readInputDraft(inp).trim().length : -1;
    const btn = findSendButton(mode);
    const btnDisabledReason = btn && !isButtonEnabled(btn) ? getSendButtonDisabledReason(btn) : "";
    const btnState = !btn ? "未找到发送按钮" : isButtonEnabled(btn) ? "发送按钮可用" : "发送按钮处于禁用状态";
    const sec = Math.round(elapsedMs / 1000);
    if (!userTurnAccepted) {
      if (btn && !isButtonEnabled(btn) && isQuotaDisabledReason(btnDisabledReason)) {
        return `AI Studio 今日额度已用完（模型=${curModel}，原提示："${btnDisabledReason}"）。请等待额度重置，或切换其他模型/账号。`;
      }
      if (draftLen > 0 && btn && !isButtonEnabled(btn)) {
        const reasonHint = btnDisabledReason ? `原提示="${btnDisabledReason}"` : "可能处于额度锁定或缺少 API Key";
        return `消息未能送出（${sec}s）：AI Studio ${btnState}（模型=${curModel}，${reasonHint}，输入框仍有 ${draftLen} 字未发出）。`;
      }
      if (draftLen > 0) {
        return `消息未能送出（${sec}s）：点击发送后 AI Studio 未接收消息（模型=${curModel}，${btnState}，输入框残留 ${draftLen} 字，tabHidden=${document.hidden}）。`;
      }
      return `AI Studio 未接收发送请求（${sec}s，模型=${curModel}，${btnState}，输入框=${inp ? "已就绪" : "未找到"}，tabHidden=${document.hidden}）。`;
    }
    return `AI Studio 已接收消息上屏，但模型（${curModel}）等待 ${sec}s 仍未返回任何思考或文本（Google 上游队列拥塞或流响应中断）。`;
  }

  function isAppsComposerSubtree(el) {
    if (!el || el.nodeType !== 1) return true;
    if (
      el.matches?.(
        ".input-container, .prompt-input-container, .chat-input-container, .composer-container, form, ms-applet-generator-form, header, nav, .chat-header, .toolbar"
      )
    ) {
      return true;
    }
    return Boolean(el.querySelector?.("textarea, [contenteditable='true'], ms-applet-generator-form"));
  }

  function hasAppsModelSignals(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === "gb-bridge-chat-stage" || el.closest?.("#gb-bridge-chat-stage")) return false;
    return Boolean(
      el.querySelector?.(
        ".turn:not(.input), .turn-header, .loading-line-container, .loading-text, .thinking, .running-spinner, ms-cmark-node, ms-thought-chunk, ms-expandable-turn, mat-expansion-panel, ms-code-block, .v4-prose-markdown, .compact-markdown, .initial-working-trace, ms-thinking-mark, .markdown, .model-response"
      ) ||
        el.matches?.(
          "ms-cmark-node, ms-thought-chunk, ms-expandable-turn, .v4-prose-markdown, .compact-markdown, .markdown, .model-response"
        )
    );
  }

  function findTrailingUnbubbledModelTurn(chat, afterUserEl, beforeUserEl = null) {
    if (!chat || !afterUserEl) return null;
    // Walk up through ms-console-turn -> .turn.input -> .turn-group -> .turn-container (up to 6 levels)
    let anchor = afterUserEl;
    for (let depth = 0; depth < 6 && anchor && anchor !== chat; depth++) {
      let sib = anchor.nextElementSibling;
      while (sib) {
        if (beforeUserEl && (sib === beforeUserEl || sib.contains(beforeUserEl))) return null;
        if (
          beforeUserEl &&
          !(sib.compareDocumentPosition(beforeUserEl) & Node.DOCUMENT_POSITION_FOLLOWING)
        ) {
          return null;
        }
        if (
          sib.id !== "gb-bridge-chat-stage" &&
          !isAppsComposerSubtree(sib) &&
          !sib.classList?.contains("input") &&
          !sib.matches?.(".bubble.user") &&
          !sib.querySelector?.(".bubble.user")
        ) {
          if (sib.classList?.contains("turn") || hasAppsModelSignals(sib)) return sib;
        }
        sib = sib.nextElementSibling;
      }
      anchor = anchor.parentElement;
    }
    return null;
  }

  function collectAppsTurnNodes(chat) {
    if (!chat) return [];
    const nowTs = Date.now();
    if (
      cachedAppsTurnNodes &&
      cachedAppsTurnNodesChat === chat &&
      cachedAppsTurnNodesSeq === chatTurnsMutationSeq &&
      nowTs - cachedAppsTurnNodesAt < 140
    ) {
      return cachedAppsTurnNodes;
    }

    let result = [];
    // 1) Explicit data-turn-role elements inside Build chat
    const roleTurns = Array.from(chat.querySelectorAll("[data-turn-role]"));
    if (roleTurns.length > 0) {
      result = roleTurns
        .map((el) => {
          const r = (el.getAttribute("data-turn-role") || "").toLowerCase();
          return {
            role: r === "user" ? "user" : "assistant",
            el,
          };
        })
        .filter((item) => item.el && !isAppsComposerSubtree(item.el));
    } else {
      // 2) Collect all .bubble elements in exact DOM order, AND check the tail .bubble.user anchors
      //    for any active model response rendered without a .bubble class yet.
      const allBubbles = Array.from(chat.querySelectorAll(".bubble")).filter((b) => !isAppsComposerSubtree(b));
      if (allBubbles.length > 0) {
        const items = [];
        const seenModelEls = new Set();
        const tailCheckFloor = Math.max(0, allBubbles.length - 3);
        for (let i = 0; i < allBubbles.length; i++) {
          const b = allBubbles[i];
          const isUser = b.classList.contains("user");
          if (isUser) {
            items.push({ role: "user", el: b });
          } else {
            const hostTurn = b.closest(".turn:not(.input)");
            const modelEl = hostTurn && !hostTurn.querySelector(".bubble.user") ? hostTurn : b;
            if (!seenModelEls.has(modelEl)) {
              seenModelEls.add(modelEl);
              items.push({ role: "assistant", el: modelEl });
            }
          }

          if (isUser && i >= tailCheckFloor) {
            const nextBubble = allBubbles[i + 1] || null;
            const nextIsModelBubble = nextBubble && !nextBubble.classList.contains("user");
            if (!nextIsModelBubble) {
              const unbubbled = findTrailingUnbubbledModelTurn(chat, b, nextBubble);
              if (unbubbled && !seenModelEls.has(unbubbled)) {
                seenModelEls.add(unbubbled);
                items.push({ role: "assistant", el: unbubbled });
              }
            }
          }
        }
        result = items;
      }
    }

    cachedAppsTurnNodes = result;
    cachedAppsTurnNodesChat = chat;
    cachedAppsTurnNodesSeq = chatTurnsMutationSeq;
    cachedAppsTurnNodesAt = nowTs;
    return result;
  }

  function getModelTurnElements(mode = detectMode()) {
    if (mode === "apps") {
      const chat = document.querySelector("ms-code-assistant-chat");
      if (!chat) return [];
      const nodes = collectAppsTurnNodes(chat)
        .filter((item) => item.role === "assistant")
        .map((item) => item.el);
      if (nodes.length <= 1) return nodes;
      // O(N) parent-walk deduplication instead of O(N^2) .contains() matrix
      const nodeSet = new Set(nodes);
      return nodes.filter((el) => {
        let p = el.parentElement;
        while (p && p !== chat) {
          if (nodeSet.has(p)) return false;
          p = p.parentElement;
        }
        return true;
      });
    }

    return Array.from(document.querySelectorAll("[data-turn-role]")).filter((el) => {
      const role = (el.getAttribute("data-turn-role") || "").toLowerCase();
      return role === "model" || role === "assistant" || role === "bot";
    });
  }

  function dismissAnyOverlay() {
    const backdrop = document.querySelector(".cdk-overlay-backdrop");
    if (backdrop) backdrop.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  }

  async function ensureChatRunSettingsOpen() {
    const existing = document.querySelector("ms-run-settings, ms-prompt-run-settings");
    if (existing && isVisible(existing)) return false;

    const toggleBtn = document.querySelector(
      "ms-prompt-run-settings-switcher button, button[aria-label*='Run settings' i], ms-playground-toolbar button[aria-label*='settings' i]"
    );
    if (toggleBtn && isVisible(toggleBtn)) {
      toggleBtn.click();
      await sleep(360);
      return true;
    }
    return false;
  }

  async function disableTemporaryChatInDom() {
    const mode = detectMode();
    if (mode !== "chat" || !detectTemporaryChat(mode)) {
      return getStatusPayload();
    }

    const moreBtn =
      document.querySelector('ms-playground-toolbar button[aria-label="View more actions" i]') ||
      Array.from(document.querySelectorAll("ms-playground-toolbar button")).find((b) =>
        /more_vert/i.test(b.textContent || "")
      );
    if (!moreBtn || !isVisible(moreBtn)) {
      throw new Error("Could not find Playground toolbar menu button to disable Temporary chat");
    }

    moreBtn.click();
    await sleep(280);

    const toggleItem =
      document.querySelector('.cdk-overlay-container button[aria-label="Toggle temporary chat" i]') ||
      Array.from(document.querySelectorAll(".cdk-overlay-container [role='menuitem'], .cdk-overlay-container button")).find(
        (b) => /Temporary chat/i.test(b.textContent || "")
      );

    if (!toggleItem) {
      dismissAnyOverlay();
      throw new Error("Could not find 'Temporary chat' option in toolbar menu");
    }

    toggleItem.click();
    await sleep(340);

    // Handle confirmation dialog if AI Studio prompts before leaving Temporary chat
    const dlg = document.querySelector("mat-dialog-container");
    if (dlg && isVisible(dlg)) {
      const dlgBtns = Array.from(dlg.querySelectorAll("button")).filter(isVisible);
      const confirmBtn =
        dlgBtns.find((b) =>
          /\b(turn off|disable|continue|confirm|discard|new chat|ok|yes|确定|关闭|继续)\b/i.test(
            (b.textContent || "").trim()
          )
        ) ||
        dlg.querySelector("button.ms-button-primary, button[color='primary'], button.mdc-button--unelevated");
      if (confirmBtn) {
        confirmBtn.click();
        await sleep(420);
      }
    }

    if (document.querySelector(".cdk-overlay-backdrop")) {
      dismissAnyOverlay();
      await sleep(120);
    }

    // Wait until Angular finishes resetting Temporary chat route and remounting the composer input
    const settleStart = Date.now();
    while (Date.now() - settleStart < 3500) {
      if (!detectTemporaryChat("chat") && findComposerInput("chat")) {
        break;
      }
      await sleep(160);
    }
    await sleep(260);
    updateFloatingBar();
    return getStatusPayload();
  }

  let appsModelDiscoverPromise = null;
  let cachedAppsModelsAt = 0;
  chrome.storage?.local?.get(["cachedAppsModels", "cachedAppsModelsAt", "cachedChatModels"], (res) => {
    if (Array.isArray(res?.cachedAppsModels) && res.cachedAppsModels.length > 0) cachedAppsModels = Array.from(new Set(res.cachedAppsModels.map(cleanModelLabel).filter(Boolean)));
    if (typeof res?.cachedAppsModelsAt === "number") cachedAppsModelsAt = res.cachedAppsModelsAt;
    if (Array.isArray(res?.cachedChatModels) && res.cachedChatModels.length > 0) cachedChatModels = res.cachedChatModels;
  });
  async function discoverAppsModelsInDom(force = false) {
    if (appsModelDiscoverPromise) return appsModelDiscoverPromise;
    if (detectMode() !== "apps" || activeRun) return cachedAppsModels;
    if (!force && cachedAppsModelsAt > 0 && Date.now() - cachedAppsModelsAt < 10 * 60 * 1000) return cachedAppsModels;
    appsModelDiscoverPromise = (async () => {
      let openedSidebar = false;
      try {
        let modelSelect = document.querySelector("mat-select[aria-label='Select the model for chat' i]");
        if (!modelSelect || !isVisible(modelSelect)) {
          const settingsBtn = document.querySelector("button.page-settings-button, button[aria-label='App settings' i], button[aria-label='Settings']:not(.trigger-button):not(.mat-mdc-menu-trigger)");
          if (!settingsBtn || !isVisible(settingsBtn)) return cachedAppsModels;
          settingsBtn.click();
          openedSidebar = true;
          await sleep(420);
          modelSelect = document.querySelector("mat-select[aria-label='Select the model for chat' i], ms-sliding-right-panel mat-select");
        }
        if (!modelSelect) return cachedAppsModels;
        modelSelect.click();
        await sleep(320);
        const options = Array.from(document.querySelectorAll("mat-option, .cdk-overlay-container [role='option']"));
        const discovered = [];
        for (const opt of options) {
          const optNameEl = opt.querySelector(".model-name-text, .mdc-list-item__primary-text");
          const clean = cleanModelLabel(optNameEl ? optNameEl.textContent || "" : opt.textContent || "");
          if (clean) discovered.push(clean);
        }
        dismissAnyOverlay();
        await sleep(120);
        if (discovered.length > 0) {
          cachedAppsModels = Array.from(new Set(discovered));
          cachedAppsModelsAt = Date.now();
          chrome.storage?.local?.set({ cachedAppsModels, cachedAppsModelsAt });
          try { reportStatus(); } catch (_) {}
        }
      } catch (_) {
      } finally {
        if (openedSidebar) {
          const closeBtn = document.querySelector("button[aria-label='Close panel']");
          if (closeBtn && isVisible(closeBtn)) closeBtn.click();
        }
        appsModelDiscoverPromise = null;
      }
      return cachedAppsModels;
    })();
    return appsModelDiscoverPromise;
}
  setTimeout(() => { discoverAppsModelsInDom(false).catch(() => {}); }, 4500);

  async function selectModelInDom(targetModelName) {
    const targetLower = String(targetModelName || "").trim().toLowerCase();
    if (!targetLower) throw new Error("Empty model name");

    const mode = detectMode();
    const closeWelcome = document.querySelector("mat-dialog-container button[aria-label='Close dialog']");
    if (closeWelcome && isVisible(closeWelcome)) {
      closeWelcome.click();
      await sleep(240);
    }

    if (mode === "apps") {
      let modelSelect = document.querySelector("mat-select[aria-label='Select the model for chat' i]");
      let openedSidebar = false;
      if (!modelSelect || !isVisible(modelSelect)) {
        const settingsBtn = document.querySelector(
          "button.page-settings-button, button[aria-label='App settings' i], button[aria-label='Settings']:not(.trigger-button):not(.mat-mdc-menu-trigger)"
        );
        if (!settingsBtn) throw new Error("Could not find App Settings button in Build page");
        settingsBtn.click();
        openedSidebar = true;
        await sleep(450);
        modelSelect = document.querySelector(
          "mat-select[aria-label='Select the model for chat' i], ms-sliding-right-panel mat-select"
        );
      }

      if (!modelSelect) {
        if (openedSidebar) document.querySelector("button[aria-label='Close panel']")?.click();
        throw new Error("Could not find model selector in Build settings");
      }

      modelSelect.click();
      await sleep(360);

      const options = Array.from(document.querySelectorAll("mat-option, .cdk-overlay-container [role='option']"));
      const discovered = [];
      let matchedEl = null;

      for (const opt of options) {
        const optNameEl = opt.querySelector(".model-name-text, .mdc-list-item__primary-text");
        const clean = cleanModelLabel(optNameEl ? optNameEl.textContent || "" : opt.textContent || "");
        if (clean) discovered.push(clean);
        if (clean.toLowerCase() === targetLower) matchedEl = opt;
      }
      if (!matchedEl) {
        const stripVer = (v) => String(v || "").toLowerCase().replace(/^gemini\s+4\s+/i, "gemini ").trim();
        const normTarget = stripVer(targetLower);
        matchedEl =
          options.find((opt) => {
            const optNameEl = opt.querySelector(".model-name-text, .mdc-list-item__primary-text");
            const cLbl = cleanModelLabel(optNameEl ? optNameEl.textContent || "" : opt.textContent || "").toLowerCase();
            return cLbl.includes(targetLower) || stripVer(cLbl) === normTarget || stripVer(cLbl).includes(normTarget);
          }) || null;
      }
      if (discovered.length > 0) {
        cachedAppsModels = Array.from(new Set(discovered));
        chrome.storage?.local?.set({ cachedAppsModels, cachedAppsModelsAt: Date.now() });
      }

      if (!matchedEl) {
        dismissAnyOverlay();
        await sleep(150);
        if (openedSidebar) document.querySelector("button[aria-label='Close panel']")?.click();
        throw new Error(`Model not found: ${targetModelName}`);
      }

      const matchedNameEl = matchedEl.querySelector(".model-name-text, .mdc-list-item__primary-text");
      const chosenClean =
        cleanModelLabel(matchedNameEl ? matchedNameEl.textContent || "" : matchedEl.textContent || "") ||
        cleanModelLabel(targetModelName);
      matchedEl.click();
      await sleep(220);

      if (modelSelect.getAttribute("aria-expanded") === "true" || document.querySelector(".cdk-overlay-backdrop")) {
        dismissAnyOverlay();
        await sleep(140);
      }

      if (openedSidebar) {
        const closeBtn = document.querySelector("button[aria-label='Close panel']");
        if (closeBtn && isVisible(closeBtn)) closeBtn.click();
        await sleep(140);
      }

      cachedAppsModel = chosenClean;
      explicitAppsModelOverride = chosenClean;
      explicitAppsModelTurnBaseline = getModelTurnElements("apps").length;
      chrome.storage?.local?.set({ cachedAppsModel: chosenClean });
      return {
        ...getStatusPayload(),
        model: chosenClean,
      };
    }

    if (mode === "chat") {
      await ensureChatRunSettingsOpen();
      const card = document.querySelector("button.model-selector-card, ms-model-selector button");
      if (!card) throw new Error("Could not find model selector card in Playground");
      card.click();
      await sleep(420);

      const scanRows = () => {
        const rows = Array.from(document.querySelectorAll("ms-model-carousel-row"));
        const names = [];
        let exactBtn = null;
        let partialBtn = null;
        for (const r of rows) {
          const clean = cleanModelLabel(r.textContent || "");
          if (clean) names.push(clean);
          const btn = r.querySelector("button.content-button") || r.querySelector("button") || r;
          if (clean.toLowerCase() === targetLower && !exactBtn) exactBtn = btn;
          else if (clean.toLowerCase().includes(targetLower) && !partialBtn) partialBtn = btn;
        }
        if (names.length > 0) cachedChatModels = Array.from(new Set(names));
        return exactBtn || partialBtn;
      };

      let targetBtn = scanRows();
      if (!targetBtn) {
        const allChip = Array.from(document.querySelectorAll("button.ms-button-filter-chip")).find(
          (b) => (b.textContent || "").trim().toLowerCase() === "all"
        );
        if (allChip) {
          allChip.click();
          await sleep(300);
          targetBtn = scanRows();
        }
      }

      if (!targetBtn) {
        dismissAnyOverlay();
        throw new Error(`Model not found in Playground: ${targetModelName}`);
      }

      targetBtn.click();
      await sleep(350);

      await refreshChatThinkingOptions();
      return getStatusPayload();
    }

    throw new Error("AI Studio page is not ready");
  }

  async function refreshChatThinkingOptions() {
    const thinkSel = document.querySelector("mat-select[aria-label='Thinking Level' i]");
    if (!thinkSel || !isVisible(thinkSel)) {
      cachedChatSubModes = [];
      return;
    }
    thinkSel.click();
    await sleep(260);
    const opts = Array.from(document.querySelectorAll("mat-option, .cdk-overlay-container [role='option']"));
    const labels = opts
      .map((o) => cleanSubModeLabel(o.textContent || ""))
      .filter((x) => x && !/^minimal$/i.test(x));
    if (labels.length > 0) {
      cachedChatSubModes = normalizeChatSubModeList(labels);
    }
    dismissAnyOverlay();
    await sleep(140);
  }

  async function selectSubModeInDom(targetSubMode) {
    let normTarget = String(targetSubMode || "").trim().toLowerCase();
    if (normTarget === "xhigh" || normTarget === "x-high") normTarget = "extra high";

    const mode = detectMode();

    if (mode === "apps") {
      const btn = document.querySelector(
        "ms-code-assistant-chat button.mode-selector-button, ms-applet-generator-form button.mode-selector-button, button.mode-selector-button, ms-mode-selector button"
      );
      if (!btn) throw new Error("Mode selector button not found in Build page");

      const baseTarget = normTarget.replace(/\s+mode$/, "");
      const targetCanonical = /^max$/i.test(baseTarget) ? "Max" : /^plan$/i.test(baseTarget) ? "Plan" : "Default";
      const targetIdx = targetCanonical === "Max" ? 2 : targetCanonical === "Plan" ? 1 : 0;
      const targetRatio = targetIdx === 0 ? 0.06 : targetIdx === 1 ? 0.5 : 0.94;

      const getVisibleModePopover = () => {
        const pop = document.querySelector(".cdk-overlay-container .mode-popover");
        return pop && isVisible(pop) ? pop : null;
      };
      const closeAppsModePopover = async () => {
        dismissAnyOverlay();
        await sleep(70);
        if (getVisibleModePopover() && isVisible(btn)) {
          btn.click();
          await sleep(110);
        }
      };

      if (detectSubMode("apps").toLowerCase() === targetCanonical.toLowerCase()) {
        if (getVisibleModePopover()) await closeAppsModePopover();
        return getStatusPayload();
      }

      if (!getVisibleModePopover()) {
        btn.click();
      }

      let overlayRoot = null;
      let rangeInput = null;
      let sliderHost = null;
      let items = [];

      for (let attempt = 0; attempt < 8; attempt++) {
        await sleep(attempt === 0 ? 220 : 120);
        const pop = getVisibleModePopover();
        const overlays = Array.from(document.querySelectorAll(".cdk-overlay-container .cdk-overlay-pane")).filter((el) =>
          isVisible(el)
        );
        overlayRoot = pop || overlays[overlays.length - 1] || document.querySelector(".cdk-overlay-container");
        if (overlayRoot) {
          rangeInput = overlayRoot.querySelector('input[type="range"]');
          sliderHost = overlayRoot.querySelector('mat-slider, [role="slider"], .mdc-slider, .mode-rail') || rangeInput;
          items = Array.from(
            overlayRoot.querySelectorAll("[role='menuitem'], [role='menuitemradio'], [role='option'], button")
          ).filter((el) => isVisible(el));
        }
        if (rangeInput || sliderHost || items.length > 0) break;
      }

      // Strategy 1: AI Studio Build 3-step slider popup (Default — Plan — Max)
      if (overlayRoot && (rangeInput || sliderHost || overlayRoot.querySelector("button.mode-stop"))) {
        const stopBtns = Array.from(overlayRoot.querySelectorAll("button.mode-stop"));
        const targetStopBtn = stopBtns.find((b) => {
          const lblEl = b.querySelector(".mode-stop-label") || b;
          const t = cleanSubModeLabel(lblEl.textContent || "").replace(/^block\s+/i, "").trim();
          return new RegExp(`^${targetCanonical}$`, "i").test(t);
        });

        if (
          targetStopBtn &&
          (targetStopBtn.hasAttribute("data-off") ||
            targetStopBtn.getAttribute("aria-disabled") === "true" ||
            targetStopBtn.disabled)
        ) {
          const calloutTxt = (overlayRoot.querySelector(".mode-callout")?.textContent || "")
            .replace(/\s+/g, " ")
            .trim();
          await closeAppsModePopover();
          throw new Error(
            `MAX_LOCKED_NEW_APP_ONLY: ${
              calloutTxt || `${targetCanonical} mode is only available in new apps in AI Studio Build.`
            }`
          );
        }

        // 1a. Click dedicated button.mode-stop (or leaf label)
        if (targetStopBtn) {
          targetStopBtn.click();
          await sleep(160);
        } else {
          const labelNodes = Array.from(overlayRoot.querySelectorAll("button, span, div, label")).filter((el) => {
            if (!isVisible(el) || el.children.length > 0) return false;
            const t = cleanSubModeLabel(el.textContent || "");
            return new RegExp(`^${targetCanonical}$`, "i").test(t);
          });
          if (labelNodes.length > 0) {
            labelNodes[0].click();
            await sleep(150);
          }
        }

        // 1b. Set native <input type="range"> value + dispatch Angular-compatible events if needed
        if (detectSubMode("apps").toLowerCase() !== targetCanonical.toLowerCase() && rangeInput) {
          const minV = Number.isFinite(Number(rangeInput.min)) && rangeInput.min !== "" ? Number(rangeInput.min) : 0;
          const maxV = Number.isFinite(Number(rangeInput.max)) && rangeInput.max !== "" ? Number(rangeInput.max) : 2;
          const targetVal = maxV === 2 && minV === 0 ? targetIdx : minV + (maxV - minV) * (targetIdx / 2);
          const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
          if (nativeSetter) {
            nativeSetter.call(rangeInput, String(targetVal));
          } else {
            rangeInput.value = String(targetVal);
          }
          rangeInput.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
          rangeInput.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
          await sleep(160);
        }

        // 1c. Fallback pointer click directly on slider track at exact stop position (0 / 0.5 / 1)
        if (detectSubMode("apps").toLowerCase() !== targetCanonical.toLowerCase() && sliderHost) {
          const rect = sliderHost.getBoundingClientRect();
          if (rect.width > 10 && rect.height > 4) {
            const clientX = Math.round(rect.left + rect.width * targetRatio);
            const clientY = Math.round(rect.top + rect.height / 2);
            const evInit = { bubbles: true, cancelable: true, composed: true, clientX, clientY, button: 0, buttons: 1 };
            sliderHost.dispatchEvent(new PointerEvent("pointerdown", { ...evInit, pointerId: 1, pointerType: "mouse" }));
            sliderHost.dispatchEvent(new MouseEvent("mousedown", evInit));
            sliderHost.dispatchEvent(new PointerEvent("pointerup", { ...evInit, buttons: 0, pointerId: 1, pointerType: "mouse" }));
            sliderHost.dispatchEvent(new MouseEvent("mouseup", { ...evInit, buttons: 0 }));
            sliderHost.dispatchEvent(new MouseEvent("click", { ...evInit, buttons: 0 }));
            await sleep(180);
          }
        }

        const calloutTxt = (overlayRoot.querySelector(".mode-callout")?.textContent || "")
          .replace(/\s+/g, " ")
          .trim();
        cachedAppsSubModes = ["Default", "Plan", "Max"];
        await closeAppsModePopover();
        await sleep(100);
        const actualSub = detectSubMode("apps");
        if (actualSub.toLowerCase() !== targetCanonical.toLowerCase()) {
          if (/only\s+available\s+in\s+new\s+apps/i.test(calloutTxt)) {
            throw new Error(`MAX_LOCKED_NEW_APP_ONLY: ${calloutTxt}`);
          }
          throw new Error(
            calloutTxt
              ? `Could not switch Build mode to ${targetCanonical}: ${calloutTxt}`
              : `Could not switch Build mode to ${targetCanonical} (stayed in ${actualSub})`
          );
        }
        return getStatusPayload();
      }

      // Strategy 2: Legacy dropdown menu items fallback
      const discovered = [];
      let exactMatch = null;
      let prefixMatch = null;
      let wordMatch = null;

      for (const item of items) {
        const rawFull = cleanSubModeLabel(item.innerText || item.textContent || "");
        if (!rawFull) continue;
        const firstLine = String(item.innerText || item.textContent || "")
          .split(/\r?\n/)
          .map((l) => cleanSubModeLabel(l))
          .find((l) => l && !/^(?:bolt|spark|auto_awesome|rocket_launch|diamond|psychology|checklist|tune|star|upgrade|lock|check|verified)$/i.test(l)) || rawFull;
        const strippedTitle = firstLine
          .replace(/^(?:bolt|spark|auto_awesome|rocket_launch|diamond|psychology|checklist|tune|star|upgrade|lock)\s+/i, "")
          .trim();
        const shortName = strippedTitle
          .split(/\s+(?:Create|Make|Fast|Deep|Best|Build|Full|Autonomous|Ultra|Standard|Draft|Plan\s+before|Complex)\b/i)[0]
          .trim();
        const normalizedShort =
          /^max(?:\s+mode)?$/i.test(shortName)
            ? "Max"
            : /^plan(?:\s+mode)?$/i.test(shortName)
            ? "Plan"
            : /^default(?:\s+mode)?$/i.test(shortName)
            ? "Default"
            : shortName;
        if (normalizedShort) discovered.push(normalizedShort);

        const lowerShort = normalizedShort.toLowerCase();
        const lowerTitle = strippedTitle.toLowerCase();
        const lowerFull = rawFull.toLowerCase();
        if (lowerShort === normTarget || lowerShort === baseTarget || lowerShort.replace(/\s+mode$/, "") === baseTarget) {
          exactMatch = item;
        } else if (!prefixMatch && (lowerShort.startsWith(baseTarget) || lowerTitle.startsWith(baseTarget))) {
          prefixMatch = item;
        } else if (
          !wordMatch &&
          baseTarget &&
          new RegExp(`\\b${baseTarget.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lowerFull)
        ) {
          wordMatch = item;
        }
      }
      if (discovered.length > 0) cachedAppsSubModes = Array.from(new Set(discovered));

      const chosen = exactMatch || prefixMatch || wordMatch;
      if (!chosen) {
        dismissAnyOverlay();
        const seenInfo = discovered.length > 0 ? ` (seen: ${Array.from(new Set(discovered)).slice(0, 6).join(", ")})` : " (menu did not open)";
        throw new Error(`Build mode option not found: ${targetSubMode}${seenInfo}`);
      }
      chosen.click();
      await sleep(240);
      return getStatusPayload();
    }

    if (mode === "chat") {
      await ensureChatRunSettingsOpen();
      const thinkSel = document.querySelector("mat-select[aria-label='Thinking Level' i]");
      if (!thinkSel || !isVisible(thinkSel)) {
        throw new Error("Current model does not expose a Thinking level selector");
      }
      thinkSel.click();
      await sleep(320);

      const opts = Array.from(document.querySelectorAll("mat-option, .cdk-overlay-container [role='option']"));
      const labels = [];
      let exactOpt = null;

      for (const o of opts) {
        const clean = cleanSubModeLabel(o.textContent || "");
        if (clean && !/^minimal$/i.test(clean)) labels.push(clean);
        if (clean.toLowerCase() === normTarget) {
          exactOpt = o;
        }
      }
      if (labels.length > 0) cachedChatSubModes = normalizeChatSubModeList(labels);

      if (!exactOpt) {
        dismissAnyOverlay();
        throw new Error(`Thinking level "${targetSubMode}" not available (options: ${labels.join(", ")})`);
      }

      exactOpt.click();
      await sleep(220);
      return getStatusPayload();
    }

    throw new Error("Page is not ready to switch thinking level");
  }

  async function setNativeToolInDom(toolKey, desiredEnabled) {
    const mode = detectMode();
    if (mode !== "chat") {
      throw new Error("Native Google Search / URL / Code tools are only available in Playground (Chat) mode");
    }
    const aria = NATIVE_TOOL_ARIA[toolKey];
    if (!aria) throw new Error(`Unknown native tool: ${toolKey}`);

    await ensureChatRunSettingsOpen();

    let sw = document.querySelector(
      `ms-run-settings button[aria-label="${aria}" i], ms-prompt-run-settings button[aria-label="${aria}" i], button.mdc-switch[aria-label="${aria}" i]`
    );
    if (!sw || !isVisible(sw)) {
      const expandToolsBtn = document.querySelector('button[aria-label="Expand or collapse tools" i]');
      if (expandToolsBtn && isVisible(expandToolsBtn)) {
        expandToolsBtn.click();
        await sleep(280);
        sw = document.querySelector(
          `ms-run-settings button[aria-label="${aria}" i], ms-prompt-run-settings button[aria-label="${aria}" i], button.mdc-switch[aria-label="${aria}" i]`
        );
      }
    }

    if (!sw) throw new Error(`Could not locate "${aria}" toggle in AI Studio`);
    if (sw.disabled || sw.classList.contains("mdc-switch--disabled")) {
      throw new Error(`"${aria}" is disabled for the current model`);
    }

    const currentlyChecked =
      sw.getAttribute("aria-checked") === "true" || sw.classList.contains("mdc-switch--checked");
    if (currentlyChecked !== Boolean(desiredEnabled)) {
      sw.click();
      await sleep(260);
    }

    return getStatusPayload();
  }

  // --- Clean Turn Prose + Thought Extraction (Supports Gemini 4 <ms-agent-activity-steps> & <ms-thought-chunk>) ---
  function shouldSkipSubtree(el) {
    if (
      el.hasAttribute("data-mcp-bridge-mask") ||
      el.id === "gb-bridge-chat-stage" ||
      el.id === "aistudio-remote-bridge-bar" ||
      el.id === "aistudio-remote-bridge-chip" ||
      el.id === "mcp-button-wrapper" ||
      el.id === "mcp-popover-container"
    ) {
      return true;
    }

    const tag = el.tagName.toUpperCase();
    const cls = typeof el.className === "string" ? el.className : "";
    if (tag === "MS-CHAT-STEP" && /\bask-question-step\b/i.test(cls)) {
      return true;
    }
    if (
      tag === "BUTTON" ||
      tag === "MAT-ICON" ||
      tag === "SVG" ||
      tag === "STYLE" ||
      tag === "SCRIPT" ||
      tag === "MS-AGENT-ACTIVITY-STEPS" ||
      tag === "MS-THINKING-MARK" ||
      tag === "MS-THOUGHT-CHUNK" ||
      tag === "MS-GROUNDING-SOURCES"
    ) {
      return true;
    }

    if (el.getAttribute("role") === "status") return true;

    if (
      /\b(material-symbols-outlined|turn-header|turn-action-strip|turn-action-strip-meta|timestamp|turn-timestamp|author-label|turn-label|turn-information|initial-working-trace|thinking|loading-line-container|loading-text|line-content|chat-composer-loader|arena-panel-loading|agent-activity-steps-container|thought-container|thinking-process|thought-panel|function-block|function-result-container|turn-footer|actions-container|bubble-actions|feedback-buttons)\b/i.test(
        cls
      )
    ) {
      return true;
    }

    if (el.__gbThoughtHeader || el.__gbThoughtBody || el.__gbThoughtContainer) return true;

    if (tag === "MAT-EXPANSION-PANEL" || tag === "DETAILS" || tag === "MS-EXPANDABLE-TURN") {
      if (el.closest("ms-code-block")) return false;
      const header = el.querySelector("mat-expansion-panel-header, summary, .header, button.header-trigger, button");
      const headerTxt = (header ? header.textContent : "")?.replace(/\s+/g, " ").trim() || "";
      if (THOUGHT_HEADER_RE.test(headerTxt)) return true;
    }

    return false;
  }

  function wrapInlineFormat(rawInner, marker) {
    if (!rawInner) return "";
    const lead = rawInner.match(/^\s*/)?.[0] || "";
    const trail = rawInner.match(/\s*$/)?.[0] || "";
    const core = rawInner.trim();
    if (!core) return rawInner;
    return `${lead}${marker}${core}${marker}${trail}`;
  }

  function serializeTableToMarkdown(tableEl) {
    const rows = Array.from(tableEl.querySelectorAll("tr"));
    if (rows.length === 0) return "";
    const matrix = rows.map((tr) =>
      Array.from(tr.querySelectorAll("th, td")).map((cell) =>
        serializeDomToMarkdown(cell).replace(/\s*\n+\s*/g, " ").replace(/\|/g, "\\|").trim()
      )
    ).filter((r) => r.length > 0);
    if (matrix.length === 0) return "";
    const colCount = Math.max(...matrix.map((r) => r.length));
    const padRow = (r) => {
      const cells = [];
      for (let i = 0; i < colCount; i++) cells.push(r[i] ?? "");
      return `| ${cells.join(" | ")} |`;
    };
    const headerLine = padRow(matrix[0]);
    const sepLine = `| ${Array(colCount).fill("---").join(" | ")} |`;
    const bodyLines = matrix.slice(1).map(padRow);
    return `\n\n${[headerLine, sepLine, ...bodyLines].join("\n")}\n\n`;
  }

  function serializeDomToMarkdown(node) {
    if (!node) return "";
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || "";
    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const el = /** @type {HTMLElement} */ (node);
    if (el.hasAttribute && el.hasAttribute("data-mcp-bridge-mask")) return "";
    if (shouldSkipSubtree(el)) return "";

    const tag = el.tagName.toUpperCase();
    const cls = typeof el.className === "string" ? el.className : "";

    if (tag === "BR") return "\n";
    if (tag === "HR") return "\n\n---\n\n";

    if (tag === "MS-CODE-BLOCK") {
      const lang = (el.getAttribute("data-test-language") || "").trim().toLowerCase();
      const codeNode = el.querySelector("pre code") || el.querySelector("pre");
      const rawCode = (codeNode ? codeNode.textContent : "") || "";
      return `\n\n\`\`\`${lang}\n${rawCode.replace(/\n$/, "")}\n\`\`\`\n\n`;
    }

    if (tag === "PRE") {
      const codeEl = el.querySelector("code");
      const langMatch = (codeEl?.className || cls || "").match(/language-([a-z0-9_+-]+)/i);
      const lang = langMatch ? langMatch[1] : "";
      const rawCode = (codeEl ? codeEl.textContent : el.textContent) || "";
      return `\n\n\`\`\`${lang}\n${rawCode.replace(/\n$/, "")}\n\`\`\`\n\n`;
    }

    if ((tag === "CODE" && !el.closest("pre")) || (tag === "SPAN" && /\binline-code\b/.test(cls))) {
      return `\`${el.textContent || ""}\``;
    }

    if (tag === "TABLE") {
      return serializeTableToMarkdown(el);
    }

    if (tag === "DIV" && /\bmarkdown-alert\b/i.test(cls) && !/\bmarkdown-alert-(?:body|content|title)\b/i.test(cls)) {
      const kindMatch =
        (el.getAttribute("aria-label") || "").match(/^(note|tip|important|warning|caution)$/i) ||
        cls.match(/\bmarkdown-alert-(note|tip|important|warning|caution)\b/i);
      const alertKind = (kindMatch ? kindMatch[1] : "NOTE").toUpperCase();
      const contentEl = el.querySelector(".markdown-alert-content") || el;
      const alertBody = serializeDomToMarkdown(contentEl)
        .replace(/\r\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (!alertBody) return "";
      const qLines = alertBody
        .split("\n")
        .map((l) => (l.trim() ? `> ${l}` : ">"))
        .join("\n");
      return `\n\n> [!${alertKind}]\n${qLines}\n\n`;
    }

    let inner = "";
    if (tag === "OL") {
      let itemIdx = 1;
      for (const child of el.children) {
        if (child.tagName.toUpperCase() === "LI") {
          const liBody = serializeDomToMarkdown(child).replace(/^\s*-\s+/, "").trim();
          if (liBody) inner += `${itemIdx++}. ${liBody}\n`;
        } else {
          inner += serializeDomToMarkdown(child);
        }
      }
      return `\n${inner}\n`;
    }

    for (const child of el.childNodes) {
      inner += serializeDomToMarkdown(child);
    }

    if (/^H([1-6])$/.test(tag)) {
      const level = Number(tag.slice(1));
      const cleanH = inner.replace(/\s+/g, " ").trim();
      return cleanH ? `\n\n${"#".repeat(level)} ${cleanH}\n\n` : "";
    }

    if (tag === "STRONG" || tag === "B") return wrapInlineFormat(inner, "**");
    if (tag === "EM" || tag === "I") return wrapInlineFormat(inner, "*");
    if (tag === "DEL" || tag === "S") return wrapInlineFormat(inner, "~~");

    if (tag === "A") {
      const href = (el.getAttribute("href") || "").trim();
      const text = inner.trim();
      const isMailOrRedirect = /^mailto:/i.test(href) || /^https?:\/\/(?:www\.)?google\.com\/url\b/i.test(href) || /@/.test(text);
      if (el.closest("pre, code") || isMailOrRedirect) {
        return text || inner;
      }
      if (/^https?:\/\//i.test(href) && text) {
        return `[${text}](${href})`;
      }
      return inner;
    }

    if (tag === "BLOCKQUOTE") {
      const qLines = inner
        .trim()
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
      return qLines ? `\n\n${qLines}\n\n` : "";
    }

    if (tag === "LI") {
      return `- ${inner.trim()}\n`;
    }

    if (tag === "P" || tag === "MS-TEXT-CHUNK" || tag === "SECTION" || tag === "ARTICLE" || tag === "UL") {
      return `\n${inner}\n`;
    }

    // Note: MS-CMARK-NODE is an AST wrapper used for BOTH inline and block nodes — never force newlines on it!
    if (tag === "DIV" && !/\b(inline|table-container)\b/i.test(cls)) {
      return `\n${inner}\n`;
    }

    return inner;
  }

  function ensureAskQuestionStepsExpanded(turnEl) {
    if (!turnEl) return false;
    let clicked = false;
    for (const btn of turnEl.querySelectorAll(
      'ms-chat-step.ask-question-step button.header-trigger[aria-expanded="false"], [class*="ask-question-step"] button.header-trigger[aria-expanded="false"]'
    )) {
      if (btn.__bridgeAskAutoExpanded) continue;
      btn.__bridgeAskAutoExpanded = true;
      try {
        btn.click();
        clicked = true;
      } catch (_) {}
    }
    return clicked;
  }

  function extractBuildAskQuestionsMarkdown(turnEl, isTailAppsTurn) {
    if (!turnEl) return "";
    ensureAskQuestionStepsExpanded(turnEl);
    const stepItems = Array.from(
      turnEl.querySelectorAll("ms-chat-step.ask-question-step .ask-question-item, .ask-question-answers .ask-question-item")
    )
      .map((n) => (n.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const hasAskStepInTurn =
      stepItems.length > 0 || Boolean(turnEl.querySelector("ms-chat-step.ask-question-step, .ask-question-answers"));

    const curtain = isTailAppsTurn ? document.querySelector("ms-ask-question-curtain") : null;
    if (curtain && (hasAskStepInTurn || !hasStopControl("apps"))) {
      const slides = Array.from(curtain.querySelectorAll(".carousel-slide"));
      const parsedQuestions = [];
      slides.forEach((slide, sIdx) => {
        const rg = slide.querySelector("[role='radiogroup'], [role='group'], mat-radio-group");
        const qTitle =
          (rg?.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim() ||
          stepItems[sIdx] ||
          (sIdx === 0 ? (curtain.querySelector(".input-curtain-label .header")?.textContent || "").replace(/\s+/g, " ").trim() : "") ||
          "";
        if (!qTitle) return;
        const isMulti = Boolean(slide.querySelector("mat-checkbox, input[type='checkbox']"));
        const optNodes = Array.from(slide.querySelectorAll("mat-radio-button, mat-checkbox"));
        const options = [];
        for (const optNode of optNodes) {
          const textHost = optNode.querySelector(".option-text, .option-content") || optNode;
          const clone = textHost.cloneNode(true);
          const recChip = clone.querySelector?.(".recommended-chip");
          const recommended = Boolean(recChip);
          if (recChip) recChip.remove();
          clone
            .querySelectorAll?.(".option-badge, .material-symbols-outlined, svg, input")
            .forEach((x) => x.remove());
          const label = (clone.textContent || "").replace(/\s+/g, " ").trim();
          if (!label || /^(?:edit|custom)$/i.test(label)) continue;
          options.push({ label, recommended });
        }
        parsedQuestions.push({ question: qTitle, isMulti, options });
      });

      if (parsedQuestions.length > 0) {
        return parsedQuestions
          .map((q, idx) => {
            const head = `${idx + 1}. **${q.question}**${q.isMulti ? " *(Multi-select)*" : ""}`;
            const opts = q.options.map(
              (o) => `   - [ ] ${o.label}${o.recommended ? " *(Recommended)*" : ""}`
            );
            return [head, ...opts].join("\n");
          })
          .join("\n");
      }
    }

    if (stepItems.length > 0) {
      return stepItems.map((q, idx) => `${idx + 1}. **${q}**`).join("\n");
    }
    return "";
  }

  function getActivePlanApprovalCurtain() {
    const el = document.querySelector(
      "ms-plan-approval-curtain, ms-input-curtain[data-test-id='plan-approval-curtain']"
    );
    if (!el || !isVisible(el)) return null;
    const hasActions = Boolean(
      el.querySelector(
        "button.approve-button, button.revise-button, button.reject-button, [data-test-id='plan-approval-content']"
      )
    );
    return hasActions ? el : null;
  }

  function extractBuildPlanMarkdown(turnEl, allAppsTurns, isTailAppsTurn, isTurnGenerating) {
    if (!turnEl) return "";
    const planCurtain = isTailAppsTurn && !isTurnGenerating ? getActivePlanApprovalCurtain() : null;
    const planIndicatorSel = ".pre-plan-collapse-inner, ms-chat-step[class*='plan'], [data-test-id*='plan-step']";
    const planTurns = Array.isArray(allAppsTurns)
      ? allAppsTurns.filter((t) => Boolean(t?.querySelector?.(planIndicatorSel)))
      : [];
    const isLatestPlanTurn =
      !isTurnGenerating && planTurns.length > 0 && planTurns[planTurns.length - 1] === turnEl;

    if (!planCurtain && !isLatestPlanTurn) return "";

    let planBody =
      document.querySelector(".markdown-viewer-container.ms-plan-comment-host .markdown-body") ||
      document.querySelector(".ms-plan-comment-host .markdown-body") ||
      document.querySelector("ms-plan-viewer .markdown-body");

    if (!planBody && planCurtain) {
      const openBtn = planCurtain.querySelector("button.open-plan-button, button[aria-label='Open plan']");
      if (openBtn && !openBtn.__bridgePlanAutoOpened) {
        openBtn.__bridgePlanAutoOpened = true;
        try {
          openBtn.click();
        } catch (_) {}
      }
    }

    let planMd = "";
    if (planBody) {
      const clone = planBody.cloneNode(true);
      clone
        .querySelectorAll("[data-mcp-bridge-mask], button, .plan-review-banner, style, script")
        .forEach((n) => n.remove());
      planMd = serializeDomToMarkdown(clone)
        .replace(/\r\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }

    const blocks = [];
    if (planMd) {
      blocks.push(`:::build-plan-doc\n${planMd}\n:::build-plan-end`);
    }
    if (planCurtain) {
      blocks.push(":::build-plan-approval");
    }
    return blocks.join("\n");
  }

  // Auto-expands collapsed Gemini 4 <ms-agent-activity-steps>, <ms-thought-chunk>, Build <ms-expandable-turn>, and generic "Thinking… / Worked for Xs" accordions once so Angular mounts thought body
  function ensureThoughtPanelsExpanded(turnEl) {
    if (!turnEl) return false;
    ensureAskQuestionStepsExpanded(turnEl);
    const targets = Array.from(
      turnEl.querySelectorAll(
        'ms-agent-activity-steps button.steps-header[aria-expanded="false"], ms-agent-activity-steps button.tool-summary-row[aria-expanded="false"], ms-thought-chunk mat-expansion-panel-header[aria-expanded="false"]'
      )
    );
    for (const hdr of turnEl.querySelectorAll(
      'ms-expandable-turn button.header-trigger, ms-expandable-turn .header, mat-expansion-panel-header, details > summary, button, [role="button"]'
    )) {
      if (hdr.closest("ms-code-block") || hdr.closest("[data-mcp-bridge-mask]")) continue;
      const txt = (hdr.textContent || "").replace(/\s+/g, " ").trim();
      if (!txt || txt.length > 120 || !THOUGHT_HEADER_RE.test(txt)) continue;
      hdr.__gbThoughtHeader = true;
      const ariaExp = hdr.getAttribute("aria-expanded");
      const detailsOpen = hdr.tagName === "SUMMARY" && hdr.parentElement?.hasAttribute("open");
      const looksCollapsedByIcon = /\b(?:keyboard_arrow_down|chevron_right|expand_more)\s*$/i.test(txt);
      const isCollapsed =
        ariaExp === "false" ||
        (hdr.tagName === "SUMMARY" && !detailsOpen) ||
        (ariaExp !== "true" && looksCollapsedByIcon);
      if (isCollapsed) targets.push(hdr);
    }
    let clickedAny = false;
    for (const btn of targets) {
      if (btn.__bridgeAutoExpanded) continue;
      btn.__bridgeAutoExpanded = true;
      try {
        btn.click();
        clickedAny = true;
      } catch (_) {}
    }
    return clickedAny;
  }

  const APPS_DURATION_PHRASE_RE =
    /^(?:(\d+)\s*h(?:ours?|rs?)?\s*)?(?:(\d+)\s*m(?:in(?:ute)?s?)?\s*)?(?:(\d+(?:\.\d+)?)\s*(?:s|sec|seconds?)?)?$/i;

  function parseDurationPhraseMs(a, b, c) {
    let hrs = 0;
    let mins = 0;
    let secs = 0;
    if (arguments.length >= 3) {
      hrs = a ? Number(a) || 0 : 0;
      mins = b ? Number(b) || 0 : 0;
      secs = c ? Number(c) || 0 : 0;
    } else {
      mins = a ? Number(a) || 0 : 0;
      secs = b ? Number(b) || 0 : 0;
    }
    const ms = Math.round((hrs * 3600 + mins * 60 + secs) * 1000);
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  function matchAppsDurationMs(rawStr) {
    const s = String(rawStr || "").trim();
    if (!s || !/\d/.test(s)) return 0;
    const m = s.match(APPS_DURATION_PHRASE_RE);
    if (!m || (!m[1] && !m[2] && !m[3])) return 0;
    return parseDurationPhraseMs(m[1], m[2], m[3]);
  }

  function parseTurnDomMeta(turnEl) {
    const cached = turnEl ? turnMetricsMap.get(turnEl) : null;
    let modelName = cached?.model || "";
    let ranDurationMs = cached?.durationMs || 0;
    let thoughtDurationMs = cached?.thoughtDurationMs || 0;
    const tokenCount = cached?.tokenCount || 0;
    const tokenText = cached?.tokenText || "";

    if (turnEl) {
      if (!modelName) {
        const mnEl = turnEl.querySelector(".turn-header .model-name");
        if (mnEl) modelName = cleanModelLabel(mnEl.textContent || "");
      }
      if (!ranDurationMs) {
        const durEl = turnEl.querySelector(".turn-header .duration");
        if (durEl) {
          ranDurationMs = matchAppsDurationMs(durEl.textContent || "");
        }
      }
      const rawTxt = (turnEl.textContent || "").replace(/\s+/g, " ").trim().slice(0, 800);
      if (!modelName || !ranDurationMs) {
        const ranM = rawTxt.match(
          /(?:(Gemini\s+[\w.\s-]+?)\s*(?:•\s*)?)?Ran for\s+((?:\d+\s*h(?:ours?|rs?)?\s*)?(?:\d+\s*m(?:in(?:ute)?s?)?\s*)?(?:\d+(?:\.\d+)?\s*(?:s|sec|seconds?))?)\b/i
        );
        if (ranM) {
          if (!modelName && ranM[1]) modelName = cleanModelLabel(ranM[1]);
          if (!ranDurationMs && ranM[2]) ranDurationMs = matchAppsDurationMs(ranM[2]);
        }
      }
      const thM = rawTxt.match(
        /(?:Thought|Worked)\s+for\s+((?:\d+\s*h(?:ours?|rs?)?\s*)?(?:\d+\s*m(?:in(?:ute)?s?)?\s*)?(?:\d+(?:\.\d+)?\s*(?:s|sec|seconds?))?)\b/i
      );
      if (thM && thM[1] && !thoughtDurationMs) {
        thoughtDurationMs = matchAppsDurationMs(thM[1]);
      }
    }
    return { modelName, ranDurationMs, thoughtDurationMs, tokenCount, tokenText };
  }

  function extractThoughtText(turnEl) {
    if (!turnEl) return "";
    const parts = [];

    // 1. Gemini 4 / 3.8 Playground <ms-agent-activity-steps>
    for (const act of turnEl.querySelectorAll("ms-agent-activity-steps")) {
      const stepItems = Array.from(act.querySelectorAll(".step-item"));
      if (stepItems.length > 0) {
        for (const item of stepItems) {
          const titleEl = item.querySelector(".tool-primary");
          const title = (titleEl ? titleEl.textContent : "")?.replace(/\s+/g, " ").trim() || "";
          const contentHost = item.querySelector(".step-content") || item;
          const clone = contentHost.cloneNode(true);
          clone
            .querySelectorAll(
              "button.tool-summary-row, .steps-header-row, .material-symbols-outlined, svg, ms-thinking-mark, [data-mcp-bridge-mask]"
            )
            .forEach((n) => n.remove());
          const bodyMd = serializeDomToMarkdown(clone)
            .replace(/\n{3,}/g, "\n\n")
            .trim();
          if (title && bodyMd && bodyMd !== title) {
            parts.push(`**${title}**\n${bodyMd}`);
          } else if (bodyMd) {
            parts.push(bodyMd);
          } else if (title) {
            parts.push(`**${title}**`);
          }
        }
      } else {
        const hdr = act.querySelector(".header-title");
        const hdrTxt = (hdr ? hdr.textContent : "")?.replace(/\s+/g, " ").trim() || "";
        if (hdrTxt && !/^(thought|thinking\.{0,3}|thinking…)$/i.test(hdrTxt)) {
          parts.push(hdrTxt);
        }
      }
    }

    // 2. Classic Chat mode <ms-thought-chunk>
    if (parts.length === 0) {
      for (const tc of turnEl.querySelectorAll("ms-thought-chunk")) {
        const body =
          tc.querySelector(".mat-expansion-panel-body, .thought-content, ms-cmark-node") || tc;
        const clone = body.cloneNode(true);
        clone
          .querySelectorAll("mat-expansion-panel-header, button, .material-symbols-outlined, [data-mcp-bridge-mask]")
          .forEach((n) => n.remove());
        const txt = serializeDomToMarkdown(clone).replace(/\n{3,}/g, "\n\n").trim();
        if (txt) parts.push(txt);
      }
    }

    // 3. Build mode <ms-expandable-turn>, expansion panels, and new Build "Thinking… / Worked for Xs" accordions
    if (parts.length === 0) {
      const stripHeaderText = (txt) =>
        String(txt || "")
          .replace(
            /^(?:[a-z][a-z0-9_]{1,32}\s+)*(?:Thought(?:\s+for\s+[^\n]+?)?|Worked\s+for\s+[^\n]+?|Thinking(?:\.{0,3}|…)?|思考|已思考[^\n]*?)(?:\s+(?:chevron_\w+|expand_\w+|keyboard_arrow_\w+))?\s*$/gim,
            ""
          )
          .replace(/\n{3,}/g, "\n\n")
          .trim();

      for (const panel of turnEl.querySelectorAll("ms-expandable-turn, mat-expansion-panel, details")) {
        if (panel.closest("ms-code-block") || panel.closest("[data-mcp-bridge-mask]")) continue;
        const header = panel.querySelector(".header, button.header-trigger, mat-expansion-panel-header, summary, button");
        const headerTxt = (header ? header.textContent : "")?.replace(/\s+/g, " ").trim() || "";
        if (THOUGHT_HEADER_RE.test(headerTxt)) {
          panel.__gbThoughtContainer = true;
          const body = panel.querySelector(".mat-expansion-panel-body, .expandable-content, .content, .body") || panel;
          const clone = body.cloneNode(true);
          clone
            .querySelectorAll(
              ".header, button.header-trigger, mat-expansion-panel-header, summary, button, .material-symbols-outlined, svg, [data-mcp-bridge-mask]"
            )
            .forEach((n) => n.remove());
          const txt = stripHeaderText(serializeDomToMarkdown(clone));
          if (txt) parts.push(txt);
        }
      }

      // 4. Generic custom-element or div-wrapped Build worklog / thinking accordion (e.g. "<icon> Thinking… keyboard_arrow_up" + sibling body)
      if (parts.length === 0) {
        for (const hdr of turnEl.querySelectorAll('button, [role="button"], .header')) {
          if (hdr.closest("ms-code-block") || hdr.closest("[data-mcp-bridge-mask]")) continue;
          const hdrTxt = (hdr.textContent || "").replace(/\s+/g, " ").trim();
          if (!hdrTxt || hdrTxt.length > 120 || !THOUGHT_HEADER_RE.test(hdrTxt)) continue;
          hdr.__gbThoughtHeader = true;
          const container =
            hdr.closest("[class*='thought'], [class*='thinking'], [class*='work-log'], [class*='worklog'], [class*='expandable'], [class*='activity']") ||
            (hdr.nextElementSibling ? hdr.parentElement : null);
          let bodyNode = hdr.nextElementSibling;
          if (!bodyNode && container && container !== turnEl && !container.classList?.contains("turn")) {
            bodyNode = container;
          }
          if (bodyNode && bodyNode !== turnEl) {
            if (bodyNode !== container) bodyNode.__gbThoughtBody = true;
            else container.__gbThoughtContainer = true;
            const clone = bodyNode.cloneNode(true);
            clone
              .querySelectorAll("button, .material-symbols-outlined, svg, [data-mcp-bridge-mask]")
              .forEach((n) => {
                if (n === hdr || THOUGHT_HEADER_RE.test((n.textContent || "").replace(/\s+/g, " ").trim())) n.remove();
                else if (n.classList?.contains("material-symbols-outlined") || n.tagName === "SVG") n.remove();
              });
            const txt = stripHeaderText(serializeDomToMarkdown(clone));
            if (txt) parts.push(txt);
          }
        }
      }
    }

    return parts.join("\n\n").trim();
  }

  function cleanNativeStepLabel(rawTxt) {
    let s = String(rawTxt || "").replace(/\s+/g, " ").trim();
    if (!s) return "";
    // Strip Material Symbols ligature tokens at start/end of Build activity step buttons/rows
    s = s
      .replace(
        /^(?:(?:search|terminal|description|edit|edit_note|folder|folder_open|code|build|bolt|check|check_circle|error|warning|progress_activity|hourglass_empty|autorenew|play_arrow|visibility|Insert_drive_file|draft|article|handyman|integration_instructions)\s+)+/i,
        ""
      )
      .replace(/\s+(?:chevron_\w+|expand_\w+|keyboard_arrow_\w+|open_in_new|content_copy)\s*$/i, "")
      .trim();
    if (!s || s.length > 110) return "";
    if (/^(?:thought(?:\s+for\b.*)?|worked\s+for\b.*|thinking(?:\.{0,3}|…)?|ran\s+for\b.*|running\s+for\b.*)$/i.test(s)) {
      return "";
    }
    return s;
  }

  function extractNativeBuildActivity(turnEl) {
    if (!turnEl) return { label: "", count: 0, sig: "" };
    const labels = [];
    const seen = new Set();
    const candidates = turnEl.querySelectorAll(
      "ms-agent-activity-steps .step-item .tool-primary, ms-agent-activity-steps button.tool-summary-row, ms-activity-trace-list .trace-row, .trace-row .trace-label, .function-block .function-name, [class*='tool-summary-row'], .initial-working-trace:not(.animate-exit), .loading-text:not(.animate-exit)"
    );
    for (const el of candidates) {
      if (el.closest?.("ms-code-block") || el.closest?.("[data-mcp-bridge-mask]")) continue;
      const clone = el.cloneNode(true);
      clone.querySelectorAll?.(".material-symbols-outlined, svg, [aria-hidden='true']")?.forEach((n) => n.remove());
      const cleaned = cleanNativeStepLabel(clone.textContent || "");
      if (!cleaned) continue;
      const dedupKey = `${labels.length}:${cleaned}`;
      if (!seen.has(dedupKey)) {
        seen.add(dedupKey);
        labels.push(cleaned);
      }
    }
    const latest = labels.length > 0 ? labels[labels.length - 1] : "";
    return {
      label: latest,
      count: labels.length,
      sig: labels.length > 0 ? `${labels.length}|${latest}` : "",
    };
  }

  function extractModelTurn(turnEl, autoExpandThought = false) {
    if (!turnEl) return { prose: "", thought: "", stillThinking: false, nativeStep: "", nativeStepCount: 0, nativeActivitySig: "" };

    const tcEl = turnEl.querySelector(".turn-content");
    if (tcEl && tcEl.children.length === 0) {
      try {
        turnEl.scrollIntoView({ block: "end" });
        window.dispatchEvent(new CustomEvent("__bridge_unvirtualize_turns"));
      } catch (_) {}
    }

    if (autoExpandThought || bridgeChatUi) {
      ensureThoughtPanelsExpanded(turnEl);
    }

    const turnHeaderTxt = (turnEl.querySelector(".turn-header")?.textContent || "").replace(/\s+/g, " ").trim();
    const isHeaderStillRunning = /\bRunning\s+for\b/i.test(turnHeaderTxt);
    const isAppsHeaderError = /\bRan\s+for\b[\s\S]*\berror\b/i.test(turnHeaderTxt);
    const rawDurTxt = (turnEl.querySelector(".turn-header .duration")?.textContent || "").trim();
    const parsedAppsDurMs = matchAppsDurationMs(rawDurTxt);
    const workingTrace = turnEl.querySelector(
      ".initial-working-trace:not(.animate-exit), [role='status'].initial-working-trace:not(.animate-exit), ms-thinking-mark.status-running, .loading-line-container:not(.animate-exit), .loading-text:not(.animate-exit), .thinking:not(.animate-exit), .running-spinner:not(.animate-exit)"
    );
    const hasActiveWorkingTrace = Boolean(
      workingTrace &&
        !workingTrace.hidden &&
        parseFloat(window.getComputedStyle(workingTrace).opacity || "1") > 0.05
    );
    const hasActiveThinkingPanel = Array.from(
      turnEl.querySelectorAll("ms-expandable-turn, ms-agent-activity-steps, button, [role='button'], .header")
    ).some((p) => {
      if (p.closest?.("ms-code-block")) return false;
      const hdrTxt = ((p.matches?.("button, [role='button'], .header") ? p : p.querySelector(".header, button.header-trigger, .header-title"))?.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!hdrTxt || hdrTxt.length > 120) return false;
      if (/^(?:[a-z][a-z0-9_]{1,32}\s+)*(?:thinking\b|working\s+through\s+steps\b)/i.test(hdrTxt)) {
        return true;
      }
      // In Build, active thought header often says "Thought" without "Thought for Xs" while parsedAppsDurMs is still 0
      return (
        (parsedAppsDurMs === 0 || isHeaderStillRunning) &&
        THOUGHT_HEADER_RE.test(hdrTxt) &&
        !/\b(?:Thought|Worked)\s+for\s+\d/i.test(hdrTxt)
      );
    });
    // IMPORTANT: AI Studio Build mounts ".turn-header .duration" with "Running for 4m 52s" (or "Ran for 0s") while STILL thinking/generating!
    // Every finished or failed turn in AI Studio Build changes ".turn-header" to "Ran for <1h 2m | 18m | 45s>".
    const isAppsTurnNode =
      turnEl.classList?.contains("turn") || Boolean(turnEl.querySelector?.(".turn")) || Boolean(turnEl.querySelector?.(".turn-header"));
    const allAppsTurns = isAppsTurnNode && turnEl.querySelector?.(".turn-header") ? getModelTurnElements("apps") : [];
    const isTailAppsTurn = allAppsTurns.length === 0 || allAppsTurns[allAppsTurns.length - 1] === turnEl;
    const hasCompletedAppsDuration = Boolean(
      (parsedAppsDurMs > 0 || isAppsHeaderError) &&
        !isHeaderStillRunning &&
        !hasActiveThinkingPanel &&
        (!isTailAppsTurn || !hasStopControl("apps"))
    );
    let hasUnfinishedAppsHeader = false;
    if (
      !hasCompletedAppsDuration &&
      (turnEl.classList?.contains("turn") || Boolean(turnEl.querySelector?.(".turn"))) &&
      Boolean(turnEl.querySelector(".turn-header"))
    ) {
      if (!turnEl.__gbUnfinishedSince) turnEl.__gbUnfinishedSince = Date.now();
      hasUnfinishedAppsHeader =
        Boolean(hasStopControl("apps")) || Date.now() - turnEl.__gbUnfinishedSince < 360000;
    }
    const thought = extractThoughtText(turnEl);

    const raw = serializeDomToMarkdown(turnEl)
      .replace(/\r\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const META_HEADER_LINE_RE =
      /^(?:Model\s*•?\s*\d{1,2}:\d{2}\s*(?:AM|PM)?|(?:Gemini\s+[\w.\s-]+?\s*(?:•\s*)?)?(?:Ran|Running)\s+for\s+(?:\d+\s*h(?:ours?|rs?)?\s*)?(?:\d+\s*m(?:in(?:ute)?s?)?\s*)?(?:\d+(?:\.\d+)?\s*(?:s|sec|seconds?))?|(?:[a-z][a-z0-9_]{1,32}\s+)*(?:Thought|Worked)(?:\s+for\s+(?:\d+\s*h(?:ours?|rs?)?\s*)?(?:\d+\s*m(?:in(?:ute)?s?)?\s*)?(?:\d+(?:\.\d+)?\s*(?:s|sec|seconds?))?)?(?:\s+(?:chevron_\w+|expand_\w+|keyboard_arrow_\w+))?|(?:[a-z][a-z0-9_]{1,32}\s+)*Thinking(?:\.{0,3}|…)?(?:\s+(?:chevron_\w+|expand_\w+|keyboard_arrow_\w+))?)$/i;

    const lines = raw.split("\n");
    while (lines.length > 0) {
      const firstTrim = lines[0].replace(/\s+/g, " ").trim();
      if (!firstTrim || META_HEADER_LINE_RE.test(firstTrim)) {
        lines.shift();
        continue;
      }
      // Also strip combined single-line Build header e.g. "Gemini Helium Ran for 15m 33s history Worked for 15m 33s keyboard_arrow_down"
      const strippedInline = firstTrim
        .replace(
          /^(?:Gemini\s+[\w.\s-]+?\s*(?:•\s*)?)?(?:Ran|Running)\s+for\s+(?:\d+\s*h(?:ours?|rs?)?\s*)?(?:\d+\s*m(?:in(?:ute)?s?)?\s*)?(?:\d+(?:\.\d+)?\s*(?:s|sec|seconds?))?(?:sports_esports)?\s*/i,
          ""
        )
        .replace(
          /^(?:[a-z][a-z0-9_]{1,32}\s+)*(?:(?:Thought|Worked)(?:\s+for\s+(?:\d+\s*h(?:ours?|rs?)?\s*)?(?:\d+\s*m(?:in(?:ute)?s?)?\s*)?(?:\d+(?:\.\d+)?\s*(?:s|sec|seconds?))?)?|Working\s+through\s+steps|Thinking(?:\.{0,3}|…)?)(?:\s+(?:chevron_\w+|expand_\w+|keyboard_arrow_\w+))?\s*/i,
          ""
        )
        .trim();
      if (strippedInline !== firstTrim) {
        if (!strippedInline) {
          lines.shift();
          continue;
        }
        lines[0] = strippedInline;
      }
      break;
    }

    while (
      lines.length > 0 &&
      /^(?:\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM))$/i.test(lines[lines.length - 1].replace(/\s+/g, " ").trim())
    ) {
      lines.pop();
    }

    let prose = lines.join("\n").trim();
    const askQuestionsMd = extractBuildAskQuestionsMarkdown(turnEl, isTailAppsTurn);
    if (askQuestionsMd) {
      const firstQLine = askQuestionsMd.split("\n")[0].replace(/^\d+\.\s*\*\*|\*\*.*$/g, "").trim();
      if (!firstQLine || !prose.includes(firstQLine)) {
        prose = prose ? `${prose}\n\n${askQuestionsMd}` : askQuestionsMd;
      }
    }
    const isTurnGeneratingForPlan = Boolean(
      isHeaderStillRunning || hasActiveThinkingPanel || (isTailAppsTurn && hasStopControl("apps"))
    );
    const planBlockMd = extractBuildPlanMarkdown(turnEl, allAppsTurns, isTailAppsTurn, isTurnGeneratingForPlan);
    if (planBlockMd && !prose.includes(":::build-plan-doc") && !prose.includes(":::build-plan-approval")) {
      prose = prose ? `${prose}\n\n${planBlockMd}` : planBlockMd;
    }
    const hasOpenMcpCallInProse = /@@MCP-CALL@@/.test(prose);
    const hasTerminalQuotaBannerInProse =
      /\b(?:Quota\s+limits?\s+exceeded|Link\s+an\s+API\s+key\s+to\s+continue|reached\s+your\s+Google\s+AI\s+[\w\s]+limit)\b/i.test(
        prose
      );
    const isUnfinishedBuildTodoProse = Boolean(
      !hasCompletedAppsDuration &&
        !isAppsHeaderError &&
        !hasTerminalQuotaBannerInProse &&
        !hasOpenMcpCallInProse &&
        /(?:^|\n)\s*\d+\.\s+[^\n]+?(?:In progress|Not started)\s*(?=\n|$)/i.test(prose)
    );

    const nativeAct = extractNativeBuildActivity(turnEl);
    let isLiveRunningHeader = false;
    let isProvenTickingAppsRun = false;
    if (
      isTailAppsTurn &&
      !isAppsHeaderError &&
      !hasTerminalQuotaBannerInProse &&
      (isHeaderStillRunning || hasActiveThinkingPanel || isUnfinishedBuildTodoProse)
    ) {
      const runningSig = `${turnHeaderTxt}|${thought.length}|${prose.length}|${nativeAct.sig}`;
      if (turnEl.__gbActivitySig === undefined) {
        turnEl.__gbActivitySig = runningSig;
        turnEl.__gbActivityTickAt = Date.now();
        turnEl.__gbActivityTicks = 0;
      } else if (turnEl.__gbActivitySig !== runningSig) {
        turnEl.__gbActivitySig = runningSig;
        turnEl.__gbActivityTickAt = Date.now();
        turnEl.__gbActivityTicks = (turnEl.__gbActivityTicks || 0) + 1;
      }
      const activeStop = Boolean(hasStopControl("apps"));
      // Under headless Xvfb, synchronous out-of-band wsync tools (adb / jadx / CI watch) can pause Angular's
      // .duration DOM text updates for several minutes while "Running for ..." remains mounted.
      const recentlyMutated = Date.now() - (turnEl.__gbActivityTickAt || 0) < 20 * 60 * 1000;
      isProvenTickingAppsRun = isHeaderStillRunning && (turnEl.__gbActivityTicks || 0) >= 1 && recentlyMutated;
      isLiveRunningHeader = isHeaderStillRunning && (activeStop || recentlyMutated);
    }

    const isLiveAppsAgentStep = Boolean(
      !hasCompletedAppsDuration &&
        !isAppsHeaderError &&
        !hasTerminalQuotaBannerInProse &&
        !hasOpenMcpCallInProse &&
        (isLiveRunningHeader ||
          (isUnfinishedBuildTodoProse &&
            (Boolean(hasStopControl("apps")) || Date.now() - (turnEl.__gbActivityTickAt || 0) < 20 * 60 * 1000)))
    );

    const stillThinking = Boolean(
      !hasCompletedAppsDuration &&
        (isLiveAppsAgentStep ||
          (prose.length === 0 && Boolean(hasActiveWorkingTrace || hasActiveThinkingPanel || hasUnfinishedAppsHeader)))
    );

    return {
      prose,
      thought,
      stillThinking,
      hasCompletedAppsDuration,
      isHeaderStillRunning,
      isLiveRunningHeader,
      isProvenTickingAppsRun,
      isUnfinishedBuildTodoProse,
      nativeStep: nativeAct.label,
      nativeStepCount: nativeAct.count,
      nativeActivitySig: nativeAct.sig,
    };
  }

  // =========================================================================
  // =========================================================================
  // Requirement 4: Lossless Non-Destructive Bridge/Tagents Visual Rendering
  // Renders raw [MCP Bridge Instructions], @@MCP-CALL@@, and @@MCP-RESULT@@
  // blocks in AI Studio Playground & Build using Bridge's Tagents worklog
  // card style while keeping original Angular DOM nodes 100% intact.
  // =========================================================================
  function ensureBridgeMaskStyles() {
    let st = document.getElementById("gb-mcp-fold-styles");
    if (!st) {
      st = document.createElement("style");
      st.id = "gb-mcp-fold-styles";
      (document.head || document.documentElement)?.appendChild(st);
    }
    const cssText = `
      .gb-raw-folded { display: none !important; }
      .gb-tagents-wrap[data-mcp-bridge-mask="1"] {
        display: flex;
        flex-direction: column;
        gap: 6px;
        width: 100%;
        max-width: 100%;
        margin: 4px 0;
        font-family: 'Google Sans Text', Roboto, system-ui, sans-serif;
        color: inherit;
        box-sizing: border-box;
      }
      .gb-tagents-row[data-mcp-bridge-mask="1"] {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 8px 11px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.04);
        color: inherit;
        font-size: 12.5px;
        line-height: 1.35;
        text-align: left;
        cursor: pointer;
        user-select: none;
        box-sizing: border-box;
        transition: background 0.14s ease, border-color 0.14s ease;
      }
      @media (prefers-color-scheme: light) {
        .gb-tagents-row[data-mcp-bridge-mask="1"] {
          border-color: rgba(15, 23, 42, 0.12);
          background: rgba(15, 23, 42, 0.04);
        }
      }
      .gb-tagents-row[data-mcp-bridge-mask="1"]:hover {
        background: rgba(138, 180, 248, 0.1);
        border-color: rgba(138, 180, 248, 0.34);
      }
      .gb-tagents-status {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 16px;
        height: 16px;
        font-size: 13px;
        font-weight: 700;
        flex-shrink: 0;
      }
      .gb-tagents-status.ok { color: #34a853; }
      .gb-tagents-status.err { color: #ea4335; }
      .gb-tagents-status.call { color: #8ab4f8; }
      .gb-tagents-status.boot { color: #9aa0a6; }
      .gb-tagents-term {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 16px;
        border-radius: 4px;
        border: 1px solid currentColor;
        opacity: 0.72;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 9.5px;
        font-weight: 700;
        flex-shrink: 0;
      }
      .gb-tagents-summary {
        flex: 1;
        min-width: 0;
        font-weight: 500;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .gb-tagents-dur {
        font-size: 11.5px;
        opacity: 0.65;
        font-variant-numeric: tabular-nums;
        flex-shrink: 0;
      }
      .gb-tagents-chev {
        font-size: 14px;
        opacity: 0.6;
        transition: transform 0.16s ease;
        flex-shrink: 0;
      }
      .gb-tagents-row.expanded .gb-tagents-chev {
        transform: rotate(90deg);
      }
      .gb-tagents-body[data-mcp-bridge-mask="1"] {
        display: none;
        flex-direction: column;
        gap: 6px;
        padding: 8px 10px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(0, 0, 0, 0.22);
        max-height: 360px;
        overflow: auto;
        box-sizing: border-box;
      }
      .gb-tagents-body.open {
        display: flex;
      }
      .gb-tagents-item {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding-bottom: 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      }
      .gb-tagents-item:last-child {
        padding-bottom: 0;
        border-bottom: none;
      }
      .gb-tagents-item-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 12px;
        font-weight: 500;
      }
      .gb-tagents-pre {
        margin: 0;
        padding: 6px 8px;
        border-radius: 6px;
        background: rgba(0, 0, 0, 0.28);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px;
        line-height: 1.45;
        white-space: pre-wrap;
        word-break: break-word;
        max-height: 180px;
        overflow: auto;
        opacity: 0.9;
      }
      .gb-mcp-user-preview[data-mcp-bridge-mask="1"] {
        align-self: flex-end;
        margin-top: 6px;
        padding: 10px 14px;
        border-radius: 16px;
        background: rgba(138, 180, 248, 0.14);
        border: 1px solid rgba(138, 180, 248, 0.24);
        color: inherit;
        white-space: pre-wrap;
        word-break: break-word;
        font-size: 14px;
        line-height: 1.55;
        max-width: 100%;
        box-sizing: border-box;
      }
      @media (prefers-color-scheme: light) {
        .gb-mcp-user-preview[data-mcp-bridge-mask="1"] {
          background: rgba(11, 87, 208, 0.08);
          border-color: rgba(11, 87, 208, 0.2);
        }
      }
      .gb-header-preview-toggle {
        display: inline-flex !important;
        flex-direction: row !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 6px !important;
        height: 32px !important;
        width: auto !important;
        min-width: max-content !important;
        flex: 0 0 auto !important;
        flex-shrink: 0 !important;
        white-space: nowrap !important;
        padding: 0 12px !important;
        margin: 0 !important;
        border-radius: 12px !important;
        border: 1px solid rgba(255, 255, 255, 0.16) !important;
        background: transparent !important;
        color: inherit !important;
        font-family: Inter, 'Google Sans Text', Roboto, system-ui, sans-serif !important;
        font-size: 13px !important;
        font-weight: 500 !important;
        line-height: 1 !important;
        cursor: pointer !important;
        user-select: none !important;
        box-sizing: border-box !important;
        transition: background 0.14s ease, border-color 0.14s ease !important;
      }
      ms-playground-toolbar .gb-header-preview-toggle {
        margin-right: 6px !important;
      }
      .gb-header-preview-toggle .gb-hdr-btn-svg {
        width: 14px !important;
        height: 14px !important;
        fill: currentColor !important;
        flex-shrink: 0 !important;
        display: block !important;
      }
      .gb-header-preview-toggle .gb-hdr-btn-label {
        white-space: nowrap !important;
        line-height: 1 !important;
      }
      @media (prefers-color-scheme: light) {
        .gb-header-preview-toggle {
          border-color: rgba(15, 23, 42, 0.16) !important;
        }
      }
      html[data-gb-theme="light"] .gb-header-preview-toggle {
        border-color: #dadce0 !important;
        color: #1f1f1f !important;
      }
      .gb-header-preview-toggle:hover {
        background: rgba(255, 255, 255, 0.08) !important;
        border-color: rgba(255, 255, 255, 0.28) !important;
      }
      .gb-header-preview-toggle.active {
        background: rgba(138, 180, 248, 0.14) !important;
        border-color: rgba(138, 180, 248, 0.38) !important;
      }
      html[data-gb-theme="light"] .gb-header-preview-toggle:hover {
        background: #f1f3f4 !important;
        border-color: #bdc1c6 !important;
      }
      html[data-gb-theme="light"] .gb-header-preview-toggle.active {
        background: #e8f0fe !important;
        border-color: #aecbfa !important;
        color: #0b57d0 !important;
      }
      .gb-header-preview-toggle.gb-compact-warn {
        background: rgba(251, 188, 4, 0.16) !important;
        border-color: rgba(251, 188, 4, 0.45) !important;
        color: #fdd663 !important;
      }
      .gb-header-preview-toggle.gb-compact-danger {
        background: rgba(242, 139, 130, 0.18) !important;
        border-color: rgba(242, 139, 130, 0.52) !important;
        color: #f6aea9 !important;
      }
      html[data-gb-theme="light"] .gb-header-preview-toggle.gb-compact-warn {
        background: #fef7e0 !important;
        border-color: #f9ab00 !important;
        color: #b06000 !important;
      }
      html[data-gb-theme="light"] .gb-header-preview-toggle.gb-compact-danger {
        background: #fce8e6 !important;
        border-color: #ea4335 !important;
        color: #c5221f !important;
      }
      /* Playground-style Wide Chat Mode for AI Studio Build (hides right Preview & Code pane) */
      html[data-gb-wide-build="1"] ms-console-embed .console-right-panel,
      html[data-gb-wide-build="1"] ms-console-embed ms-console-splitter {
        display: none !important;
      }
      html[data-gb-wide-build="1"] ms-console-embed .console-left-panel {
        flex: 1 1 100% !important;
        max-width: 100% !important;
        width: 100% !important;
        border-right: none !important;
      }
      html[data-gb-wide-build="1"] ms-code-assistant-chat {
        width: 100% !important;
        max-width: 100% !important;
      }
      html[data-gb-wide-build="1"] ms-code-assistant-chat .turn-container {
        max-width: 920px !important;
        width: 100% !important;
        margin-left: auto !important;
        margin-right: auto !important;
        padding-left: 24px !important;
        padding-right: 24px !important;
        box-sizing: border-box !important;
      }
      html[data-gb-wide-build="1"] ms-code-assistant-chat [data-gb-composer-dock="1"] {
        max-width: 800px !important;
        width: min(800px, calc(100% - 32px)) !important;
        margin-left: auto !important;
        margin-right: auto !important;
        align-self: center !important;
        box-sizing: border-box !important;
      }
      html[data-gb-wide-build="1"] ms-code-assistant-chat .bubble {
        max-width: 92% !important;
      }
      /* Adaptive Material 3 Light & Dark Tokens for Compact & MCP Popovers */
      .gb-compact-popover,
      .gb-mcp-popover {
        --mp-bg: #1e1f20;
        --mp-card: #161718;
        --mp-tonal: #282a2c;
        --mp-tonal-hover: #333537;
        --mp-drawer: #131314;
        --mp-input-bg: #131314;
        --mp-border: #3c4043;
        --mp-border-subtle: rgba(255, 255, 255, 0.08);
        --mp-text: #e3e3e3;
        --mp-sub: #c4c7c5;
        --mp-muted: #8e918f;
        --mp-accent: #a8c7fa;
        --mp-accent-hover: #d3e3fd;
        --mp-on-accent: #062e6f;
        --mp-accent-soft: rgba(168, 199, 250, 0.14);
        --mp-switch-off: #444746;
        --mp-switch-off-thumb: #c4c7c5;
        --mp-switch-on: #a8c7fa;
        --mp-switch-on-thumb: #062e6f;
        --mp-ok: #34a853;
        --mp-ok-text: #81c995;
        --mp-ok-soft: rgba(52, 168, 83, 0.14);
        --mp-warn: #f9ab00;
        --mp-warn-text: #fdd663;
        --mp-warn-soft: rgba(249, 171, 0, 0.14);
        --mp-err: #f28b82;
        --mp-err-text: #f28b82;
        --mp-err-soft: rgba(242, 139, 130, 0.14);
        --mp-shadow: 0 12px 32px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.06);
      }
      .gb-compact-popover[data-gb-theme="light"],
      .gb-mcp-popover[data-gb-theme="light"],
      html[data-gb-theme="light"] .gb-compact-popover,
      html[data-gb-theme="light"] .gb-mcp-popover {
        --mp-bg: #ffffff;
        --mp-card: #ffffff;
        --mp-tonal: #f1f3f4;
        --mp-tonal-hover: #e8eaed;
        --mp-drawer: #f8fafd;
        --mp-input-bg: #f8fafd;
        --mp-border: #dadce0;
        --mp-border-subtle: #eceff1;
        --mp-text: #1f1f1f;
        --mp-sub: #444746;
        --mp-muted: #5f6368;
        --mp-accent: #0b57d0;
        --mp-accent-hover: #0842a0;
        --mp-on-accent: #ffffff;
        --mp-accent-soft: #e8f0fe;
        --mp-switch-off: #c4c7c5;
        --mp-switch-off-thumb: #ffffff;
        --mp-switch-on: #0b57d0;
        --mp-switch-on-thumb: #ffffff;
        --mp-ok: #146c2e;
        --mp-ok-text: #146c2e;
        --mp-ok-soft: #e6f4ea;
        --mp-warn: #b06000;
        --mp-warn-text: #b06000;
        --mp-warn-soft: #fef7e0;
        --mp-err: #c5221f;
        --mp-err-text: #c5221f;
        --mp-err-soft: #fce8e6;
        --mp-shadow: 0 8px 28px rgba(60, 64, 67, 0.16), 0 1px 3px rgba(60, 64, 67, 0.08);
      }
      /* Explicit Compact Popover */
      .gb-compact-popover {
        position: fixed !important;
        z-index: 2147483645 !important;
        width: 390px !important;
        max-width: calc(100vw - 24px) !important;
        padding: 15px 16px !important;
        border-radius: 16px !important;
        background: var(--mp-bg) !important;
        color: var(--mp-text) !important;
        border: 1px solid var(--mp-border) !important;
        box-shadow: var(--mp-shadow) !important;
        font-family: 'Google Sans Text', Inter, Roboto, system-ui, sans-serif !important;
        box-sizing: border-box !important;
      }
      .gb-compact-popover .gb-cp-title {
        font-size: 13.5px !important;
        font-weight: 600 !important;
        margin-bottom: 6px !important;
        color: var(--mp-text) !important;
      }
      .gb-compact-popover .gb-cp-desc {
        font-size: 12px !important;
        line-height: 1.48 !important;
        color: var(--mp-muted) !important;
        margin-bottom: 10px !important;
      }
      .gb-compact-popover .gb-cp-input {
        width: 100% !important;
        padding: 7px 10px !important;
        border-radius: 8px !important;
        border: 1px solid var(--mp-border) !important;
        background: var(--mp-input-bg) !important;
        color: var(--mp-text) !important;
        font-size: 12.5px !important;
        outline: none !important;
        box-sizing: border-box !important;
        margin-bottom: 12px !important;
      }
      .gb-compact-popover .gb-cp-input:focus {
        border-color: var(--mp-accent) !important;
        background: var(--mp-bg) !important;
      }
      .gb-compact-popover .gb-cp-actions {
        display: flex !important;
        align-items: center !important;
        justify-content: flex-end !important;
        gap: 6px !important;
        flex-wrap: wrap !important;
      }
      .gb-compact-popover .gb-cp-btn {
        height: 30px !important;
        padding: 0 11px !important;
        border-radius: 8px !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        cursor: pointer !important;
        border: 1px solid transparent !important;
      }
      .gb-compact-popover .gb-cp-btn-ghost {
        background: transparent !important;
        color: var(--mp-muted) !important;
      }
      .gb-compact-popover .gb-cp-btn-ghost:hover {
        background: var(--mp-tonal) !important;
        color: var(--mp-text) !important;
      }
      .gb-compact-popover .gb-cp-btn-secondary {
        background: var(--mp-tonal) !important;
        border-color: var(--mp-border) !important;
        color: var(--mp-text) !important;
      }
      .gb-compact-popover .gb-cp-btn-secondary:hover {
        background: var(--mp-tonal-hover) !important;
      }
      .gb-compact-popover .gb-cp-btn-primary {
        background: var(--mp-accent) !important;
        color: var(--mp-on-accent) !important;
        font-weight: 600 !important;
      }
      /* Official AI Studio M3 Pill Switch */
      .gb-m3-switch {
        position: relative !important;
        width: 34px !important;
        height: 20px !important;
        border-radius: 9999px !important;
        border: none !important;
        background: var(--mp-switch-off) !important;
        cursor: pointer !important;
        flex: 0 0 auto !important;
        padding: 0 !important;
        transition: background 0.15s ease, opacity 0.15s ease !important;
      }
      .gb-m3-switch::after {
        content: "" !important;
        position: absolute !important;
        top: 3px !important;
        left: 3px !important;
        width: 14px !important;
        height: 14px !important;
        border-radius: 50% !important;
        background: var(--mp-switch-off-thumb) !important;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2) !important;
        transition: transform 0.15s cubic-bezier(0.2, 0, 0, 1), background 0.15s ease !important;
      }
      .gb-m3-switch[aria-checked="true"] {
        background: var(--mp-switch-on) !important;
      }
      .gb-m3-switch[aria-checked="true"]::after {
        background: var(--mp-switch-on-thumb) !important;
        transform: translateX(14px) !important;
      }
      .gb-m3-switch.sm {
        width: 28px !important;
        height: 16px !important;
      }
      .gb-m3-switch.sm::after {
        top: 2px !important;
        left: 2px !important;
        width: 12px !important;
        height: 12px !important;
      }
      .gb-m3-switch.sm[aria-checked="true"]::after {
        transform: translateX(12px) !important;
      }
      .gb-m3-switch:disabled {
        opacity: 0.38 !important;
        cursor: not-allowed !important;
      }
      /* In-Page MCP Management Popover (M3 Light & Dark) */
      .gb-mcp-popover {
        position: fixed !important;
        z-index: 2147483645 !important;
        width: 404px !important;
        max-width: calc(100vw - 24px) !important;
        max-height: min(560px, calc(100vh - 80px)) !important;
        display: flex !important;
        flex-direction: column !important;
        padding: 14px !important;
        border-radius: 16px !important;
        background: var(--mp-bg) !important;
        color: var(--mp-text) !important;
        border: 1px solid var(--mp-border) !important;
        box-shadow: var(--mp-shadow) !important;
        font-family: 'Google Sans Text', Inter, Roboto, system-ui, sans-serif !important;
        box-sizing: border-box !important;
      }
      .gb-mcp-popover .gb-mp-svg {
        width: 15px !important;
        height: 15px !important;
        fill: currentColor !important;
        flex: 0 0 auto !important;
        display: block !important;
      }
      .gb-mcp-popover .gb-mp-svg.sm {
        width: 13.5px !important;
        height: 13.5px !important;
      }
      .gb-mcp-popover .gb-mp-svg.xs {
        width: 12px !important;
        height: 12px !important;
      }
      @keyframes gbMpSpin {
        to { transform: rotate(360deg); }
      }
      .gb-mcp-popover .spinning .gb-mp-svg {
        animation: gbMpSpin 0.75s linear infinite !important;
      }
      .gb-mcp-popover .gb-mp-head {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 8px !important;
        margin-bottom: 10px !important;
      }
      .gb-mcp-popover .gb-mp-title-wrap {
        display: flex !important;
        align-items: center !important;
        gap: 7px !important;
        min-width: 0 !important;
      }
      .gb-mcp-popover .gb-mp-title {
        font-size: 13.5px !important;
        font-weight: 600 !important;
        letter-spacing: -0.01em !important;
        white-space: nowrap !important;
      }
      .gb-mcp-popover .gb-mp-badge {
        padding: 2px 8px !important;
        border-radius: 999px !important;
        font-size: 11px !important;
        font-weight: 500 !important;
        background: var(--mp-accent-soft) !important;
        color: var(--mp-accent) !important;
        white-space: nowrap !important;
        font-variant-numeric: tabular-nums !important;
      }
      .gb-mcp-popover .gb-mp-badge.warn {
        background: var(--mp-warn-soft) !important;
        color: var(--mp-warn-text) !important;
      }
      .gb-mcp-popover .gb-mp-head-btns {
        display: flex !important;
        align-items: center !important;
        gap: 6px !important;
      }
      .gb-mcp-popover .gb-mp-icon-btn {
        width: 28px !important;
        height: 28px !important;
        padding: 0 !important;
        border-radius: 8px !important;
        border: 1px solid var(--mp-border) !important;
        background: var(--mp-card) !important;
        color: var(--mp-muted) !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        cursor: pointer !important;
        transition: background 0.12s ease, color 0.12s ease !important;
      }
      .gb-mcp-popover .gb-mp-icon-btn.sm {
        width: 25px !important;
        height: 25px !important;
        border-color: transparent !important;
        background: transparent !important;
        border-radius: 6px !important;
      }
      .gb-mcp-popover .gb-mp-icon-btn:hover {
        background: var(--mp-tonal) !important;
        color: var(--mp-text) !important;
      }
      .gb-mcp-popover .gb-mp-icon-btn.danger-hover:hover {
        background: var(--mp-err-soft) !important;
        color: var(--mp-err-text) !important;
      }
      .gb-mcp-popover .gb-mp-btn,
      .gb-mcp-popover .gb-mp-mini-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 4px !important;
        height: 28px !important;
        padding: 0 10px !important;
        border-radius: 8px !important;
        border: 1px solid var(--mp-border) !important;
        background: var(--mp-tonal) !important;
        color: var(--mp-text) !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        cursor: pointer !important;
        white-space: nowrap !important;
        transition: background 0.12s ease, filter 0.12s ease !important;
      }
      .gb-mcp-popover .gb-mp-btn:hover,
      .gb-mcp-popover .gb-mp-mini-btn:hover {
        background: var(--mp-tonal-hover) !important;
      }
      .gb-mcp-popover .gb-mp-btn.sm {
        height: 25px !important;
        padding: 0 9px !important;
        font-size: 11.5px !important;
        border-radius: 999px !important;
      }
      .gb-mcp-popover .gb-mp-mini-btn {
        height: 22px !important;
        padding: 0 7px !important;
        font-size: 11px !important;
        border-radius: 6px !important;
      }
      .gb-mcp-popover .gb-mp-btn-primary {
        background: var(--mp-accent) !important;
        color: var(--mp-on-accent) !important;
        border-color: transparent !important;
        font-weight: 600 !important;
      }
      .gb-mcp-popover .gb-mp-btn-primary:hover {
        background: var(--mp-accent-hover) !important;
      }
      .gb-mcp-popover .gb-mp-btn-tonal {
        background: var(--mp-accent-soft) !important;
        color: var(--mp-accent) !important;
        border-color: transparent !important;
      }
      .gb-mcp-popover .gb-mp-mini-btn.danger {
        background: var(--mp-err-soft) !important;
        color: var(--mp-err-text) !important;
        border-color: transparent !important;
        font-weight: 600 !important;
      }
      .gb-mcp-popover .gb-mp-search-wrap {
        position: relative !important;
        display: flex !important;
        align-items: center !important;
        margin-bottom: 9px !important;
      }
      .gb-mcp-popover .gb-mp-search-icon {
        position: absolute !important;
        left: 10px !important;
        width: 15px !important;
        height: 15px !important;
        fill: var(--mp-muted) !important;
        pointer-events: none !important;
      }
      .gb-mcp-popover .gb-mp-search-input {
        width: 100% !important;
        height: 32px !important;
        padding: 0 10px 0 31px !important;
        border-radius: 9px !important;
        border: 1px solid var(--mp-border) !important;
        background: var(--mp-tonal) !important;
        color: var(--mp-text) !important;
        font-size: 12px !important;
        box-sizing: border-box !important;
        outline: none !important;
        transition: border-color 0.12s ease, background 0.12s ease !important;
      }
      .gb-mcp-popover .gb-mp-search-input::placeholder {
        color: var(--mp-muted) !important;
      }
      .gb-mcp-popover .gb-mp-search-input:focus {
        border-color: var(--mp-accent) !important;
        background: var(--mp-bg) !important;
      }
      .gb-mcp-popover .gb-mp-input {
        width: 100% !important;
        padding: 6.5px 9px !important;
        border-radius: 8px !important;
        border: 1px solid var(--mp-border) !important;
        background: var(--mp-input-bg) !important;
        color: var(--mp-text) !important;
        font-size: 12px !important;
        box-sizing: border-box !important;
        margin-bottom: 7px !important;
        outline: none !important;
      }
      .gb-mcp-popover .gb-mp-input:focus {
        border-color: var(--mp-accent) !important;
        background: var(--mp-bg) !important;
      }
      .gb-mcp-popover .gb-mp-textarea {
        min-height: 48px !important;
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace !important;
        font-size: 11px !important;
      }
      .gb-mcp-popover .gb-mp-feedback {
        display: flex !important;
        align-items: center !important;
        gap: 6px !important;
        padding: 6px 10px !important;
        border-radius: 8px !important;
        font-size: 11.5px !important;
        margin-bottom: 8px !important;
        background: var(--mp-tonal) !important;
        color: var(--mp-sub) !important;
      }
      .gb-mcp-popover .gb-mp-feedback.err {
        color: var(--mp-err-text) !important;
        background: var(--mp-err-soft) !important;
      }
      .gb-mcp-popover .gb-mp-feedback.ok {
        color: var(--mp-ok-text) !important;
        background: var(--mp-ok-soft) !important;
      }
      .gb-mcp-popover .gb-mp-editor {
        padding: 10px 11px !important;
        border-radius: 11px !important;
        border: 1px solid var(--mp-accent) !important;
        background: var(--mp-drawer) !important;
        margin-bottom: 9px !important;
      }
      .gb-mcp-popover .gb-mp-ed-title {
        font-size: 12px !important;
        font-weight: 600 !important;
        margin-bottom: 7px !important;
      }
      .gb-mcp-popover .gb-mp-ed-actions {
        display: flex !important;
        align-items: center !important;
        justify-content: flex-end !important;
        gap: 6px !important;
        margin-top: 2px !important;
      }
      .gb-mcp-popover .gb-mp-list {
        overflow-y: auto !important;
        display: flex !important;
        flex-direction: column !important;
        gap: 7px !important;
        max-height: 370px !important;
        padding-right: 1px !important;
      }
      .gb-mcp-popover .gb-mp-card {
        border-radius: 11px !important;
        background: var(--mp-card) !important;
        border: 1px solid var(--mp-border) !important;
        overflow: hidden !important;
        transition: border-color 0.14s ease, opacity 0.14s ease !important;
      }
      .gb-mcp-popover .gb-mp-card.is-disabled {
        opacity: 0.62 !important;
      }
      .gb-mcp-popover .gb-mp-card.has-issue {
        border-color: var(--mp-warn) !important;
      }
      .gb-mcp-popover .gb-mp-card-top {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 6px !important;
        padding: 8px 10px 3px 8px !important;
      }
      .gb-mcp-popover .gb-mp-title-btn {
        flex: 1 !important;
        min-width: 0 !important;
        display: flex !important;
        align-items: center !important;
        gap: 6px !important;
        padding: 0 !important;
        border: none !important;
        background: transparent !important;
        color: var(--mp-text) !important;
        cursor: pointer !important;
        text-align: left !important;
      }
      .gb-mcp-popover .gb-mp-chev {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        color: var(--mp-muted) !important;
        transition: transform 0.16s ease !important;
      }
      .gb-mcp-popover .gb-mp-chev.hidden-chev {
        visibility: hidden !important;
        width: 10px !important;
      }
      .gb-mcp-popover .gb-mp-card.is-expanded .gb-mp-chev {
        transform: rotate(90deg) !important;
      }
      .gb-mcp-popover .gb-mp-dot {
        width: 7.5px !important;
        height: 7.5px !important;
        border-radius: 999px !important;
        flex: 0 0 auto !important;
      }
      .gb-mcp-popover .gb-mp-dot.ok { background: var(--mp-ok) !important; }
      .gb-mcp-popover .gb-mp-dot.warn { background: var(--mp-warn) !important; }
      .gb-mcp-popover .gb-mp-dot.err { background: var(--mp-err) !important; }
      .gb-mcp-popover .gb-mp-srv-name {
        font-size: 13px !important;
        font-weight: 600 !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
      }
      .gb-mcp-popover .gb-mp-chip {
        padding: 1px 6px !important;
        border-radius: 6px !important;
        font-size: 10.5px !important;
        font-weight: 500 !important;
        font-variant-numeric: tabular-nums !important;
        color: var(--mp-muted) !important;
        background: var(--mp-tonal) !important;
        flex: 0 0 auto !important;
      }
      .gb-mcp-popover .gb-mp-chip.ok {
        color: var(--mp-ok-text) !important;
        background: var(--mp-ok-soft) !important;
      }
      .gb-mcp-popover .gb-mp-chip.warn {
        color: var(--mp-warn-text) !important;
        background: var(--mp-warn-soft) !important;
      }
      .gb-mcp-popover .gb-mp-chip.err {
        color: var(--mp-err-text) !important;
        background: var(--mp-err-soft) !important;
      }
      .gb-mcp-popover .gb-mp-right-cluster {
        display: inline-flex !important;
        align-items: center !important;
        gap: 3px !important;
        flex: 0 0 auto !important;
      }
      .gb-mcp-popover .gb-mp-right-cluster .gb-m3-switch {
        margin-left: 4px !important;
      }
      .gb-mcp-popover .gb-mp-meta-row {
        display: flex !important;
        align-items: center !important;
        gap: 8px !important;
        padding: 0 10px 8px 29px !important;
        font-size: 11px !important;
        min-width: 0 !important;
      }
      .gb-mcp-popover .gb-mp-auth-status {
        display: inline-flex !important;
        align-items: center !important;
        gap: 3px !important;
        font-weight: 500 !important;
        white-space: nowrap !important;
        flex: 0 0 auto !important;
      }
      .gb-mcp-popover .gb-mp-auth-status.ok { color: var(--mp-ok-text) !important; }
      .gb-mcp-popover .gb-mp-auth-status.warn { color: var(--mp-warn-text) !important; }
      .gb-mcp-popover .gb-mp-auth-status.err { color: var(--mp-err-text) !important; }
      .gb-mcp-popover .gb-mp-auth-status.muted { color: var(--mp-muted) !important; }
      .gb-mcp-popover .gb-mp-url-hint {
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace !important;
        font-size: 10.5px !important;
        color: var(--mp-muted) !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
        min-width: 0 !important;
      }
      .gb-mcp-popover .gb-mp-callout {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 8px !important;
        padding: 7px 10px !important;
        border-top: 1px solid var(--mp-border-subtle) !important;
        font-size: 11.5px !important;
      }
      .gb-mcp-popover .gb-mp-callout.warn {
        background: var(--mp-warn-soft) !important;
        color: var(--mp-warn-text) !important;
      }
      .gb-mcp-popover .gb-mp-callout.err {
        background: var(--mp-err-soft) !important;
        color: var(--mp-err-text) !important;
      }
      .gb-mcp-popover .gb-mp-callout-msg {
        flex: 1 !important;
        min-width: 0 !important;
        line-height: 1.35 !important;
        word-break: break-word !important;
      }
      .gb-mcp-popover .gb-mp-tools {
        padding: 7px 10px 9px !important;
        border-top: 1px solid var(--mp-border-subtle) !important;
        background: var(--mp-drawer) !important;
        display: flex !important;
        flex-direction: column !important;
        gap: 4px !important;
        max-height: 185px !important;
        overflow-y: auto !important;
      }
      .gb-mcp-popover .gb-mp-tools-head {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        font-size: 11px !important;
        color: var(--mp-muted) !important;
        margin-bottom: 3px !important;
      }
      .gb-mcp-popover .gb-mp-tool-row {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 8px !important;
        padding: 5px 7px !important;
        border-radius: 7px !important;
        background: var(--mp-card) !important;
        border: 1px solid var(--mp-border-subtle) !important;
      }
      .gb-mcp-popover .gb-mp-tool-txt {
        min-width: 0 !important;
        flex: 1 !important;
      }
      .gb-mcp-popover .gb-mp-tool-name {
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace !important;
        font-size: 11px !important;
        font-weight: 600 !important;
        color: var(--mp-text) !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
      }
      .gb-mcp-popover .gb-mp-tool-desc {
        font-size: 10.5px !important;
        color: var(--mp-muted) !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
      }
      .gb-mcp-popover .gb-mp-empty {
        padding: 16px 12px !important;
        text-align: center !important;
        font-size: 12px !important;
        color: var(--mp-muted) !important;
        border-radius: 10px !important;
        border: 1px dashed var(--mp-border) !important;
      }
      /* Live Pending Steer / Queue Bar above Composer */
      #gb-pending-queue-bar {
        width: min(800px, calc(100% - 32px)) !important;
        max-width: 800px !important;
        margin: 0 auto 8px auto !important;
        padding: 6px 8px !important;
        border-radius: 14px !important;
        background: #1e1f20 !important;
        border: 1px solid rgba(138, 180, 248, 0.28) !important;
        display: flex !important;
        flex-direction: column !important;
        gap: 5px !important;
        box-sizing: border-box !important;
        font-family: Inter, 'Google Sans Text', Roboto, system-ui, sans-serif !important;
      }
      html[data-gb-theme="light"] #gb-pending-queue-bar {
        background: #f1f5f9 !important;
        border-color: rgba(11, 87, 208, 0.24) !important;
      }
      #gb-pending-queue-bar .gb-pq-row {
        display: flex !important;
        align-items: center !important;
        gap: 8px !important;
        min-height: 26px !important;
      }
      #gb-pending-queue-bar .gb-pq-mode-btn {
        flex-shrink: 0 !important;
        height: 22px !important;
        padding: 0 8px !important;
        border-radius: 999px !important;
        font-size: 11.5px !important;
        font-weight: 600 !important;
        cursor: pointer !important;
        border: 1px solid rgba(138, 180, 248, 0.35) !important;
        background: rgba(138, 180, 248, 0.15) !important;
        color: #8ab4f8 !important;
      }
      #gb-pending-queue-bar .gb-pq-mode-btn[data-mode="queue"] {
        border-color: rgba(255, 255, 255, 0.18) !important;
        background: rgba(255, 255, 255, 0.06) !important;
        color: #c4c7c5 !important;
      }
      html[data-gb-theme="light"] #gb-pending-queue-bar .gb-pq-mode-btn {
        border-color: rgba(11, 87, 208, 0.3) !important;
        background: rgba(11, 87, 208, 0.1) !important;
        color: #0b57d0 !important;
      }
      #gb-pending-queue-bar .gb-pq-text {
        flex: 1 1 auto !important;
        min-width: 0 !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
        font-size: 12.5px !important;
        color: #e3e3e3 !important;
      }
      html[data-gb-theme="light"] #gb-pending-queue-bar .gb-pq-text {
        color: #1f2937 !important;
      }
      #gb-pending-queue-bar .gb-pq-act-btn {
        flex-shrink: 0 !important;
        height: 22px !important;
        padding: 0 8px !important;
        border-radius: 6px !important;
        font-size: 11.5px !important;
        font-weight: 500 !important;
        cursor: pointer !important;
        border: 1px solid rgba(255, 255, 255, 0.14) !important;
        background: rgba(255, 255, 255, 0.06) !important;
        color: #e3e3e3 !important;
      }
      #gb-pending-queue-bar .gb-pq-act-btn:hover {
        background: rgba(255, 255, 255, 0.14) !important;
      }
      #gb-pending-queue-bar .gb-pq-cancel-btn {
        color: #f28b82 !important;
        border-color: rgba(242, 139, 130, 0.25) !important;
      }
      [data-gb-isolated-input-wrap="1"] {
        position: relative !important;
        height: auto !important;
        min-height: 0 !important;
      }
      [data-gb-isolated-input-wrap="1"]::before,
      [data-gb-isolated-input-wrap="1"]::after {
        content: none !important;
        display: none !important;
        height: 0 !important;
      }
      textarea[data-gb-hidden-native-input="1"] {
        position: absolute !important;
        left: 0 !important;
        bottom: 0 !important;
        width: 1px !important;
        height: 1px !important;
        min-height: 0 !important;
        max-height: 1px !important;
        padding: 0 !important;
        margin: 0 !important;
        border: 0 !important;
        opacity: 0 !important;
        pointer-events: none !important;
        overflow: hidden !important;
        resize: none !important;
        clip-path: inset(50%) !important;
        z-index: -1 !important;
      }
      #gb-bridge-user-input {
        display: block !important;
        width: 100% !important;
        align-self: flex-start !important;
        min-height: 36px;
        max-height: 220px;
        margin: 0 !important;
        border: none !important;
        outline: none !important;
        box-shadow: none !important;
        background: transparent !important;
        color: inherit !important;
        caret-color: currentColor !important;
        font-family: 'Google Sans Text', 'Google Sans', Roboto, system-ui, sans-serif;
        font-size: 14px;
        line-height: 1.5;
        resize: none !important;
        overflow-y: hidden;
        box-sizing: border-box !important;
      }
      #gb-bridge-user-input::placeholder {
        color: rgba(154, 160, 166, 0.78);
      }
      html[data-gb-theme="light"] #gb-bridge-user-input::placeholder {
        color: rgba(95, 99, 104, 0.78);
      }
      button[data-gb-hide-idle-send="1"] {
        opacity: 0 !important;
        pointer-events: none !important;
        position: absolute !important;
        width: 1px !important;
        height: 1px !important;
        padding: 0 !important;
        margin: 0 !important;
        overflow: hidden !important;
      }
      #gb-bridge-send-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 4px !important;
        height: 34px !important;
        min-width: 34px !important;
        padding: 0 !important;
        margin: 0 2px !important;
        border-radius: 999px !important;
        border: none !important;
        background: #e3e3e3 !important;
        color: #131314 !important;
        font-family: 'Google Sans Text', Roboto, system-ui, sans-serif !important;
        font-size: 12px !important;
        font-weight: 600 !important;
        cursor: pointer !important;
        flex-shrink: 0 !important;
        transition: transform 0.12s ease, opacity 0.12s ease, background 0.15s ease !important;
      }
      #gb-bridge-send-btn[hidden] {
        display: none !important;
      }
      html[data-gb-theme="light"] #gb-bridge-send-btn {
        background: #1f1f1f !important;
        color: #ffffff !important;
      }
      #gb-bridge-send-btn.is-steer {
        padding: 0 11px !important;
        height: 30px !important;
        background: rgba(138, 180, 248, 0.18) !important;
        color: #8ab4f8 !important;
        border: 1px solid rgba(138, 180, 248, 0.4) !important;
      }
      html[data-gb-theme="light"] #gb-bridge-send-btn.is-steer {
        background: rgba(26, 115, 232, 0.12) !important;
        color: #1a73e8 !important;
        border: 1px solid rgba(26, 115, 232, 0.35) !important;
      }
      #gb-bridge-send-btn:hover {
        opacity: 0.92 !important;
      }
      #gb-bridge-send-btn svg {
        width: 18px !important;
        height: 18px !important;
        fill: currentColor !important;
        display: block !important;
      }
    `;
    if (st.textContent !== cssText) st.textContent = cssText;
  }

  function formatDurationShort(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 1000) return `${Math.round(n)}ms`;
    if (n < 60000) return `${(n / 1000).toFixed(1)}s`;
    const m = Math.floor(n / 60000);
    const s = Math.round((n % 60000) / 1000);
    return `${m}m ${s}s`;
  }

  function summarizeToolActions(entries, verbMode = "past") {
    if (!entries || entries.length === 0) return verbMode === "past" ? "Completed MCP tool step" : "Calling MCP tool";
    let cmds = 0;
    let reads = 0;
    let edits = 0;
    let searches = 0;
    const otherNames = [];
    for (const e of entries) {
      const t = String(e.tool || "").toLowerCase();
      if (/run_command|exec_command|run_checks|run_vps|run_pc/.test(t)) cmds += 1;
      else if (/read_file|read_slices|quick_outline|view_file|read_vps|read_pc/.test(t)) reads += 1;
      else if (/apply_edits|edit_file|write_file|file_edit|write_vps|write_pc/.test(t)) edits += 1;
      else if (/search|describe|list_dir|skills/.test(t)) searches += 1;
      else otherNames.push(e.server && e.tool ? `${e.server}.${e.tool}` : e.tool || e.server || "tool");
    }
    const parts = [];
    if (cmds) parts.push(verbMode === "past" ? `Ran ${cmds} ${cmds === 1 ? "command" : "commands"}` : `Run ${cmds} ${cmds === 1 ? "command" : "commands"}`);
    if (reads) parts.push(verbMode === "past" ? `read ${reads} ${reads === 1 ? "file" : "files"}` : `read ${reads} ${reads === 1 ? "file" : "files"}`);
    if (edits) parts.push(verbMode === "past" ? `edited ${edits} ${edits === 1 ? "file" : "files"}` : `edit ${edits} ${edits === 1 ? "file" : "files"}`);
    if (searches) parts.push(verbMode === "past" ? `${searches} ${searches === 1 ? "search" : "searches"}` : `${searches} ${searches === 1 ? "search" : "searches"}`);
    if (otherNames.length > 0) parts.push(otherNames.slice(0, 2).join(", ") + (otherNames.length > 2 ? ` +${otherNames.length - 2}` : ""));
    const joined = parts.join(", ");
    return joined ? joined[0].toUpperCase() + joined.slice(1) : `${entries.length} MCP step(s)`;
  }

  function parseMcpResultEntries(rawText) {
    const entries = [];
    const blockRe = /@@MCP-RESULT@@\s*([\s\S]*?)(?:@@END-MCP-RESULT@@|(?=@@MCP-RESULT@@)|$)/g;
    let m;
    while ((m = blockRe.exec(rawText)) !== null) {
      const chunk = m[1]
        .trim()
        .replace(/^```[a-z0-9_+.-]*\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      if (!chunk) continue;
      let parsed = null;
      try {
        parsed = JSON.parse(chunk);
      } catch (_) {
        const srvM = chunk.match(/"server"\s*:\s*"([^"]+)"/);
        const toolM = chunk.match(/"tool"\s*:\s*"([^"]+)"/);
        const okM = chunk.match(/"ok"\s*:\s*(true|false)/);
        const durM = chunk.match(/"durationMs"\s*:\s*(\d+)/);
        parsed = {
          server: srvM ? srvM[1] : "",
          tool: toolM ? toolM[1] : "tool",
          ok: okM ? okM[1] === "true" : true,
          durationMs: durM ? Number(durM[1]) : 0,
          result: chunk.slice(0, 1500),
        };
      }
      if (parsed) {
        entries.push({
          server: String(parsed.server || ""),
          tool: String(parsed.tool || "tool"),
          ok: parsed.ok !== false,
          durationMs: Number(parsed.durationMs || 0),
          preview:
            typeof parsed.error === "string" && parsed.error
              ? `Error: ${parsed.error}`
              : typeof parsed.result === "string"
              ? parsed.result
              : JSON.stringify(parsed.result ?? parsed, null, 2),
        });
      }
    }
    // Handle truncated tail bubbles that only contain @@END-MCP-RESULT@@ without opening tag
    if (entries.length === 0 && rawText.includes("@@END-MCP-RESULT@@")) {
      const srvM = rawText.match(/"server"\s*:\s*"([^"]+)"/);
      const toolM = rawText.match(/"tool"\s*:\s*"([^"]+)"/);
      entries.push({
        server: srvM ? srvM[1] : "mcp",
        tool: toolM ? toolM[1] : "result",
        ok: !/"ok"\s*:\s*false/.test(rawText),
        durationMs: 0,
        preview: rawText.slice(0, 1800),
      });
    }
    return entries;
  }

  function parseMcpCallEntries(rawText) {
    const entries = [];
    const blockRe = /@@MCP-CALL@@\s*([\s\S]*?)(?:@@END-MCP-CALL@@|@@END_MCP_CALL@@|@@\/MCP-CALL@@|$)/g;
    let m;
    while ((m = blockRe.exec(rawText)) !== null) {
      const chunk = m[1]
        .trim()
        .replace(/^```[a-z0-9_+.-]*\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      if (!chunk) continue;
      try {
        const obj = JSON.parse(chunk);
        entries.push({
          server: String(obj.server || ""),
          tool: String(obj.tool || "tool"),
          ok: true,
          durationMs: 0,
          preview: JSON.stringify(obj.arguments ?? obj, null, 2),
        });
      } catch (_) {
        const srvM = chunk.match(/"server"\s*:\s*"([^"]+)"/);
        const toolM = chunk.match(/"tool"\s*:\s*"([^"]+)"/);
        entries.push({
          server: srvM ? srvM[1] : "",
          tool: toolM ? toolM[1] : "tool",
          ok: true,
          durationMs: 0,
          preview: chunk.slice(0, 1200),
        });
      }
    }
    return entries;
  }

  function attachTagentsCard(targetEl, kind, summaryText, durText, entries = [], userPreviewText = "") {
    if (!targetEl || targetEl.dataset.gbFoldBound === "1") return;
    targetEl.dataset.gbFoldBound = "1";
    targetEl.classList.add("gb-raw-folded");

    const wrap = document.createElement("div");
    wrap.setAttribute("data-mcp-bridge-mask", "1");
    wrap.className = "gb-tagents-wrap";

    const allOk = entries.length === 0 || entries.every((e) => e.ok !== false);
    const statusCls = kind === "result" ? (allOk ? "ok" : "err") : kind === "boot" ? "boot" : "call";
    const statusGlyph = kind === "result" ? (allOk ? "✓" : "✕") : kind === "boot" ? "⚙" : "⚡";

    const row = document.createElement("button");
    row.type = "button";
    row.setAttribute("data-mcp-bridge-mask", "1");
    row.className = "gb-tagents-row";

    const stSpan = document.createElement("span");
    stSpan.className = `gb-tagents-status ${statusCls}`;
    stSpan.textContent = statusGlyph;
    row.appendChild(stSpan);

    const termSpan = document.createElement("span");
    termSpan.className = "gb-tagents-term";
    termSpan.textContent = ">_";
    row.appendChild(termSpan);

    const sumSpan = document.createElement("span");
    sumSpan.className = "gb-tagents-summary";
    sumSpan.textContent = summaryText;
    row.appendChild(sumSpan);

    if (durText) {
      const durSpan = document.createElement("span");
      durSpan.className = "gb-tagents-dur";
      durSpan.textContent = durText;
      row.appendChild(durSpan);
    }

    const chevSpan = document.createElement("span");
    chevSpan.className = "gb-tagents-chev";
    chevSpan.textContent = "›";
    row.appendChild(chevSpan);

    const body = document.createElement("div");
    body.setAttribute("data-mcp-bridge-mask", "1");
    body.className = "gb-tagents-body";

    if (entries.length > 0) {
      for (const e of entries) {
        const item = document.createElement("div");
        item.className = "gb-tagents-item";
        const head = document.createElement("div");
        head.className = "gb-tagents-item-head";
        const left = document.createElement("span");
        left.textContent = `${e.ok === false ? "✕" : "✓"} ${e.server ? `${e.server}.` : ""}${e.tool}`;
        head.appendChild(left);
        if (e.durationMs > 0) {
          const right = document.createElement("span");
          right.className = "gb-tagents-dur";
          right.textContent = formatDurationShort(e.durationMs);
          head.appendChild(right);
        }
        const pre = document.createElement("pre");
        pre.className = "gb-tagents-pre";
        const previewStr = String(e.preview || "");
        pre.textContent = previewStr.length > 2600 ? previewStr.slice(0, 2600) + "\n… (truncated)" : previewStr;
        item.appendChild(head);
        item.appendChild(pre);
        body.appendChild(item);
      }
    }

    row.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const willOpen = !row.classList.toggle("expanded");
      if (entries.length > 0) {
        body.classList.toggle("open", !willOpen);
      } else {
        targetEl.classList.toggle("gb-raw-folded", willOpen);
      }
    });

    wrap.appendChild(row);
    if (entries.length > 0) wrap.appendChild(body);
    if (userPreviewText) {
      const prev = document.createElement("div");
      prev.setAttribute("data-mcp-bridge-mask", "1");
      prev.className = "gb-mcp-user-preview";
      prev.textContent = userPreviewText;
      wrap.appendChild(prev);
    }

    targetEl.parentNode?.insertBefore(wrap, targetEl);
  }

  function applyVisualMcpFolding() {
    try {
      ensureBridgeMaskStyles();

      // 1a. Render fenced model @@MCP-CALL@@ code blocks in Tagents style (Playground & Build)
      document.querySelectorAll("ms-code-block, pre").forEach((block) => {
        if (block.dataset.gbFoldBound === "1" || block.closest('[data-gb-fold-bound="1"]')) return;
        if (block.tagName === "PRE" && block.closest("ms-code-block")) return;
        const txt = block.textContent || "";
        if (!txt.includes("@@MCP-CALL@@")) return;
        const entries = parseMcpCallEntries(txt);
        const summary = summarizeToolActions(entries, "call");
        attachTagentsCard(block, "call", summary, "", entries);
      });

      // 1b. Render unfenced plain-text @@MCP-CALL@@ paragraphs/chunks (only after closing @@END-MCP-CALL@@ arrives)
      document
        .querySelectorAll("ms-code-assistant-chat p, ms-cmark-node p, ms-text-chunk p, .turn-content p")
        .forEach((pEl) => {
          if (pEl.dataset.gbFoldBound === "1" || pEl.closest('[data-gb-fold-bound="1"]')) return;
          if (pEl.closest("ms-code-block, pre")) return;
          const txt = (pEl.textContent || "").trim();
          if (!txt.startsWith("@@MCP-CALL@@")) return;
          if (!/@@(?:END-MCP-CALL|END_MCP_CALL|\/MCP-CALL)@@/.test(txt)) return;
          const entries = parseMcpCallEntries(txt);
          const summary = summarizeToolActions(entries, "call");
          attachTagentsCard(pEl, "call", summary, "", entries);
        });

      // 2. Render user @@MCP-RESULT@@ and [MCP Bridge Instructions] bubbles in Tagents style (Playground & Build)
      const userContainers = document.querySelectorAll(
        "ms-code-assistant-chat .bubble.user, ms-code-assistant-chat .bubble, ms-chat-turn [data-turn-role='User'] .turn-content, ms-chat-turn.user-turn .turn-content, [data-turn-role='User'] .turn-content, ms-text-chunk, .user-prompt-container"
      );
      userContainers.forEach((node) => {
        if (node.dataset.gbFoldBound === "1" || node.closest('[data-gb-fold-bound="1"]')) return;
        if (node.querySelector("ms-code-block, [data-mcp-bridge-mask='1'], [data-gb-fold-bound='1']")) return;
        const txt = (node.textContent || "").trim();
        if (!txt || txt.length < 24) return;
        // IMPORTANT: Check [MCP Bridge Instructions] and [Context Compaction] FIRST!
        // [MCP Bridge Instructions] mentions "@@MCP-RESULT@@" in its prose instructions, which previously caused
        // line-by-line result folding to misclassify Turn-1 user prompts as tool results and hide the user's first prompt!
        if (
          txt.startsWith("[MCP Bridge Instructions]") ||
          txt.startsWith("[MCP Bridge Toolset Updated]") ||
          txt.startsWith("[System Instructions]")
        ) {
          const reqIdx = txt.lastIndexOf("User request:");
          let userPreview = reqIdx >= 0 ? txt.slice(reqIdx + "User request:".length).trim() : "";
          userPreview = userPreview.replace(/\n*\[MCP Bridge (?:Notice|Update):[\s\S]*$/i, "").trim();
          const toolCount = (txt.match(/^\s*-\s+[a-zA-Z0-9_.-]+\(/gm) || []).length;
          const summary = toolCount > 0 ? `MCP Bridge ready · ${toolCount} tools` : "MCP Bridge ready";
          attachTagentsCard(node, "boot", summary, "", [], userPreview);
          return;
        }
        if (txt.startsWith("[Context Compaction & Session Handoff]")) {
          attachTagentsCard(node, "boot", "⚡ Context compacted & session handoff", "", [], "");
          return;
        }
        if (
          txt.startsWith("@@MCP-RESULT@@") ||
          /\n@@MCP-RESULT@@\s*\{/.test(txt) ||
          txt.includes("@@END-MCP-RESULT@@")
        ) {
          const entries = parseMcpResultEntries(txt);
          const totalMs = entries.reduce((sum, e) => sum + (Number(e.durationMs) || 0), 0);
          const summary = summarizeToolActions(entries, "past");
          attachTagentsCard(node, "result", summary, formatDurationShort(totalMs), entries);
          return;
        }
      });
    } catch (_) {}
  }

  // =========================================================================
  // 1:1 gemini.414222.xyz (Material 3 + Tagents 3-Layer Worklog) Chat Stage
  // Renders inside AI Studio Build (.turn-container) & Playground (.chat-session-content)
  // while keeping raw Angular DOM 100% intact and unmutated underneath.
  // =========================================================================
  const GB_CHEVRON_SVG = `<span class="gb-tw-chevron"><svg viewBox="0 0 24 24"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg></span>`;
  const GB_GEMINI_SPINNER_SVG = `<span class="gb-gemini-spinner" aria-hidden="true"><svg class="gb-gemini-spinner-ring-svg" viewBox="0 0 24 24"><circle class="gb-gemini-spinner-arc" cx="12" cy="12" r="9.5" /></svg><svg class="gb-gemini-spinner-spark-svg" viewBox="0 0 24 24"><path class="gb-gemini-spinner-spark" d="M12 6.5c.35 2.9 2.6 5.15 5.5 5.5-2.9.35-5.15 2.6-5.5 5.5-.35-2.9-2.6-5.15-5.5-5.5 2.9-.35 5.15-2.6 5.5-5.5z"/></svg></span>`;
  function syncSpinnerClockPhase(spinnerEl) {
    if (!spinnerEl || typeof performance === "undefined") return;
    try {
      const now = performance.now();
      const ringSvg = spinnerEl.querySelector(".gb-gemini-spinner-ring-svg");
      const arcEl = spinnerEl.querySelector(".gb-gemini-spinner-arc");
      if (ringSvg) {
        ringSvg.style.animationDelay = `-${((now % 1600) / 1000).toFixed(3)}s`;
      }
      if (arcEl) {
        arcEl.style.animationDelay = `-${((now % 1400) / 1000).toFixed(3)}s, -${((now % 5600) / 1000).toFixed(3)}s`;
      }
    } catch (_) {}
  }
  const GB_STEP_CAT_SVGS = {
    bash: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14H4V8h16v10zm-13-1.41L8.41 18l4.59-4.59L8.41 8.83 7 10.24l3.17 3.17L7 16.59zM13 15h5v2h-5v-2z"/></svg>`,
    search: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>`,
    read: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/></svg>`,
    edit: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>`,
    plug: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 7V3h-2v4h-4V3H8v4h-.01C7 6.99 6 7.99 6 8.99v5.49L9.5 18v3h5v-3l3.5-3.51v-5.5c0-1-1-2-1.99-1.99H16z"/></svg>`,
  };

  let gbTrustedPolicy = null;
  function setStageTrustedHtml(el, htmlStr) {
    if (!el) return;
    const raw = String(htmlStr ?? "");
    if (typeof window.trustedTypes !== "undefined" && window.trustedTypes?.createPolicy) {
      if (!gbTrustedPolicy) {
        for (const name of ["gemini-bridge-stage", "default"]) {
          try {
            gbTrustedPolicy = window.trustedTypes.createPolicy(name, {
              createHTML: (s) => s,
            });
            break;
          } catch (_) {}
        }
      }
      if (gbTrustedPolicy) {
        el.innerHTML = gbTrustedPolicy.createHTML(raw);
        return;
      }
    }
    el.innerHTML = raw;
  }

  function ensureBridgeStageStyles() {
    let st = document.getElementById("gb-bridge-stage-styles");
    if (!st) {
      st = document.createElement("style");
      st.id = "gb-bridge-stage-styles";
      (document.head || document.documentElement)?.appendChild(st);
    }
    const cssText = `
      html[data-gb-bridge-ui="1"] {
        --gb-page-canvas: transparent;
        --gb-page-composer: #1e1f20;
        --gb-page-composer-shadow: 0 2px 12px rgba(0, 0, 0, 0.30), 0 0 0 1px #3c4043;
        --gb-page-composer-shadow-focus: 0 4px 18px rgba(0, 0, 0, 0.42), 0 0 0 1px #5f6368;
      }
      html[data-gb-bridge-ui="1"][data-gb-theme="light"] {
        --gb-page-canvas: transparent;
        --gb-page-composer: #ffffff;
        --gb-page-composer-shadow: 0 2px 10px rgba(60, 64, 67, 0.07), 0 0 0 1px #dadce0;
        --gb-page-composer-shadow-focus: 0 4px 16px rgba(60, 64, 67, 0.12), 0 0 0 1px #bdc1c6;
      }

      html[data-gb-bridge-ui="1"] ms-code-assistant-chat .turn-container[data-gb-stage-mounted="1"] {
        max-width: 100% !important;
        width: 100% !important;
        padding-left: 0 !important;
        padding-right: 0 !important;
        box-sizing: border-box !important;
      }

      /* 1:1 gemini.414222.xyz centered 800px composer (shrink outer dock itself — never nest a second box!) */
      html[data-gb-bridge-ui="1"] ms-code-assistant-chat [data-gb-composer-dock="1"],
      html[data-gb-bridge-ui="1"] ms-playground [data-gb-composer-dock="1"] {
        width: min(800px, calc(100% - 32px)) !important;
        max-width: 800px !important;
        margin-left: auto !important;
        margin-right: auto !important;
        align-self: center !important;
        box-sizing: border-box !important;
      }

      html[data-gb-bridge-ui="1"] ms-code-assistant-chat .turn-container[data-gb-stage-mounted="1"] > :not(#gb-bridge-chat-stage),
      html[data-gb-bridge-ui="1"] .chat-session-content[data-gb-stage-mounted="1"] > :not(#gb-bridge-chat-stage),
      html[data-gb-bridge-ui="1"] [data-gb-stage-host="1"][data-gb-stage-mounted="1"] > :not(#gb-bridge-chat-stage) {
        display: none !important;
      }

      #gb-bridge-chat-stage {
        --gb-font-sans: "Google Sans Text", "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        --gb-font-mono: "JetBrains Mono", "Roboto Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        --gb-surface-canvas: transparent;
        --gb-surface-card: #1e1f20;
        --gb-surface-tonal: #282a2c;
        --gb-surface-tonal-hover: #333537;
        --gb-text-bright: #e3e3e3;
        --gb-text-primary: #e3e3e3;
        --gb-text-secondary: #c4c7c5;
        --gb-text-muted: #8e918f;
        --gb-text-dim: #747775;
        --gb-border-subtle: #282a2c;
        --gb-border-card: #3c4043;
        --gb-border-strong: #5f6368;
        --gb-tree-line: #333537;
        --gb-user-bubble-bg: #282a2c;
        --gb-code-bg: #1a1b1e;
        --gb-code-header: #222427;
        --gb-inline-code-bg: #282a2c;
        --gb-link-color: #a8c7fa;
        --gb-accent: #8ab4f8;
        --gb-ok: #34a853;
        --gb-err: #f28b82;
        --gb-err-soft: rgba(242, 139, 130, 0.12);
        --gb-shimmer-hi: #e3e3e3;

        width: 100%;
        max-width: 800px;
        margin: 0 auto;
        padding: 20px 16px 36px;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: 24px;
        font-family: var(--gb-font-sans);
        color: var(--gb-text-primary);
        -webkit-font-smoothing: antialiased;
      }

      #gb-bridge-chat-stage[hidden] {
        display: none !important;
      }

      #gb-bridge-chat-stage[data-gb-theme="light"] {
        --gb-surface-canvas: transparent;
        --gb-surface-card: #ffffff;
        --gb-surface-tonal: #f1f3f4;
        --gb-surface-tonal-hover: #e8eaed;
        --gb-text-bright: #1f1f1f;
        --gb-text-primary: #1f1f1f;
        --gb-text-secondary: #444746;
        --gb-text-muted: #5f6368;
        --gb-text-dim: #747775;
        --gb-border-subtle: #e8eaed;
        --gb-border-card: #dadce0;
        --gb-border-strong: #bdc1c6;
        --gb-tree-line: #e0e2e0;
        --gb-user-bubble-bg: #f0f4f9;
        --gb-code-bg: #f8f9fa;
        --gb-code-header: #f1f3f4;
        --gb-inline-code-bg: #f1f3f4;
        --gb-link-color: #0b57d0;
        --gb-accent: #0b57d0;
        --gb-ok: #146c2e;
        --gb-err: #c5221f;
        --gb-err-soft: rgba(197, 34, 31, 0.08);
        --gb-shimmer-hi: #0b57d0;
      }

      #gb-bridge-chat-stage .gb-turn-block {
        display: flex;
        flex-direction: column;
        gap: 12px;
        scroll-margin-top: 16px;
        border-radius: 12px;
        min-width: 0;
      }

      /* Compaction Divider & Collapsible Summary Card */
      #gb-bridge-chat-stage .gb-compaction-turn-wrap {
        margin: 8px 0;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #gb-bridge-chat-stage .gb-compaction-divider-row {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      #gb-bridge-chat-stage .gb-compaction-divider-line {
        flex: 1;
        height: 1px;
        background: var(--gb-border-subtle);
      }
      #gb-bridge-chat-stage .gb-compaction-pill-btn {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 5px 12px;
        border-radius: 999px;
        border: 1px solid rgba(138, 180, 248, 0.28);
        background: rgba(138, 180, 248, 0.08);
        color: var(--gb-accent);
        font-family: inherit;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        user-select: none;
        max-width: 100%;
        transition: background 0.14s ease, border-color 0.14s ease;
      }
      #gb-bridge-chat-stage .gb-compaction-pill-btn:hover {
        background: rgba(138, 180, 248, 0.15);
        border-color: rgba(138, 180, 248, 0.45);
      }
      #gb-bridge-chat-stage .gb-compaction-pill-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #gb-bridge-chat-stage .gb-compaction-turn-wrap:not(.collapsed) .gb-compaction-pill-btn .gb-tw-chevron {
        transform: rotate(90deg);
      }
      #gb-bridge-chat-stage .gb-compaction-summary-body {
        padding: 12px 15px;
        border-radius: 12px;
        border: 1px solid var(--gb-border-card);
        background: var(--gb-surface-tonal);
        font-size: 13px;
      }
      #gb-bridge-chat-stage .gb-compaction-turn-wrap.collapsed .gb-compaction-summary-body {
        display: none !important;
      }

      /* Layer 0: User Turn */
      #gb-bridge-chat-stage .gb-turn-user {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 3px;
      }
      #gb-bridge-chat-stage .gb-turn-user-tools {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        color: var(--gb-text-dim);
        opacity: 0;
        transition: opacity 0.14s ease;
        padding-right: 4px;
      }
      #gb-bridge-chat-stage .gb-turn-user:hover .gb-turn-user-tools {
        opacity: 1;
      }
      #gb-bridge-chat-stage .gb-turn-user-bubble {
        max-width: min(84%, 640px);
        padding: 11px 16px;
        border-radius: 20px 20px 4px 20px;
        background: var(--gb-user-bubble-bg);
        color: var(--gb-text-primary);
        font-size: 14.5px;
        line-height: 22px;
        white-space: pre-wrap;
        word-break: break-word;
      }
      #gb-bridge-chat-stage .gb-user-mention-pill {
        display: inline-block;
        padding: 0 6px;
        margin: 0 1px;
        border-radius: 6px;
        font-family: var(--gb-font-mono);
        font-size: 0.92em;
        font-weight: 500;
        background: rgba(66, 133, 244, 0.16);
        color: var(--gb-link-color);
      }
      #gb-bridge-chat-stage .gb-turn-user-attachments {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 8px;
        max-width: min(88%, 640px);
        margin-bottom: 4px;
      }
      #gb-bridge-chat-stage .gb-user-att-img-link {
        display: block;
        border-radius: 16px;
        overflow: hidden;
        border: 1px solid var(--gb-border-subtle);
        background: var(--gb-surface-tonal);
        line-height: 0;
      }
      #gb-bridge-chat-stage .gb-user-att-img {
        display: block;
        max-width: 210px;
        max-height: 170px;
        width: auto;
        height: auto;
        object-fit: cover;
      }
      #gb-bridge-chat-stage .gb-user-att-file-chip {
        display: inline-flex;
        align-items: center;
        gap: 9px;
        padding: 7px 12px 7px 10px;
        border-radius: 12px;
        border: 1px solid var(--gb-border-subtle);
        background: var(--gb-surface-tonal);
        color: var(--gb-text-primary);
        max-width: 340px;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
      }
      #gb-bridge-chat-stage .gb-user-att-file-ico {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        border-radius: 8px;
        background: rgba(138, 180, 248, 0.14);
        color: var(--gb-link-color);
        flex-shrink: 0;
      }
      html[data-gb-theme="light"] #gb-bridge-chat-stage .gb-user-att-file-ico {
        background: #e8f0fe;
        color: #1a73e8;
      }
      #gb-bridge-chat-stage .gb-user-att-file-meta {
        display: flex;
        flex-direction: column;
        min-width: 0;
        gap: 1px;
      }
      #gb-bridge-chat-stage .gb-user-att-file-name {
        font-size: 12.5px;
        font-weight: 500;
        line-height: 1.3;
        color: var(--gb-text-primary);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #gb-bridge-chat-stage .gb-user-att-file-sub {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        line-height: 1.2;
        color: var(--gb-text-secondary);
      }
      #gb-bridge-chat-stage .gb-user-att-file-ok {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        color: #34a853;
        font-weight: 500;
      }
      html[data-gb-theme="light"] #gb-bridge-chat-stage .gb-user-att-file-ok {
        color: #137333;
      }

      /* Assistant Turn (1:1 Tagents 3-Layer Layout: turn-work -> final prose -> usageFooter) */
      #gb-bridge-chat-stage .gb-turn-model {
        display: flex;
        flex-direction: column;
        gap: 10px;
        min-width: 0;
      }

      @keyframes gbTextShimmer {
        0% { background-position: 200% 0; }
        100% { background-position: -200% 0; }
      }
      #gb-bridge-chat-stage .gb-tw-shimmer {
        background: linear-gradient(
          90deg,
          var(--gb-text-muted) 0%,
          var(--gb-text-muted) 36%,
          var(--gb-shimmer-hi) 50%,
          var(--gb-text-muted) 64%,
          var(--gb-text-muted) 100%
        );
        background-size: 200% 100%;
        -webkit-background-clip: text;
        background-clip: text;
        color: transparent;
        animation: gbTextShimmer 2.1s linear infinite;
        font-weight: 500;
      }

      /* Layer 1: agent.turn-work */
      #gb-bridge-chat-stage .gb-turn-work {
        margin: 0;
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-tw-head {
        width: 100%;
        max-width: 100%;
        min-height: 26px;
        padding: 3px 9px 3px 5px;
        margin-left: -5px;
        border-radius: 7px;
        border: none;
        background: transparent;
        color: var(--gb-text-muted);
        font-family: inherit;
        font-size: 13px;
        line-height: 1.35;
        display: flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        text-align: left;
        user-select: none;
        overflow: hidden;
        white-space: nowrap;
        transition: background 0.12s ease, color 0.12s ease;
      }
      #gb-bridge-chat-stage .gb-tw-head > .gb-tw-shimmer {
        white-space: nowrap;
        flex-shrink: 0;
      }
      #gb-bridge-chat-stage .gb-tw-head > .gb-tw-summary-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-tw-head:hover {
        background: var(--gb-surface-tonal);
        color: var(--gb-text-primary);
      }
      #gb-bridge-chat-stage .gb-tw-chevron {
        width: 15px;
        height: 15px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--gb-text-dim);
        flex-shrink: 0;
        transition: transform 0.14s ease;
      }
      #gb-bridge-chat-stage .gb-tw-chevron svg {
        width: 14px;
        height: 14px;
        fill: currentColor;
      }
      #gb-bridge-chat-stage .gb-turn-work:not(.collapsed) > .gb-tw-head .gb-tw-chevron,
      #gb-bridge-chat-stage .gb-tw-thought:not(.collapsed) > .gb-tw-thought-head .gb-tw-chevron,
      #gb-bridge-chat-stage .gb-tw-step-group:not(.collapsed) > .gb-tw-step-group-head .gb-tw-chevron,
      #gb-bridge-chat-stage .gb-tw-step-item:not(.collapsed) > .gb-tw-step-row .gb-tw-chevron {
        transform: rotate(90deg);
      }
      #gb-bridge-chat-stage .gb-tw-live-timer {
        font-family: var(--gb-font-mono);
        font-variant-numeric: tabular-nums;
        font-size: 12px;
        color: var(--gb-text-dim);
        white-space: nowrap;
        flex-shrink: 0;
      }
      #gb-bridge-chat-stage .gb-tw-live-phase {
        color: var(--gb-text-dim);
        font-size: 12px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
        flex: 1;
      }
      #gb-bridge-chat-stage .gb-turn-work > .gb-tw-body {
        margin-left: 7px;
        padding: 4px 0 4px 14px;
        border-left: 1px solid var(--gb-tree-line);
        display: flex;
        flex-direction: column;
        gap: 5px;
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-turn-work.collapsed > .gb-tw-body,
      #gb-bridge-chat-stage .gb-turn-work > .gb-tw-body:empty {
        display: none !important;
      }

      /* Authentic AI Studio Spinning Gemini Thinking Indicator */
      #gb-bridge-chat-stage .gb-live-thinking-row {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 4px 2px 2px;
        min-height: 28px;
        color: var(--gb-text-muted);
        font-size: 14px;
        font-weight: 400;
        user-select: none;
      }
      #gb-bridge-chat-stage .gb-gemini-spinner {
        position: relative;
        width: 22px;
        height: 22px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        contain: layout style;
      }
      #gb-bridge-chat-stage .gb-gemini-spinner svg {
        position: absolute;
        inset: 0;
        width: 22px;
        height: 22px;
        display: block;
        overflow: visible;
      }
      #gb-bridge-chat-stage .gb-gemini-spinner-ring-svg {
        transform-origin: 50% 50%;
        will-change: transform;
        animation: gbGeminiArcSpin 1.6s linear infinite;
      }
      #gb-bridge-chat-stage .gb-gemini-spinner-arc {
        fill: none;
        stroke: #4285f4;
        stroke-width: 2.2;
        stroke-linecap: round;
        stroke-dasharray: 4 56;
        stroke-dashoffset: 0;
        animation:
          gbGeminiArcDash 1.4s ease-in-out infinite,
          gbGeminiArcColor 5.6s ease-in-out infinite;
      }
      #gb-bridge-chat-stage .gb-gemini-spinner-spark {
        fill: #4285f4;
      }
      @keyframes gbGeminiArcSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      @keyframes gbGeminiArcDash {
        0% {
          stroke-dasharray: 4 56;
          stroke-dashoffset: 0;
        }
        50% {
          stroke-dasharray: 44 16;
          stroke-dashoffset: -14;
        }
        100% {
          stroke-dasharray: 4 56;
          stroke-dashoffset: -59.69;
        }
      }
      @keyframes gbGeminiArcColor {
        0%, 100% { stroke: #4285f4; }
        25% { stroke: #ea4335; }
        50% { stroke: #fbbc05; }
        75% { stroke: #34a853; }
      }
      #gb-bridge-chat-stage .gb-live-thinking-verb {
        color: var(--gb-text-muted);
        font-weight: 400;
        white-space: nowrap;
      }
      #gb-bridge-chat-stage .gb-live-thinking-phase {
        color: var(--gb-text-dim);
        font-size: 12.5px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-tw-head-static {
        display: flex;
        align-items: center;
        gap: 6px;
        min-height: 24px;
        padding: 2px 2px;
        color: var(--gb-text-muted);
        font-size: 13px;
        line-height: 1.35;
        user-select: none;
      }

      /* 1a. Thought Node */
      #gb-bridge-chat-stage .gb-tw-thought {
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-tw-thought-head {
        width: 100%;
        max-width: 100%;
        height: 25px;
        padding: 0 8px 0 5px;
        margin-left: -5px;
        border-radius: 6px;
        border: none;
        background: transparent;
        color: var(--gb-text-muted);
        font-family: inherit;
        font-size: 12.5px;
        display: flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        text-align: left;
        overflow: hidden;
        white-space: nowrap;
      }
      #gb-bridge-chat-stage .gb-tw-thought-head:hover {
        background: var(--gb-surface-tonal);
        color: var(--gb-text-primary);
      }
      #gb-bridge-chat-stage .gb-tw-thought-label {
        font-weight: 500;
        flex-shrink: 0;
      }
      #gb-bridge-chat-stage .gb-tw-thought-preview {
        color: var(--gb-text-dim);
        font-weight: 400;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
        flex: 1;
      }
      #gb-bridge-chat-stage .gb-tw-thought:not(.collapsed) .gb-tw-thought-preview {
        display: none;
      }
      #gb-bridge-chat-stage .gb-tw-thought-body {
        margin: 3px 0 4px 7px;
        padding: 2px 0 2px 12px;
        border-left: 1px solid var(--gb-tree-line);
        color: var(--gb-text-muted);
        font-size: 13px;
        line-height: 1.6;
      }
      #gb-bridge-chat-stage .gb-tw-thought.collapsed > .gb-tw-thought-body {
        display: none !important;
      }

      /* 1b. Intermediate Commentary */
      #gb-bridge-chat-stage .gb-tw-commentary {
        font-size: 13.5px;
        line-height: 1.56;
        color: var(--gb-text-secondary);
        padding: 1px 0;
      }
      #gb-bridge-chat-stage .gb-tw-commentary p { margin: 0 0 6px; }
      #gb-bridge-chat-stage .gb-tw-commentary p:last-child { margin-bottom: 0; }

      /* 1c. Collapsible Tool Step Group */
      #gb-bridge-chat-stage .gb-tw-step-group {
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-tw-step-group-head {
        width: 100%;
        min-height: 26px;
        padding: 2px 8px 2px 5px;
        margin-left: -5px;
        border-radius: 6px;
        border: none;
        background: transparent;
        font-family: inherit;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        cursor: pointer;
        text-align: left;
        font-size: 12.5px;
        color: var(--gb-text-secondary);
        user-select: none;
        transition: background 0.12s ease, color 0.12s ease;
      }
      #gb-bridge-chat-stage .gb-tw-step-group-head:hover {
        background: var(--gb-surface-tonal);
        color: var(--gb-text-primary);
      }
      #gb-bridge-chat-stage .gb-tw-step-group-cat {
        width: 13px;
        height: 13px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--gb-text-muted);
        flex-shrink: 0;
      }
      #gb-bridge-chat-stage .gb-tw-step-group-cat svg {
        width: 13px;
        height: 13px;
        fill: currentColor;
      }
      #gb-bridge-chat-stage .gb-tw-step-group-title {
        font-weight: 500;
        color: var(--gb-text-primary);
        white-space: nowrap;
        flex-shrink: 0;
      }
      #gb-bridge-chat-stage .gb-tw-step-group-target {
        color: var(--gb-text-dim);
        font-size: 12px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-tw-step-group:not(.collapsed) .gb-tw-step-group-target {
        display: none;
      }
      #gb-bridge-chat-stage .gb-tw-step-group > .gb-tw-step-group-body {
        padding: 4px 0 4px 14px;
        margin-left: 6px;
        border-left: 1px solid var(--gb-tree-line);
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-tw-step-group.collapsed > .gb-tw-step-group-body {
        display: none !important;
      }
      #gb-bridge-chat-stage .gb-tw-step-item {
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-tw-step-row {
        width: 100%;
        min-height: 26px;
        padding: 2px 8px 2px 5px;
        margin-left: -5px;
        border-radius: 6px;
        border: none;
        background: transparent;
        font-family: inherit;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        cursor: pointer;
        text-align: left;
        font-size: 12.5px;
        color: var(--gb-text-secondary);
        transition: background 0.12s ease;
      }
      #gb-bridge-chat-stage .gb-tw-step-row:hover {
        background: var(--gb-surface-tonal);
        color: var(--gb-text-primary);
      }
      #gb-bridge-chat-stage .gb-tw-step-left {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1;
      }
      #gb-bridge-chat-stage .gb-tw-step-status {
        width: 14px;
        height: 14px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 700;
        flex-shrink: 0;
      }
      #gb-bridge-chat-stage .gb-tw-step-status.ok { color: var(--gb-ok); }
      #gb-bridge-chat-stage .gb-tw-step-status.err { color: var(--gb-err); }
      #gb-bridge-chat-stage .gb-tw-step-fn {
        font-family: var(--gb-font-mono);
        font-size: 12px;
        font-weight: 500;
        color: var(--gb-text-primary);
        flex-shrink: 0;
      }
      #gb-bridge-chat-stage .gb-tw-step-arg {
        color: var(--gb-text-dim);
        font-family: var(--gb-font-mono);
        font-size: 11.5px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      #gb-bridge-chat-stage .gb-tw-step-right {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
        font-family: var(--gb-font-mono);
        font-variant-numeric: tabular-nums;
        font-size: 11.5px;
        color: var(--gb-text-dim);
      }
      #gb-bridge-chat-stage .gb-tw-step-detail {
        margin: 3px 0 6px 7px;
        padding: 5px 0 4px 12px;
        border-left: 1px solid var(--gb-tree-line);
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #gb-bridge-chat-stage .gb-tw-step-item.collapsed > .gb-tw-step-detail {
        display: none !important;
      }
      #gb-bridge-chat-stage .gb-tool-inspector-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 3px;
      }
      #gb-bridge-chat-stage .gb-tool-inspector-label {
        font-size: 10.5px;
        font-weight: 600;
        color: var(--gb-text-dim);
        text-transform: uppercase;
        letter-spacing: 0.05em;
      }
      #gb-bridge-chat-stage .gb-tw-step-detail pre {
        margin: 0;
        padding: 8px 11px;
        border-radius: 8px;
        background: var(--gb-code-bg);
        border: 1px solid var(--gb-border-subtle);
        color: var(--gb-text-primary);
        font-family: var(--gb-font-mono);
        font-size: 11.5px;
        line-height: 1.48;
        max-height: 240px;
        overflow: auto;
        white-space: pre-wrap;
        word-break: break-all;
      }

      /* Layer 2: Clean Borderless Final Markdown Prose */
      #gb-bridge-chat-stage .gb-prose {
        font-size: 14.5px;
        line-height: 1.68;
        color: var(--gb-text-primary);
        word-break: break-word;
      }
      #gb-bridge-chat-stage .gb-tw-thought-body.gb-prose {
        font-size: 13px;
        line-height: 1.6;
        color: var(--gb-text-muted);
      }
      #gb-bridge-chat-stage .gb-tw-commentary.gb-prose {
        font-size: 13.5px;
        line-height: 1.56;
        color: var(--gb-text-secondary);
      }
      #gb-bridge-chat-stage .gb-prose > *:first-child { margin-top: 0; }
      #gb-bridge-chat-stage .gb-prose > *:last-child { margin-bottom: 0; }
      #gb-bridge-chat-stage .gb-prose p { margin: 0 0 12px; }
      #gb-bridge-chat-stage .gb-prose h1,
      #gb-bridge-chat-stage .gb-prose h2,
      #gb-bridge-chat-stage .gb-prose h3,
      #gb-bridge-chat-stage .gb-prose h4 {
        color: var(--gb-text-bright);
        font-weight: 600;
        letter-spacing: -0.015em;
        margin: 18px 0 8px;
        line-height: 1.35;
      }
      #gb-bridge-chat-stage .gb-prose h1 { font-size: 19px; }
      #gb-bridge-chat-stage .gb-prose h2 { font-size: 16.5px; }
      #gb-bridge-chat-stage .gb-prose h3 { font-size: 15px; }
      #gb-bridge-chat-stage .gb-prose h4 { font-size: 14px; }
      #gb-bridge-chat-stage .gb-prose ul,
      #gb-bridge-chat-stage .gb-prose ol { margin: 6px 0 12px; padding-left: 22px; }
      #gb-bridge-chat-stage .gb-prose li { margin-bottom: 5px; }
      #gb-bridge-chat-stage .gb-prose hr { border: none; border-top: 1px solid var(--gb-border-subtle); margin: 16px 0; }
      #gb-bridge-chat-stage .gb-prose blockquote {
        margin: 10px 0 12px;
        padding: 6px 14px;
        border-left: 2px solid var(--gb-border-strong);
        color: var(--gb-text-muted);
      }
      #gb-bridge-chat-stage .gb-prose code.gb-inline-code {
        display: inline !important;
        font-family: var(--gb-font-mono);
        font-size: 12.5px;
        padding: 2px 6px;
        border-radius: 6px;
        background: var(--gb-inline-code-bg);
        color: var(--gb-text-primary);
      }
      #gb-bridge-chat-stage .gb-prose a {
        color: var(--gb-link-color);
        text-decoration: none;
      }
      #gb-bridge-chat-stage .gb-prose a:hover { text-decoration: underline; }

      #gb-bridge-chat-stage .gb-code-card {
        margin: 12px 0;
        border-radius: 10px;
        border: 1px solid var(--gb-border-card);
        background: var(--gb-code-bg);
        overflow: hidden;
      }
      #gb-bridge-chat-stage .gb-code-head {
        height: 32px;
        padding: 0 12px;
        background: var(--gb-code-header);
        border-bottom: 1px solid var(--gb-border-subtle);
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11.5px;
        font-weight: 500;
        color: var(--gb-text-muted);
      }
      #gb-bridge-chat-stage .gb-copy-chip-btn {
        border: none;
        background: transparent;
        color: var(--gb-text-muted);
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 500;
        padding: 2px 7px;
        border-radius: 5px;
        cursor: pointer;
      }
      #gb-bridge-chat-stage .gb-copy-chip-btn:hover {
        background: var(--gb-surface-tonal-hover);
        color: var(--gb-text-bright);
      }
      #gb-bridge-chat-stage .gb-code-card pre {
        margin: 0;
        padding: 12px 14px;
        overflow-x: auto;
        font-family: var(--gb-font-mono);
        font-size: 12.5px;
        line-height: 1.55;
        color: var(--gb-text-primary);
      }
      #gb-bridge-chat-stage .gb-code-card pre code {
        font-family: inherit;
        background: transparent;
        padding: 0;
      }

      #gb-bridge-chat-stage .gb-table-scroll {
        overflow-x: auto;
        margin: 12px 0;
        border: 1px solid var(--gb-border-card);
        border-radius: 10px;
      }
      #gb-bridge-chat-stage .gb-studio-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 13.5px;
      }
      #gb-bridge-chat-stage .gb-studio-table th,
      #gb-bridge-chat-stage .gb-studio-table td {
        padding: 8px 12px;
        border-bottom: 1px solid var(--gb-border-subtle);
        text-align: left;
      }
      #gb-bridge-chat-stage .gb-studio-table th {
        background: var(--gb-surface-tonal);
        font-weight: 500;
        color: var(--gb-text-bright);
      }
      #gb-bridge-chat-stage .gb-studio-table tr:last-child td { border-bottom: none; }

      #gb-bridge-chat-stage .gb-model-images {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        margin-top: 8px;
      }
      #gb-bridge-chat-stage .gb-model-img {
        max-width: min(100%, 540px);
        border-radius: 12px;
        border: 1px solid var(--gb-border-card);
      }

      /* Layer 3: Quiet usageFooter */
      #gb-bridge-chat-stage .gb-turn-usage-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 2px;
        font-size: 12px;
        color: var(--gb-text-dim);
      }
      #gb-bridge-chat-stage .gb-turn-usage-stats {
        font-variant-numeric: tabular-nums;
      }

      #gb-bridge-chat-stage .gb-spin-ring {
        width: 14px;
        height: 14px;
        border: 1.8px solid var(--gb-border-strong);
        border-top-color: var(--gb-text-bright);
        border-radius: 50%;
        animation: gbSpin 0.75s linear infinite;
        display: inline-block;
        flex-shrink: 0;
      }
      #gb-bridge-chat-stage .gb-spin-ring.xs {
        width: 12px;
        height: 12px;
        border-width: 1.6px;
      }
      @keyframes gbSpin {
        to { transform: rotate(360deg); }
      }
      #gb-bridge-chat-stage .gb-todo-card {
        border-radius: 10px;
        border: 1px solid var(--gb-border-subtle);
        background: var(--gb-surface-tonal);
        margin: 6px 0 12px;
        overflow: hidden;
      }
      #gb-bridge-chat-stage .gb-todo-card:last-child { margin-bottom: 0; }
      #gb-bridge-chat-stage .gb-todo-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        color: var(--gb-text-primary);
        border-bottom: 1px solid var(--gb-border-subtle);
      }
      #gb-bridge-chat-stage .gb-todo-count {
        font-family: var(--gb-font-mono);
        font-size: 11px;
        font-weight: 500;
        color: var(--gb-text-muted);
      }
      #gb-bridge-chat-stage .gb-todo-item {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 7px 12px;
        border-bottom: 1px solid var(--gb-border-subtle);
        font-size: 13px;
        line-height: 1.45;
      }
      #gb-bridge-chat-stage .gb-todo-item:last-child { border-bottom: none; }
      #gb-bridge-chat-stage .gb-todo-title { flex: 1; min-width: 0; color: var(--gb-text-primary); word-break: break-word; }
      #gb-bridge-chat-stage .gb-todo-item.is-done .gb-todo-title { color: var(--gb-text-muted); }
      #gb-bridge-chat-stage .gb-todo-badge {
        flex-shrink: 0;
        padding: 1.5px 7px;
        border-radius: 999px;
        font-size: 10.5px;
        font-weight: 500;
        white-space: nowrap;
        background: rgba(128, 134, 139, 0.14);
        color: var(--gb-text-muted);
      }
      #gb-bridge-chat-stage .gb-todo-badge.is-in-progress {
        background: rgba(66, 133, 244, 0.16);
        color: var(--gb-link-color);
      }
      #gb-bridge-chat-stage .gb-todo-badge.is-done {
        background: rgba(52, 168, 83, 0.16);
        color: #34a853;
      }
    `;
    if (st.textContent !== cssText) st.textContent = cssText;
  }

  function escapeStageHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function pluralStage(n, word) {
    return `${n} ${n === 1 ? word : word + "s"}`;
  }

  function compactStageTokens(n) {
    const num = Number(n) || 0;
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(1).replace(/\.0$/, "")}K`;
    return String(num);
  }

  function fmtStageWorkDuration(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 1000) return `${Math.max(0.1, n / 1000).toFixed(1)}s`;
    if (n < 60000) {
      const s = n / 1000;
      return s >= 10 ? `${Math.round(s)}s` : `${s.toFixed(1).replace(/\.0$/, "")}s`;
    }
    const m = Math.floor(n / 60000);
    const s = Math.round((n % 60000) / 1000);
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }

  function fmtStageExactDuration(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 1000) return `${Math.round(n)}ms`;
    if (n < 60000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}s`;
    const m = Math.floor(n / 60000);
    const s = Math.round((n % 60000) / 1000);
    return `${m}m ${s}s`;
  }

  function stageThoughtPreview(text, maxChars = 84) {
    const lines = String(text || "").split("\n");
    for (const raw of lines) {
      let s = raw.trim();
      s = s.replace(/^[#>*`\s-]+/, "");
      s = s.replace(/\*\*/g, "");
      s = s.replace(/\s+/g, " ").trim();
      if (!s) continue;
      if (s.length > maxChars) return s.slice(0, maxChars) + "…";
      return s;
    }
    return "";
  }

  function buildStageWorkSummaryText(modelName, durationMs, nSteps, nThoughts) {
    const label = (modelName || "").trim();
    const parts = [];
    if (label && durationMs > 0) {
      parts.push(`${label} worked for ${fmtStageWorkDuration(durationMs)}`);
    } else if (label) {
      parts.push(`${label} worked`);
    } else if (durationMs > 0) {
      parts.push(`Worked for ${fmtStageWorkDuration(durationMs)}`);
    } else {
      parts.push("Worked");
    }
    if (nSteps > 0) parts.push(pluralStage(nSteps, "step"));
    if (nThoughts > 0) parts.push(pluralStage(nThoughts, "thought"));
    return parts.join(" · ");
  }

  function stripStageMcpCallFences(raw) {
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

  function extractStageKeyArgSummary(server, tool, args) {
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

  function unwrapStageToolOutput(content) {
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

  function formatInlineStageMarkdown(escapedLine) {
    const inlineCodes = [];
    let s = escapedLine.replace(/`([^`]+)`/g, (_, code) => {
      const idx = inlineCodes.push(`<code class="gb-inline-code">${code}</code>`) - 1;
      return `\x00IC${idx}\x00`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return s.replace(/\x00IC(\d+)\x00/g, (_, i) => inlineCodes[Number(i)] || "");
  }

  function extractStageBuildTodos(lines, startIndex) {
    const statusRe =
      /^([\s\S]+?)(?:\s*[·•—–-]\s*|\s+)?(In progress|Not started|Done|Completed|Cancelled|Canceled|Skipped|Failed|Blocked)$/;
    const gluedRe = /\S(?:In progress|Not started|Done|Completed|Cancelled|Canceled|Skipped|Failed|Blocked)$/;
    const items = [];
    let idx = startIndex;
    while (idx < lines.length) {
      const m = String(lines[idx] || "").match(/^\s*(\d+)\.\s+(.+?)\s*$/);
      const sm = m ? m[2].match(statusRe) : null;
      if (m && sm && sm[1].trim()) {
        const rawSt = sm[2];
        const statusKey =
          rawSt === "In progress"
            ? "in-progress"
            : rawSt === "Not started"
            ? "not-started"
            : rawSt === "Done" || rawSt === "Completed"
            ? "done"
            : "other";
        items.push({
          num: parseInt(m[1], 10) || 1,
          title: sm[1].trim(),
          statusKey,
          badgeLabel: rawSt === "Completed" ? "Done" : rawSt,
          isGlued: gluedRe.test(m[2]),
        });
        idx++;
        continue;
      }
      break;
    }
    const ok =
      items.length >= 2 ||
      (items.length === 1 && items[0].num === 1 && (items[0].isGlued || items[0].statusKey === "in-progress" || items[0].statusKey === "not-started"));
    return ok ? { items, nextIndex: idx } : null;
  }

  function renderStageMarkdown(rawText) {
    const cleaned = stripStageMcpCallFences(rawText).replace(/\r\n/g, "\n");
    if (!cleaned) return "";

    const codeBlocks = [];
    const withPlaceholders = cleaned.replace(/```([a-zA-Z0-9_+.-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const cleanCode = code.replace(/\n$/, "");
      const encoded = encodeURIComponent(cleanCode);
      const label = escapeStageHtml(lang || "code");
      const html = `<div class="gb-code-card"><div class="gb-code-head"><span>${label}</span><button type="button" class="gb-copy-chip-btn" data-gb-copy="${encoded}">Copy</button></div><pre><code>${escapeStageHtml(cleanCode)}</code></pre></div>`;
      const idx = codeBlocks.push(html) - 1;
      return `\n@@CODEBLOCK_${idx}@@\n`;
    });

    const lines = withPlaceholders.split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed || /^:::build-plan-(?:doc|end|approval)$/.test(trimmed)) {
        i++;
        continue;
      }

      const cbMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
      if (cbMatch) {
        out.push(codeBlocks[Number(cbMatch[1])] || "");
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
        out.push(`<h${level}>${formatInlineStageMarkdown(escapeStageHtml(headingMatch[2].trim()))}</h${level}>`);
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
            .map((c) => formatInlineStageMarkdown(escapeStageHtml(c.trim())));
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
        out.push(`<div class="gb-table-scroll"><table class="gb-studio-table"><thead><tr>${thHtml}</tr></thead><tbody>${tbHtml}</tbody></table></div>`);
        continue;
      }

      if (trimmed.startsWith(">")) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(formatInlineStageMarkdown(escapeStageHtml(lines[i].trim().replace(/^>\s?/, ""))));
          i++;
        }
        out.push(`<blockquote>${qLines.join("<br />")}</blockquote>`);
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length) {
          if (/^\s*[-*+]\s+/.test(lines[i])) {
            const itemParts = [formatInlineStageMarkdown(escapeStageHtml(lines[i].replace(/^\s*[-*+]\s+/, "")))];
            i++;
            while (
              i < lines.length &&
              lines[i].trim() !== "" &&
              /^\s{2,}\S/.test(lines[i]) &&
              !/^\s*[-*+]\s+/.test(lines[i]) &&
              !/^\s*\d+\.\s+/.test(lines[i])
            ) {
              itemParts.push(formatInlineStageMarkdown(escapeStageHtml(lines[i].trim())));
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

      const stageTodos = extractStageBuildTodos(lines, i);
      if (stageTodos) {
        const doneN = stageTodos.items.filter((t) => t.statusKey === "done").length;
        const rows = stageTodos.items
          .map(
            (t) =>
              `<div class="gb-todo-item is-${t.statusKey}"><span class="gb-todo-title">${formatInlineStageMarkdown(
                escapeStageHtml(t.title)
              )}</span><span class="gb-todo-badge is-${t.statusKey}">${escapeStageHtml(t.badgeLabel)}</span></div>`
          )
          .join("");
        out.push(
          `<div class="gb-todo-card"><div class="gb-todo-head"><span>Tasks</span><span class="gb-todo-count">${doneN}/${stageTodos.items.length}</span></div>${rows}</div>`
        );
        i = stageTodos.nextIndex;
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
              itemParts.push(formatInlineStageMarkdown(escapeStageHtml(m[2])));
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
                itemParts.push(`• ${formatInlineStageMarkdown(escapeStageHtml(subLine.replace(/^[-*+]\s+/, "")))}`);
              } else {
                itemParts.push(formatInlineStageMarkdown(escapeStageHtml(subLine)));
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
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !lines[i].trim().startsWith(">") &&
        !/^---+$/.test(lines[i].trim())
      ) {
        pLines.push(formatInlineStageMarkdown(escapeStageHtml(lines[i])));
        i++;
      }
      out.push(`<p>${pLines.join("<br />")}</p>`);
    }

    return out.join("");
  }

  function parseStageMcpResultChunk(rawBody, fallbackId, pendingArgs) {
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
    let outOk = parsed.ok !== false;
    let outContent = String(outOk ? (parsed.result ?? "") : (parsed.error ?? ""));
    if (outOk && outContent.startsWith('{"isError":true')) {
      try {
        const innerErr = JSON.parse(outContent);
        if (innerErr && innerErr.isError === true) {
          outOk = false;
          outContent = String(innerErr.text ?? innerErr.error ?? outContent);
        }
      } catch (_) {
        outOk = false;
      }
    }
    return {
      role: "tool",
      content: outContent,
      meta: {
        id: cid,
        server: String(parsed.server || "mcp"),
        tool: String(parsed.tool || "call"),
        ok: outOk,
        ...(typeof parsed.durationMs === "number" ? { durationMs: parsed.durationMs } : {}),
        ...(pendingArgs.has(cid) ? { arguments: pendingArgs.get(cid) } : {}),
      },
    };
  }

  function extractDomTurnImages(turnEl, excludeThoughts = false) {
    if (!turnEl) return [];
    const urls = [];
    const seen = new Set();
    for (const img of turnEl.querySelectorAll("img[src]")) {
      if (img.closest("[data-mcp-bridge-mask], #gb-bridge-chat-stage, button, .author-label, .turn-label")) continue;
      if (excludeThoughts && img.closest("ms-agent-activity-steps, ms-thought-chunk, mat-expansion-panel")) continue;
      const src = img.getAttribute("src") || img.src || "";
      if (!src || seen.has(src)) continue;
      if (/gstatic\.com\/gb\/images\/|\/images\/ring\/|avatar/i.test(src)) continue;
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      if ((w > 0 && w < 24) || (h > 0 && h < 24)) continue;
      seen.add(src);
      urls.push({
        url: src,
        name: img.getAttribute("alt") || "image",
        mimeType: "image/png",
      });
    }
    return urls;
  }

  function findStageHostContainer(mode) {
    if (mode === "apps") {
      return document.querySelector("ms-code-assistant-chat .turn-container");
    }
    if (mode === "chat") {
      const explicit = document.querySelector(".chat-session-content");
      if (explicit) return explicit;
      const firstTurn = document.querySelector("ms-chat-turn");
      if (firstTurn?.parentElement) {
        const host = firstTurn.closest(".chat-session-content") || firstTurn.parentElement;
        host.setAttribute("data-gb-stage-host", "1");
        return host;
      }
    }
    return null;
  }

  function detectStageTheme() {
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const bg = window.getComputedStyle(el).backgroundColor || "";
      const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      if (m) {
        const alpha = m[4] !== undefined ? parseFloat(m[4]) : 1;
        if (alpha > 0.1) {
          const r = Number(m[1]);
          const g = Number(m[2]);
          const b = Number(m[3]);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          return lum < 128 ? "dark" : "light";
        }
      }
    }
    if (document.body?.classList.contains("light-theme")) return "light";
    if (document.body?.classList.contains("dark-theme")) return "dark";
    return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }

  function extractDomTurnTimestamp(turnEl) {
    if (!turnEl) return "";
    const tsNode = turnEl.querySelector(".turn-action-strip-meta, .timestamp, .turn-timestamp");
    return (tsNode?.textContent || "").replace(/\s+/g, " ").trim();
  }

  function pushUserOrCompactionRawMessage(rawList, id, text, attachments = [], timestampText = "") {
    const trimmed = String(text || "").trim();
    if (!trimmed && attachments.length === 0) return;

    if (trimmed.startsWith("[Context Compaction & Session Handoff]")) {
      let summaryBody = trimmed.replace(/^\[Context Compaction & Session Handoff\]\s*/i, "");
      let trailingUserReq = "";
      const sumBlock = summaryBody.match(/\[Compacted Context Summary\]\s*([\s\S]*?)\s*\[\/Compacted Context Summary\]/i);
      if (sumBlock) {
        const afterBlock = summaryBody.slice(sumBlock.index + sumBlock[0].length).trim();
        summaryBody = sumBlock[1].trim();
        const reqIdx = afterBlock.lastIndexOf("User request:");
        if (reqIdx >= 0) {
          trailingUserReq = afterBlock.slice(reqIdx + "User request:".length).trim();
        }
      } else {
        summaryBody = summaryBody.replace(/\[\/Context Compaction & Session Handoff\][\s\S]*$/i, "").trim();
      }
      rawList.push({
        id: `${id}-compact`,
        role: "system",
        content: summaryBody || trimmed,
        meta: { isCompaction: true },
      });
      if (trailingUserReq) {
        rawList.push({
          id: `${id}-postcompact-user`,
          role: "user",
          content: trailingUserReq,
          meta: { attachments, timestampText },
        });
      }
      return;
    }

    rawList.push({
      id,
      role: "user",
      content: trimmed,
      meta: { attachments, timestampText },
    });
  }

  const GB_FILE_LINE_RE = /^([^\r\n/\\:*?"<>|]{1,180}\.(?:md|txt|json|jsonl|csv|tsv|yaml|yml|xml|html|htm|css|js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|kt|kts|c|cpp|h|hpp|sh|ps1|bat|sql|toml|ini|cfg|conf|log|pdf|doc|docx|xls|xlsx|ppt|pptx|zip|tar|gz|png|jpg|jpeg|webp|gif|svg))$/i;

  function isSanitizedDuplicateFileName(a, b) {
    if (!a || !b || a === b) return true;
    const dotA = a.lastIndexOf(".");
    const dotB = b.lastIndexOf(".");
    if (dotA < 0 || dotB < 0) return false;
    const extA = a.slice(dotA).toLowerCase();
    const extB = b.slice(dotB).toLowerCase();
    if (extA !== extB) return false;
    const stemA = a.slice(0, dotA);
    const stemB = b.slice(0, dotB);
    if (stemA.length !== stemB.length) return false;
    let sawUnderscoreReplacement = false;
    for (let i = 0; i < stemA.length; i++) {
      if (stemA[i] === stemB[i]) continue;
      if (stemB[i] === "_" && /[^\x00-\x7F]/.test(stemA[i])) {
        sawUnderscoreReplacement = true;
        continue;
      }
      if (stemA[i] === "_" && /[^\x00-\x7F]/.test(stemB[i])) {
        sawUnderscoreReplacement = true;
        continue;
      }
      return false;
    }
    return sawUnderscoreReplacement;
  }

  function extractTrailingFileAttachmentsFromText(rawText) {
    const lines = String(rawText || "").split("\n");
    const extracted = [];
    let endIdx = lines.length - 1;
    while (endIdx >= 0) {
      const trimmed = lines[endIdx].trim();
      if (!trimmed) {
        endIdx--;
        continue;
      }
      const m = trimmed.match(GB_FILE_LINE_RE);
      if (m) {
        extracted.unshift(m[1].trim());
        endIdx--;
        continue;
      }
      break;
    }
    if (extracted.length === 0) {
      return { cleanText: rawText, files: [] };
    }
    // Deduplicate identical names and AI Studio's sanitized ASCII underscore twin (e.g. Pixel-AOD-样式优化.md + Pixel-AOD-____.md)
    const deduped = [];
    for (const name of extracted) {
      const existingIdx = deduped.findIndex((prev) => isSanitizedDuplicateFileName(prev, name));
      if (existingIdx >= 0) {
        // Prefer the non-underscore original filename
        const prevUnderscores = (deduped[existingIdx].match(/_/g) || []).length;
        const curUnderscores = (name.match(/_/g) || []).length;
        if (curUnderscores < prevUnderscores) {
          deduped[existingIdx] = name;
        }
      } else {
        deduped.push(name);
      }
    }
    const cleanText = lines.slice(0, endIdx + 1).join("\n").trim();
    const files = deduped.map((name) => {
      const dot = name.lastIndexOf(".");
      const ext = dot >= 0 ? name.slice(dot + 1).toUpperCase() : "FILE";
      return { kind: "file", name, ext };
    });
    return { cleanText, files };
  }

  function getCachedOrExtractUserTurn(el, canCache) {
    if (canCache && el && cachedUserTurnMap.has(el)) {
      return cachedUserTurnMap.get(el);
    }
    const rawText = extractStudioUserTurnText(el);
    const { cleanText, files } = extractTrailingFileAttachmentsFromText(rawText);
    const imgs = extractDomTurnImages(el, false);
    const atts = [...files, ...imgs];
    const ts = extractDomTurnTimestamp(el);
    const entry = { text: cleanText, atts, ts };
    if (canCache && el && (cleanText.length > 0 || atts.length > 0)) {
      cachedUserTurnMap.set(el, entry);
    }
    return entry;
  }

  function getCachedOrExtractModelTurn(el, canCache) {
    if (canCache && el && cachedModelTurnMap.has(el)) {
      return cachedModelTurnMap.get(el);
    }
    const extracted = extractModelTurn(el, false);
    const domMeta = parseTurnDomMeta(el);
    const imgs = extractDomTurnImages(el, true);
    const entry = { extracted, domMeta, imgs };
    if (
      canCache &&
      el &&
      !extracted.stillThinking &&
      (extracted.prose.length > 0 || domMeta.ranDurationMs > 0 || imgs.length > 0)
    ) {
      cachedModelTurnMap.set(el, entry);
    }
    return entry;
  }

  function collectRawDomMessagesForStage(mode, host) {
    const raw = [];
    const defaultModel = detectCurrentModel(mode) || "Gemini 4 Neon";

    if (mode === "apps") {
      const chat = document.querySelector("ms-code-assistant-chat");
      if (!chat) return raw;
      const nodes = collectAppsTurnNodes(chat);
      const pageBusy = Boolean(activeRun || hasStopControl("apps"));
      let seq = 0;
      for (let nIdx = 0; nIdx < nodes.length; nIdx++) {
        const node = nodes[nIdx];
        if (!node.el || node.el.id === "gb-bridge-chat-stage") continue;
        const isTailNode = nIdx === nodes.length - 1;
        const canCache = nIdx < nodes.length - 2;
        const msgId = `apps-m${seq++}`;
        if (node.role === "user") {
          const { text, atts, ts } = getCachedOrExtractUserTurn(node.el, canCache);
          const beforeLen = raw.length;
          pushUserOrCompactionRawMessage(raw, msgId, text, atts, ts);
          if (canCache && raw.length > beforeLen) {
            raw[raw.length - 1]._domEl = node.el;
          }
        } else {
          const { extracted, domMeta, imgs } = getCachedOrExtractModelTurn(node.el, canCache);
          const keepLiveTail = Boolean(isTailNode && pageBusy);
          if (extracted.prose || extracted.thought || extracted.stillThinking || imgs.length > 0 || keepLiveTail) {
            raw.push({
              id: msgId,
              role: "assistant",
              content: extracted.prose,
              _domEl: canCache && !extracted.stillThinking ? node.el : null,
              meta: {
                thought: extracted.thought,
                stillThinking: Boolean(extracted.stillThinking || (keepLiveTail && !extracted.prose)),
                model: domMeta.modelName || defaultModel,
                durationMs: domMeta.ranDurationMs || 0,
                thoughtDurationMs: domMeta.thoughtDurationMs || 0,
                tokenCount: domMeta.tokenCount || 0,
                tokenText: domMeta.tokenText || "",
                images: imgs,
              },
            });
          }
        }
      }
    } else if (mode === "chat" && host) {
      let needUnvirtualize = false;
      const chatTurns = Array.from(host.querySelectorAll("ms-chat-turn"));
      const targets =
        chatTurns.length > 0
          ? chatTurns
          : Array.from(host.querySelectorAll("[data-turn-role]"));
      let seq = 0;

      for (let tIdx = 0; tIdx < targets.length; tIdx++) {
        const el = targets[tIdx];
        if (el.id === "gb-bridge-chat-stage" || el.closest("#gb-bridge-chat-stage")) continue;
        const tc = el.querySelector(".turn-content");
        const isVirtualizedEmpty = Boolean(tc && tc.children.length === 0);
        if (isVirtualizedEmpty) {
          needUnvirtualize = true;
        }
        const canCache = tIdx < targets.length - 3 && !isVirtualizedEmpty;
        const roleNode = el.hasAttribute("data-turn-role") ? el : el.querySelector("[data-turn-role]");
        const roleAttr = (roleNode?.getAttribute("data-turn-role") || "").toLowerCase();
        const isUser =
          el.classList.contains("user-turn") ||
          (roleAttr === "user" && !el.classList.contains("agent-turn") && !el.classList.contains("thought-activity-host"));

        const msgId = `chat-m${seq++}`;
        if (isUser) {
          const { text, atts, ts } = getCachedOrExtractUserTurn(el, canCache);
          const beforeLen = raw.length;
          pushUserOrCompactionRawMessage(raw, msgId, text, atts, ts);
          if (canCache && raw.length > beforeLen) {
            raw[raw.length - 1]._domEl = el;
          }
        } else {
          const { extracted, domMeta, imgs } = getCachedOrExtractModelTurn(el, canCache);
          if (extracted.prose || extracted.thought || extracted.stillThinking || imgs.length > 0) {
            const prev = raw.length > 0 ? raw[raw.length - 1] : null;
            // Merge Gemini 4 Playground split turns (ms-chat-turn.thought-activity-host + ms-chat-turn.agent-turn)
            if (prev && prev.role === "assistant" && !String(prev.content || "").trim()) {
              prev._domEl = null;
              prev.content = extracted.prose;
              if (extracted.thought) {
                prev.meta.thought = prev.meta.thought
                  ? `${prev.meta.thought}\n\n${extracted.thought}`
                  : extracted.thought;
              }
              prev.meta.stillThinking = Boolean(prev.meta.stillThinking || extracted.stillThinking);
              if (domMeta.modelName) prev.meta.model = domMeta.modelName;
              if (domMeta.ranDurationMs) prev.meta.durationMs = domMeta.ranDurationMs;
              if (domMeta.thoughtDurationMs) prev.meta.thoughtDurationMs = domMeta.thoughtDurationMs;
              if (domMeta.tokenCount) {
                prev.meta.tokenCount = domMeta.tokenCount;
                prev.meta.tokenText = domMeta.tokenText;
              }
              if (imgs.length > 0) {
                prev.meta.images = [...(prev.meta.images || []), ...imgs];
              }
            } else {
              raw.push({
                id: msgId,
                role: "assistant",
                content: extracted.prose,
                _domEl: canCache && !extracted.stillThinking ? el : null,
                meta: {
                  thought: extracted.thought,
                  stillThinking: extracted.stillThinking,
                  model: domMeta.modelName || defaultModel,
                  durationMs: domMeta.ranDurationMs || 0,
                  thoughtDurationMs: domMeta.thoughtDurationMs || 0,
                  tokenCount: domMeta.tokenCount || 0,
                  tokenText: domMeta.tokenText || "",
                  images: imgs,
                },
              });
            }
          }
        }
      }

      if (needUnvirtualize) {
        try {
          window.dispatchEvent(new CustomEvent("__bridge_unvirtualize_turns"));
        } catch (_) {}
      }
    }

    // Optimistic immediate user bubble across the entire Hub dispatch -> Angular DOM mount window (zero 400ms disappear/reappear flicker!)
    if (lastNativeUserDraft) {
      const lastUser = [...raw].reverse().find((m) => m.role === "user");
      if (!lastUser || !String(lastUser.content || "").includes(lastNativeUserDraft)) {
        raw.push({
          id: "optimistic-user",
          role: "user",
          content: lastNativeUserDraft,
          meta: { attachments: [] },
        });
      }
    }

    return raw;
  }

  function normalizeStageMessages(rawMessages) {
    const out = [];
    let pendingCallArgs = new Map();
    let prevWasToolCallAssistant = false;

    for (let idx = 0; idx < (rawMessages || []).length; idx++) {
      const m = rawMessages[idx];
      if (!m) continue;
      const text = String(m.content ?? "");

      if (m.meta?.isCompaction) {
        prevWasToolCallAssistant = false;
        pendingCallArgs = new Map();
        out.push(m);
        continue;
      }

      if (m.role === "assistant") {
        if (m._domEl && cachedStageAssistantNormMap.has(m._domEl)) {
          const cached = cachedStageAssistantNormMap.get(m._domEl);
          pendingCallArgs = new Map();
          for (const pc of cached.parsedCalls) {
            pendingCallArgs.set(pc.id, pc.arguments);
          }
          prevWasToolCallAssistant = cached.callCount > 0;
          out.push({
            ...m,
            meta: {
              ...(m.meta || {}),
              toolCallCount: cached.callCount,
              parsedCalls: cached.parsedCalls,
              cleanProse: cached.cleanProse,
            },
          });
          continue;
        }
        let callCount = 0;
        const parsedCalls = [];
        if (text.includes("@@MCP-CALL@@")) {
          const callRe = /@@MCP-CALL@@\s*([\s\S]*?)(?:@@END-MCP-CALL@@|@@END_MCP_CALL@@|@@\/MCP-CALL@@|$)/g;
          let cm;
          while ((cm = callRe.exec(text)) !== null) {
            const inner = String(cm[1] || "")
              .replace(/^```[a-z0-9_+.-]*\s*/i, "")
              .replace(/\s*```$/i, "")
              .trim();
            if (!inner) continue;
            try {
              const obj = JSON.parse(inner);
              const list = Array.isArray(obj) ? obj : [obj];
              for (const it of list) {
                if (it && typeof it === "object") {
                  callCount += 1;
                  const cid = String(it.id || `${m.id}-c${callCount}`);
                  const cArgs = it.arguments || it.args || it.input || {};
                  let srvName = String(it.server || it.mcpServer || "").trim();
                  let toolName = String(it.tool || it.name || it.toolName || "call").trim();
                  if (!srvName && toolName.includes(".")) {
                    const di = toolName.indexOf(".");
                    srvName = toolName.slice(0, di).trim();
                    toolName = toolName.slice(di + 1).trim();
                  } else if (!srvName && toolName.includes(":")) {
                    const ci = toolName.indexOf(":");
                    srvName = toolName.slice(0, ci).trim();
                    toolName = toolName.slice(ci + 1).trim();
                  }
                  pendingCallArgs.set(cid, cArgs);
                  parsedCalls.push({
                    id: cid,
                    server: srvName || "mcp",
                    tool: toolName || "call",
                    arguments: cArgs,
                  });
                }
              }
            } catch (_) {
              callCount += 1;
              const srvM = inner.match(/"server"\s*:\s*"([^"]+)"/);
              const toolM = inner.match(/"tool"\s*:\s*"([^"]+)"/);
              parsedCalls.push({
                id: `${m.id}-c${callCount}`,
                server: srvM ? srvM[1] : "mcp",
                tool: toolM ? toolM[1] : "call",
                arguments: {},
              });
            }
          }
        }
        const cleanProse = stripStageMcpCallFences(text);
        if (m._domEl) {
          cachedStageAssistantNormMap.set(m._domEl, { callCount, parsedCalls, cleanProse });
        }
        prevWasToolCallAssistant = callCount > 0;
        out.push({
          ...m,
          meta: {
            ...(m.meta || {}),
            toolCallCount: callCount,
            parsedCalls,
            cleanProse,
          },
        });
        continue;
      }

      if (m.role === "user") {
        if (m._domEl && cachedStageUserNormMap.has(m._domEl)) {
          const cached = cachedStageUserNormMap.get(m._domEl);
          if (cached.prevFlag === prevWasToolCallAssistant && cached.argsCount === pendingCallArgs.size) {
            for (const entry of cached.entries) {
              out.push(entry.isBaseUser ? { ...m, content: entry.content } : { ...entry.item, id: `${m.id}-${entry.suffix}` });
            }
            prevWasToolCallAssistant = false;
            pendingCallArgs = new Map();
            continue;
          }
        }
        const startOutLen = out.length;
        const startPrevFlag = prevWasToolCallAssistant;
        const startArgsCount = pendingCallArgs.size;
        const trimmedUser = text.trim();
        const isBootstrapUser =
          trimmedUser.startsWith("[MCP Bridge Instructions]") ||
          trimmedUser.startsWith("[MCP Bridge Toolset Updated]") ||
          trimmedUser.startsWith("[System Instructions]");
        const hasResultMarker =
          !isBootstrapUser && (text.includes("@@MCP-RESULT@@") || text.includes("@@END-MCP-RESULT@@"));
        const looksLikeEscapedToolDump =
          !isBootstrapUser &&
          (prevWasToolCallAssistant || text.includes("...[Bridge truncated")) &&
          (/\\n\d{2,5}:\s/.test(text) || /^[\s\S]{0,120}"server"\s*:\s*"/.test(text));

        if (hasResultMarker || looksLikeEscapedToolDump) {
          let extractedAny = false;
          if (text.includes("@@MCP-RESULT@@")) {
            const re = /@@MCP-RESULT@@\s*([\s\S]*?)(?:@@END-MCP-RESULT@@|(?=@@MCP-RESULT@@)|\[MCP Bridge Notice:|$)/g;
            let rm;
            let subIdx = 0;
            while ((rm = re.exec(text)) !== null) {
              const toolItem = parseStageMcpResultChunk(rm[1], `${m.id}-r${subIdx++}`, pendingCallArgs);
              if (toolItem) {
                extractedAny = true;
                out.push({
                  id: `${m.id}-tool-${subIdx}`,
                  role: "tool",
                  content: toolItem.content,
                  meta: toolItem.meta,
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
              meta: { id: `${m.id}-rec`, server: "mcp", tool: "result", ok: !/"ok"\s*:\s*false/.test(text) },
            });
          }
          const steerRe = /\[User Mid-Run Steer(?:\s*\/\s*Additional Context)?\]\s*([\s\S]*?)\s*\[\/User Mid-Run Steer\]/gi;
          let sm;
          let steerIdx = 0;
          while ((sm = steerRe.exec(text)) !== null) {
            const steerClean = String(sm[1] || "")
              .replace(/\[Active @ Mentions Selected by User\][\s\S]*?\[\/Active @ Mentions Selected by User\]/g, "")
              .trim();
            if (steerClean) {
              out.push({
                id: `${m.id}-steer-${++steerIdx}`,
                role: "user",
                content: steerClean,
                meta: { ...(m.meta || {}), steeredMidRun: true },
              });
            }
          }
          prevWasToolCallAssistant = false;
          pendingCallArgs = new Map();
          if (m._domEl) {
            const added = out.slice(startOutLen).map((item, aIdx) => ({
              isBaseUser: false,
              suffix: `c${aIdx}`,
              item,
            }));
            cachedStageUserNormMap.set(m._domEl, {
              prevFlag: startPrevFlag,
              argsCount: startArgsCount,
              entries: added,
            });
          }
          continue;
        }

        let cleanUser = text
          .replace(/\[System Instructions\][\s\S]*?\[\/System Instructions\]/g, "")
          .replace(/\[MCP Bridge Instructions\][\s\S]*?\[\/MCP Bridge Instructions\]/g, "")
          .replace(/\[MCP Bridge Toolset Updated\][\s\S]*?\[\/MCP Bridge Toolset Updated\]/g, "")
          .replace(/\[Active @ Mentions Selected by User\][\s\S]*?\[\/Active @ Mentions Selected by User\]/g, "")
          .replace(/\[Connector Policy:[^\]]*\]/g, "")
          .replace(/\[MCP Bridge (?:Notice|Update):[\s\S]*?(?:\[\/MCP Bridge (?:Notice|Update)\]|$)/gi, "")
          .trim()
          .replace(/^User request:\s*/i, "")
          .trim();

        if (!cleanUser && isBootstrapUser) {
          const reqIdx = text.lastIndexOf("User request:");
          if (reqIdx >= 0) {
            cleanUser = text
              .slice(reqIdx + "User request:".length)
              .replace(/\n*\[MCP Bridge (?:Notice|Update):[\s\S]*$/i, "")
              .trim();
          }
        }

        if (!cleanUser && text.trim() && (!m.meta?.attachments || m.meta.attachments.length === 0)) {
          if (m._domEl) {
            cachedStageUserNormMap.set(m._domEl, {
              prevFlag: startPrevFlag,
              argsCount: startArgsCount,
              entries: [],
            });
          }
          continue;
        }
        prevWasToolCallAssistant = false;
        pendingCallArgs = new Map();
        if (m._domEl) {
          cachedStageUserNormMap.set(m._domEl, {
            prevFlag: startPrevFlag,
            argsCount: startArgsCount,
            entries: [{ isBaseUser: true, content: cleanUser }],
          });
        }
        out.push(cleanUser !== text ? { ...m, content: cleanUser } : m);
        continue;
      }

      prevWasToolCallAssistant = false;
      out.push(m);
    }
    return out;
  }

  function groupStageTurns(rawMessages) {
    const messages = normalizeStageMessages(rawMessages);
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
        });
        i += 1;
        continue;
      }
      if (m.role === "user") {
        const turn = {
          key: m.id,
          userMsg: m,
          items: [],
        };
        i += 1;
        while (i < messages.length && messages[i].role !== "user" && !messages[i].meta?.isCompaction) {
          turn.items.push(messages[i]);
          i += 1;
        }
        turns.push(turn);
      } else {
        const turn = { key: m.id, userMsg: null, items: [m] };
        i += 1;
        while (i < messages.length && messages[i].role !== "user" && !messages[i].meta?.isCompaction) {
          turn.items.push(messages[i]);
          i += 1;
        }
        turns.push(turn);
      }
    }
    return turns;
  }

  function classifyStageToolStep(step) {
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

  function renderStageThoughtHtml({ key, text, durationMs, isLive }) {
    const defaultOpen = Boolean(isLive);
    const isOpen = stageExpandState.has(key) ? stageExpandState.get(key) : defaultOpen;
    const collapsedCls = isOpen ? "" : "collapsed";

    let labelHtml = "";
    if (isLive) {
      labelHtml = `<span class="gb-tw-thought-label gb-tw-shimmer">Thinking…</span>`;
    } else if (durationMs && durationMs >= 500) {
      labelHtml = `<span class="gb-tw-thought-label">Thought for ${escapeStageHtml(fmtStageWorkDuration(durationMs))}</span>`;
    } else {
      labelHtml = `<span class="gb-tw-thought-label">Thought</span>`;
    }

    const preview = !isLive ? stageThoughtPreview(text, 86) : stageThoughtPreview(text, 70);
    const previewHtml = preview ? `<span class="gb-tw-thought-preview">${escapeStageHtml(preview)}</span>` : "";

    return `
      <div class="gb-tw-thought ${collapsedCls}" data-gb-expand-key="${escapeStageHtml(key)}">
        <button type="button" class="gb-tw-thought-head" data-gb-toggle="${escapeStageHtml(key)}">
          ${GB_CHEVRON_SVG}
          ${labelHtml}
          ${previewHtml}
        </button>
        <div class="gb-tw-thought-body gb-prose">${renderStageMarkdown(text)}</div>
      </div>
    `;
  }

  function renderStageStepItemHtml(step) {
    const key = `tool:${step.key}`;
    const isOpen = stageExpandState.get(key) === true;
    const collapsedCls = isOpen ? "" : "collapsed";
    const fnName = `${step.server || "mcp"}.${step.tool || "call"}`;
    const argSummary = extractStageKeyArgSummary(step.server, step.tool, step.arguments);

    let statusIcon = "";
    if (step.running) {
      statusIcon = `<span class="gb-spin-ring xs"></span>`;
    } else if (step.ok !== false) {
      statusIcon = `<span class="gb-tw-step-status ok">✓</span>`;
    } else {
      statusIcon = `<span class="gb-tw-step-status err">✕</span>`;
    }

    const durText = step.running ? "running…" : fmtStageExactDuration(step.durationMs);
    const argsJson = JSON.stringify(step.arguments || {}, null, 2);
    const outText = step.running ? "Waiting for MCP server response…" : unwrapStageToolOutput(step.output || "");
    const encodedOut = encodeURIComponent(outText);

    return `
      <div class="gb-tw-step-item ${collapsedCls}" data-gb-expand-key="${escapeStageHtml(key)}">
        <button type="button" class="gb-tw-step-row" data-gb-toggle="${escapeStageHtml(key)}">
          <span class="gb-tw-step-left">
            ${statusIcon}
            <span class="gb-tw-step-fn">${escapeStageHtml(fnName)}</span>
            ${argSummary ? `<span class="gb-tw-step-arg">${escapeStageHtml(argSummary)}</span>` : ""}
          </span>
          <span class="gb-tw-step-right">
            ${durText ? `<span>${escapeStageHtml(durText)}</span>` : ""}
            ${GB_CHEVRON_SVG}
          </span>
        </button>
        <div class="gb-tw-step-detail">
          <div>
            <div class="gb-tool-inspector-head">
              <span class="gb-tool-inspector-label">Arguments</span>
            </div>
            <pre>${escapeStageHtml(argsJson)}</pre>
          </div>
          <div>
            <div class="gb-tool-inspector-head">
              <span class="gb-tool-inspector-label">Output</span>
              ${!step.running ? `<button type="button" class="gb-copy-chip-btn" data-gb-copy="${encodedOut}">Copy</button>` : ""}
            </div>
            <pre>${escapeStageHtml(outText)}</pre>
          </div>
        </div>
      </div>
    `;
  }

  function renderStageStepGroupHtml(steps, turnKey, groupIdx) {
    const groupKey = `steps:${steps[0]?.key || `${turnKey}-${groupIdx}`}`;
    const isOpen = stageExpandState.get(groupKey) === true;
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
      const cat = classifyStageToolStep(s);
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
      if (s.ok === false) hasError = true;
    }

    const nTools = steps.length;
    let title = "";
    let iconName = "plug";

    if (hasRunning) {
      if (!hasActive && lastStep) activeCat = classifyStageToolStep(lastStep);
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
      if (nTools > 1) title = `${title} (${pluralStage(nTools, "step")})`;
    } else {
      if (nSearch > 0 && nShell === 0 && nRead === 0 && nEdit === 0 && nOther === 0) {
        iconName = "search";
        title = `Ran ${pluralStage(nSearch, "search")}`;
      } else if (nRead > 0 && nShell === 0 && nSearch === 0 && nEdit === 0 && nOther === 0) {
        iconName = "read";
        title = `Read ${pluralStage(nRead, "file")}`;
      } else if (nEdit > 0 && nShell === 0 && nSearch === 0 && nRead === 0 && nOther === 0) {
        iconName = "edit";
        title = `Edited ${pluralStage(nEdit, "file")}`;
      } else if (nShell > 0 && nSearch === 0 && nRead === 0 && nEdit === 0 && nOther === 0) {
        iconName = "bash";
        title = `Ran ${pluralStage(nShell, "command")}`;
      } else if (nOther > 0 && nShell === 0 && nSearch === 0 && nRead === 0 && nEdit === 0) {
        iconName = "plug";
        title = `Used ${pluralStage(nOther, "tool")}`;
      } else if (nShell === 0 && nEdit === 0 && nOther === 0) {
        iconName = "search";
        const parts = [];
        if (nRead > 0) parts.push(pluralStage(nRead, "file"));
        if (nSearch > 0) parts.push(pluralStage(nSearch, "search"));
        title = `Explored ${parts.join(", ")}`;
      } else {
        iconName = "bash";
        const parts = [];
        if (nShell > 0) parts.push(pluralStage(nShell, "command"));
        if (nSearch > 0) parts.push(pluralStage(nSearch, "search"));
        if (nRead > 0) parts.push(`read ${pluralStage(nRead, "file")}`);
        if (nEdit > 0) parts.push(`edited ${pluralStage(nEdit, "file")}`);
        if (nOther > 0) parts.push(pluralStage(nOther, "tool"));
        title = parts.length > 0 ? `Ran ${parts.join(", ")}` : "Completed steps";
      }
    }

    let statusHtml = "";
    if (hasRunning) statusHtml = `<span class="gb-spin-ring xs"></span>`;
    else if (hasError) statusHtml = `<span class="gb-tw-step-status err">✕</span>`;
    else statusHtml = `<span class="gb-tw-step-status ok">✓</span>`;

    const activeOrFirst = steps.find((s) => s.running) || (nTools === 1 ? steps[0] : null);
    const targetPreview = activeOrFirst
      ? extractStageKeyArgSummary(activeOrFirst.server, activeOrFirst.tool, activeOrFirst.arguments)
      : "";
    const durText = !hasRunning && tookMs > 0 ? fmtStageExactDuration(tookMs) : "";

    return `
      <div class="gb-tw-step-group ${collapsedCls}" data-gb-expand-key="${escapeStageHtml(groupKey)}">
        <button type="button" class="gb-tw-step-group-head" data-gb-toggle="${escapeStageHtml(groupKey)}">
          <span class="gb-tw-step-left">
            ${statusHtml}
            <span class="gb-tw-step-group-cat">${GB_STEP_CAT_SVGS[iconName] || GB_STEP_CAT_SVGS.plug}</span>
            <span class="gb-tw-step-group-title">${escapeStageHtml(title)}</span>
            ${targetPreview ? `<span class="gb-tw-step-group-target">${escapeStageHtml(targetPreview)}</span>` : ""}
          </span>
          <span class="gb-tw-step-right">
            ${durText ? `<span>${escapeStageHtml(durText)}</span>` : ""}
            ${GB_CHEVRON_SVG}
          </span>
        </button>
        <div class="gb-tw-step-group-body">
          ${steps.map(renderStageStepItemHtml).join("")}
        </div>
      </div>
    `;
  }

  function renderStageTurnInnerHtml(turn, turnIdx, isLiveTurn, defaultModel, pageTokenInfo) {
    if (turn.isCompactionTurn && turn.compactMsg) {
      const cm = turn.compactMsg;
      const expandKey = `compact:${cm.id}`;
      const isOpen = stageExpandState.get(expandKey) === true;
      return `
        <div class="gb-compaction-turn-wrap ${isOpen ? "" : "collapsed"}" data-gb-expand-key="${escapeStageHtml(expandKey)}">
          <div class="gb-compaction-divider-row">
            <span class="gb-compaction-divider-line"></span>
            <button type="button" class="gb-compaction-pill-btn" data-gb-toggle="${escapeStageHtml(expandKey)}" title="Click to inspect context handoff summary">
              ${GB_CHEVRON_SVG}
              <span class="gb-compaction-pill-label">⚡ Context compacted</span>
            </button>
            <span class="gb-compaction-divider-line"></span>
          </div>
          <div class="gb-compaction-summary-body gb-prose">${renderStageMarkdown(cm.content || "")}</div>
        </div>
      `;
    }

    const blockInner = [];

    if (turn.userMsg) {
      const u = turn.userMsg;
      const userText = String(u.content || "");
      const encodedUser = encodeURIComponent(userText);
      const userAtts = Array.isArray(u.meta?.attachments) ? u.meta.attachments : [];
      let attHtml = "";
      if (userAtts.length > 0) {
        const nodes = userAtts
          .map((att) => {
            if (att.kind === "file" || (!att.url && att.name)) {
              const name = escapeStageHtml(att.name || "file");
              const ext = escapeStageHtml(att.ext || "FILE");
              const attachedLabel = escapeStageHtml(gbT("已附加", "Attached"));
              return `<div class="gb-user-att-file-chip" title="${name}">
                <span class="gb-user-att-file-ico" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
                </span>
                <span class="gb-user-att-file-meta">
                  <span class="gb-user-att-file-name">${name}</span>
                  <span class="gb-user-att-file-sub"><span>${ext}</span><span>·</span><span class="gb-user-att-file-ok"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>${attachedLabel}</span></span>
                </span>
              </div>`;
            }
            const href = escapeStageHtml(att.url || "");
            const name = escapeStageHtml(att.name || "image");
            return `<a class="gb-user-att-img-link" href="${href}" target="_blank" rel="noopener noreferrer" title="${name}"><img class="gb-user-att-img" src="${href}" alt="${name}" loading="lazy" /></a>`;
          })
          .join("");
        attHtml = `<div class="gb-turn-user-attachments">${nodes}</div>`;
      }
      const formattedUserHtml = escapeStageHtml(userText).replace(
        /(^|[\s([{，。！？、；：])@([A-Za-z][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_-]+)*)/g,
        '$1<span class="gb-user-mention-pill">@$2</span>'
      );
      const bubbleHtml = userText.trim()
        ? `<div class="gb-turn-user-bubble">${formattedUserHtml}</div>`
        : "";
      blockInner.push(`
        <div class="gb-turn-user">
          <div class="gb-turn-user-tools">
            <span>#${turnIdx + 1}</span>
            ${u.meta?.timestampText ? `<span>·</span><span>${escapeStageHtml(u.meta.timestampText)}</span>` : ""}
            ${
              userText.trim()
                ? `<span>·</span><button type="button" class="gb-copy-chip-btn" data-gb-copy="${encodedUser}">Copy</button>`
                : ""
            }
          </div>
          ${attHtml}
          ${bubbleHtml}
        </div>
      `);
    }

    const items = turn.items || [];
    const lastItem = items.length > 0 ? items[items.length - 1] : null;
    const lastHasMcpFence =
      lastItem?.role === "assistant" &&
      ((lastItem.meta?.toolCallCount || 0) > 0 ||
        /@@MCP-CALL@@|@@MCP-[A-Z_-]*$|```(?:json|jsonl)?\s*@@MCP/i.test(String(lastItem.content || "")));

    let finalAssistantMsg = null;
    if (lastItem && lastItem.role === "assistant" && !lastHasMcpFence) {
      finalAssistantMsg = lastItem;
    }

    const workNodesHtml = [];
    let pendingStepGroup = [];
    let stepGroupCounter = 0;
    let nSteps = 0;
    let nThoughts = 0;
    let computedDurationMs = 0;
    let turnModel = defaultModel || "Gemini 4 Neon";
    let livePhaseSuffix = "";

    const flushStepGroup = () => {
      if (pendingStepGroup.length === 0) return;
      workNodesHtml.push(renderStageStepGroupHtml(pendingStepGroup, turn.key, stepGroupCounter++));
      pendingStepGroup = [];
    };

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const isTailItem = idx === items.length - 1;

      if (item === finalAssistantMsg) {
        if (item.meta?.model) turnModel = item.meta.model;
        if (item.meta?.thought) {
          flushStepGroup();
          nThoughts += 1;
          const liveThought = Boolean(isLiveTurn && (item.meta?.stillThinking || !String(item.content || "").trim()));
          workNodesHtml.push(
            renderStageThoughtHtml({
              key: `thought:${item.id}`,
              text: item.meta.thought,
              durationMs: item.meta.thoughtDurationMs,
              isLive: liveThought,
            })
          );
        }
        if (item.meta?.durationMs) computedDurationMs += item.meta.durationMs;
        continue;
      }

      if (item.role === "assistant") {
        if (item.meta?.model) turnModel = item.meta.model;
        if (item.meta?.durationMs) computedDurationMs += item.meta.durationMs;

        if (item.meta?.thought) {
          flushStepGroup();
          nThoughts += 1;
          const liveThought = Boolean(isLiveTurn && isTailItem && (item.meta?.stillThinking || !String(item.content || "").trim()));
          workNodesHtml.push(
            renderStageThoughtHtml({
              key: `thought:${item.id}`,
              text: item.meta.thought,
              durationMs: item.meta.thoughtDurationMs,
              isLive: liveThought,
            })
          );
        }

        const commentary = stripStageMcpCallFences(item.content || item.meta?.cleanProse || "");
        if (commentary) {
          flushStepGroup();
          workNodesHtml.push(`<div class="gb-tw-commentary gb-prose">${renderStageMarkdown(commentary)}</div>`);
        }

        // If this is the trailing assistant message and its @@MCP-CALL@@ hasn't received @@MCP-RESULT@@:
        // - While live, or while Hub connection/status is still syncing, show pending tool call(s) with a live spinner so we never false-alarm.
        // - Only when Hub is connected, synced, and confirmed idle, show them as interrupted steps.
        if (isTailItem) {
          const pCalls = Array.isArray(item.meta?.parsedCalls) ? item.meta.parsedCalls : [];
          const awaitingHubTruth = Boolean(
            !isLiveTurn && pageTokenInfo?.isLastTurn && (!wsConnected || !hubStatusSynced)
          );
          const treatCallsAsRunning = Boolean(isLiveTurn || awaitingHubTruth);
          if (pCalls.length > 0) {
            // Always flush any completed step group from the preceding round so trailing live/interrupted calls never merge into it!
            flushStepGroup();
            for (const pc of pCalls) {
              nSteps += 1;
              pendingStepGroup.push({
                key: `${treatCallsAsRunning ? "live" : "interrupted"}-${pc.id}`,
                server: pc.server || "mcp",
                tool: pc.tool || "call",
                arguments: pc.arguments || {},
                output: treatCallsAsRunning ? "" : "Hub is idle — interrupted before MCP tool execution. Send \"继续\" to resume.",
                ok: treatCallsAsRunning,
                durationMs: 0,
                running: treatCallsAsRunning,
              });
            }
            if (isLiveTurn) {
              livePhaseSuffix = pCalls.map((c) => `${c.server}.${c.tool}`).join(", ");
            }
          } else if (isLiveTurn && lastHasMcpFence) {
            livePhaseSuffix = "Preparing MCP tool call…";
          }
        }
        continue;
      }

      if (item.role === "tool") {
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

    flushStepGroup();

    const finalMdText = finalAssistantMsg
      ? stripStageMcpCallFences(finalAssistantMsg.content || finalAssistantMsg.meta?.cleanProse || "")
      : "";
    const awaitingHubTruthForTail = Boolean(
      !isLiveTurn && pageTokenInfo?.isLastTurn && (!wsConnected || !hubStatusSynced)
    );
    const hasTrailingCalls = Boolean(
      !isLiveTurn &&
        lastItem?.role === "assistant" &&
        Array.isArray(lastItem.meta?.parsedCalls) &&
        lastItem.meta.parsedCalls.length > 0
    );
    const hasTrailingUnexecutedCalls = Boolean(hasTrailingCalls && !awaitingHubTruthForTail);
    const hasTrailingAwaitingHubSync = Boolean(hasTrailingCalls && awaitingHubTruthForTail);
    const finalImages = Array.isArray(finalAssistantMsg?.meta?.images) ? finalAssistantMsg.meta.images : [];

    const modelNodes = [];
    const hasWorkTree = workNodesHtml.length > 0 || isLiveTurn;

    if (hasWorkTree) {
      const workKey = `work:${turn.key}`;
      const hasCompletedAnswer = Boolean(!isLiveTurn && (finalMdText || finalImages.length > 0));
      const defaultOpen = isLiveTurn || !hasCompletedAnswer;
      const isOpen = stageExpandState.has(workKey) ? stageExpandState.get(workKey) : defaultOpen;
      const collapsedCls = isOpen ? "" : "collapsed";

      let headInner = "";
      if (isLiveTurn) {
        const startedAt = activeRun?.startedAt || pageTokenInfo?.hubActiveRun?.startedAt || liveTurnStartedAt || Date.now();
        const elapsedStr =
          pageTokenInfo?.nativeRunningText ||
          `Running for ${fmtStageWorkDuration(Math.max(1000, Date.now() - startedAt))}`;
        const liveModelLabel = String(turnModel || "Model").replace(/\s*\((?:Preview|Experimental)\)\s*$/i, "");
        if (workNodesHtml.length > 0) {
          headInner = `
            ${GB_CHEVRON_SVG}
            <span class="gb-tw-summary-text">${escapeStageHtml(liveModelLabel)}</span>
            <span class="gb-tw-live-timer">· ${escapeStageHtml(elapsedStr)}</span>
          `;
        } else {
          headInner = `
            <span class="gb-tw-summary-text">${escapeStageHtml(liveModelLabel)}</span>
            <span class="gb-tw-live-timer">· ${escapeStageHtml(elapsedStr)}</span>
          `;
        }
      } else {
        const summaryStr = buildStageWorkSummaryText(turnModel, computedDurationMs, nSteps, nThoughts);
        headInner = `
          ${GB_CHEVRON_SVG}
          <span class="gb-tw-summary-text">${escapeStageHtml(summaryStr)}</span>
        `;
      }

      const workBodyHtml = workNodesHtml.join("");
      if (isLiveTurn && workNodesHtml.length === 0) {
        modelNodes.push(`
          <div class="gb-turn-work" data-gb-expand-key="${escapeStageHtml(workKey)}">
            <div class="gb-tw-head-static">${headInner}</div>
          </div>
        `);
      } else {
        modelNodes.push(`
          <div class="gb-turn-work ${collapsedCls}" data-gb-expand-key="${escapeStageHtml(workKey)}">
            <button type="button" class="gb-tw-head" data-gb-toggle="${escapeStageHtml(workKey)}">
              ${headInner}
            </button>
            <div class="gb-tw-body">${workBodyHtml}</div>
          </div>
        `);
      }

      if (isLiveTurn) {
        const hubPhase = pageTokenInfo?.hubActiveRun?.phase || "";
        const hubTools = Array.isArray(pageTokenInfo?.hubActiveRun?.activeTools)
          ? pageTokenInfo.hubActiveRun.activeTools
          : [];
        if (!livePhaseSuffix && hubPhase === "tool" && hubTools.length > 0) {
          livePhaseSuffix = hubTools.map((c) => `${c.server}.${c.tool}`).join(", ");
        }
        const liveVerb =
          pageTokenInfo?.nativeStatusVerb ||
          (hubPhase === "tool"
            ? gbT("正在执行工具", "Running tools")
            : hubPhase === "compacting"
              ? gbT("正在压缩上下文", "Compacting")
              : hubPhase === "synthesizing"
                ? gbT("正在生成回复", "Synthesizing")
                : gbT("思考中", "Thinking"));
        modelNodes.push(`
          <div class="gb-live-thinking-row">
            ${GB_GEMINI_SPINNER_SVG}
            <span class="gb-live-thinking-verb">${escapeStageHtml(liveVerb)}</span>
            ${livePhaseSuffix ? `<span class="gb-live-thinking-phase">· ${escapeStageHtml(livePhaseSuffix)}</span>` : ""}
          </div>
        `);
      }
    }

    if (finalMdText || finalImages.length > 0) {
      const imgHtml =
        finalImages.length > 0
          ? `<div class="gb-model-images">${finalImages
              .map((im) => `<img class="gb-model-img" src="${escapeStageHtml(im.url)}" alt="${escapeStageHtml(im.name || "output")}" loading="lazy" />`)
              .join("")}</div>`
          : "";
      modelNodes.push(`<div class="gb-turn-final-prose gb-prose">${renderStageMarkdown(finalMdText)}${imgHtml}</div>`);
    } else if (hasTrailingAwaitingHubSync) {
      modelNodes.push(
        `<div class="gb-turn-final-prose gb-prose"><p>${gbT(
          "<strong>正在同步 Hub 执行状态…</strong>（若 Hub 仍在后台执行工具会自动继续，无需发送 <strong>继续</strong>）",
          "<strong>Syncing Hub execution status…</strong> (will continue automatically if tools are still running)"
        )}</p></div>`
      );
    } else if (hasTrailingUnexecutedCalls) {
      modelNodes.push(
        `<div class="gb-turn-final-prose gb-prose"><p>${gbT(
          "<strong>Hub 当前空闲（无进行中的工具执行）</strong> — 本轮工具调用已中断，发送 <strong>继续</strong> 可恢复执行。",
          "<strong>Hub is idle (no active tool run)</strong> — this tool call was interrupted. Send <strong>continue</strong> to resume."
        )}</p></div>`
      );
    }

    if (!isLiveTurn && (finalMdText || finalImages.length > 0)) {
      const usageParts = [];
      if (computedDurationMs > 0) usageParts.push(fmtStageExactDuration(computedDurationMs));
      const tokCount = finalAssistantMsg?.meta?.tokenCount || (pageTokenInfo?.isLastTurn ? pageTokenInfo.tokenCount : 0);
      if (tokCount > 0) usageParts.push(`${compactStageTokens(tokCount)} tok`);
      if (nSteps > 0) usageParts.push(pluralStage(nSteps, "step"));
      const usageLine = usageParts.length > 0 ? usageParts.join(" · ") : turnModel;
      const encodedReply = encodeURIComponent(finalMdText);

      modelNodes.push(`
        <div class="gb-turn-usage-footer" title="${escapeStageHtml(finalAssistantMsg?.meta?.tokenText || pageTokenInfo?.tokenText || turnModel)}">
          <span class="gb-turn-usage-stats">${escapeStageHtml(usageLine)}</span>
          ${finalMdText ? `<button type="button" class="gb-copy-chip-btn" data-gb-copy="${encodedReply}">${gbT("复制", "Copy")}</button>` : ""}
        </div>
      `);
    }

    if (modelNodes.length > 0) {
      blockInner.push(`<div class="gb-turn-model">${modelNodes.join("")}</div>`);
    }

    return blockInner.join("");
  }

  function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).catch(() => fallbackExecCopy(text));
    }
    return Promise.resolve(fallbackExecCopy(text));
  }

  function fallbackExecCopy(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    } catch (_) {}
  }

  function bindStageDelegatedEvents(stageEl) {
    if (!stageEl || stageEl.__gbEventsBound) return;
    stageEl.__gbEventsBound = true;
    stageEl.addEventListener("click", (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;

      const copyBtn = target.closest("[data-gb-copy]");
      if (copyBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        let decoded = "";
        try {
          decoded = decodeURIComponent(copyBtn.getAttribute("data-gb-copy") || "");
        } catch (_) {
          decoded = copyBtn.getAttribute("data-gb-copy") || "";
        }
        copyTextToClipboard(decoded).then(() => {
          const orig = copyBtn.textContent;
          copyBtn.textContent = "Copied!";
          setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = orig || "Copy";
          }, 1200);
        });
        return;
      }

      const toggleBtn = target.closest("[data-gb-toggle]");
      if (toggleBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        const key = toggleBtn.getAttribute("data-gb-toggle") || "";
        if (!key) return;
        const box = toggleBtn.closest("[data-gb-expand-key]");
        const currentlyCollapsed = box ? box.classList.contains("collapsed") : !stageExpandState.get(key);
        const nextOpen = currentlyCollapsed;
        stageExpandState.set(key, nextOpen);
        if (box) {
          box.classList.toggle("collapsed", !nextOpen);
        }
        return;
      }
    });
  }

  function computeTurnSignature(turn, turnIdx, isLiveTurn, theme, defaultModel, nativeLiveMeta, activeHubRun = null) {
    const u = turn.userMsg;
    const itemSigs = (turn.items || []).map((it) =>
      [
        it.id,
        it.role,
        String(it.content || "").length,
        String(it.content || "").slice(-64),
        String(it.meta?.thought || "").length,
        String(it.meta?.thought || "").slice(-40),
        it.meta?.stillThinking ? "1" : "0",
        it.meta?.durationMs || 0,
        it.meta?.thoughtDurationMs || 0,
        it.meta?.ok === false ? "E" : "K",
        (it.meta?.images || []).length,
      ].join(":")
    );
    const hubRunSig = isLiveTurn
      ? serializeHubRunKey(activeHubRun)
      : `${wsConnected ? "WC" : "WD"}:${hubStatusSynced ? "HS" : "HU"}`;
    const liveMetaSig = isLiveTurn
      ? `${nativeLiveMeta?.statusVerb || ""}:${hubRunSig}`
      : hubRunSig;
    return [
      turnIdx,
      isLiveTurn ? `L:${liveMetaSig}` : "S",
      theme,
      defaultModel,
      turn.isCompactionTurn ? `C:${String(turn.compactMsg?.content || "").length}` : "",
      u ? `U:${String(u.content || "").length}:${String(u.content || "").slice(0, 32)}:${(u.meta?.attachments || []).length}` : "NU",
      ...itemSigs,
    ].join("|");
  }

  function clearBridgeComposerAttrs() {
    try {
      document.documentElement?.removeAttribute("data-gb-theme");
      document
        .querySelectorAll(
          "[data-gb-composer-dock], [data-gb-composer-box], [data-gb-composer-same], [data-gb-composer-shell]"
        )
        .forEach((el) => {
          if (!wideBuildChat) {
            el.removeAttribute("data-gb-composer-dock");
          }
          el.removeAttribute("data-gb-composer-box");
          el.removeAttribute("data-gb-composer-same");
          el.removeAttribute("data-gb-composer-shell");
        });
    } catch (_) {}
  }

  function ensureComposerDockTag(mode, host = null) {
    try {
      const boundary =
        mode === "apps"
          ? document.querySelector("ms-code-assistant-chat")
          : document.querySelector("ms-playground");
      if (!boundary) {
        document.querySelectorAll("[data-gb-composer-dock]").forEach((el) => {
          el.removeAttribute("data-gb-composer-dock");
        });
        return null;
      }

      const input = findComposerInput(mode);
      if (!input || !boundary.contains(input)) return null;

      const turnHost =
        host ||
        (mode === "apps"
          ? boundary.querySelector(".turn-container")
          : boundary.querySelector(".chat-session-content"));

      // Walk up to the OUTERMOST composer dock inside boundary (never crossing boundary/body!)
      let dockEl = null;
      let cur = input.parentElement;
      while (cur && cur !== boundary && cur !== document.body && cur !== document.documentElement) {
        if (turnHost && (cur === turnHost || cur.contains(turnHost))) break;
        dockEl = cur;
        cur = cur.parentElement;
      }
      if (!dockEl || !boundary.contains(dockEl)) return null;

      document.querySelectorAll("[data-gb-composer-dock]").forEach((el) => {
        if (el !== dockEl) el.removeAttribute("data-gb-composer-dock");
      });
      if (dockEl.getAttribute("data-gb-composer-dock") !== "1") {
        dockEl.setAttribute("data-gb-composer-dock", "1");
      }
      return dockEl;
    } catch (_) {
      return null;
    }
  }

  function syncBridgeComposerLayout(mode, host, theme) {
    try {
      const root = document.documentElement;
      if (root && root.getAttribute("data-gb-theme") !== theme) {
        root.setAttribute("data-gb-theme", theme);
      }
      const dockEl = ensureComposerDockTag(mode, host);
      if (!dockEl) return;
      syncPendingQueueBar(mode, dockEl);
      syncBridgeIsolatedComposer(mode);
    } catch (_) {}
  }

  function autoResizeIsolatedUserInput(el) {
    if (!el) return;
    try {
      const rawVal = String(el.value || "");
      const cs = window.getComputedStyle(el);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const borderY = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
      const lh = parseFloat(cs.lineHeight) || Math.round((parseFloat(cs.fontSize) || 14) * 1.5);
      const singleLineH = Math.max(36, Math.ceil(lh + padY + borderY + 6));
      if (!rawVal) {
        el.style.height = `${singleLineH}px`;
        el.style.overflowY = "hidden";
        return;
      }
      const prevMin = el.style.minHeight;
      el.style.minHeight = "0px";
      el.style.height = "0px";
      const sh = Number(el.scrollHeight) || 0;
      el.style.minHeight = prevMin;
      const nextH = Math.min(220, Math.max(singleLineH, sh));
      el.style.height = `${nextH}px`;
      el.style.overflowY = sh > 220 ? "auto" : "hidden";
    } catch (_) {}
  }

  function clearIdleHiddenNativeSendButtons() {
    document.querySelectorAll("button[data-gb-hide-idle-send]").forEach((btn) => {
      btn.removeAttribute("data-gb-hide-idle-send");
    });
  }

  function teardownBridgeIsolatedComposer() {
    try {
      const existingUser = document.getElementById("gb-bridge-user-input");
      const mode = detectMode();
      const nativeInput = findComposerInput(mode);
      if (existingUser) {
        const leftover = String(existingUser.value || "");
        const hadFocus = document.activeElement === existingUser;
        existingUser.remove();
        if (nativeInput) {
          nativeInput.removeAttribute("data-gb-hidden-native-input");
          if (nativeInput.hasAttribute("data-gb-orig-tabindex")) {
            const origTi = nativeInput.getAttribute("data-gb-orig-tabindex") || "";
            nativeInput.removeAttribute("data-gb-orig-tabindex");
            if (origTi) nativeInput.setAttribute("tabindex", origTi);
            else nativeInput.removeAttribute("tabindex");
          } else {
            nativeInput.removeAttribute("tabindex");
          }
          if (leftover.trim() && !readInputDraft(nativeInput).trim()) {
            setComposerText(nativeInput, leftover, { preserveFocus: !hadFocus });
          } else if (hadFocus) {
            nativeInput.focus();
          }
        }
      }
      document.querySelectorAll("textarea[data-gb-hidden-native-input]").forEach((el) => {
        el.removeAttribute("data-gb-hidden-native-input");
      });
      document.querySelectorAll("[data-gb-isolated-input-wrap]").forEach((el) => {
        el.removeAttribute("data-gb-isolated-input-wrap");
      });
      clearIdleHiddenNativeSendButtons();
      document.getElementById("gb-bridge-send-btn")?.remove();
    } catch (_) {}
  }

  function syncBridgeSendButtonState(mode, nativeInput, userInput) {
    try {
      const hasDraft = Boolean(userInput && String(userInput.value || "").trim());
      const isBusy = Boolean(activeRun || (wsConnected && hubActiveRun) || isNativePageGenerating(mode));
      const stopBtn = hasStopControl(mode);
      const nativeSendBtn = stopBtn ? null : findSendButton(mode);
      const anchorBtn = stopBtn || nativeSendBtn;

      let bridgeBtn = document.getElementById("gb-bridge-send-btn");
      if (!anchorBtn || !anchorBtn.parentElement) {
        clearIdleHiddenNativeSendButtons();
        if (bridgeBtn) bridgeBtn.hidden = true;
        return;
      }

      if (!bridgeBtn) {
        bridgeBtn = document.createElement("button");
        bridgeBtn.id = "gb-bridge-send-btn";
        bridgeBtn.type = "button";
        bridgeBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          triggerOnDemandMcpSubmit();
        });
      }
      if (bridgeBtn.parentElement !== anchorBtn.parentElement || bridgeBtn.nextElementSibling !== anchorBtn) {
        anchorBtn.parentElement.insertBefore(bridgeBtn, anchorBtn);
      }

      document.querySelectorAll("button[data-gb-hide-idle-send]").forEach((btn) => {
        if (btn !== nativeSendBtn || isBusy || !hasDraft) {
          btn.removeAttribute("data-gb-hide-idle-send");
        }
      });

      if (!hasDraft) {
        bridgeBtn.hidden = true;
        return;
      }

      if (isBusy) {
        if (bridgeBtn.getAttribute("data-gb-btn-mode") !== "steer") {
          bridgeBtn.setAttribute("data-gb-btn-mode", "steer");
          bridgeBtn.classList.add("is-steer");
          bridgeBtn.setAttribute("aria-label", "Steer active run");
          bridgeBtn.title = "当前步结束后立即注入改向指令（可在上方队列栏切换为 Queue 或立即打断）";
          bridgeBtn.textContent = "⚡ Steer";
        }
        bridgeBtn.hidden = false;
      } else {
        if (nativeSendBtn && !isButtonShowingStop(nativeSendBtn)) {
          nativeSendBtn.setAttribute("data-gb-hide-idle-send", "1");
        }
        if (bridgeBtn.getAttribute("data-gb-btn-mode") !== "send") {
          bridgeBtn.setAttribute("data-gb-btn-mode", "send");
          bridgeBtn.classList.remove("is-steer");
          bridgeBtn.setAttribute("aria-label", "Send via MCP Bridge");
          bridgeBtn.title = "通过 MCP Bridge 发送 (Enter)";
          setStageTrustedHtml(
            bridgeBtn,
            `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z"/></svg>`
          );
        }
        bridgeBtn.hidden = false;
      }
    } catch (_) {}
  }

  function syncBridgeIsolatedComposer(explicitMode = "") {
    try {
      const mode = explicitMode || detectMode();
      const nativeInput = findComposerInput(mode);
      const shouldIsolate = Boolean(
        directIntercept &&
          wsConnected &&
          (mode === "apps" || mode === "chat") &&
          nativeInput instanceof HTMLTextAreaElement &&
          nativeInput.parentElement
      );
      if (!shouldIsolate) {
        if (document.getElementById("gb-bridge-user-input") || document.getElementById("gb-bridge-send-btn")) {
          teardownBridgeIsolatedComposer();
        }
        return null;
      }

      const wrap = nativeInput.parentElement;
      if (wrap.getAttribute("data-gb-isolated-input-wrap") !== "1") {
        wrap.setAttribute("data-gb-isolated-input-wrap", "1");
      }

      let userInput = document.getElementById("gb-bridge-user-input");
      const isFirstMount = !userInput;
      let copiedStyles = null;
      if (isFirstMount && nativeInput.getAttribute("data-gb-hidden-native-input") !== "1") {
        try {
          const cs = window.getComputedStyle(nativeInput);
          copiedStyles = {
            fontFamily: cs.fontFamily || "",
            fontSize: cs.fontSize || "",
            lineHeight: cs.lineHeight || "",
            paddingTop: cs.paddingTop || "",
            paddingRight: cs.paddingRight || "",
            paddingBottom: cs.paddingBottom || "",
            paddingLeft: cs.paddingLeft || "",
          };
        } catch (_) {}
      }

      if (!userInput) {
        userInput = document.createElement("textarea");
        userInput.id = "gb-bridge-user-input";
        userInput.rows = 1;
        userInput.spellcheck = true;
        userInput.setAttribute("autocomplete", "off");
        if (copiedStyles) {
          if (copiedStyles.fontFamily) userInput.style.fontFamily = copiedStyles.fontFamily;
          if (copiedStyles.fontSize && copiedStyles.fontSize !== "0px") userInput.style.fontSize = copiedStyles.fontSize;
          if (copiedStyles.lineHeight && copiedStyles.lineHeight !== "0px") userInput.style.lineHeight = copiedStyles.lineHeight;
          if (copiedStyles.paddingTop) userInput.style.paddingTop = copiedStyles.paddingTop;
          if (copiedStyles.paddingRight) userInput.style.paddingRight = copiedStyles.paddingRight;
          if (copiedStyles.paddingBottom) userInput.style.paddingBottom = copiedStyles.paddingBottom;
          if (copiedStyles.paddingLeft) userInput.style.paddingLeft = copiedStyles.paddingLeft;
        }
        const onUserEdit = () => {
          lastUserTypingAt = Date.now();
          autoResizeIsolatedUserInput(userInput);
          syncBridgeSendButtonState(detectMode(), findComposerInput(), userInput);
        };
        userInput.addEventListener("input", onUserEdit);
        userInput.addEventListener("compositionstart", () => {
          lastUserTypingAt = Date.now();
        });
        userInput.addEventListener("compositionupdate", () => {
          lastUserTypingAt = Date.now();
        });
        userInput.addEventListener("compositionend", onUserEdit);
        userInput.addEventListener("paste", (ev) => {
          if (!ev.isTrusted || isProgrammaticSubmit) return;
          const dt = ev.clipboardData;
          if (!dt) return;
          const files = [];
          if (dt.files && dt.files.length > 0) {
            for (const f of Array.from(dt.files)) files.push(f);
          } else if (dt.items && dt.items.length > 0) {
            for (const item of Array.from(dt.items)) {
              if (item.kind === "file") {
                const f = item.getAsFile?.();
                if (f) files.push(f);
              }
            }
          }
          if (files.length === 0) return;
          Promise.all(
            files.map(
              (file) =>
                new Promise((resolve) => {
                  const reader = new FileReader();
                  reader.onload = () =>
                    resolve({
                      name: file.name || `pasted-${Date.now()}.png`,
                      mimeType: file.type || "application/octet-stream",
                      dataUrl: String(reader.result || ""),
                    });
                  reader.onerror = () => resolve(null);
                  reader.readAsDataURL(file);
                })
            )
          ).then((attList) => {
            const valid = attList.filter((a) => a && a.dataUrl);
            if (valid.length > 0) {
              attachFilesInMainWorld(valid);
            }
          });
        });
      }

      if (userInput.parentElement !== wrap || userInput.nextElementSibling !== nativeInput) {
        wrap.insertBefore(userInput, nativeInput);
      }

      const ph =
        nativeInput.getAttribute("placeholder") ||
        nativeInput.getAttribute("aria-label") ||
        "Make changes, add new features, ask for anything";
      if (userInput.getAttribute("placeholder") !== ph) {
        userInput.setAttribute("placeholder", ph);
      }
      const ariaLbl = nativeInput.getAttribute("aria-label") || ph;
      if (userInput.getAttribute("aria-label") !== ariaLbl) {
        userInput.setAttribute("aria-label", ariaLbl);
      }

      if (isFirstMount && !isProgrammaticSubmit && !activeRun) {
        const preText = String(nativeInput.value || "");
        if (preText.trim() && !BRIDGE_MARKER_RE.test(preText)) {
          const nativeHadFocus = document.activeElement === nativeInput;
          userInput.value = preText;
          setComposerText(nativeInput, "", { preserveFocus: true });
          if (nativeHadFocus) {
            userInput.focus();
          }
        }
      }

      if (nativeInput.getAttribute("data-gb-hidden-native-input") !== "1") {
        if (!nativeInput.hasAttribute("data-gb-orig-tabindex")) {
          nativeInput.setAttribute("data-gb-orig-tabindex", nativeInput.getAttribute("tabindex") || "");
        }
        nativeInput.setAttribute("tabindex", "-1");
        nativeInput.setAttribute("data-gb-hidden-native-input", "1");
      }

      if (nativeInput.getAttribute("data-gb-focus-guard") !== "1") {
        nativeInput.setAttribute("data-gb-focus-guard", "1");
        nativeInput.addEventListener("focus", () => {
          if (isProgrammaticSubmit) return;
          const ui = document.getElementById("gb-bridge-user-input");
          if (ui && ui.isConnected && !ui.hidden) {
            ui.focus();
          }
        });
      }

      autoResizeIsolatedUserInput(userInput);
      syncBridgeSendButtonState(mode, nativeInput, userInput);
      return userInput;
    } catch (_) {
      return null;
    }
  }

  function sendQueueManageAction(action, item) {
    if (!item || !item.id) return;
    try {
      chrome.runtime.sendMessage(
        {
          type: "manage_pending_queue",
          action,
          itemId: item.id,
        },
        (ack) => {
          if (chrome.runtime.lastError || !ack || !ack.ok) {
            showBridgeToast(ack?.error || gbT("操作队列失败", "Queue action failed"), "err");
            return;
          }
          if (action === "remove") {
            const mode = detectMode();
            const inp = findUserComposerInput(mode);
            if (inp && item.text && !readInputDraft(inp).trim()) {
              setComposerText(inp, item.text);
              autoResizeIsolatedUserInput(inp);
              syncBridgeIsolatedComposer(mode);
              inp.focus();
            }
            showBridgeToast(gbT("已撤回消息并填回输入框", "Message recalled back into input"), "info");
          } else if (action === "interrupt_now") {
            showBridgeToast(gbT("已打断当前生成，立即发送新指令…", "Interrupted current run, sending now…"), "info");
          }
        }
      );
    } catch (_) {}
  }

  function syncPendingQueueBar(explicitMode = "", explicitDock = null) {
    try {
      const existing = document.getElementById("gb-pending-queue-bar");
      if (!wsConnected || !Array.isArray(hubPendingItems) || hubPendingItems.length === 0) {
        if (existing) existing.remove();
        return;
      }
      const mode = explicitMode || detectMode();
      let dockEl = explicitDock || document.querySelector('[data-gb-composer-dock="1"]');
      if (!dockEl) {
        const input = findComposerInput(mode);
        const host = findStageHostContainer(mode);
        const boundary =
          mode === "apps"
            ? document.querySelector("ms-code-assistant-chat") || document.body
            : document.querySelector("ms-playground, main") || document.body;
        let cur = input?.parentElement || null;
        while (cur && cur !== boundary && cur !== document.body && cur !== document.documentElement) {
          if (host && (cur === host || cur.contains(host))) break;
          dockEl = cur;
          cur = cur.parentElement;
        }
      }
      if (!dockEl || !dockEl.parentElement) return;

      let bar = existing;
      if (!bar) {
        bar = document.createElement("div");
        bar.id = "gb-pending-queue-bar";
      }
      if (bar.nextElementSibling !== dockEl) {
        dockEl.parentElement.insertBefore(bar, dockEl);
      }

      const renderSig = serializePendingItemsKey(hubPendingItems);
      if (bar.getAttribute("data-pq-sig") === renderSig) return;
      bar.setAttribute("data-pq-sig", renderSig);

      while (bar.firstChild) bar.removeChild(bar.firstChild);
      for (const item of hubPendingItems) {
        const row = document.createElement("div");
        row.className = "gb-pq-row";

        const modeBtn = document.createElement("button");
        modeBtn.type = "button";
        modeBtn.className = "gb-pq-mode-btn";
        const isSteer = item.mode !== "queue";
        modeBtn.setAttribute("data-mode", isSteer ? "steer" : "queue");
        modeBtn.textContent = isSteer
          ? gbT("Steer · 下一步注入", "Steer · Next step")
          : gbT("Queue · 结束后发送", "Queue · After run");
        modeBtn.title = isSteer
          ? gbT("当前为 Steer（当前这一小步结束立即注入改向）；点击切换为 Queue", "Steer mode (injects after current step). Click to switch to Queue.")
          : gbT("当前为 Queue（等整轮任务结束后再发）；点击切换为 Steer", "Queue mode (sends after current run finishes). Click to switch to Steer.");
        modeBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          sendQueueManageAction("toggle_mode", item);
        });

        const textSpan = document.createElement("span");
        textSpan.className = "gb-pq-text";
        textSpan.textContent = String(item.text || "").replace(/\s+/g, " ").trim();
        textSpan.title = String(item.text || "");

        const interruptBtn = document.createElement("button");
        interruptBtn.type = "button";
        interruptBtn.className = "gb-pq-act-btn";
        interruptBtn.textContent = gbT("立即打断", "Interrupt");
        interruptBtn.title = gbT("立即停止当前生成，马上按这条消息开始新轮次", "Stop current generation immediately and start this message");
        interruptBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          sendQueueManageAction("interrupt_now", item);
        });

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "gb-pq-act-btn gb-pq-cancel-btn";
        cancelBtn.textContent = gbT("取消", "Cancel");
        cancelBtn.title = gbT("取消发送并将文字退回输入框", "Cancel and restore text into composer");
        cancelBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          sendQueueManageAction("remove", item);
        });

        row.appendChild(modeBtn);
        row.appendChild(textSpan);
        row.appendChild(interruptBtn);
        row.appendChild(cancelBtn);
        bar.appendChild(row);
      }
    } catch (_) {}
  }

  function detectNativeLiveThinkingMeta(mode) {
    const out = { runningText: "", statusVerb: "" };
    try {
      const root =
        mode === "apps"
          ? document.querySelector("ms-code-assistant-chat")
          : document.querySelector(".chat-session-content, ms-autoscroll-container");
      if (!root) return out;

      // Scan the last few native elements outside #gb-bridge-chat-stage for AI Studio's live status
      const candidates = Array.from(
        root.querySelectorAll(
          ".turn-container > :not(#gb-bridge-chat-stage):last-of-type, ms-console-turn:last-of-type, ms-chat-turn:last-of-type, .loading-indicator, .status-text, .thinking-indicator"
        )
      );
      for (let i = candidates.length - 1; i >= 0; i--) {
        const el = candidates[i];
        if (!el || el.id === "gb-bridge-chat-stage" || el.closest("#gb-bridge-chat-stage")) continue;
        const rawText = String(el.textContent || "");
        if (!out.runningText) {
          const runM = rawText.match(/Running for\s+\d+(?:m\s*\d+s?|s)/i);
          if (runM) out.runningText = runM[0].trim();
        }
        if (!out.statusVerb) {
          const lines = rawText
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          for (let j = lines.length - 1; j >= 0; j--) {
            const line = lines[j];
            if (
              /^[A-Z][a-z]{2,18}ing(?:\s+[a-z]{2,16})?\.{0,3}$/.test(line) &&
              !/^(Warning|String|Nothing|Everything|Something|Anything|Missing|Setting|Heading|Padding|Spacing|Binding|Timing|Pricing|Listing|Hosting|Pairing|Morning|Evening|Feeling|Meaning|Finding|Opening|Closing|Ending|Beginning|Showing|Pending)\b/i.test(
                line
              )
            ) {
              out.statusVerb = line;
              break;
            }
          }
        }
        if (out.runningText && out.statusVerb) break;
      }
    } catch (_) {}
    return out;
  }

  function findScrollAncestor(el) {
    let cur = el;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const oy = window.getComputedStyle(cur).overflowY;
      if (oy === "auto" || oy === "scroll" || cur.tagName === "MS-AUTOSCROLL-CONTAINER") {
        return cur;
      }
      cur = cur.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  let lastAutoScrolledStageKey = "";

  function syncBridgeChatStage() {
    try {
      applyBridgeUiModeDom();
      const mode = detectMode();
      if (!bridgeChatUi) {
        if (wideBuildChat && mode === "apps" && document.querySelector("ms-code-assistant-chat")) {
          syncBridgeComposerLayout(mode, findStageHostContainer(mode), detectStageTheme());
        }
        return false;
      }

      if (mode !== "apps" && mode !== "chat") return false;
      if (mode === "apps" && !APPS_CONCRETE_RE.test(location.pathname) && !document.querySelector("ms-code-assistant-chat")) {
        return false;
      }

      ensureBridgeStageStyles();
      const host = findStageHostContainer(mode);
      if (!host) return false;

      const theme = detectStageTheme();
      syncBridgeComposerLayout(mode, host, theme);

      const rawMessages = collectRawDomMessagesForStage(mode, host);
      const turns = groupStageTurns(rawMessages);

      let stage = document.getElementById("gb-bridge-chat-stage");
      if (turns.length === 0) {
        if (stage) stage.hidden = true;
        host.removeAttribute("data-gb-stage-mounted");
        return false;
      }

      const scrollBox = findScrollAncestor(host);
      const wasNearBottom =
        scrollBox && scrollBox.scrollHeight - scrollBox.scrollTop - scrollBox.clientHeight < 140;

      if (!stage) {
        stage = document.createElement("div");
        stage.id = "gb-bridge-chat-stage";
        bindStageDelegatedEvents(stage);
      }
      if (stage.parentElement !== host) {
        document
          .querySelectorAll("[data-gb-stage-mounted]")
          .forEach((el) => {
            if (el !== host) el.removeAttribute("data-gb-stage-mounted");
          });
        host.appendChild(stage);
      }
      if (stage.hidden) stage.hidden = false;
      if (host.getAttribute("data-gb-stage-mounted") !== "1") {
        host.setAttribute("data-gb-stage-mounted", "1");
      }

      if (stage.getAttribute("data-gb-theme") !== theme) {
        stage.setAttribute("data-gb-theme", theme);
      }

      const activeHubPageUrl = String(hubActiveRun?.pageUrl || "").split("#")[0].split("?")[0];
      const currentStagePageUrl = String(location.href || "").split("#")[0].split("?")[0];
      const activeHubRun =
        wsConnected && hubActiveRun && (!activeHubPageUrl || activeHubPageUrl === currentStagePageUrl)
          ? hubActiveRun
          : null;
      const inMcpHandoffGrace = Boolean(wsConnected && mcpHandoffGraceUntil > Date.now());
      const isGeneratingNow = Boolean(
        nativeDispatchPending ||
          lastNativeUserDraft ||
          activeRun ||
          activeHubRun ||
          inMcpHandoffGrace ||
          isNativePageGenerating(mode)
      );
      if (isGeneratingNow) {
        if (!liveTurnStartedAt) liveTurnStartedAt = activeRun?.startedAt || activeHubRun?.startedAt || Date.now();
        if (!liveStageTickTimer) {
          liveStageTickTimer = setInterval(() => {
            if (!isInstanceAlive() || !bridgeChatUi) {
              clearInterval(liveStageTickTimer);
              liveStageTickTimer = null;
              return;
            }
            if (document.hidden) return;
            const stg = document.getElementById("gb-bridge-chat-stage");
            if (!stg || stg.hidden) return;
            const timers = stg.querySelectorAll(".gb-tw-live-timer");
            const timerEl = timers.length > 0 ? timers[timers.length - 1] : null;
            if (!timerEl) return;
            const curMode = detectMode();
            const curHubRun = wsConnected && hubActiveRun ? hubActiveRun : null;
            const liveMeta = detectNativeLiveThinkingMeta(curMode);
            const startedAt = activeRun?.startedAt || curHubRun?.startedAt || liveTurnStartedAt || Date.now();
            const elapsedStr =
              liveMeta?.runningText ||
              `Running for ${fmtStageWorkDuration(Math.max(1000, Date.now() - startedAt))}`;
            const nextTimerText = `· ${elapsedStr}`;
            if (timerEl.textContent !== nextTimerText) {
              timerEl.textContent = nextTimerText;
            }
            if (liveMeta?.statusVerb) {
              const verbs = stg.querySelectorAll(".gb-live-thinking-verb");
              const verbEl = verbs.length > 0 ? verbs[verbs.length - 1] : null;
              if (verbEl && verbEl.textContent !== liveMeta.statusVerb) {
                verbEl.textContent = liveMeta.statusVerb;
              }
            }
          }, 500);
        }
      } else {
        liveTurnStartedAt = 0;
        if (liveStageTickTimer) {
          clearInterval(liveStageTickTimer);
          liveStageTickTimer = null;
        }
      }

      const defaultModel = detectCurrentModel(mode) || "Gemini 4 Neon";
      const tok = detectTokenUsage();
      updateCompactHeaderTokenBadge(tok);
      const nativeLiveMeta = isGeneratingNow ? detectNativeLiveThinkingMeta(mode) : null;

      // Find the last non-compaction turn index for live indicator & page token footer
      let lastTurnIdx = -1;
      for (let k = turns.length - 1; k >= 0; k--) {
        if (!turns[k].isCompactionTurn) {
          lastTurnIdx = k;
          break;
        }
      }

      let didMutateLive = false;
      for (let idx = 0; idx < turns.length; idx++) {
        const turn = turns[idx];
        const isLiveTurn = Boolean(isGeneratingNow && idx === lastTurnIdx);
        const sig = computeTurnSignature(turn, idx, isLiveTurn, theme, defaultModel, nativeLiveMeta, activeHubRun);

        let article = stage.children[idx];
        if (!article || article.tagName !== "ARTICLE") {
          article = document.createElement("article");
          article.className = "gb-turn-block";
          if (stage.children[idx]) {
            stage.insertBefore(article, stage.children[idx]);
          } else {
            stage.appendChild(article);
          }
        }

        if (article.getAttribute("data-turn-idx") !== String(idx)) {
          article.setAttribute("data-turn-idx", String(idx));
        }

        if (article.getAttribute("data-turn-sig") !== sig) {
          const prevLiveSpinner = isLiveTurn
            ? article.querySelector(".gb-live-thinking-row .gb-gemini-spinner")
            : null;
          const innerHtml = renderStageTurnInnerHtml(turn, idx, isLiveTurn, defaultModel, {
            isLastTurn: idx === lastTurnIdx,
            tokenCount: tok.tokenCount,
            tokenText: tok.tokenText,
            nativeRunningText: nativeLiveMeta?.runningText || "",
            nativeStatusVerb: nativeLiveMeta?.statusVerb || "",
            hubActiveRun: activeHubRun,
          });
          setStageTrustedHtml(article, innerHtml);
          const nextLiveSpinner = isLiveTurn
            ? article.querySelector(".gb-live-thinking-row .gb-gemini-spinner")
            : null;
          if (prevLiveSpinner && nextLiveSpinner) {
            nextLiveSpinner.replaceWith(prevLiveSpinner);
            syncSpinnerClockPhase(prevLiveSpinner);
          } else if (nextLiveSpinner) {
            syncSpinnerClockPhase(nextLiveSpinner);
          }
          article.setAttribute("data-turn-sig", sig);
          if (isLiveTurn) didMutateLive = true;
        } else if (isLiveTurn) {
          // Update ONLY the elapsed timer text in-place so the SVG spinner animation never resets/stutters!
          const timerEl = article.querySelector(".gb-tw-live-timer");
          if (timerEl) {
            const startedAt = activeRun?.startedAt || activeHubRun?.startedAt || liveTurnStartedAt || Date.now();
            const elapsedStr =
              nativeLiveMeta?.runningText ||
              `Running for ${fmtStageWorkDuration(Math.max(1000, Date.now() - startedAt))}`;
            const nextTimerText = `· ${elapsedStr}`;
            if (timerEl.textContent !== nextTimerText) {
              timerEl.textContent = nextTimerText;
            }
          }
        }
      }

      while (stage.children.length > turns.length) {
        stage.lastElementChild?.remove();
      }

      const stageSessionKey = `${currentStagePageUrl}|${mode}`;
      const isInitialSessionScroll = stageSessionKey !== lastAutoScrolledStageKey;
      if (isInitialSessionScroll && scrollBox) {
        lastAutoScrolledStageKey = stageSessionKey;
        const snapToBottom = () => {
          try {
            const box = findScrollAncestor(host);
            if (box) box.scrollTop = box.scrollHeight;
          } catch (_) {}
        };
        snapToBottom();
        requestAnimationFrame(snapToBottom);
        setTimeout(snapToBottom, 140);
      } else if (didMutateLive && wasNearBottom && scrollBox) {
        try {
          scrollBox.scrollTop = scrollBox.scrollHeight;
        } catch (_) {}
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function isBridgeInjectedNode(node) {
    if (!node) return false;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el || typeof el.closest !== "function") return false;
    return Boolean(
      el.id === "gb-bridge-chat-stage" ||
        el.id === "gb-bridge-stage-styles" ||
        el.id === "gb-mcp-fold-styles" ||
        el.id === "mcp-bridge-transient-toast" ||
        el.id === "gb-toggle-build-preview-btn" ||
        el.id === "gb-toggle-bridge-ui-btn" ||
        el.id === "gb-header-compact-btn" ||
        el.id === "gb-compact-popover" ||
        el.id === "gb-header-mcp-btn" ||
        el.id === "gb-mcp-popover" ||
        el.id === "gb-pending-queue-bar" ||
        el.id === "gb-bridge-user-input" ||
        el.id === "gb-bridge-send-btn" ||
        el.closest(
          "#gb-bridge-chat-stage, [data-mcp-bridge-mask='1'], #mcp-bridge-transient-toast, #gb-toggle-build-preview-btn, #gb-toggle-bridge-ui-btn, #gb-header-compact-btn, #gb-compact-popover, #gb-header-mcp-btn, #gb-mcp-popover, #gb-pending-queue-bar, #gb-bridge-user-input, #gb-bridge-send-btn"
        )
    );
  }

  function isIgnoredNonChatMutationTarget(node) {
    if (!node) return false;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el || typeof el.closest !== "function") return false;
    return Boolean(
      el.closest(
        ".monaco-editor, ms-code-editor, ms-applet-preview, mat-tooltip-component, .mdc-tooltip, .mat-ripple-element, [data-gb-isolated-input-wrap='1']"
      )
    );
  }

  function isExternalDomMutation(records) {
    let sawRelevant = false;
    for (const r of records) {
      if (isBridgeInjectedNode(r.target) || isIgnoredNonChatMutationTarget(r.target)) continue;
      const changed = [...Array.from(r.addedNodes || []), ...Array.from(r.removedNodes || [])];
      if (
        changed.length > 0 &&
        changed.every((n) => isBridgeInjectedNode(n) || isIgnoredNonChatMutationTarget(n))
      ) {
        continue;
      }
      sawRelevant = true;
      break;
    }
    if (sawRelevant) {
      chatTurnsMutationSeq += 1;
    }
    return sawRelevant;
  }

  function scheduleDomMasking() {
    if (document.hidden && bridgeChatUi) {
      stageDirtyWhileHidden = true;
      return;
    }
    if (domMaskTimer) return;
    domMaskTimer = setTimeout(() => {
      domMaskTimer = null;
      if (document.hidden && bridgeChatUi) {
        stageDirtyWhileHidden = true;
        return;
      }
      ensureBuildHeaderToggleButton();
      syncBridgeIsolatedComposer();
      if (bridgeChatUi) {
        syncBridgeChatStage();
      } else {
        applyVisualMcpFolding();
      }
      syncPendingQueueBar();
    }, 180);
  }

  function ensureFloatingBar() {
    document.getElementById("gemini-bridge-mcp-pill-host")?.remove();
    ensureBridgeMaskStyles();
    ensureBuildHeaderToggleButton();
    syncBridgeIsolatedComposer();
    scheduleDomMasking();
    if (!foldObserver && document.body) {
      foldObserver = new MutationObserver((records) => {
        if (isExternalDomMutation(records)) {
          if (!bridgeChatUi && (isProgrammaticSubmit || activeRun || hubActiveRun)) {
            applyVisualMcpFolding();
          }
          scheduleDomMasking();
        }
      });
      foldObserver.observe(document.body, { childList: true, subtree: true });
    }
  }

  function updateFloatingBar() {}

  // Transient, non-interactive toast (auto-removes in 2.4s, zero permanent floating UI)
  let bridgeToastTimer = null;
  function showBridgeToast(message, tone = "info") {
    try {
      let el = document.getElementById("mcp-bridge-transient-toast");
      if (!el) {
        el = document.createElement("div");
        el.id = "mcp-bridge-transient-toast";
        Object.assign(el.style, {
          position: "fixed",
          bottom: "20px",
          right: "20px",
          zIndex: "2147483646",
          padding: "8px 14px",
          borderRadius: "999px",
          fontFamily: "'Google Sans Text', Roboto, system-ui, sans-serif",
          fontSize: "12.5px",
          fontWeight: "500",
          pointerEvents: "none",
          boxShadow: "0 6px 20px rgba(0,0,0,0.24)",
          transition: "opacity 0.18s ease",
        });
        document.body?.appendChild(el);
      }
      const bg =
        tone === "err"
          ? "#b3261e"
          : tone === "warn"
          ? "#b06000"
          : "#0b57d0";
      el.style.background = bg;
      el.style.color = "#ffffff";
      el.style.opacity = "1";
      el.textContent = String(message || "");
      if (bridgeToastTimer) clearTimeout(bridgeToastTimer);
      const durationMs = tone === "err" ? 6500 : tone === "warn" ? 4200 : 2600;
      bridgeToastTimer = setTimeout(() => {
        el?.remove();
      }, durationMs);
    } catch (_) {}
  }

  let latestRpcError = null;
  function onBridgeRpcError(ev) {
    if (ev?.detail && typeof ev.detail === "object") {
      latestRpcError = ev.detail;
    }
  }
  window.addEventListener("__bridge_rpc_error", onBridgeRpcError);

  function consumeRecentRpcError(sinceTs) {
    let candidate = latestRpcError;
    try {
      const attr = document.documentElement?.getAttribute("data-bridge-rpc-error");
      if (attr) {
        const parsed = JSON.parse(attr);
        if (parsed && parsed.ts && (!candidate || parsed.ts > candidate.ts)) {
          candidate = parsed;
        }
      }
    } catch (_) {}
    if (candidate && candidate.ts >= sinceTs) {
      latestRpcError = null;
      document.documentElement?.removeAttribute("data-bridge-rpc-error");
      return candidate;
    }
    return null;
  }

  function triggerOnDemandMcpSubmit(overrideText = "") {
    if (!isInstanceAlive()) {
      cleanupInstance();
      return { ok: false, error: "Extension reloaded — please retry." };
    }
    if (nativeDispatchPending) {
      return { ok: false, error: "Dispatch already in progress." };
    }
    const mode = detectMode();
    const input = findUserComposerInput(mode);
    if (!input && !overrideText) {
      showBridgeToast(gbT("当前页面未找到 AI Studio 输入框。", "No AI Studio prompt input found on this page."), "warn");
      return { ok: false, error: "No AI Studio prompt input found on this page." };
    }
    const draft = String(overrideText || (input ? readInputDraft(input) : "")).trim();
    if (!draft) {
      showBridgeToast(gbT("请先输入消息内容。", "Please enter a prompt first."), "warn");
      return { ok: false, error: "Composer input is empty." };
    }
    if (BRIDGE_MARKER_RE.test(draft)) {
      return { ok: false, error: "Draft already contains MCP markers." };
    }

    const isCompactCmd = /^\/compact(?:\s|$)/i.test(draft);
    const activeHubPageUrl = String(hubActiveRun?.pageUrl || "").split("#")[0].split("?")[0];
    const currentPageUrl = String(location.href || "").split("#")[0].split("?")[0];
    const isHubRunOnThisTab = Boolean(
      wsConnected &&
        hubActiveRun &&
        activeHubPageUrl &&
        activeHubPageUrl === currentPageUrl
    );
    const isOtherTabHubRun = Boolean(wsConnected && hubActiveRun && !isHubRunOnThisTab);
    const isMidRun = Boolean(activeRun || isHubRunOnThisTab || isNativePageGenerating(mode));
    if (isCompactCmd && (isMidRun || isOtherTabHubRun)) {
      showBridgeToast(
        gbT("当前任务执行中，请等本轮完成后再执行 /compact。", "A run is active. Wait for it to finish before running /compact."),
        "warn"
      );
      return { ok: false, error: "Cannot compact while a run is active." };
    }
    nativeDispatchPending = true;
    setOptimisticNativeUserDraft(isCompactCmd || isMidRun || isOtherTabHubRun ? "" : draft);
    // Clear composer immediately on Enter/Send so the sent prompt NEVER stays in the box or swaps ⏹ into ↑!
    const clearedFromComposer = Boolean(!overrideText && input);
    if (clearedFromComposer) {
      setComposerText(input, "");
      autoResizeIsolatedUserInput(input);
      syncBridgeIsolatedComposer(mode);
    }
    if (bridgeChatUi && lastNativeUserDraft) {
      syncBridgeChatStage();
    }
    showBridgeToast(
      isCompactCmd
        ? gbT("正在压缩会话上下文到新标签页…", "Compacting session history into a fresh tab…")
        : isMidRun
          ? gbT("正在加入 Steer…", "Adding to Steer…")
          : isOtherTabHubRun
            ? gbT("另一会话执行中，正在为新会话排队…", "Another chat is running — queuing this new chat…")
            : gbT("正在连接 MCP Bridge…", "Connecting to MCP Bridge…"),
      "info"
    );

    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: "native_user_submit",
            provider: "aistudio",
            text: draft,
            url: location.href,
            title: cleanStudioDocumentTitle(),
            mode: mode === "chat" ? "chat" : "apps",
            model: detectCurrentModel(mode),
            midRunSteer: isMidRun,
          },
          (ack) => {
            nativeDispatchPending = false;
            if (chrome.runtime.lastError || !ack || !ack.ok) {
              setOptimisticNativeUserDraft("");
              const restoreTarget = findUserComposerInput(mode) || input;
              if (clearedFromComposer && restoreTarget && !readInputDraft(restoreTarget).trim()) {
                setComposerText(restoreTarget, draft);
                autoResizeIsolatedUserInput(restoreTarget);
                syncBridgeIsolatedComposer(mode);
              }
              if (bridgeChatUi) syncBridgeChatStage();
              const errMsg =
                ack?.error ||
                chrome.runtime.lastError?.message ||
                "MCP Bridge is offline (press Enter/Ctrl+Enter for native send).";
              showBridgeToast(errMsg, "err");
              resolve({ ok: false, error: errMsg });
              return;
            }
            if (!clearedFromComposer && (isCompactCmd || ack.steered || ack.queued) && input) {
              setComposerText(input, "");
            }
            showBridgeToast(
              isCompactCmd
                ? gbT("正在新会话生成压缩上下文交接摘要…", "Generating compacted handoff summary in new chat…")
                : ack.interrupted
                  ? gbT("已打断当前生成，正在发送新指令…", "Interrupted current run, sending new instruction…")
                  : ack.otherRunBusy
                    ? gbT(
                        "另一会话执行中，已为当前新会话加入 Queue（可在输入框上方点「Interrupt」立即切换执行）",
                        "Another chat is busy — queued this new chat (click Interrupt above input to run now)"
                      )
                    : ack.steered
                      ? gbT(
                          "已加入 Steer（当前步结束立即注入改向，可在输入框上方切换或取消）",
                          "Added to Steer (injects after current step; toggle or cancel above input)"
                        )
                      : ack.queued
                        ? gbT(
                            "已加入 Queue（当前任务结束后发送，可在输入框上方切换或取消）",
                            "Added to Queue (sends after current run; toggle or cancel above input)"
                          )
                        : gbT("正在通过 MCP Bridge 执行", "Running with MCP Bridge"),
              "info"
            );
            resolve({ ok: true, conversationId: ack.conversationId, steered: Boolean(ack.steered), queued: Boolean(ack.queued) });
          }
        );
      } catch (err) {
        nativeDispatchPending = false;
        setOptimisticNativeUserDraft("");
        const errMsg = err instanceof Error ? err.message : String(err);
        showBridgeToast(errMsg, "err");
        resolve({ ok: false, error: errMsg });
      }
    });
  }

  // Direct Enter / Ctrl+Enter / Send-click interception when MCP toggle is ON (and Alt+Enter one-shot when OFF)
  function onComposerKeydown(ev) {
    if (!isInstanceAlive()) {
      cleanupInstance();
      return;
    }
    if (!ev.isTrusted || isProgrammaticSubmit) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target || target.closest(".monaco-editor")) return;
    const mode = detectMode();
    const input = findUserComposerInput(mode);
    if (!input || (target !== input && !input.contains(target))) return;
    lastUserTypingAt = Date.now();
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.key !== "Enter") return;

    const isAltEnter = ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey;
    const isPlainEnter = !ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey;
    const isModEnter = (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey;

    const shouldIntercept =
      isAltEnter ||
      (directIntercept && wsConnected && (mode === "apps" ? isPlainEnter || isModEnter : isModEnter));
    if (!shouldIntercept) return;

    const draft = readInputDraft(input).trim();
    if (!draft || BRIDGE_MARKER_RE.test(draft)) return;

    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    triggerOnDemandMcpSubmit();
  }

  function onComposerSendClick(ev) {
    if (!isInstanceAlive()) {
      cleanupInstance();
      return;
    }
    if (!ev.isTrusted || isProgrammaticSubmit || !directIntercept || !wsConnected) return;
    if (ev.button !== 0) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target || target.closest("#gb-bridge-send-btn")) return;
    const mode = detectMode();
    const sendBtn = findSendButton(mode);
    if (!sendBtn || (target !== sendBtn && !sendBtn.contains(target))) return;
    const input = findUserComposerInput(mode);
    if (!input) return;
    const draft = readInputDraft(input).trim();
    if (!draft || BRIDGE_MARKER_RE.test(draft)) return;

    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    triggerOnDemandMcpSubmit();
  }

  window.addEventListener("keydown", onComposerKeydown, true);
  window.addEventListener("click", onComposerSendClick, true);

  function cleanStudioDocumentTitle() {
    const toolbarHeading =
      document.querySelector("ms-playground-toolbar .prompt-title, ms-toolbar .title, header h1, .applet-title")?.textContent ||
      "";
    const candidate = (toolbarHeading || document.title || "")
      .replace(/\s*[-|·]\s*Google\s+AI\s+Studio.*$/i, "")
      .replace(/\b(?:edit|more_vert|lock|share|check)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    return candidate;
  }

  function cleanScrapedStudioTitle(anchor) {
    // Prefer dedicated title cells in /library mat-table or app cards on /apps
    const row = anchor.closest("tr, mat-row, .library-row, .app-card, mat-card") || anchor;
    const titleNode =
      anchor.querySelector(".title, .name, .prompt-name, .app-title, h3, h4, [class*='title' i]") ||
      row.querySelector("td:first-child a, mat-cell:first-child a, .title, .name");
    let raw = (
      (titleNode && titleNode.textContent) ||
      anchor.getAttribute("aria-label") ||
      anchor.getAttribute("title") ||
      anchor.innerText ||
      anchor.textContent ||
      ""
    );
    raw = raw
      .replace(/\b(?:chat_bubble|chat_bubble_outline|apps|widgets|code|description|open_in_new|more_vert|more_horiz|star|star_border|drive_file_rename_outline|delete|arrow_outward)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    // Strip trailing relative timestamps often appended inside card anchors
    raw = raw.replace(/\s+(?:Updated\s+)?(?:just now|\d+\s*(?:m|min|mins|h|hr|hrs|d|days?|mo|y)\s+ago|yesterday)$/i, "").trim();
    return raw.slice(0, 120);
  }

  async function scrapeStudioSessionList() {
    const waitStart = Date.now();
    while (Date.now() - waitStart < 5200) {
      const count = document.querySelectorAll('a[href*="/prompts/"], a[href*="/apps/"]').length;
      const hasSpinner = Boolean(document.querySelector("mat-spinner, mat-progress-spinner, mat-progress-bar"));
      if (count > 2 && !hasSpinner) break;
      if (count > 0 && Date.now() - waitStart > 2200 && !hasSpinner) break;
      await sleep(300);
    }
    const prefix = getAccountPrefix();
    const anchors = Array.from(document.querySelectorAll('a[href*="/prompts/"], a[href*="/apps/"]'));
    const sessions = [];
    const seen = new Set();

    for (const a of anchors) {
      if (a.closest('[class*="showcase" i], [class*="gallery-template" i], [class*="starter-apps" i], ms-showcase')) {
        continue;
      }
      let absUrl = "";
      try {
        absUrl = new URL(a.getAttribute("href") || a.href, location.origin).toString();
      } catch (_) {
        continue;
      }
      let u;
      try {
        u = new URL(absUrl);
      } catch (_) {
        continue;
      }
      const cleanPath = u.pathname.replace(/^\/u\/\d+(?=\/)/, "").replace(/^\/app(?=\/(?:apps|prompts)\/)/i, "").replace(/\/+$/, "");
      let mode = "";
      if (/^\/prompts\/([A-Za-z0-9_.-]+)$/i.test(cleanPath)) {
        const slug = cleanPath.split("/").pop().toLowerCase();
        if (slug === "new" || slug === "new_chat" || slug === "new-chat") continue;
        mode = "chat";
      } else if (/^\/apps\/((?:drive\/)?[A-Za-z0-9_.-]+)$/i.test(cleanPath)) {
        const sub = cleanPath.replace(/^\/apps\//i, "").toLowerCase();
        if (
          sub === "gallery" ||
          sub === "showcase" ||
          sub === "wrapped" ||
          sub === "bundled" ||
          sub.startsWith("bundled/")
        ) {
          continue;
        }
        // Skip built-in snake_case/kebab-case demo slugs if they are not UUIDs or Drive IDs
        const leaf = sub.replace(/^drive\//, "");
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(leaf);
        const isDriveId = sub.startsWith("drive/") || (/^[A-Za-z0-9_-]{18,}$/.test(leaf) && /[0-9]/.test(leaf));
        if (!isUuid && !isDriveId && location.pathname.endsWith("/apps")) {
          continue;
        }
        mode = "apps";
      } else {
        continue;
      }

      const key = mode + ":" + cleanPath;
      if (seen.has(key)) continue;
      seen.add(key);

      const finalUrl = u.origin + (prefix && !u.pathname.startsWith("/u/") ? prefix : "") + u.pathname.replace(/\/+$/, "");
      const title = cleanScrapedStudioTitle(a) || (mode === "apps" ? "AI Studio App" : "Playground Prompt");
      if (/^(?:untitled(?:\s+app|\s+prompt)?|generated(?:\s+app)?|ai\s+studio\s+app|playground\s+prompt|.*2026\s+passport.*)$/i.test(title.trim())) {
        continue;
      }
      sessions.push({
        provider: "aistudio",
        mode,
        url: finalUrl,
        title,
      });
    }

    return {
      ok: true,
      sessions,
      debug: { route: location.pathname + location.search, anchorCount: anchors.length, matched: sessions.length },
    };
  }

  function extractStudioUserTurnText(turnEl) {
    const clone = turnEl.cloneNode(true);
    clone
      .querySelectorAll(
        "button, mat-icon, svg, time, .turn-action-strip, .turn-action-strip-meta, .timestamp, .turn-timestamp, .material-symbols-outlined, .author-label, .turn-label, .turn-footer, .actions-container, [data-mcp-bridge-mask]"
      )
      .forEach((n) => n.remove());
    let txt = serializeDomToMarkdown(clone).replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    txt = txt.replace(/^User\s*(?:•\s*\d{1,2}:\d{2}\s*(?:AM|PM)?)?\n+/i, "").trim();
    txt = txt.replace(/\n+(?:[A-Z][a-z]{2}\s+\d{1,2},\s+)?\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)$/i, "").trim();
    return txt;
  }

  async function extractStudioPageHistory(allowScroll = false) {
    let mode = detectMode();
    if (APPS_CONCRETE_RE.test(location.pathname)) {
      mode = "apps";
      if (!document.querySelector("ms-code-assistant-chat")) {
        const waitStart = Date.now();
        while (Date.now() - waitStart < 3500) {
          if (document.querySelector("ms-code-assistant-chat")) break;
          await sleep(200);
        }
        await sleep(200);
      } else if (allowScroll) {
        await sleep(120);
      }
    } else {
      if (document.querySelectorAll("[data-turn-role]").length === 0 && !findComposerInput("chat")) {
        const waitStart = Date.now();
        while (Date.now() - waitStart < 3500) {
          if (document.querySelectorAll("[data-turn-role]").length > 0 || findComposerInput("chat")) break;
          await sleep(200);
        }
        await sleep(180);
      } else if (allowScroll) {
        await sleep(120);
      }
    }

    const turns = [];
    if (mode === "apps") {
      const chat = document.querySelector("ms-code-assistant-chat");
      if (chat) {
        const turnNodes = collectAppsTurnNodes(chat);
        let expandedRecent = false;
        for (const node of turnNodes.slice(-10)) {
          if (node.role !== "user" && ensureThoughtPanelsExpanded(node.el)) {
            expandedRecent = true;
          }
        }
        if (expandedRecent) await sleep(110);
        for (let idx = 0; idx < turnNodes.length; idx++) {
          const node = turnNodes[idx];
          const canCache = idx < turnNodes.length - 2;
          if (node.role === "user") {
            const { text } = getCachedOrExtractUserTurn(node.el, canCache);
            if (text) turns.push({ role: "user", text });
          } else {
            const { extracted } = getCachedOrExtractModelTurn(node.el, canCache);
            if (extracted.prose || extracted.thought) {
              turns.push({ role: "assistant", text: extracted.prose, thought: extracted.thought });
            }
          }
        }
      }
      return {
        ok: true,
        provider: "aistudio",
        mode: "apps",
        url: location.href,
        title: cleanStudioDocumentTitle(),
        model: detectCurrentModel("apps"),
        hasBuildWorkspace: true,
        busy: Boolean(activeRun || isNativePageGenerating("apps")),
        turns,
      };
    }

    // Playground Chat mode
    const turnEls = Array.from(document.querySelectorAll("[data-turn-role]"));
    let expandedChatThoughts = false;
    for (const el of turnEls.slice(-10)) {
      const roleAttr = (el.getAttribute("data-turn-role") || "").toLowerCase();
      if (roleAttr !== "user" && ensureThoughtPanelsExpanded(el)) {
        expandedChatThoughts = true;
      }
    }
    if (expandedChatThoughts) await sleep(110);
    for (let idx = 0; idx < turnEls.length; idx++) {
      const el = turnEls[idx];
      const roleAttr = (el.getAttribute("data-turn-role") || "").toLowerCase();
      const tc = el.querySelector(".turn-content");
      const isVirtEmpty = Boolean(tc && tc.children.length === 0);
      if (allowScroll && isVirtEmpty) {
        try {
          el.scrollIntoView({ block: "center" });
          window.dispatchEvent(new CustomEvent("__bridge_unvirtualize_turns"));
        } catch (_) {}
        await sleep(55);
      }
      const canCache = idx < turnEls.length - 3 && !isVirtEmpty;
      if (roleAttr === "user") {
        const { text } = getCachedOrExtractUserTurn(el, canCache);
        if (text) turns.push({ role: "user", text });
      } else if (roleAttr === "model" || roleAttr === "assistant" || roleAttr === "bot") {
        const { extracted } = getCachedOrExtractModelTurn(el, canCache);
        if (extracted.prose || extracted.thought) {
          const prev = turns.length > 0 ? turns[turns.length - 1] : null;
          if (prev && prev.role === "assistant" && !String(prev.text || "").trim() && prev.thought) {
            prev.text = extracted.prose;
            if (extracted.thought) prev.thought = `${prev.thought}\n\n${extracted.thought}`;
          } else {
            turns.push({ role: "assistant", text: extracted.prose, thought: extracted.thought });
          }
        }
      }
    }

    return {
      ok: true,
      provider: "aistudio",
      mode: "chat",
      url: location.href,
      title: cleanStudioDocumentTitle(),
      model: detectCurrentModel("chat"),
      hasBuildWorkspace: false,
      busy: Boolean(activeRun || isNativePageGenerating("chat")),
      turns,
    };
  }

  function getStatusPayload() {
    const mode = detectMode();
    const input = findComposerInput(mode);
    const stopBtn = hasStopControl(mode);
    const model = detectCurrentModel(mode);
    const subMode = detectSubMode(mode);
    const turns = getModelTurnElements(mode);
    const userTurnCount = getUserTurnCount(mode);
    const hydrating = isConcreteSessionHydrating(mode, turns.length, userTurnCount);
    const tok = detectTokenUsage();
    const acct = detectAccountProfile();

      const hasPlanCurtain = mode === "apps" && Boolean(getActivePlanApprovalCurtain());
      return {
        ok: true,
        provider: "aistudio",
        url: location.href,
        title: document.title || "AI Studio",
        accountPrefix: getAccountPrefix(),
        accountEmail: acct.accountEmail,
        accountName: acct.accountName,
        accountAvatar: acct.accountAvatar,
        accountTier: acct.accountTier,
        mode,
        model,
        availableModels: mode === "chat" ? cachedChatModels : cachedAppsModels,
        subMode,
        availableSubModes: getAvailableSubModes(mode),
        nativeTools: detectNativeTools(mode),
        temporaryChat: detectTemporaryChat(mode),
        legacyMcpDetected: detectLegacyMcpConflict(),
        tokenCount: tok.tokenCount,
        tokenText: tok.tokenText,
        turnCount: turns.length,
        userTurnCount,
        hydrating,
        directIntercept,
        ready: Boolean((input || hasPlanCurtain) && !hydrating),
        busy: Boolean(activeRun || isNativePageGenerating(mode)),
        navNonce: window.__bridgeNavNonce || "",
      };
  }

  function pushStatusToBackground() {
    try {
      chrome.runtime.sendMessage(
        {
          type: "content_status",
          ...getStatusPayload(),
        },
        (res) => {
          if (chrome.runtime.lastError) return;
          if (res && typeof res.wsConnected === "boolean") {
            wsConnected = res.wsConnected;
            if (typeof res.directIntercept === "boolean") {
              directIntercept = res.directIntercept;
            }
            if ("hubActiveRun" in res || "hubPendingItems" in res) {
              applyHubActiveRunUpdate(res.hubActiveRun || null, res.hubPendingItems);
            } else {
              hubStatusSynced = true;
            }
            updateFloatingBar();
          }
        }
      );
    } catch (_) {}
  }

  async function waitUntilIdleBeforeSend(maxMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      if (!isNativePageGenerating()) return true;
      await sleep(220);
    }
    return !isNativePageGenerating();
  }

  async function waitForConcreteHistoryHydration(mode, expectedHasHistory = false) {
    if (!isConcreteExistingStudioUrl(mode)) return;
    if (getModelTurnElements(mode).length > 0 || getUserTurnCount(mode) > 0) return;
    const maxWaitMs = expectedHasHistory ? 10500 : 3400;
    const waitStart = Date.now();
    while (Date.now() - waitStart < maxWaitMs) {
      const mLen = getModelTurnElements(mode).length;
      const uLen = getUserTurnCount(mode);
      if (mLen > 0 || uLen > 0) break;
      if (!expectedHasHistory && !isConcreteSessionHydrating(mode, mLen, uLen)) break;
      await sleep(180);
    }
    let prevSig = `${getModelTurnElements(mode).length}:${getUserTurnCount(mode)}`;
    if (prevSig !== "0:0") {
      let stableCount = 0;
      const settleStart = Date.now();
      while (Date.now() - settleStart < 2200) {
        await sleep(180);
        const nextSig = `${getModelTurnElements(mode).length}:${getUserTurnCount(mode)}`;
        if (nextSig === prevSig) {
          stableCount += 1;
          if (stableCount >= 2) break;
        } else {
          prevSig = nextSig;
          stableCount = 0;
        }
      }
    }
  }


  async function attachFilesInMainWorld(attachments) {
    if (!Array.isArray(attachments) || attachments.length === 0) return true;
    try {
      const root = document.documentElement;
      root.removeAttribute("data-bridge-files-ack");
      let carrier = document.getElementById("__bridge_files_payload");
      if (!carrier) {
        carrier = document.createElement("textarea");
        carrier.id = "__bridge_files_payload";
        carrier.hidden = true;
        carrier.style.display = "none";
        (document.body || root).appendChild(carrier);
      }
      carrier.value = JSON.stringify(attachments);
      window.dispatchEvent(new CustomEvent("__bridge_attach_files_v351"));
      const ack = root.getAttribute("data-bridge-files-ack") || "";
      window.__lastBridgeFilesAck = ack;
      root.removeAttribute("data-bridge-files-ack");

      // Wait for AI Studio media chunk preview to mount and finish Drive/File API upload
      await sleep(900);
      const waitUploadStart = Date.now();
      while (Date.now() - waitUploadStart < 14000) {
        const uploadingSpinner = document.querySelector(
          'ms-prompt-box mat-progress-spinner, ms-prompt-box mat-spinner, ms-prompt-box [role="progressbar"], ms-prompt-box .spin, ms-prompt-input-wrapper mat-progress-spinner, ms-prompt-input-wrapper [role="progressbar"], ms-code-assistant-chat mat-progress-spinner, ms-code-assistant-chat [role="progressbar"], .prompt-box-container mat-progress-spinner, ms-media-chunk .loading, ms-chunk-editor mat-progress-spinner'
        );
        const runBtn = findSendButton(detectMode());
        const runBtnBusy =
          runBtn &&
          (runBtn.hasAttribute("disabled") ||
            runBtn.getAttribute("aria-disabled") === "true" ||
            /uploading|loading/i.test((runBtn.textContent || "") + " " + (runBtn.getAttribute("aria-label") || "")));
        if ((!uploadingSpinner || !isVisible(uploadingSpinner)) && !runBtnBusy) break;
        await sleep(250);
      }
      await sleep(700);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function executePromptTurn(requestId, text, attachments = [], adoptInPlace = false, turnOptions = {}) {
    // Idempotency guard if Hub re-sent submit_prompt during reconnect
    if (activeRun && activeRun.requestId === requestId) return;
    if (recentCompletedTurns.has(requestId)) {
      chrome.runtime.sendMessage(recentCompletedTurns.get(requestId));
      return;
    }

    // Safety guard: if an existing Build session is ALREADY actively generating in the background (e.g. Hub reconnected
    // or lost activeRun state), auto-adopt the live turn in-place AND forward any non-resume user message as a live Steer
    // instead of failing with "AI Studio is still generating the previous turn"!
    let adoptedSteerPending = false;
    const trimmedOutbound = String(text || "").trim();
    const isMcpResultPayload = /@@MCP-RESULT@@/.test(trimmedOutbound);
    if (!adoptInPlace && !isMcpResultPayload && isNativePageGenerating()) {
      const curModeCheck = detectMode();
      if (/^(?:继续|continue|resume)$/i.test(trimmedOutbound)) {
        adoptInPlace = true;
      } else if (curModeCheck === "apps" && isConcreteExistingStudioUrl("apps")) {
        adoptInPlace = true;
        adoptedSteerPending = true;
      }
    }

    if (activeRun && activeRun.timer) {
      clearInterval(activeRun.timer);
      activeRun = null;
    }

    const runState = {
      requestId,
      cancelled: false,
      startedAt: Date.now(),
      thoughtStartedAt: 0,
      thoughtEndedAt: 0,
      sawActivity: Boolean(adoptInPlace),
      sawStopControl: Boolean(adoptInPlace),
      lastStreamText: "",
      lastThoughtText: "",
      lastPhase: adoptInPlace ? "streaming" : "thinking",
      adoptedSteerPending,
      lastActiveAt: Date.now(),
      lastMutationAt: Date.now(),
      stableTicks: 0,
      timer: null,
    };
    activeRun = runState;
    updateFloatingBar();

    let baselineTurns;
    let baselineCount;
    let baselineUserCount = 0;
    let baselineLastUserEl = null;
    let baselineLastModelProse = "";
    let startedOnAppsLanding = false;
    const expectedHasHistory = Boolean(turnOptions?.expectedHasHistory);
    const lastKnownAssistantHead = String(turnOptions?.lastAssistantHead || "")
      .replace(/\s+/g, " ")
      .trim();

    if (adoptInPlace) {
      // Extension reloaded mid-turn! Adopt the latest existing model turn on the page without re-submitting.
      const curMode = detectMode();
      const curTurns = getModelTurnElements(curMode);
      const priorTurns = curTurns.length > 0 ? curTurns.slice(0, -1) : [];
      baselineTurns = new WeakSet(priorTurns);
      baselineCount = priorTurns.length;
      baselineUserCount = getUserTurnCount(curMode);
      baselineLastUserEl = getLastUserTurnElement(curMode);
      runState.userTurnAccepted = true;
    } else {
      const preHydrateMode = detectMode();
      if (isConcreteExistingStudioUrl(preHydrateMode)) {
        await waitForConcreteHistoryHydration(preHydrateMode, expectedHasHistory);
        if (runState.cancelled) return;
      }
      if (!isMcpResultPayload && isNativePageGenerating()) {
        const curMode = detectMode();
        if (/^(?:继续|continue|resume)$/i.test(trimmedOutbound) || (curMode === "apps" && isConcreteExistingStudioUrl("apps"))) {
          const curTurns = getModelTurnElements(curMode);
          const priorTurns = curTurns.length > 0 ? curTurns.slice(0, -1) : [];
          baselineTurns = new WeakSet(priorTurns);
          baselineCount = priorTurns.length;
          baselineUserCount = getUserTurnCount(curMode);
          baselineLastUserEl = getLastUserTurnElement(curMode);
          if (!/^(?:继续|continue|resume)$/i.test(trimmedOutbound)) {
            runState.adoptedSteerPending = true;
          }
          adoptInPlace = true;
          runState.sawActivity = true;
          runState.sawStopControl = true;
          runState.userTurnAccepted = true;
        }
      }
    }

    if (!adoptInPlace) {
      const idle = await waitUntilIdleBeforeSend(15000);
      if (runState.cancelled) return;
      if (!idle) {
        if (activeRun === runState) activeRun = null;
        const errPayload = {
          type: "turn_error",
          requestId,
          error: "AI Studio is still generating the previous turn. Please wait or click Stop.",
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        return;
      }

      const initialMode = detectMode();
      if (isConcreteExistingStudioUrl(initialMode) && getModelTurnElements(initialMode).length === 0 && getUserTurnCount(initialMode) === 0) {
        await waitForConcreteHistoryHydration(initialMode, expectedHasHistory);
        if (runState.cancelled) return;
      }
      let input = findComposerInput(initialMode);
      const initialPlanCurtain = initialMode === "apps" ? getActivePlanApprovalCurtain() : null;
      if (!input && !initialPlanCurtain) {
        if (activeRun === runState) activeRun = null;
        const errPayload = {
          type: "turn_error",
          requestId,
          error: "Could not find AI Studio prompt input on the active tab.",
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        return;
      }

      const initialTurns = getModelTurnElements(initialMode);
      baselineTurns = new WeakSet(initialTurns);
      baselineCount = initialTurns.length;
      baselineUserCount = getUserTurnCount(initialMode);
      baselineLastUserEl = getLastUserTurnElement(initialMode);
      if (initialTurns.length > 0) {
        baselineLastModelProse = String(extractModelTurn(initialTurns[initialTurns.length - 1], true).prose || "").trim();
      }
      try {
        const preChatEl = document.querySelector("ms-code-assistant-chat");
        const preTc = preChatEl ? preChatEl.querySelector(".turn-container") || preChatEl : null;
        runState.preExistingChatChildren = new WeakSet(preTc ? Array.from(preTc.children) : []);
        runState.preExistingAlerts = new WeakSet(
          Array.from(
            document.querySelectorAll("mat-snack-bar-container, simple-snack-bar, .mat-mdc-snack-bar-label, [role='alert']")
          )
        );
      } catch (_) {}

      const runOpenedAt = Date.now();
      document.documentElement?.removeAttribute("data-bridge-rpc-error");
      latestRpcError = null;

      const isolatedInputActive = Boolean(document.getElementById("gb-bridge-user-input")?.isConnected);
      const submittedNativeDraft = String(lastNativeUserDraft || "").trim();
      const savedUserDraft = isolatedInputActive
        ? ""
        : (() => {
            try {
              const cur = readInputDraft(input);
              const curTrim = String(cur || "").trim();
              const outboundTrim = String(text || "").trim();
              if (
                curTrim &&
                curTrim !== outboundTrim &&
                curTrim !== submittedNativeDraft &&
                !outboundTrim.includes(curTrim) &&
                !/@@MCP-(?:CALL|RESULT)@@/i.test(curTrim)
              ) {
                return cur;
              }
            } catch (_) {}
            return "";
          })();

      isProgrammaticSubmit = true;
      let abortRpcErr = null;
      let abortQuotaReason = "";
      let abortBusyUnsent = false;
      const startPathname = location.pathname;
      startedOnAppsLanding = initialMode === "apps" && !APPS_CONCRETE_RE.test(startPathname);
      const absorbLateHydratedHistoryInSubmit = (m) => {
        const curTurns = getModelTurnElements(m);
        for (const t of curTurns) baselineTurns.add(t);
        baselineCount = curTurns.length;
        baselineUserCount = getUserTurnCount(m);
        baselineLastUserEl = getLastUserTurnElement(m);
        if (curTurns.length > 0) {
          baselineLastModelProse = String(extractModelTurn(curTurns[curTurns.length - 1], true).prose || "").trim();
        }
      };
      let earlyPlanRejectCompleted = false;
      try {
        const dismissAppsPromoDialogIfAny = async () => {
          // NOTE: Never click ms-ask-question-curtain button.close-button here!
          // Clicking close-button on ms-ask-question-curtain immediately triggers a "Dismissed without answering"
          // turn in AI Studio Build, discarding the user's actual composer answers.
          const tosEl = document.querySelector(".cdk-overlay-container .tos-dialog-content");
          if (tosEl && isVisible(tosEl)) {
            const dlgBtns = Array.from(document.querySelectorAll(".cdk-overlay-container button")).filter(isVisible);
            const closeBtn =
              dlgBtns.find((b) =>
                /\b(got it|dismiss|close|continue|ok|accept|agree|知道了|关闭|继续)\b/i.test(
                  (b.textContent || "") + " " + (b.getAttribute("aria-label") || "")
                )
              ) || dlgBtns[0];
            if (closeBtn) {
              closeBtn.click();
              await sleep(220);
            }
          }
        };

        const planCurtainNow = initialMode === "apps" ? getActivePlanApprovalCurtain() : null;
        const trimmedOutbound = String(text || "").trim();
        const hasOutboundAttachments = Array.isArray(attachments) && attachments.length > 0;
        const PLAN_APPROVE_RE =
          /^(?:\[PLAN_ACTION:PROCEED\]|proceed|approve(?:\s+plan)?|lgtm|ship\s+it|确认(?:方案|执行|实施)?|同意(?:方案)?|通过|开始(?:实施|执行)|按(?:此|该)?方案(?:执行|实施))[\s.!。！]*$/i;
        const PLAN_REJECT_RE =
          /^(?:\[PLAN_ACTION:REJECT\]|reject(?:\s+plan)?|拒绝(?:方案)?|放弃(?:方案)?)[\s.!。！]*$/i;

        if (planCurtainNow && !hasOutboundAttachments && (PLAN_APPROVE_RE.test(trimmedOutbound) || PLAN_REJECT_RE.test(trimmedOutbound))) {
          const isRejectAction = PLAN_REJECT_RE.test(trimmedOutbound);
          const actionBtn = isRejectAction
            ? planCurtainNow.querySelector("button.reject-button")
            : planCurtainNow.querySelector("button.approve-button");
          if (actionBtn && isButtonEnabled(actionBtn)) {
            actionBtn.click();
            runState.curtainActionSubmitted = true;
            runState.userTurnAccepted = true;
            const waitWindowMs = isRejectAction ? 2200 : 3600;
            const waitStart = Date.now();
            while (Date.now() - waitStart < waitWindowMs) {
              const rpcErr = consumeRecentRpcError(runOpenedAt - 200);
              if (rpcErr && (rpcErr.status === 429 || rpcErr.status === 403)) {
                abortRpcErr = rpcErr;
                break;
              }
              if (hasStopControl("apps")) {
                runState.sawStopControl = true;
                break;
              }
              if (
                getModelTurnElements("apps").length > baselineCount ||
                (!isRejectAction && (!getActivePlanApprovalCurtain() || getUserTurnCount("apps") > baselineUserCount))
              ) {
                break;
              }
              await sleep(120);
            }
            if (
              isRejectAction &&
              !abortRpcErr &&
              !hasStopControl("apps") &&
              !isNativePageGenerating("apps") &&
              getModelTurnElements("apps").length <= baselineCount &&
              !getActivePlanApprovalCurtain()
            ) {
              earlyPlanRejectCompleted = true;
            }
          } else {
            abortBusyUnsent = true;
          }
        } else {
          if (planCurtainNow) {
            const reviseBtn = planCurtainNow.querySelector("button.revise-button");
            if (reviseBtn && isButtonEnabled(reviseBtn)) {
              reviseBtn.click();
              const revWaitStart = Date.now();
              while (Date.now() - revWaitStart < 3200) {
                const mountedInp = findComposerInput("apps");
                if (mountedInp) {
                  input = mountedInp;
                  break;
                }
                await sleep(80);
              }
            }
          }

          if (hasOutboundAttachments) {
            await attachFilesInMainWorld(attachments);
          }

          const attemptSubmitOnce = async (targetInput) => {
            const curMode = detectMode();
            if (isNativePageGenerating(curMode)) {
              return false;
            }
            if (curMode === "apps") {
              await dismissAppsPromoDialogIfAny();
            }
            const liveBox = findComposerInput(curMode) || targetInput;
            if (!liveBox) return false;
            setComposerText(liveBox, text, { preserveFocus: isolatedInputActive });
            await sleep(180);
            if (isNativePageGenerating(curMode)) {
              setComposerText(liveBox, savedUserDraft, { preserveFocus: isolatedInputActive });
              return false;
            }

            let clicked = false;
            const maxSendWaitMs = hasOutboundAttachments ? 15000 : 3200;
            const submitStart = Date.now();
            while (Date.now() - submitStart < maxSendWaitMs) {
              if (isNativePageGenerating(curMode)) {
                setComposerText(liveBox, savedUserDraft, { preserveFocus: isolatedInputActive });
                return false;
              }
              const btn = findSendButton(curMode);
              if (btn && isButtonEnabled(btn)) {
                btn.click();
                clicked = true;
                break;
              }
              if (btn && !isButtonEnabled(btn)) {
                const disabledReason = getSendButtonDisabledReason(btn);
                if (isQuotaDisabledReason(disabledReason)) {
                  abortQuotaReason = disabledReason;
                  return false;
                }
              }
              await sleep(140);
            }
            if (!clicked) {
              if (isNativePageGenerating(curMode)) {
                setComposerText(liveBox, savedUserDraft, { preserveFocus: isolatedInputActive });
                return false;
              }
              triggerKeyboardSubmit(liveBox, curMode);
            }
            return true;
          };

          let didActuallySubmit = await attemptSubmitOnce(input);
          if (!didActuallySubmit && !abortQuotaReason && !runState.cancelled) {
            const settledIdle = await waitUntilIdleBeforeSend(5000);
            if (settledIdle && !runState.cancelled) {
              const retryBox = findComposerInput(detectMode()) || input;
              didActuallySubmit = await attemptSubmitOnce(retryBox);
            }
          }
          if (!didActuallySubmit && !abortQuotaReason) {
            abortBusyUnsent = true;
          }

          const confirmWindowMs = startedOnAppsLanding ? 15000 : 2800;
          const maxRetries = startedOnAppsLanding ? 2 : 3;
          for (let retryIdx = 0; !abortQuotaReason && !abortBusyUnsent && retryIdx < maxRetries; retryIdx++) {
            const confirmStart = Date.now();
            let confirmed = false;
            while (Date.now() - confirmStart < confirmWindowMs) {
              const rpcErr = consumeRecentRpcError(runOpenedAt - 200);
              if (rpcErr && (rpcErr.status === 429 || rpcErr.status === 403)) {
                abortRpcErr = rpcErr;
                break;
              }
              if (startedOnAppsLanding ? APPS_CONCRETE_RE.test(location.pathname) : location.pathname !== startPathname) {
                confirmed = true;
                runState.userTurnAccepted = true;
                break;
              }
              const curMode = detectMode();
              if (didActuallySubmit && hasStopControl(curMode)) {
                confirmed = true;
                runState.userTurnAccepted = true;
                runState.sawStopControl = true;
                break;
              }
              if (startedOnAppsLanding && getModelTurnElements(curMode).length > baselineCount) {
                confirmed = true;
                runState.userTurnAccepted = true;
                break;
              }
              if (
                !startedOnAppsLanding &&
                doesDomUserTurnMatchOutbound(curMode, text, baselineLastUserEl, baselineCount, baselineUserCount)
              ) {
                confirmed = true;
                runState.userTurnAccepted = true;
                break;
              }
              await sleep(160);
            }
            if (
              abortRpcErr ||
              abortQuotaReason ||
              confirmed ||
              runState.cancelled ||
              (startedOnAppsLanding ? APPS_CONCRETE_RE.test(location.pathname) : location.pathname !== startPathname)
            ) {
              break;
            }
            const curMode = detectMode();
            if (
              !startedOnAppsLanding &&
              !hasStopControl(curMode) &&
              !doesDomUserTurnMatchOutbound(curMode, text, baselineLastUserEl, baselineCount, baselineUserCount) &&
              (getModelTurnElements(curMode).length > baselineCount || getUserTurnCount(curMode) > baselineUserCount)
            ) {
              // Angular finished hydrating historical turns while we were submitting and wiped the pre-hydration composer!
              absorbLateHydratedHistoryInSubmit(curMode);
            }
            const retryInput = findComposerInput(curMode);
            if (retryInput && !isNativePageGenerating(curMode)) {
              if (!isolatedInputActive) {
                retryInput.focus();
              }
              await sleep(160);
              didActuallySubmit = (await attemptSubmitOnce(retryInput)) || didActuallySubmit;
            } else {
              break;
            }
          }
        }
      } finally {
        if (savedUserDraft) {
          try {
            const liveInp = findComposerInput(detectMode()) || input;
            if (liveInp && !readInputDraft(liveInp).trim()) {
              setComposerText(liveInp, savedUserDraft, { preserveFocus: isolatedInputActive });
            }
          } catch (_) {}
        }
        setTimeout(() => {
          isProgrammaticSubmit = false;
          syncBridgeIsolatedComposer();
          scheduleDomMasking();
        }, 150);
      }

      if (abortBusyUnsent) {
        if (activeRun === runState) activeRun = null;
        const errText = "AI Studio is still generating the previous turn in this session; message was not sent. Use Steer or click Stop first.";
        showBridgeToast("⚠️ " + errText, "err");
        setOptimisticNativeUserDraft("");
        const errPayload = {
          type: "turn_error",
          requestId,
          error: errText,
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        pushStatusToBackground();
        return;
      }

      if (abortQuotaReason) {
        if (activeRun === runState) activeRun = null;
        const curMode = detectMode();
        const curModel = detectCurrentModel(curMode) || "current model";
        const errText = `AI Studio daily quota reached (model=${curModel}: "${abortQuotaReason}"). Wait for quota reset or switch to another model/account.`;
        showBridgeToast("⚠️ " + errText, "err");
        setOptimisticNativeUserDraft("");
        const errPayload = {
          type: "turn_error",
          requestId,
          error: errText,
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        pushStatusToBackground();
        return;
      }

      if (abortRpcErr) {
        if (activeRun === runState) activeRun = null;
        const curMode = detectMode();
        const liveInput = findComposerInput(curMode);
        if (liveInput && BRIDGE_MARKER_RE.test(readInputDraft(liveInput))) {
          setComposerText(liveInput, "", { preserveFocus: true });
        }
        const restoreUserBox = findUserComposerInput(curMode);
        if (lastNativeUserDraft && restoreUserBox && !readInputDraft(restoreUserBox).trim()) {
          setComposerText(restoreUserBox, lastNativeUserDraft);
          autoResizeIsolatedUserInput(restoreUserBox);
          syncBridgeIsolatedComposer(curMode);
        }
        const errText = `AI Studio API error (${abortRpcErr.rpc} HTTP ${abortRpcErr.status}); kept current session and model.`;
        showBridgeToast("⚠️ " + errText, "err");
        setOptimisticNativeUserDraft("");
        const errPayload = {
          type: "turn_error",
          requestId,
          error: errText,
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        pushStatusToBackground();
        return;
      }
      setOptimisticNativeUserDraft("");
      if (earlyPlanRejectCompleted) {
        if (activeRun === runState) activeRun = null;
        const tok = detectTokenUsage();
        const donePayload = {
          type: "turn_complete",
          requestId,
          fullText: "Plan rejected. Describe how you would like to proceed.",
          thoughtText: "",
          model: detectCurrentModel("apps"),
          tokenCount: tok.tokenCount,
          tokenText: tok.tokenText,
          url: location.href,
        };
        rememberCompletedTurn(requestId, donePayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(donePayload);
        pushStatusToBackground();
        return;
      }
    }

    runState.startedAt = Date.now();
    pushStatusToBackground();

    const pollStep = () => {
      if (!isInstanceAlive()) {
        clearInterval(runState.timer);
        cleanupInstance();
        return;
      }
      if (runState.cancelled) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        updateFloatingBar();
        pushStatusToBackground();
        scheduleDomMasking();
        return;
      }

      const now = Date.now();
      const elapsed = now - runState.startedAt;
      const mode = detectMode();
      const stopBtn = hasStopControl(mode);
      if (stopBtn) {
        runState.sawStopControl = true;
      }
      const chatIdle = mode === "chat" ? isChatRunButtonIdle() : true;
      const turns = getModelTurnElements(mode);
      const newTurns = turns.filter((el) => !baselineTurns.has(el));
      const latestNewTurn =
        newTurns.length > 0
          ? newTurns[newTurns.length - 1]
          : turns.length > baselineCount
          ? turns[turns.length - 1]
          : null;

      const verifiedUserBubbleNow =
        adoptInPlace || startedOnAppsLanding || runState.curtainActionSubmitted
          ? true
          : doesDomUserTurnMatchOutbound(mode, text, baselineLastUserEl, baselineCount, baselineUserCount);
      if (!runState.userTurnAccepted && verifiedUserBubbleNow) {
        runState.userTurnAccepted = true;
      }

      const preExtracted = latestNewTurn ? extractModelTurn(latestNewTurn, true) : null;
      const normPreHead = preExtracted ? String(preExtracted.prose || "").replace(/\s+/g, " ").trim().slice(0, 180) : "";
      const matchesPriorKnownHead = Boolean(
        preExtracted &&
          ((lastKnownAssistantHead.length >= 32 &&
            normPreHead.startsWith(lastKnownAssistantHead.slice(0, 80))) ||
            (baselineLastModelProse.length >= 32 &&
              String(preExtracted.prose || "").trim() === baselineLastModelProse))
      );
      const isLateHydratedHistoricalTurn = Boolean(
        !adoptInPlace &&
          !startedOnAppsLanding &&
          latestNewTurn &&
          !stopBtn &&
          !runState.sawStopControl &&
          !verifiedUserBubbleNow &&
          (Boolean(preExtracted?.hasCompletedAppsDuration) || matchesPriorKnownHead)
      );

      if (isLateHydratedHistoricalTurn) {
        for (const t of turns) baselineTurns.add(t);
        baselineCount = turns.length;
        baselineUserCount = getUserTurnCount(mode);
        baselineLastUserEl = getLastUserTurnElement(mode);
        if (turns.length > 0 && preExtracted?.prose) {
          baselineLastModelProse = String(preExtracted.prose).trim();
        }
        runState.sawActivity = false;
        runState.userTurnAccepted = false;
        runState.lastStreamText = "";
        runState.lastThoughtText = "";
        if (!isProgrammaticSubmit && (runState.hydrationResubmits || 0) < 2 && text) {
          const liveInput = findComposerInput(mode);
          if (liveInput && !isNativePageGenerating(mode)) {
            runState.hydrationResubmits = (runState.hydrationResubmits || 0) + 1;
            runState.lastMidWaitRetryAt = now;
            isProgrammaticSubmit = true;
            try {
              setComposerText(liveInput, text);
              const btn = findSendButton(mode);
              if (btn && isButtonEnabled(btn)) {
                btn.click();
              } else {
                triggerKeyboardSubmit(liveInput, mode);
              }
            } finally {
              setTimeout(() => {
                isProgrammaticSubmit = false;
              }, 150);
            }
          }
        }
        return;
      }

      if ((stopBtn && (adoptInPlace || startedOnAppsLanding || runState.userTurnAccepted)) || latestNewTurn) {
        runState.sawActivity = true;
      }

      // Mid-wait auto-recovery if draft is still sitting unsubmitted in a background/occluded tab
      if (
        !runState.sawActivity &&
        !runState.userTurnAccepted &&
        !runState.curtainActionSubmitted &&
        !isProgrammaticSubmit &&
        elapsed >= 8000 &&
        (runState.midWaitRetries || 0) < 2 &&
        now - (runState.lastMidWaitRetryAt || 0) >= 10000
      ) {
        const liveInput = findComposerInput(mode);
        if (liveInput) {
          const draftLeft = readInputDraft(liveInput).trim();
          if (draftLeft.length > 0 || ((runState.midWaitRetries || 0) === 0 && text)) {
            runState.midWaitRetries = (runState.midWaitRetries || 0) + 1;
            runState.lastMidWaitRetryAt = now;
            isProgrammaticSubmit = true;
            try {
              if (!draftLeft && text) {
                setComposerText(liveInput, text);
              }
              const btn = findSendButton(mode);
              if (btn && isButtonEnabled(btn)) {
                btn.click();
              } else {
                triggerKeyboardSubmit(liveInput, mode);
              }
            } finally {
              setTimeout(() => {
                isProgrammaticSubmit = false;
              }, 150);
            }
          }
        }
      }

      const extracted = preExtracted || {
        prose: "",
        thought: "",
        stillThinking: false,
        hasCompletedAppsDuration: false,
        isHeaderStillRunning: false,
        isLiveRunningHeader: false,
        isProvenTickingAppsRun: false,
        isUnfinishedBuildTodoProse: false,
      };

      if (extracted.thought.length >= (runState.bestThoughtText || "").length) {
        runState.bestThoughtText = extracted.thought;
      }
      const effectiveThought = extracted.thought || runState.bestThoughtText || "";

      if ((extracted.stillThinking || effectiveThought) && !runState.thoughtStartedAt) {
        runState.thoughtStartedAt = now;
      }
      if (runState.thoughtStartedAt && !runState.thoughtEndedAt && extracted.prose.length > 0 && !extracted.stillThinking) {
        runState.thoughtEndedAt = now;
      }

      const appsTurnDefinitivelyDone = mode === "apps" && Boolean(extracted.hasCompletedAppsDuration);
      const isStillGenerating = appsTurnDefinitivelyDone
        ? false
        : Boolean(stopBtn || !chatIdle || extracted.stillThinking || (mode === "apps" && extracted.isLiveRunningHeader));
      if (isStillGenerating) {
        runState.lastActiveAt = now;
      }
      const phase = extracted.prose ? "streaming" : "thinking";
      const tok = detectTokenUsage();

      if (
        runState.sawActivity &&
        (runState.adoptedSteerPending ||
          extracted.prose !== runState.lastStreamText ||
          effectiveThought !== runState.lastThoughtText ||
          (extracted.nativeActivitySig || "") !== (runState.lastNativeActivitySig || "") ||
          phase !== runState.lastPhase)
      ) {
        const sendAdoptedSteer = Boolean(runState.adoptedSteerPending);
        runState.adoptedSteerPending = false;
        runState.lastStreamText = extracted.prose;
        runState.lastThoughtText = effectiveThought;
        runState.lastNativeActivitySig = extracted.nativeActivitySig || "";
        runState.lastNativeStep = extracted.nativeStep || "";
        runState.lastNativeStepCount = extracted.nativeStepCount || 0;
        runState.lastPhase = phase;
        runState.lastMutationAt = now;
        chrome.runtime.sendMessage({
          type: "turn_stream",
          requestId,
          phase,
          fullText: extracted.prose,
          thoughtText: effectiveThought,
          nativeStep: extracted.nativeStep || "",
          nativeStepCount: extracted.nativeStepCount || 0,
          nativeActivitySig: extracted.nativeActivitySig || "",
          tokenCount: tok.tokenCount,
          tokenText: tok.tokenText,
          url: location.href,
          ...(sendAdoptedSteer ? { adoptedSteer: true } : {}),
        });
      }
      if (bridgeChatUi) {
        if (document.hidden) {
          stageDirtyWhileHidden = true;
        } else if (!runState.lastStageSyncAt || now - runState.lastStageSyncAt >= 280) {
          runState.lastStageSyncAt = now;
          syncBridgeChatStage();
        }
      }

      const openCallCount = (extracted.prose.match(/@@MCP-CALL@@/g) || []).length;
      const closeCallCount = (extracted.prose.match(/@@(?:END-MCP-CALL|END_MCP_CALL|\/MCP-CALL)@@/g) || []).length;
      const hasUnclosedCallBlock = openCallCount > closeCallCount || /@@MCP-[A-Z_-]*$/.test(extracted.prose);
      const streamQuietMs = now - (runState.lastMutationAt || runState.startedAt);
      const quietMs = now - Math.max(runState.lastActiveAt || runState.startedAt, runState.lastMutationAt || runState.startedAt);
      // Background/collapsed tabs in Chrome throttle timers and pause CSS exit animations on spinners;
      // NEVER cut off an unclosed @@MCP-CALL@@ early (wait 20s), require 12s quiet fallback in Build when "Ran for Xs" hasn't mounted yet,
      // AND complete instantly (0ms) when Build's "Ran for Xs" (appsTurnDefinitivelyDone) mounts!
      const requiredQuietMs = hasUnclosedCallBlock ? 20000 : mode === "apps" && openCallCount === 0 ? 12000 : 1800;
      const closedCallSettledInHiddenTab =
        openCallCount > 0 &&
        !hasUnclosedCallBlock &&
        extracted.prose.length > 0 &&
        streamQuietMs >= 12000 &&
        !(mode === "apps" && (stopBtn || extracted.isLiveRunningHeader));

      const definitivelyCompleteNow = appsTurnDefinitivelyDone && !hasUnclosedCallBlock;
      if (
        runState.sawActivity &&
        extracted.prose.length > 0 &&
        (definitivelyCompleteNow || (!isStillGenerating && quietMs >= requiredQuietMs) || closedCallSettledInHiddenTab)
      ) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        if (runState.thoughtStartedAt && !runState.thoughtEndedAt) {
          runState.thoughtEndedAt = now;
        }
        const thoughtDurationMs =
          runState.thoughtStartedAt && runState.thoughtEndedAt >= runState.thoughtStartedAt
            ? runState.thoughtEndedAt - runState.thoughtStartedAt
            : 0;

        const acct = detectAccountProfile();
        const completePayload = {
          type: "turn_complete",
          provider: "aistudio",
          requestId,
          fullText: extracted.prose,
          thoughtText: effectiveThought,
          durationMs: now - runState.startedAt,
          thoughtDurationMs,
          tokenCount: tok.tokenCount,
          tokenText: tok.tokenText,
          url: location.href,
          title: cleanStudioDocumentTitle(),
          model: detectCurrentModel(mode),
          subMode: detectSubMode(mode),
          accountEmail: acct.accountEmail,
          accountAvatar: acct.accountAvatar,
          accountTier: acct.accountTier,
          nativeTools: detectNativeTools(mode),
          temporaryChat: detectTemporaryChat(mode),
          legacyMcpDetected: detectLegacyMcpConflict(),
          turnCount: turns.length,
        };
        if (latestNewTurn) {
          turnMetricsMap.set(latestNewTurn, {
            durationMs: completePayload.durationMs,
            thoughtDurationMs,
            model: completePayload.model,
            tokenCount: tok.tokenCount,
            tokenText: tok.tokenText,
          });
        }
        rememberCompletedTurn(requestId, completePayload);
        if (wsConnected && /@@MCP-CALL@@/i.test(completePayload.fullText || "")) {
          mcpHandoffGraceUntil = Date.now() + 4500;
          if (mcpHandoffGraceTimer) clearTimeout(mcpHandoffGraceTimer);
          mcpHandoffGraceTimer = setTimeout(() => {
            mcpHandoffGraceTimer = null;
            if (isInstanceAlive()) scheduleDomMasking();
          }, 4600);
        }
        updateFloatingBar();
        chrome.runtime.sendMessage(completePayload);
        pushStatusToBackground();
        scheduleDomMasking();
        return;
      }

      // Never prematurely kill long 150+ turn prompt prefills or Max thinking in Build while Stop button is still active,
      // BUT if AI Studio drops/aborts generation with NO Stop button (!isStillGenerating) for 15s, fail cleanly instead of hanging 20 minutes!
      const emptyTurnReadyToFail =
        mode === "apps"
          ? (appsTurnDefinitivelyDone && quietMs >= 6000) || (!isStillGenerating && quietMs >= 15000)
          : (elapsed >= 180000 && quietMs >= 30000) || (!isStillGenerating && quietMs >= 20000);
      if (!isStillGenerating && runState.sawActivity && extracted.prose.length === 0 && emptyTurnReadyToFail) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        const errPayload = {
          type: "turn_error",
          requestId,
          error: detectStudioErrorBannerText() || "AI Studio finished with an empty response (possible transient hiccup or rate limit).",
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        pushStatusToBackground();
        return;
      }

      if (!runState.sawActivity) {
        const lateRpcErr = consumeRecentRpcError(runState.startedAt - 1000);
        if (lateRpcErr && (lateRpcErr.status === 429 || lateRpcErr.status === 403)) {
          clearInterval(runState.timer);
          if (activeRun === runState) activeRun = null;
          const errText = `AI Studio API error (${lateRpcErr.rpc} HTTP ${lateRpcErr.status}); kept current session and model.`;
          showBridgeToast("⚠️ " + errText, "err");
          const errPayload = {
            type: "turn_error",
            requestId,
            error: errText,
          };
          rememberCompletedTurn(requestId, errPayload);
          updateFloatingBar();
          chrome.runtime.sendMessage(errPayload);
          pushStatusToBackground();
          return;
        }
      }

      if (!runState.sawActivity && elapsed >= 2500) {
        const bannerErr = detectStudioErrorBannerText(runState);
        if (bannerErr) {
          clearInterval(runState.timer);
          if (activeRun === runState) activeRun = null;
          const errPayload = {
            type: "turn_error",
            requestId,
            error: `AI Studio error: ${bannerErr}`,
          };
          rememberCompletedTurn(requestId, errPayload);
          updateFloatingBar();
          chrome.runtime.sendMessage(errPayload);
          pushStatusToBackground();
          return;
        }
      }

      // Fast deadlock breaker: if the user bubble landed in the DOM (userTurnAccepted) but AI Studio
      // already dropped/cancelled generation (Stop button gone -> !isStillGenerating, zero activity),
      // fail fast instead of spinning Bridge UI for 5 minutes!
      // Brand-new Build workspaces navigated from /apps (e.g. Compact / New chat) need up to 48s to boot!
      const postAcceptIdleLimitMs = startedOnAppsLanding ? 48000 : 18000;
      if (!runState.sawActivity && runState.userTurnAccepted) {
        if (!isStillGenerating) {
          if (!runState.postAcceptIdleSince) runState.postAcceptIdleSince = Date.now();
          if (Date.now() - runState.postAcceptIdleSince >= postAcceptIdleLimitMs) {
            clearInterval(runState.timer);
            if (activeRun === runState) activeRun = null;
            const errPayload = {
              type: "turn_error",
              requestId,
              error: "AI Studio stopped without starting a response (generation interrupted or dropped). Please resend.",
            };
            rememberCompletedTurn(requestId, errPayload);
            updateFloatingBar();
            chrome.runtime.sendMessage(errPayload);
            pushStatusToBackground();
            return;
          }
        } else {
          runState.postAcceptIdleSince = 0;
        }
      }

      const preGenTimeoutMs = runState.userTurnAccepted ? 180000 : 18000;
      if (!runState.sawActivity && elapsed > preGenTimeoutMs) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        const exactReason = diagnoseExactStudioBlocker(mode, elapsed, Boolean(runState.userTurnAccepted), runState);
        const errPayload = {
          type: "turn_error",
          requestId,
          error: exactReason,
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        pushStatusToBackground();
        return;
      }

      const maxTurnDurationMs = isStillGenerating ? 4 * 60 * 60 * 1000 : 20 * 60 * 1000;
      if (elapsed > maxTurnDurationMs) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        const mins = Math.round(maxTurnDurationMs / 60000);
        const errPayload = {
          type: "turn_error",
          requestId,
          error: `Generation timed out after ${mins} minutes.`,
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        pushStatusToBackground();
      }
    };

    runState.pollStep = pollStep;
    runState.timer = setInterval(pollStep, 350);
  }

  let tickCounter = 0;
  function onRuntimeMessage(msg, _sender, sendResponse) {
    if (!msg || typeof msg !== "object") return false;

    if (msg.type === "bridge_tick") {
      try {
        flushDueSleeps();
        window.dispatchEvent(new CustomEvent("__bridge_raf_tick"));
        tickCounter += 1;
        if (tickCounter % 2 === 0) {
          if (detectMode() === "chat") {
            window.dispatchEvent(new CustomEvent("__bridge_unvirtualize_turns"));
          }
          if (activeRun && typeof activeRun.pollStep === "function") {
            activeRun.pollStep();
          }
        }
      } catch (_) {}
      sendResponse({ ok: true });
      return false;
    }

    if (typeof msg.wsConnected === "boolean") wsConnected = msg.wsConnected;
    if (typeof msg.directIntercept === "boolean") directIntercept = msg.directIntercept;

    if (msg.type === "hub_run_state") {
      applyHubActiveRunUpdate(msg.hubActiveRun || null, msg.hubPendingItems);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "mcp_state_push") {
      if (typeof refreshOpenMcpPopoverFn === "function") {
        refreshOpenMcpPopoverFn({ mcpServers: msg.mcpServers, hubSettings: msg.hubSettings });
      }
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "hub_connection_changed") {
      if ("hubActiveRun" in msg || "hubPendingItems" in msg) {
        applyHubActiveRunUpdate(msg.hubActiveRun || null, msg.hubPendingItems);
      }
      updateFloatingBar();
      syncPendingQueueBar();
      syncBridgeIsolatedComposer();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "reconcile_request") {
      const reqId = msg.requestId;
      if (activeRun && activeRun.requestId === reqId && typeof activeRun.pollStep === "function") {
        try {
          activeRun.pollStep();
        } catch (_) {}
      }
      if (recentCompletedTurns.has(reqId)) {
        const cached = recentCompletedTurns.get(reqId);
        chrome.runtime.sendMessage(cached);
        sendResponse({ ok: true, status: "completed" });
        return false;
      }
      if (activeRun && activeRun.requestId === reqId) {
        const tok = detectTokenUsage();
        chrome.runtime.sendMessage({
          type: "turn_stream",
          requestId: reqId,
          phase: activeRun.lastPhase || "thinking",
          fullText: activeRun.lastStreamText || "",
          thoughtText: activeRun.lastThoughtText || "",
          nativeStep: activeRun.lastNativeStep || "",
          nativeStepCount: activeRun.lastNativeStepCount || 0,
          nativeActivitySig: activeRun.lastNativeActivitySig || "",
          tokenCount: tok.tokenCount,
          tokenText: tok.tokenText,
          url: location.href,
        });
        sendResponse({ ok: true, status: "running" });
        return false;
      }

      // Seamless adoption across Chrome Extension reloads OR Hub service restarts (even when composer text swapped ⏹ -> ↑ or Stop flickered)!
      const modeNow = detectMode();
      const liveGenerating = isNativePageGenerating(modeNow);
      const curTurns = getModelTurnElements(modeNow);
      const latestTurn = curTurns.length > 0 ? curTurns[curTurns.length - 1] : null;
      const extracted = latestTurn ? extractModelTurn(latestTurn, false) : null;
      const appsTurnStillInFlight = Boolean(
        modeNow === "apps" &&
          extracted &&
          !extracted.hasCompletedAppsDuration &&
          (extracted.stillThinking || extracted.isHeaderStillRunning || extracted.isUnfinishedBuildTodoProse)
      );
      if ((liveGenerating || appsTurnStillInFlight) && !activeRun) {
        executePromptTurn(reqId, "", [], true);
        const tok = detectTokenUsage();
        chrome.runtime.sendMessage({
          type: "turn_stream",
          requestId: reqId,
          phase: extracted?.prose ? "streaming" : "thinking",
          fullText: extracted?.prose || "",
          thoughtText: extracted?.thought || "",
          nativeStep: extracted?.nativeStep || "",
          nativeStepCount: extracted?.nativeStepCount || 0,
          nativeActivitySig: extracted?.nativeActivitySig || "",
          tokenCount: tok.tokenCount,
          tokenText: tok.tokenText,
          url: location.href,
        });
        sendResponse({ ok: true, status: "running", adopted: true });
        return false;
      }
      if (!activeRun && extracted && extracted.prose && extracted.prose.length > 0) {
          const tok = detectTokenUsage();
          const acct = detectAccountProfile();
          const completePayload = {
            type: "turn_complete",
            provider: "aistudio",
            requestId: reqId,
            fullText: extracted.prose,
            thoughtText: extracted.thought || "",
            durationMs: 1000,
            thoughtDurationMs: 0,
            tokenCount: tok.tokenCount,
            tokenText: tok.tokenText,
            url: location.href,
            title: cleanStudioDocumentTitle(),
            model: detectCurrentModel(modeNow),
            subMode: detectSubMode(modeNow),
            accountEmail: acct.accountEmail,
            accountAvatar: acct.accountAvatar,
            accountTier: acct.accountTier,
            nativeTools: detectNativeTools(modeNow),
            temporaryChat: detectTemporaryChat(modeNow),
            legacyMcpDetected: detectLegacyMcpConflict(),
            turnCount: curTurns.length,
          };
          rememberCompletedTurn(reqId, completePayload);
          chrome.runtime.sendMessage(completePayload);
          sendResponse({ ok: true, status: "completed", adopted: true });
          return false;
        }

      sendResponse({ ok: true, status: "missing" });
      return false;
    }

    if (msg.type === "set_direct_intercept") {
      directIntercept = Boolean(msg.enabled);
      updateFloatingBar();
      syncBridgeIsolatedComposer();
      sendResponse(getStatusPayload());
      return false;
    }

    if (msg.type === "mark_pre_nav") {
      window.__bridgeNavNonce = msg.navNonce || "";
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "probe_status") {
      ensureFloatingBar();
      scheduleDomMasking();
      sendResponse(getStatusPayload());
      return false;
    }

    if (msg.type === "set_wide_build") {
      wideBuildChat = Boolean(msg.enabled);
      applyWideBuildModeDom();
      sendResponse({ ok: true, wideBuildChat });
      return false;
    }

    if (msg.type === "set_bridge_ui") {
      bridgeChatUi = Boolean(msg.enabled);
      applyBridgeUiModeDom();
      scheduleDomMasking();
      sendResponse({ ok: true, bridgeChatUi });
      return false;
    }

    if (msg.type === "trigger_compact_from_popup") {
      Promise.resolve(triggerOnDemandMcpSubmit(msg.focusHint ? `/compact ${msg.focusHint}` : "/compact"))
        .then((r) => sendResponse(r))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "trigger_mcp_from_popup") {
      Promise.resolve(triggerOnDemandMcpSubmit())
        .then((r) => sendResponse(r))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "scrape_session_list") {
      scrapeStudioSessionList()
        .then((r) => sendResponse(r))
        .catch((err) => sendResponse({ ok: false, sessions: [], error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "delete_studio_apps_on_page") {
      (async () => {
        const extractAppKey = (u) => {
          const m = String(u || "").match(/\/apps\/((?:drive\/)?[A-Za-z0-9_.-]+)/i);
          return m ? m[1].toLowerCase() : "";
        };
        const targetSet = new Set((Array.isArray(msg.urls) ? msg.urls : []).map(extractAppKey).filter(Boolean));
        const protectedSet = new Set(
          (Array.isArray(msg.protectedUrls) ? msg.protectedUrls : []).map(extractAppKey).filter(Boolean)
        );
        const purgeUntitled = Boolean(msg.purgeUntitled);
        const orphanTitleSet = new Set(
          (Array.isArray(msg.orphanDuplicateTitles) ? msg.orphanDuplicateTitles : [])
            .map((t) => String(t || "").trim().toLowerCase())
            .filter(Boolean)
        );
        const untitledRe =
          /^(?:untitled(?:\s+app)?|generated(?:\s+app)?|mcp\s+bridge(?:\s+hub)?|(?:ai\s+|session\s+)?context\s+compact.*|会话压缩交接.*)$/i;

        const waitStart = Date.now();
        while (Date.now() - waitStart < 6000) {
          const cnt = document.querySelectorAll('a[href*="/apps/"]').length;
          const spin = Boolean(document.querySelector("mat-spinner, mat-progress-spinner, mat-progress-bar"));
          if (cnt > 1 && !spin) break;
          await sleep(250);
        }

        const deletedKeys = [];
        const deletedTitles = [];
        const debugRows = [];
        const debugDom = [];

        const findSingleAppContainer = (anchor, key) => {
          let cur = anchor;
          let depth = 0;
          while (cur && cur.parentElement && cur.parentElement !== document.body && depth < 9) {
            const parent = cur.parentElement;
            const links = Array.from(parent.querySelectorAll('a[href*="/apps/"]'));
            const distinctKeys = new Set(
              links
                .map((l) => extractAppKey(l.getAttribute("href") || l.href || ""))
                .filter((k) => k && k !== "wrapped" && k !== "gallery" && k !== "showcase")
            );
            if (distinctKeys.size > 1) break;
            cur = parent;
            depth += 1;
          }
          return cur;
        };

        for (let pass = 0; pass < 65; pass++) {
          const anchors = Array.from(document.querySelectorAll('a[href*="/apps/"]'));
          let actedThisPass = false;

          for (const a of anchors) {
            if (a.closest("nav, mat-sidenav, aside, header")) continue;
            const appKey = extractAppKey(a.getAttribute("href") || a.href || "");
            if (!appKey || appKey === "wrapped" || appKey === "gallery" || appKey === "showcase") continue;
            if (protectedSet.has(appKey) || deletedKeys.includes(appKey)) continue;

            const rowEl = findSingleAppContainer(a, appKey);
            const title = cleanScrapedStudioTitle(a) || "";
            const normTitle = title.trim().toLowerCase();
            const shouldDelete =
              targetSet.has(appKey) ||
              (purgeUntitled && (!normTitle || untitledRe.test(title.trim()))) ||
              (normTitle && orphanTitleSet.has(normTitle));
            if (debugRows.length < 15) {
              debugRows.push({ appKey, title, shouldDelete });
            }
            if (!shouldDelete || !rowEl) continue;

            rowEl.scrollIntoView({ block: "nearest" });
            rowEl.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
            rowEl.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
            rowEl.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
            await sleep(90);

            const btns = Array.from(rowEl.querySelectorAll("button, [role='button']")).filter((b) => b !== a && !a.contains(b));
            const btnLabel = (b) =>
              `${b.getAttribute("aria-label") || ""} ${b.getAttribute("title") || ""} ${b.getAttribute("mattooltip") || ""} ${b.textContent || ""}`
                .replace(/\s+/g, " ")
                .trim();

            const directDeleteBtn = btns.find((b) => /\b(?:delete|trash|remove)\b|删除/i.test(btnLabel(b)));
            const menuBtn =
              directDeleteBtn ||
              btns.find((b) => /\b(?:more|more_vert|more_horiz|action|actions|menu|options)\b|更多|操作/i.test(btnLabel(b))) ||
              btns.find((b) => b.classList.contains("mat-mdc-menu-trigger") || b.hasAttribute("aria-haspopup")) ||
              btns[btns.length - 1];

            if (!menuBtn) {
              if (debugDom.length < 4) {
                debugDom.push({
                  step: "no_button",
                  appKey,
                  rowTag: rowEl.tagName,
                  rowClass: String(rowEl.className || "").slice(0, 80),
                  htmlSnippet: rowEl.outerHTML.slice(0, 380),
                });
              }
              continue;
            }

            menuBtn.click();
            await sleep(260);

            if (!directDeleteBtn) {
              const menuItems = Array.from(
                document.querySelectorAll(
                  ".cdk-overlay-container [role='menuitem'], .cdk-overlay-container button.mat-mdc-menu-item, .cdk-overlay-container .mat-mdc-menu-content button, .cdk-overlay-container [mat-menu-item]"
                )
              ).filter(isVisible);
              const delItem = menuItems.find((el) => /\b(?:delete|remove|trash)\b|删除|回收站/i.test((el.textContent || "").trim()));
              if (!delItem) {
                if (debugDom.length < 4) {
                  debugDom.push({
                    step: "no_delete_menuitem",
                    appKey,
                    clickedBtn: btnLabel(menuBtn),
                    menuTexts: menuItems.map((m) => (m.textContent || "").replace(/\s+/g, " ").trim()),
                  });
                }
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
                await sleep(120);
                continue;
              }
              delItem.click();
              await sleep(300);
            }

            const dlg = document.querySelector(
              "mat-dialog-container, .cdk-overlay-container [role='dialog'], .cdk-overlay-container [role='alertdialog']"
            );
            if (dlg && isVisible(dlg)) {
              const dlgBtns = Array.from(dlg.querySelectorAll("button")).filter(isVisible);
              const confirmBtn =
                dlgBtns.find((b) => {
                  const txt = btnLabel(b);
                  return /\b(?:delete|confirm|yes|ok|okay|remove|trash)\b|删除|确定|确认|好/i.test(txt) && !/\bcancel\b|取消/i.test(txt);
                }) || dlgBtns.find((b) => b.classList.contains("mat-warn") || b.getAttribute("color") === "warn");
              if (!confirmBtn) {
                if (debugDom.length < 6) {
                  debugDom.push({
                    step: "no_dialog_confirm",
                    appKey,
                    dlgButtons: dlgBtns.map(btnLabel),
                  });
                }
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
                await sleep(180);
                continue;
              }
              confirmBtn.click();
            }

            let disappeared = false;
            const t0 = Date.now();
            while (Date.now() - t0 < 4000) {
              await sleep(160);
              const stillHere = Array.from(document.querySelectorAll('a[href*="/apps/"]')).some(
                (el) => extractAppKey(el.getAttribute("href") || el.href || "") === appKey
              );
              if (!stillHere) {
                disappeared = true;
                break;
              }
            }
            if (!disappeared) {
              if (debugDom.length < 6) {
                debugDom.push({ step: "row_did_not_disappear", appKey, title });
              }
              continue;
            }

            deletedKeys.push(appKey);
            deletedTitles.push(title || appKey);
            actedThisPass = true;
            break;
          }

          if (!actedThisPass) break;
        }

        return {
          ok: true,
          deletedCount: deletedKeys.length,
          deletedKeys,
          deletedTitles,
          debugRows,
          debugDom,
        };
      })()
        .then((r) => sendResponse(r))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

  async function renameBuildAppTitle(desiredTitle, force = false) {
    let openedSettingsPanel = false;
    try {
      const cleanTitle = String(desiredTitle || "")
        .replace(/[\r\n\t]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 48);
      if (!cleanTitle) return { ok: false, error: "Empty title" };
      if (detectMode() !== "apps") return { ok: false, skipped: "not_build_mode" };
      if (!/\/apps\/[^/?#]+/i.test(location.pathname || "")) {
        return { ok: false, skipped: "not_saved_app_url" };
      }

      const buildHeader = document.querySelector("ms-console-embed .page-header, .page-header, header");
      const isPlaceholderTitle = (s) => {
        const v = String(s || "")
          .replace(/\s*[-|·]\s*Google\s+AI\s+Studio.*$/i, "")
          .replace(/\b(?:edit|drive_file_rename_outline|more_vert|lock|share|check)\b/gi, "")
          .replace(/\s+/g, " ")
          .trim();
        return !v || /^(?:untitled(?:\s+(?:app|prompt|chat))?|generated(?:\s+app)?(?:\s+app|\s+prompt)?|build|new\s+chat|google\s+ai\s+studio)$/i.test(v);
      };

      const findTitleInput = () => {
        const scopes = [
          document.querySelector("mat-dialog-container, .cdk-overlay-container [role='dialog']"),
          document.querySelector("ms-sliding-right-panel, .app-settings-panel"),
          buildHeader,
        ].filter(Boolean);
        for (const sc of scopes) {
          const inp = sc.querySelector(
            'input[aria-label*="name" i], input[aria-label*="title" i], input[placeholder*="name" i], input[placeholder*="title" i], input[formcontrolname*="name" i], input[formcontrolname*="title" i], input[type="text"], input:not([type])'
          );
          if (inp && isVisible(inp) && !inp.disabled && !inp.readOnly) return { el: inp, scope: sc };
        }
        if (document.activeElement instanceof HTMLInputElement && isVisible(document.activeElement)) {
          return { el: document.activeElement, scope: document.activeElement.closest("mat-dialog-container, ms-sliding-right-panel, .page-header") || document.body };
        }
        return null;
      };

      let found = findTitleInput();
      let currentTitle = found ? String(found.el.value || "").trim() : "";

      if (!found && buildHeader) {
        const titleHeading = buildHeader.querySelector("h1, .app-name, .applet-title, [class*=\"app-name\" i], [class*=\"app-title\" i]");
        currentTitle = titleHeading ? String(titleHeading.textContent || "").replace(/\b(?:edit|drive_file_rename_outline)\b/gi, "").replace(/\s+/g, " ").trim() : "";
        if (!force && currentTitle && !isPlaceholderTitle(currentTitle)) {
          return { ok: true, skipped: "already_named", currentTitle };
        }
        const editBtn =
          buildHeader.querySelector('button[aria-label*="Edit app name" i], button[aria-label*="rename" i], button[aria-label*="edit" i]') ||
          (titleHeading && titleHeading.closest("button")) ||
          titleHeading ||
          null;
        if (editBtn && isVisible(editBtn)) {
          editBtn.click();
          for (let i = 0; i < 18; i++) {
            await sleep(90);
            found = findTitleInput();
            if (found) break;
          }
        }
      }

      // Fallback: open App Settings / Advanced Settings panel where AI Studio Build exposes App name input
      if (!found) {
        const settingsBtn = document.querySelector("button.page-settings-button, button[aria-label='App settings' i], button[aria-label='Settings']:not(.trigger-button):not(.mat-mdc-menu-trigger)");
        if (settingsBtn && isVisible(settingsBtn)) {
          settingsBtn.click();
          openedSettingsPanel = true;
          for (let i = 0; i < 14; i++) {
            await sleep(100);
            found = findTitleInput();
            if (found) break;
          }
        }
      }

      if (!found) {
        const headerBtns = buildHeader ? Array.from(buildHeader.querySelectorAll("button, input, h1, span")).filter(isVisible).slice(0, 12).map((e) => e.tagName + ":" + (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 32)) : [];
        return { ok: false, error: "Build app title input not found", headerBtns };
      }

      const titleInput = found.el;
      if (!force && titleInput.value && !isPlaceholderTitle(titleInput.value)) {
        return { ok: true, skipped: "already_named", currentTitle: titleInput.value };
      }
      titleInput.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setter) setter.call(titleInput, cleanTitle);
      else titleInput.value = cleanTitle;
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
      titleInput.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(100);

      // Click Save / Rename button if inside a dialog, otherwise press Enter + blur
      const dialogEl = titleInput.closest("mat-dialog-container, .cdk-overlay-container [role='dialog']");
      if (dialogEl) {
        const saveBtn = Array.from(dialogEl.querySelectorAll("button")).find((b) => isVisible(b) && !b.disabled && /^(?:save|rename|ok|done|confirm|保存|确定)$/i.test((b.textContent || "").trim()));
        if (saveBtn) { saveBtn.click(); await sleep(180); }
        else { titleInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true })); await sleep(150); }
      } else {
        titleInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
        titleInput.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
        await sleep(120);
        titleInput.blur();
      }
      return { ok: true, title: cleanTitle };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      try {
        const openDialog = document.querySelector("mat-dialog-container, .cdk-overlay-container [role='dialog']");
        if (openDialog && isVisible(openDialog) && /rename\s+app|edit\s+app\s+name/i.test(openDialog.textContent || "")) {
          const cancelBtn = Array.from(openDialog.querySelectorAll("button")).find((b) => isVisible(b) && /^(?:cancel|close|取消|关闭)$/i.test((b.textContent || b.getAttribute("aria-label") || "").trim()));
          if (cancelBtn) cancelBtn.click();
          else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
        }
      } catch (_) {}
      if (openedSettingsPanel) {
        const closeBtn = document.querySelector("button[aria-label='Close panel'], mat-dialog-container button[aria-label='Close dialog']");
        if (closeBtn && isVisible(closeBtn)) closeBtn.click();
      }
    }
  }

    if (msg.type === "set_system_instructions") {
      (async () => {
        let openedPanel = false;
        try {
          const text = String(msg.text || "").trim();
          const findSysTextarea = () => {
            const sels = [
              'textarea[aria-label*="System instructions" i]',
              'textarea[placeholder*="System instructions" i]',
              'textarea[aria-label*="Custom instructions" i]',
              'ms-system-instructions textarea',
              'mat-dialog-container textarea',
              'ms-sliding-right-panel textarea',
            ];
            for (const sel of sels) {
              const el = document.querySelector(sel);
              if (el && isVisible(el) && !el.disabled && !el.readOnly) return el;
            }
            return null;
          };
          let ta = findSysTextarea();
          let toggledPlaygroundSys = null;
          if (!ta && detectMode() === "apps") {
            const settingsBtn = document.querySelector("button.page-settings-button, button[aria-label='App settings' i], button[aria-label='Settings']:not(.trigger-button):not(.mat-mdc-menu-trigger)");
            if (settingsBtn && isVisible(settingsBtn)) {
              settingsBtn.click();
              openedPanel = true;
              for (let i = 0; i < 10; i++) { await sleep(90); ta = findSysTextarea(); if (ta) break; }
            }
          } else if (!ta && detectMode() === "chat") {
            const sysToggle = document.querySelector(
              'button[aria-label*="System instructions" i], ms-system-instructions button, [data-test-id*="system-instruction" i] button, .system-instructions-header button'
            );
            if (sysToggle && isVisible(sysToggle)) {
              sysToggle.click();
              toggledPlaygroundSys = sysToggle;
              for (let i = 0; i < 8; i++) { await sleep(80); ta = findSysTextarea(); if (ta) break; }
            }
          }
          if (!ta) return { ok: true, skipped: "no_sys_input" };
          if (String(ta.value || "").trim() === text) return { ok: true, skipped: "unchanged" };
          ta.focus();
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
          if (setter) setter.call(ta, text);
          else ta.value = text;
          ta.dispatchEvent(new Event("input", { bubbles: true }));
          ta.dispatchEvent(new Event("change", { bubbles: true }));
          await sleep(100);
          ta.blur();
          if (toggledPlaygroundSys && isVisible(toggledPlaygroundSys) && toggledPlaygroundSys.getAttribute("aria-expanded") === "true") {
            toggledPlaygroundSys.click();
          }
          return { ok: true, length: text.length };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        } finally {
          if (openedPanel) {
            const closeBtn = document.querySelector("button[aria-label='Close panel'], mat-dialog-container button[aria-label='Close dialog']");
            if (closeBtn && isVisible(closeBtn)) closeBtn.click();
          }
        }
      })().then((r) => sendResponse(r)).catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    if (msg.type === "rename_session") {
      renameBuildAppTitle(msg.title, Boolean(msg.force))
        .then((r) => sendResponse(r))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "extract_page_history") {
      extractStudioPageHistory(Boolean(msg.allowScroll))
        .then((r) => sendResponse(r))
        .catch((err) => sendResponse({ ok: false, turns: [], error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "inspect_tail_dom") {
      try {
        const mode = detectMode();
        const chat = document.querySelector("ms-code-assistant-chat");
        const tc = chat?.querySelector(".turn-container") || null;
        const tcChildren = tc
          ? Array.from(tc.children)
              .slice(-8)
              .map((el) => ({
                tag: el.tagName,
                id: el.id || "",
                cls: typeof el.className === "string" ? el.className : "",
                hasUserBubble: Boolean(el.querySelector?.(".bubble.user")),
                hasAnyBubble: Boolean(el.querySelector?.(".bubble")),
                dur: (el.querySelector?.(".turn-header .duration")?.textContent || "").trim(),
                hdrModel: (el.querySelector?.(".turn-header .model-name")?.textContent || "").trim(),
                textHead: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 140),
              }))
          : [];
        const modelTurns = getModelTurnElements(mode);
        const tailExtracted = modelTurns.slice(-3).map((el) => ({
          tag: el.tagName,
          cls: typeof el.className === "string" ? el.className : "",
          ...extractModelTurn(el, true),
        }));
        const input = findComposerInput(mode);
        const box = mode === "apps" ? findTightAppsComposerBox(input) : null;
        const boxBtns = box
          ? Array.from(box.querySelectorAll("button")).map((b) => ({
              cls: typeof b.className === "string" ? b.className : "",
              aria: b.getAttribute("aria-label") || "",
              mattooltip: b.getAttribute("mattooltip") || "",
              disabled: Boolean(b.disabled || b.getAttribute("aria-disabled") === "true"),
              isStop: Boolean(isButtonShowingStop(b)),
              html: (b.innerHTML || "").slice(0, 140),
            }))
          : [];
        sendResponse({
          ok: true,
          mode,
          hidden: Boolean(document.hidden),
          bridgeChatUi,
          modelTurnCount: modelTurns.length,
          userTurnCount: getUserTurnCount(mode),
          stopDetected: Boolean(hasStopControl(mode)),
          sendDetected: Boolean(findSendButton(mode)),
          composerDiag: {
            inputTag: input ? input.tagName : "",
            inputId: input ? input.id || "" : "",
            inputDisabled: Boolean(input && (input.disabled || input.readOnly)),
            draftLen: input ? readInputDraft(input).length : -1,
            draftHead: input ? readInputDraft(input).slice(0, 80) : "",
            boxText: box ? (box.innerText || box.textContent || "").replace(/\s+/g, " ").trim().slice(0, 260) : "",
            lastFilesAck: String(window.__lastBridgeFilesAck || ""),
            lastStudioPromptAck: String(window.__lastStudioPromptAck || ""),
            studioPromptAckLog: Array.isArray(window.__studioPromptAckLog) ? window.__studioPromptAckLog.slice(-6) : [],
            mainVersion: String(document.documentElement?.getAttribute("data-bridge-main-version") || ""),
            sendDisabledReason: getSendButtonDisabledReason(findSendButton(mode)),
            latestRpcError: latestRpcError || null,
            bannerErr: detectStudioErrorBannerText(),
            alerts: Array.from(document.querySelectorAll("[role='alert'], mat-snack-bar-container, .error-message, .quota-banner, .limit-banner"))
              .map((e) => (e.textContent || "").replace(/\s+/g, " ").trim().slice(0, 180))
              .filter(Boolean)
              .slice(0, 5),
            spinners: Array.from((box || document.querySelector("ms-code-assistant-chat") || document).querySelectorAll("mat-spinner, mat-progress-spinner, [role='progressbar'], .spinner, .loading"))
              .filter((e) => isVisible(e))
              .map((e) => `${e.tagName}.${String(e.className || "").slice(0, 40)}`)
              .slice(0, 5),
          },
          recentCompleted: Array.from(recentCompletedTurns.entries()).slice(-4),
          tcChildren,
          tailExtracted: tailExtracted.map((x) => ({
            tag: x.tag,
            cls: x.cls,
            stillThinking: x.stillThinking,
            hasCompletedAppsDuration: x.hasCompletedAppsDuration,
            isHeaderStillRunning: Boolean(x.isHeaderStillRunning),
            isLiveRunningHeader: Boolean(x.isLiveRunningHeader),
            isUnfinishedBuildTodoProse: Boolean(x.isUnfinishedBuildTodoProse),
            proseLen: (x.prose || "").length,
            thoughtLen: (x.thought || "").length,
            proseHead: (x.prose || "").slice(0, 120),
            thoughtHead: (x.thought || "").slice(0, 200),
          })),
          boxBtns,
        });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return false;
    }

    if (msg.type === "disable_temporary_chat") {
      disableTemporaryChatInDom()
        .then((st) => sendResponse(st))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "select_model") {
      selectModelInDom(msg.model)
        .then((st) => sendResponse(st))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "select_submode") {
      selectSubModeInDom(msg.subMode)
        .then((st) => sendResponse(st))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "set_native_tool") {
      setNativeToolInDom(msg.toolKey, msg.enabled)
        .then((st) => sendResponse(st))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "submit_prompt") {
      try {
        const stuckRename = document.querySelector("mat-dialog-container, .cdk-overlay-container [role='dialog']");
        if (stuckRename && isVisible(stuckRename) && /rename\s+app|edit\s+app\s+name/i.test(stuckRename.textContent || "")) {
          const cancelBtn = Array.from(stuckRename.querySelectorAll("button")).find((b) => isVisible(b) && /^(?:cancel|close|取消|关闭)$/i.test((b.textContent || b.getAttribute("aria-label") || "").trim()));
          if (cancelBtn) cancelBtn.click();
          else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
        }
      } catch (_) {}
      executePromptTurn(msg.requestId, msg.text, msg.attachments || [], Boolean(msg.adoptInPlace), {
        expectedHasHistory: Boolean(msg.expectedHasHistory),
        lastAssistantHead: String(msg.lastAssistantHead || ""),
      });
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "cancel_turn") {
      if (activeRun) {
        activeRun.cancelled = true;
        if (activeRun.timer) clearInterval(activeRun.timer);
        activeRun = null;
      }
      const stopBtn = hasStopControl();
      if (stopBtn) stopBtn.click();
      updateFloatingBar();
      pushStatusToBackground();
      scheduleDomMasking();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  }

  chrome.runtime.onMessage.addListener(onRuntimeMessage);

  function onVisibilityChange() {
    if (!document.hidden && isInstanceAlive()) {
      ensureBuildHeaderToggleButton();
      if (bridgeChatUi && stageDirtyWhileHidden) {
        stageDirtyWhileHidden = false;
        syncBridgeChatStage();
      } else {
        scheduleDomMasking();
      }
    }
  }
  document.addEventListener("visibilitychange", onVisibilityChange);

  let lastStateSig = "";
  let lastHref = location.href;
  const watchTimer = setInterval(() => {
    if (!isInstanceAlive()) {
      cleanupInstance();
      return;
    }
    if (!document.hidden && Date.now() - lastUserTypingAt < 1200) {
      return;
    }
    if (!document.hidden) {
      ensureFloatingBar();
      scheduleDomMasking();
    } else if (activeRun) {
      return;
    }
    const st = getStatusPayload();
    const sig = JSON.stringify({
      url: st.url,
      ready: st.ready,
      busy: st.busy,
      model: st.model,
      subMode: st.subMode,
      accountEmail: st.accountEmail,
      accountAvatar: st.accountAvatar,
      nativeTools: st.nativeTools,
      temporaryChat: st.temporaryChat,
      legacyMcpDetected: st.legacyMcpDetected,
      tokenCount: st.tokenCount,
    });
    if (sig !== lastStateSig) {
      if (st.url !== lastHref) {
        cachedAppsSubModes = null;
        lastHref = st.url;
      }
      lastStateSig = sig;
      pushStatusToBackground();
    }
  }, 1500);

  function purgeLegacyDomArtifacts(fullTeardown = false) {
    try {
      document.getElementById("aistudio-remote-bridge-bar")?.remove();
      document.getElementById("aistudio-remote-bridge-chip")?.remove();
      document.getElementById("gemini-bridge-mcp-pill-host")?.remove();
      if (fullTeardown) {
        document.getElementById("gb-bridge-chat-stage")?.remove();
        document.getElementById("gb-bridge-stage-styles")?.remove();
        document.getElementById("gb-toggle-build-preview-btn")?.remove();
        document.getElementById("gb-toggle-bridge-ui-btn")?.remove();
        document.getElementById("gb-header-compact-btn")?.remove();
        document.getElementById("gb-compact-popover")?.remove();
        document.getElementById("gb-header-mcp-btn")?.remove();
        document.getElementById("gb-mcp-popover")?.remove();
        document.getElementById("gb-pending-queue-bar")?.remove();
        teardownBridgeIsolatedComposer();
        document
          .querySelectorAll("[data-gb-stage-mounted]")
          .forEach((el) => el.removeAttribute("data-gb-stage-mounted"));
        clearBridgeComposerAttrs();
      }
    } catch (_) {}
  }

  let cleanedUp = false;
  function cleanupInstance() {
    if (cleanedUp) return;
    cleanedUp = true;
    clearInterval(watchTimer);
    if (liveStageTickTimer) {
      clearInterval(liveStageTickTimer);
      liveStageTickTimer = null;
    }
    if (domMaskTimer) {
      clearTimeout(domMaskTimer);
      domMaskTimer = null;
    }
    if (nativeDraftSafetyTimer) {
      clearTimeout(nativeDraftSafetyTimer);
      nativeDraftSafetyTimer = null;
    }
    if (foldObserver) {
      foldObserver.disconnect();
      foldObserver = null;
    }
    clearAllPendingSleeps();
    if (activeRun?.timer) clearInterval(activeRun.timer);
    window.removeEventListener("__bridge_rpc_error", onBridgeRpcError);
    window.removeEventListener("keydown", onComposerKeydown, true);
    window.removeEventListener("click", onComposerSendClick, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    document.removeEventListener("__aistudio_bridge_supersede", onSupersede);
    try {
      chrome.runtime?.onMessage?.removeListener(onRuntimeMessage);
    } catch (_) {}
    purgeLegacyDomArtifacts(true);
  }
  function onSupersede(ev) {
    if (ev?.detail && ev.detail !== INSTANCE_ID) cleanupInstance();
  }
  document.addEventListener("__aistudio_bridge_supersede", onSupersede);
  window.__aistudioRemoteBridgeCleanup = cleanupInstance;

  purgeLegacyDomArtifacts();
  setTimeout(() => {
    if (!isInstanceAlive()) return;
    ensureFloatingBar();
    scheduleDomMasking();
    pushStatusToBackground();
  }, 250);
})();
