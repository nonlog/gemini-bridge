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

  const STOP_WORD_RE = /(?:^|\s)(stop|cancel|停止|中止)(?=\s|$|ctrl|cmd|⌘|⌃)/i;
  const THOUGHT_HEADER_RE = /^(?:auto_awesome\s*|spark\s*)?(thought|thinking|思考)/i;
  const APPS_ROUTE_RE = /^\/(?:u\/\d+\/)?(?:app\/)?apps(?:\/|$)/i;
  const APPS_CONCRETE_RE = /^\/(?:u\/\d+\/)?(?:app\/)?apps\/[^/]+/i;
  const BRIDGE_MARKER_RE =
    /\[System Instructions\]|\[MCP Bridge Instructions\]|\[MCP Bridge Toolset Updated\]|\[MCP Bridge Update:|\[MCP Bridge Notice:|@@MCP-CALL@@|@@MCP-RESULT@@/;

  const DEFAULT_APPS_MODELS = [
    "Gemini 4 Neon",
    "Gemini 4 Carbon",
    "Gemini 4 Hydrogen",
    "Gemini 4 Argon",
    "Gemini 3.5 Flash Lite",
    "Gemini Flash Latest",
    "Gemini Flash-Lite Latest",
  ];
  const DEFAULT_CHAT_MODELS = [
    "Gemini 4 Neon",
    "Gemini 4 Carbon",
    "Gemini 4 Hydrogen",
    "Gemini 4 Argon",
    "Gemini 3.8 Flash",
    "Gemini Decision 1",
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
  let directIntercept = false;
  let cachedAppsModel = "Gemini 4 Neon";
  let cachedAppsModels = [...DEFAULT_APPS_MODELS];
  let cachedChatModels = [...DEFAULT_CHAT_MODELS];
  let cachedChatSubModes = [...CANONICAL_CHAT_SUBMODES];
  let cachedAppsSubModes = null;

  chrome.storage?.local?.get(["cachedAppsModel"], (res) => {
    if (res?.cachedAppsModel) cachedAppsModel = res.cachedAppsModel;
  });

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
    s = s.replace(/\s*\(default\)/gi, "");
    s = s.replace(/\s+New(\b|\s.*$)/i, "");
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

  function detectTokenUsage() {
    const tc = document.querySelector("ms-token-count");
    if (!tc || !isVisible(tc)) {
      return { tokenCount: 0, tokenText: "" };
    }
    const raw = (tc.textContent || "").replace(/\s+/g, " ").trim();
    if (!raw) return { tokenCount: 0, tokenText: "" };
    const m = raw.match(/([\d,]+)\s*(?:\/\s*[\d,]+|\btokens?\b)/i) || raw.match(/([\d,]+)/);
    if (!m) return { tokenCount: 0, tokenText: "" };
    const n = Number(m[1].replace(/,/g, ""));
    return {
      tokenCount: Number.isFinite(n) && n > 0 ? n : 0,
      tokenText: Number.isFinite(n) && n > 0 ? raw : "",
    };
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
        const cleaned = cleanModelLabel(openSelect.textContent || "");
        if (cleaned) {
          cachedAppsModel = cleaned;
          return cleaned;
        }
      }
      const chat = document.querySelector("ms-code-assistant-chat");
      if (chat) {
        const txt = chat.innerText || "";
        const matches = Array.from(txt.matchAll(/(Gemini\s+[\w.\s-]+?)\s*•\s*Ran for\b/gi));
        if (matches.length > 0) {
          const last = cleanModelLabel(matches[matches.length - 1][1]);
          if (last) {
            cachedAppsModel = last;
            return last;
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
        'ms-applet-generator-form ms-autocomplete-textarea [role="textbox"][contenteditable]',
        "ms-applet-generator-form .prompt-textarea[contenteditable]",
        'ms-applet-generator-form [role="textbox"][contenteditable]',
        "ms-applet-generator-form textarea",
        'ms-autocomplete-textarea [role="textbox"][contenteditable]',
      ];
      for (const sel of selectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (el.closest(".monaco-editor")) continue;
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
        if (el.closest(".monaco-editor")) continue;
        return el;
      }
    }
    return null;
  }

  function readInputDraft(input) {
    if (!input) return "";
    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      return input.value || "";
    }
    return input.innerText || input.textContent || "";
  }

  function hasVisibleSpinner(el) {
    if (!el) return false;
    return Array.from(el.querySelectorAll(".spin, mat-progress-spinner, [role='progressbar']")).some((s) => isVisible(s));
  }

  function isButtonShowingStop(btn) {
    if (!btn || !isVisible(btn)) return false;
    if (hasVisibleSpinner(btn) || btn.classList.contains("stop-button") || btn.classList.contains("stop-generating")) {
      return true;
    }
    const aria = ((btn.getAttribute("aria-label") || "") + " " + (btn.getAttribute("title") || "")).trim();
    if (/stop|cancel|abort|停止|中止|取消/i.test(aria)) return true;

    // Detect SVG square stop icon (<rect>) inside circular send/stop button (new AI Studio Build UI)
    const rects = btn.querySelectorAll("svg rect");
    for (const r of rects) {
      const w = parseFloat(r.getAttribute("width") || "0");
      const h = parseFloat(r.getAttribute("height") || "0");
      if (w >= 6 && w <= 18 && Math.abs(w - h) <= 2) {
        return true;
      }
    }
    for (const p of btn.querySelectorAll("svg path")) {
      const d = (p.getAttribute("d") || "").trim();
      // Material square stop icon path: M6 6h12v12H6z or M8 8h8v8H8z
      if (/^M[678]\s+[678]h(?:8|10|12)v(?:8|10|12)H[678]/i.test(d)) {
        return true;
      }
    }

    for (const child of btn.querySelectorAll("span, mat-icon, div")) {
      if (!isVisible(child)) continue;
      if (child.children.length > 0) continue;
      const t = (child.textContent || "").trim();
      if (/^(stop|stop_circle|progress_activity|cancel|停止|中止)$/i.test(t)) {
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

    const scope =
      mode === "apps"
        ? document.querySelector("ms-code-assistant-chat, ms-applet-generator-form") || document
        : document.querySelector(".prompt-box-container, ms-prompt-box") || document;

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

  function findSendButton(mode = detectMode()) {
    const scope =
      mode === "apps"
        ? document.querySelector("ms-code-assistant-chat, ms-applet-generator-form") || document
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

    for (const sel of selectors) {
      for (const btn of scope.querySelectorAll(sel)) {
        if (!isVisible(btn)) continue;
        if (isButtonShowingStop(btn)) continue;
        const label = ((btn.getAttribute("aria-label") || "") + " " + (btn.getAttribute("title") || "")).trim();
        if (/feedback|thumb|share|copy|voice|mic|attach|upload|add\s+file|mode/i.test(label)) continue;
        return btn;
      }
    }

    // Structural fallback for AI Studio Build's icon-only circular/rounded upward-arrow submit button
    if (mode === "apps") {
      const input = findComposerInput("apps");
      const composerBox =
        (input &&
          input.closest(
            ".input-container, .prompt-input-container, .chat-input-container, .composer-container, form, ms-applet-generator-form, ms-code-assistant-chat"
          )) ||
        scope;
      const candidates = [];
      for (const btn of composerBox.querySelectorAll("button")) {
        if (!isVisible(btn) || isButtonShowingStop(btn)) continue;
        if (btn.classList.contains("mode-selector-button") || btn.closest("ms-mode-selector, mat-select")) continue;
        // Must not be inside an earlier chat message turn bubble
        if (btn.closest(".bubble, [data-turn-role]")) continue;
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
          /\b(?:add|attach|upload|insert|file|image|media|mic|microphone|voice|dictat|speech|audio|mode|model|setting|close|clear|back|feedback|thumb|copy|share|menu)\b/i.test(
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
        const rect = btn.getBoundingClientRect?.() || { left: 0, top: 0 };
        candidates.push({ btn, left: rect.left || 0, top: rect.top || 0 });
      }
      if (candidates.length > 0) {
        candidates.sort((a, b) => b.left - a.left || b.top - a.top);
        return candidates[0].btn;
      }
    }

    return null;
  }

  function setComposerText(input, text) {
    const normalized = String(text ?? "").replace(/\r\n/g, "\n");

    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      if (setter) setter.call(input, normalized);
      else input.value = normalized;

      input.dispatchEvent(
        typeof InputEvent !== "undefined"
          ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: normalized })
          : new Event("input", { bubbles: true })
      );
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.focus();
      return true;
    }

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

    if (!ok || (normalized && !(input.innerText || input.textContent || "").trim())) {
      input.textContent = normalized;
      input.dispatchEvent(
        typeof InputEvent !== "undefined"
          ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: normalized })
          : new Event("input", { bubbles: true })
      );
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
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

  function getUserTurnCount(mode = detectMode()) {
    if (mode === "apps") {
      const chat = document.querySelector("ms-code-assistant-chat");
      if (!chat) return 0;
      const userBubbles = chat.querySelectorAll(".bubble.user, [data-turn-role='User' i], [data-turn-role='user' i]");
      return userBubbles.length;
    }
    return Array.from(document.querySelectorAll("[data-turn-role]")).filter((el) => {
      const role = (el.getAttribute("data-turn-role") || "").toLowerCase();
      return role === "user";
    }).length;
  }

  function detectStudioErrorBannerText() {
    const nodes = document.querySelectorAll(
      "mat-snack-bar-container, simple-snack-bar, .mat-mdc-snack-bar-label, [role='alert'], mat-dialog-container"
    );
    for (const el of nodes) {
      if (!isVisible(el)) continue;
      if (el.closest(".bubble, [data-turn-role]")) continue;
      const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      if (!txt) continue;
      if (
        /rate\s*limit|quota|resource\s*exhausted|\b429\b|too\s*many\s*requests|api\s*key|permission\s*denied|something\s*went\s*wrong|internal\s*error|failed\s*to\s*generate/i.test(
          txt
        )
      ) {
        return txt.slice(0, 220);
      }
    }
    return "";
  }

  function getModelTurnElements(mode = detectMode()) {
    if (mode === "apps") {
      const chat = document.querySelector("ms-code-assistant-chat");
      if (!chat) return [];
      const bubbles = Array.from(chat.querySelectorAll(".bubble")).filter((b) => !b.classList.contains("user"));
      if (bubbles.length > 0) return bubbles;
      return Array.from(chat.querySelectorAll('[data-turn-role="Model" i], [data-turn-role="model" i]'));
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
        const clean = cleanModelLabel(opt.textContent || "");
        if (clean) discovered.push(clean);
        if (clean.toLowerCase() === targetLower) matchedEl = opt;
      }
      if (!matchedEl) {
        matchedEl = options.find((opt) => cleanModelLabel(opt.textContent || "").toLowerCase().includes(targetLower)) || null;
      }
      if (discovered.length > 0) cachedAppsModels = Array.from(new Set(discovered));

      if (!matchedEl) {
        dismissAnyOverlay();
        await sleep(150);
        if (openedSidebar) document.querySelector("button[aria-label='Close panel']")?.click();
        throw new Error(`Model not found: ${targetModelName}`);
      }

      const chosenClean = cleanModelLabel(matchedEl.textContent || "") || targetModelName;
      matchedEl.click();
      await sleep(220);

      if (openedSidebar) {
        const closeBtn = document.querySelector("button[aria-label='Close panel']");
        if (closeBtn && isVisible(closeBtn)) closeBtn.click();
      }

      cachedAppsModel = chosenClean;
      chrome.storage?.local?.set({ cachedAppsModel: chosenClean });
      return getStatusPayload();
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
      btn.click();

      const baseTarget = normTarget.replace(/\s+mode$/, "");
      const targetCanonical = /^max$/i.test(baseTarget) ? "Max" : /^plan$/i.test(baseTarget) ? "Plan" : "Default";
      const targetIdx = targetCanonical === "Max" ? 2 : targetCanonical === "Plan" ? 1 : 0;
      const targetRatio = targetIdx === 0 ? 0.06 : targetIdx === 1 ? 0.5 : 0.94;

      let overlayRoot = null;
      let rangeInput = null;
      let sliderHost = null;
      let items = [];

      for (let attempt = 0; attempt < 8; attempt++) {
        await sleep(attempt === 0 ? 220 : 120);
        const overlays = Array.from(document.querySelectorAll(".cdk-overlay-container .cdk-overlay-pane")).filter((el) =>
          isVisible(el)
        );
        overlayRoot = overlays[overlays.length - 1] || document.querySelector(".cdk-overlay-container");
        if (overlayRoot) {
          rangeInput = overlayRoot.querySelector('input[type="range"]');
          sliderHost = overlayRoot.querySelector('mat-slider, [role="slider"], .mdc-slider') || rangeInput;
          items = Array.from(
            overlayRoot.querySelectorAll("[role='menuitem'], [role='menuitemradio'], [role='option'], button")
          ).filter((el) => isVisible(el));
        }
        if (rangeInput || sliderHost || items.length > 0) break;
      }

      // Strategy 1: New AI Studio Build 3-step slider popup (DEFAULT — PLAN — MAX)
      if (overlayRoot && (rangeInput || sliderHost)) {
        // 1a. Try clicking a dedicated label node ("DEFAULT" / "PLAN" / "MAX") if present
        const labelNodes = Array.from(overlayRoot.querySelectorAll("button, span, div, label")).filter((el) => {
          if (!isVisible(el) || el.children.length > 0) return false;
          const t = cleanSubModeLabel(el.textContent || "");
          return new RegExp(`^${targetCanonical}$`, "i").test(t);
        });
        if (labelNodes.length > 0) {
          labelNodes[0].click();
          await sleep(140);
        }

        // 1b. Set native <input type="range"> value + dispatch Angular-compatible events
        if (rangeInput) {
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

        cachedAppsSubModes = ["Default", "Plan", "Max"];
        dismissAnyOverlay();
        await sleep(180);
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
      el.id === "aistudio-remote-bridge-bar" ||
      el.id === "aistudio-remote-bridge-chip" ||
      el.id === "mcp-button-wrapper" ||
      el.id === "mcp-popover-container"
    ) {
      return true;
    }

    const tag = el.tagName.toUpperCase();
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

    const cls = typeof el.className === "string" ? el.className : "";
    if (
      /\b(material-symbols-outlined|author-label|turn-label|turn-information|initial-working-trace|agent-activity-steps-container|thought-container|thinking-process|thought-panel|function-block|function-result-container|turn-footer|actions-container|bubble-actions|feedback-buttons)\b/i.test(
        cls
      )
    ) {
      return true;
    }

    if (tag === "MAT-EXPANSION-PANEL" || tag === "DETAILS") {
      if (el.closest("ms-code-block")) return false;
      const header = el.querySelector("mat-expansion-panel-header, summary");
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

  // Auto-expands collapsed Gemini 4 <ms-agent-activity-steps> & <ms-thought-chunk> once so Angular mounts thought body
  function ensureThoughtPanelsExpanded(turnEl) {
    if (!turnEl) return;
    const targets = turnEl.querySelectorAll(
      'ms-agent-activity-steps button.steps-header[aria-expanded="false"], ms-agent-activity-steps button.tool-summary-row[aria-expanded="false"], ms-thought-chunk mat-expansion-panel-header[aria-expanded="false"]'
    );
    for (const btn of targets) {
      if (btn.__bridgeAutoExpanded) continue;
      btn.__bridgeAutoExpanded = true;
      try {
        btn.click();
      } catch (_) {}
    }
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

    // 3. Build mode thought expansion panels
    if (parts.length === 0) {
      for (const panel of turnEl.querySelectorAll("mat-expansion-panel, details")) {
        if (panel.closest("ms-code-block") || panel.closest("[data-mcp-bridge-mask]")) continue;
        const header = panel.querySelector("mat-expansion-panel-header, summary");
        const headerTxt = (header ? header.textContent : "")?.replace(/\s+/g, " ").trim() || "";
        if (THOUGHT_HEADER_RE.test(headerTxt)) {
          const body = panel.querySelector(".mat-expansion-panel-body") || panel;
          const clone = body.cloneNode(true);
          clone
            .querySelectorAll("mat-expansion-panel-header, summary, button, .material-symbols-outlined")
            .forEach((n) => n.remove());
          const txt = serializeDomToMarkdown(clone).replace(/\n{3,}/g, "\n\n").trim();
          if (txt) parts.push(txt);
        }
      }
    }

    return parts.join("\n\n").trim();
  }

  function extractModelTurn(turnEl, autoExpandThought = false) {
    if (!turnEl) return { prose: "", thought: "", stillThinking: false };

    const tcEl = turnEl.querySelector(".turn-content");
    if (tcEl && tcEl.children.length === 0) {
      try {
        turnEl.scrollIntoView({ block: "end" });
        window.dispatchEvent(new CustomEvent("__bridge_unvirtualize_turns"));
      } catch (_) {}
    }

    if (autoExpandThought) {
      ensureThoughtPanelsExpanded(turnEl);
    }

    const workingTrace = turnEl.querySelector(
      ".initial-working-trace, [role='status'].initial-working-trace, ms-thinking-mark.status-running"
    );
    const stillThinking = Boolean(workingTrace && isVisible(workingTrace));
    const thought = extractThoughtText(turnEl);

    const raw = serializeDomToMarkdown(turnEl)
      .replace(/\r\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const lines = raw.split("\n");
    while (
      lines.length > 0 &&
      (/^(Model\s*•?\s*\d{1,2}:\d{2}\s*(?:AM|PM)?|Gemini\s+[\w.-]+\s*•\s*Ran for\b|Thought for\s+\d+|Thinking\.{0,3}|Thinking…)$/i.test(
        lines[0].replace(/\s+/g, " ").trim()
      ))
    ) {
      lines.shift();
    }

    return {
      prose: lines.join("\n").trim(),
      thought,
      stillThinking,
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
        margin-top: 2px;
        white-space: pre-wrap;
        word-break: break-word;
        font-size: 13.5px;
        line-height: 1.5;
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
      const chunk = m[1].trim();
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
      const chunk = m[1].trim();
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
    row.innerHTML =
      `<span class="gb-tagents-status ${statusCls}">${statusGlyph}</span>` +
      `<span class="gb-tagents-term">&gt;_</span>` +
      `<span class="gb-tagents-summary"></span>` +
      (durText ? `<span class="gb-tagents-dur"></span>` : "") +
      `<span class="gb-tagents-chev">›</span>`;
    row.querySelector(".gb-tagents-summary").textContent = summaryText;
    if (durText) row.querySelector(".gb-tagents-dur").textContent = durText;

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

  let domMaskTimer = null;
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
        if (txt.includes("@@MCP-RESULT@@") || txt.includes("@@END-MCP-RESULT@@")) {
          const entries = parseMcpResultEntries(txt);
          const totalMs = entries.reduce((sum, e) => sum + (Number(e.durationMs) || 0), 0);
          const summary = summarizeToolActions(entries, "past");
          attachTagentsCard(node, "result", summary, formatDurationShort(totalMs), entries);
          return;
        }
        if (
          txt.startsWith("[MCP Bridge Instructions]") ||
          txt.startsWith("[MCP Bridge Toolset Updated]") ||
          txt.startsWith("[System Instructions]")
        ) {
          const reqIdx = txt.lastIndexOf("User request:");
          const userPreview = reqIdx >= 0 ? txt.slice(reqIdx + "User request:".length).trim() : "";
          const toolCount = (txt.match(/^\s*-\s+[a-zA-Z0-9_.-]+\(/gm) || []).length;
          const summary = toolCount > 0 ? `MCP Bridge Instructions · ${toolCount} tools` : "MCP Bridge Instructions";
          attachTagentsCard(node, "boot", summary, "", [], userPreview);
        }
      });
    } catch (_) {}
  }

  function scheduleDomMasking() {
    if (domMaskTimer) return;
    domMaskTimer = setTimeout(() => {
      domMaskTimer = null;
      applyVisualMcpFolding();
    }, 180);
  }

  let foldObserverStarted = false;
  function ensureFloatingBar() {
    ensureBridgeMaskStyles();
    scheduleDomMasking();
    if (!foldObserverStarted && document.body) {
      foldObserverStarted = true;
      const mo = new MutationObserver(() => scheduleDomMasking());
      mo.observe(document.body, { childList: true, subtree: true });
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
      bridgeToastTimer = setTimeout(() => {
        el?.remove();
      }, 2600);
    } catch (_) {}
  }

  let nativeDispatchPending = false;
  function triggerOnDemandMcpSubmit() {
    if (!isInstanceAlive()) {
      cleanupInstance();
      return { ok: false, error: "Extension reloaded — please retry Alt+Enter." };
    }
    if (nativeDispatchPending || activeRun || hasStopControl()) {
      showBridgeToast("A generation is already running on this tab.", "warn");
      return { ok: false, error: "A generation is already running on this tab." };
    }
    const mode = detectMode();
    const input = findComposerInput(mode);
    if (!input) {
      showBridgeToast("No AI Studio prompt input found on this page.", "warn");
      return { ok: false, error: "No AI Studio prompt input found on this page." };
    }
    const draft = readInputDraft(input).trim();
    if (!draft) {
      showBridgeToast("Type a prompt first, then press Alt+Enter for MCP.", "warn");
      return { ok: false, error: "Composer input is empty." };
    }
    if (BRIDGE_MARKER_RE.test(draft)) {
      return { ok: false, error: "Draft already contains MCP markers." };
    }

    nativeDispatchPending = true;
    showBridgeToast("⚡ Connecting to MCP Bridge…", "info");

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
          },
          (ack) => {
            nativeDispatchPending = false;
            if (chrome.runtime.lastError || !ack || !ack.ok) {
              const errMsg =
                ack?.error ||
                chrome.runtime.lastError?.message ||
                "MCP Bridge is offline (press Enter/Ctrl+Enter for native send).";
              showBridgeToast(errMsg, "err");
              resolve({ ok: false, error: errMsg });
              return;
            }
            if (!activeRun && !isProgrammaticSubmit) {
              setComposerText(input, "");
            }
            showBridgeToast("⚡ Running with MCP Bridge", "info");
            resolve({ ok: true, conversationId: ack.conversationId });
          }
        );
      } catch (err) {
        nativeDispatchPending = false;
        const errMsg = err instanceof Error ? err.message : String(err);
        showBridgeToast(errMsg, "err");
        resolve({ ok: false, error: errMsg });
      }
    });
  }

  // Zero-intrusion Alt+Enter shortcut ONLY (never intercepts native Enter, Ctrl+Enter, Cmd+Enter, or Send clicks!)
  function onAltEnterKeydown(ev) {
    if (!isInstanceAlive()) {
      cleanupInstance();
      return;
    }
    if (!ev.isTrusted || isProgrammaticSubmit || ev.isComposing || ev.keyCode === 229) return;
    if (ev.key !== "Enter" || !ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target || target.closest(".monaco-editor")) return;
    const input = findComposerInput();
    if (!input || (target !== input && !input.contains(target))) return;

    const draft = readInputDraft(input).trim();
    if (!draft || BRIDGE_MARKER_RE.test(draft)) return;

    ev.preventDefault();
    ev.stopPropagation();
    triggerOnDemandMcpSubmit();
  }
  window.addEventListener("keydown", onAltEnterKeydown, true);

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
        if (sub === "gallery" || sub === "showcase" || sub === "bundled" || sub.startsWith("bundled/")) continue;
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
      .querySelectorAll("button, mat-icon, svg, .material-symbols-outlined, .author-label, .turn-label, .turn-footer, .actions-container, [data-mcp-bridge-mask]")
      .forEach((n) => n.remove());
    let txt = serializeDomToMarkdown(clone).replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    txt = txt.replace(/^User\s*(?:•\s*\d{1,2}:\d{2}\s*(?:AM|PM)?)?\n+/i, "").trim();
    return txt;
  }

  async function extractStudioPageHistory(allowScroll = false) {
    let mode = detectMode();
    if (APPS_CONCRETE_RE.test(location.pathname)) {
      mode = "apps";
      const waitStart = Date.now();
      while (Date.now() - waitStart < 3500) {
        if (document.querySelector("ms-code-assistant-chat")) break;
        await sleep(200);
      }
      await sleep(300);
    } else {
      const waitStart = Date.now();
      while (Date.now() - waitStart < 3500) {
        if (document.querySelectorAll("[data-turn-role]").length > 0 || findComposerInput("chat")) break;
        await sleep(200);
      }
      await sleep(250);
    }

    const turns = [];
    if (mode === "apps") {
      const chat = document.querySelector("ms-code-assistant-chat");
      if (chat) {
        // Check if Build chat uses [data-turn-role] or interleaved user/model turn containers
        const roleTurns = Array.from(chat.querySelectorAll("[data-turn-role]"));
        if (roleTurns.length > 0) {
          for (const el of roleTurns) {
            const r = (el.getAttribute("data-turn-role") || "").toLowerCase();
            if (r === "user") {
              const text = extractStudioUserTurnText(el);
              if (text) turns.push({ role: "user", text });
            } else {
              const extracted = extractModelTurn(el, false);
              if (extracted.prose || extracted.thought) {
                turns.push({ role: "assistant", text: extracted.prose, thought: extracted.thought });
              }
            }
          }
        } else {
          // Walk the message list children inside ms-code-assistant-chat in exact DOM order:
          // User turns have .bubble.user; Model turns are sibling containers (or non-user .bubble)
          const userBubbles = Array.from(chat.querySelectorAll(".bubble.user"));
          let listParent = null;
          if (userBubbles.length > 0) {
            // Find the common scrollable message list ancestor whose direct children represent individual turns
            let cur = userBubbles[0];
            while (cur && cur.parentElement && cur.parentElement !== chat) {
              const p = cur.parentElement;
              if (p.children.length >= userBubbles.length) {
                listParent = p;
              }
              cur = p;
            }
            if (!listParent) listParent = userBubbles[0].parentElement;
          }
          if (listParent) {
            for (const child of Array.from(listParent.children)) {
              const uBub = child.matches?.(".bubble.user") ? child : child.querySelector?.(".bubble.user");
              if (uBub && !child.querySelector?.("ms-thought-chunk, mat-expansion-panel, ms-code-block, .feedback-buttons")) {
                const text = extractStudioUserTurnText(uBub);
                if (text) turns.push({ role: "user", text });
              } else if (uBub) {
                // Combined turn wrapper containing BOTH a user bubble and a model response below it
                const uText = extractStudioUserTurnText(uBub);
                if (uText) turns.push({ role: "user", text: uText });
                const clone = child.cloneNode(true);
                clone.querySelectorAll(".bubble.user").forEach((n) => n.remove());
                const extracted = extractModelTurn(clone, false);
                if (extracted.prose || extracted.thought) {
                  turns.push({ role: "assistant", text: extracted.prose, thought: extracted.thought });
                }
              } else {
                const extracted = extractModelTurn(child, false);
                if (extracted.prose || extracted.thought) {
                  turns.push({ role: "assistant", text: extracted.prose, thought: extracted.thought });
                }
              }
            }
          } else {
            const bubbles = Array.from(chat.querySelectorAll(".bubble"));
            for (const b of bubbles) {
              if (b.classList.contains("user")) {
                const text = extractStudioUserTurnText(b);
                if (text) turns.push({ role: "user", text });
              } else {
                const extracted = extractModelTurn(b, false);
                if (extracted.prose || extracted.thought) {
                  turns.push({ role: "assistant", text: extracted.prose, thought: extracted.thought });
                }
              }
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
        turns,
      };
    }

    // Playground Chat mode
    const turnEls = Array.from(document.querySelectorAll("[data-turn-role]"));
    for (const el of turnEls) {
      const roleAttr = (el.getAttribute("data-turn-role") || "").toLowerCase();
      if (allowScroll) {
        const tc = el.querySelector(".turn-content");
        if (tc && tc.children.length === 0) {
          try {
            el.scrollIntoView({ block: "center" });
            window.dispatchEvent(new CustomEvent("__bridge_unvirtualize_turns"));
          } catch (_) {}
          await sleep(55);
        }
      }
      if (roleAttr === "user") {
        const text = extractStudioUserTurnText(el);
        if (text) turns.push({ role: "user", text });
      } else if (roleAttr === "model" || roleAttr === "assistant" || roleAttr === "bot") {
        const extracted = extractModelTurn(el, false);
        if (extracted.prose || extracted.thought) {
          turns.push({ role: "assistant", text: extracted.prose, thought: extracted.thought });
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
    const tok = detectTokenUsage();
    const acct = detectAccountProfile();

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
      directIntercept,
      ready: Boolean(input),
      busy: Boolean(activeRun || stopBtn),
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
            directIntercept = false;
            updateFloatingBar();
          }
        }
      );
    } catch (_) {}
  }

  async function waitUntilIdleBeforeSend(maxMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      if (!hasStopControl()) return true;
      await sleep(220);
    }
    return !hasStopControl();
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

  async function executePromptTurn(requestId, text, attachments = [], adoptInPlace = false) {
    // Idempotency guard if Hub re-sent submit_prompt during reconnect
    if (activeRun && activeRun.requestId === requestId) return;
    if (recentCompletedTurns.has(requestId)) {
      chrome.runtime.sendMessage(recentCompletedTurns.get(requestId));
      return;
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
      lastStreamText: "",
      lastThoughtText: "",
      lastPhase: adoptInPlace ? "streaming" : "thinking",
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

    if (adoptInPlace) {
      // Extension reloaded mid-turn! Adopt the latest existing model turn on the page without re-submitting.
      const curMode = detectMode();
      const curTurns = getModelTurnElements(curMode);
      const priorTurns = curTurns.length > 0 ? curTurns.slice(0, -1) : [];
      baselineTurns = new WeakSet(priorTurns);
      baselineCount = priorTurns.length;
      baselineUserCount = getUserTurnCount(curMode);
      runState.userTurnAccepted = true;
    } else {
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
      const input = findComposerInput(initialMode);
      if (!input) {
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

      isProgrammaticSubmit = true;
      try {
        if (Array.isArray(attachments) && attachments.length > 0) {
          await attachFilesInMainWorld(attachments);
        }
        const attemptSubmitOnce = async (targetInput) => {
          const curMode = detectMode();
          setComposerText(targetInput, text);
          await sleep(180);

          let clicked = false;
          const maxSendWaitMs = Array.isArray(attachments) && attachments.length > 0 ? 15000 : 3200;
          const submitStart = Date.now();
          while (Date.now() - submitStart < maxSendWaitMs) {
            const btn = findSendButton(curMode);
            if (btn && isButtonEnabled(btn)) {
              btn.click();
              clicked = true;
              break;
            }
            await sleep(140);
          }
          if (!clicked) {
            triggerKeyboardSubmit(targetInput, curMode);
          }
        };

        await attemptSubmitOnce(input);

        for (let retryIdx = 0; retryIdx < 2; retryIdx++) {
          const confirmStart = Date.now();
          let confirmed = false;
          while (Date.now() - confirmStart < 2200) {
            const curMode = detectMode();
            if (
              hasStopControl(curMode) ||
              getModelTurnElements(curMode).length > baselineCount ||
              getUserTurnCount(curMode) > baselineUserCount
            ) {
              confirmed = true;
              break;
            }
            const liveInput = findComposerInput(curMode);
            if (liveInput && readInputDraft(liveInput).trim() === "") {
              confirmed = true;
              break;
            }
            await sleep(160);
          }
          if (confirmed || runState.cancelled) break;
          const retryInput = findComposerInput(detectMode());
          if (retryInput) {
            retryInput.focus();
            await sleep(140);
            await attemptSubmitOnce(retryInput);
          }
        }
      } finally {
        setTimeout(() => {
          isProgrammaticSubmit = false;
          scheduleDomMasking();
        }, 150);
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
      const chatIdle = mode === "chat" ? isChatRunButtonIdle() : true;
      const turns = getModelTurnElements(mode);
      const newTurns = turns.filter((el) => !baselineTurns.has(el));
      const latestNewTurn =
        newTurns.length > 0
          ? newTurns[newTurns.length - 1]
          : turns.length > baselineCount
          ? turns[turns.length - 1]
          : null;

      if (stopBtn || latestNewTurn) {
        runState.sawActivity = true;
      }
      if (!runState.userTurnAccepted && getUserTurnCount(mode) > baselineUserCount) {
        runState.userTurnAccepted = true;
      }

      // Mid-wait auto-recovery if draft is still sitting unsubmitted in a background/occluded tab
      if (
        !runState.sawActivity &&
        !runState.userTurnAccepted &&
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

      const extracted = latestNewTurn
        ? extractModelTurn(latestNewTurn, true)
        : { prose: "", thought: "", stillThinking: false };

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

      const isStillGenerating = Boolean(stopBtn || !chatIdle || extracted.stillThinking);
      if (isStillGenerating) {
        runState.lastActiveAt = now;
      }
      const phase = extracted.prose ? "streaming" : "thinking";
      const tok = detectTokenUsage();

      if (
        runState.sawActivity &&
        (extracted.prose !== runState.lastStreamText ||
          effectiveThought !== runState.lastThoughtText ||
          phase !== runState.lastPhase)
      ) {
        runState.lastStreamText = extracted.prose;
        runState.lastThoughtText = effectiveThought;
        runState.lastPhase = phase;
        runState.lastMutationAt = now;
        chrome.runtime.sendMessage({
          type: "turn_stream",
          requestId,
          phase,
          fullText: extracted.prose,
          thoughtText: effectiveThought,
          tokenCount: tok.tokenCount,
          tokenText: tok.tokenText,
          url: location.href,
        });
      }

      const openCallCount = (extracted.prose.match(/@@MCP-CALL@@/g) || []).length;
      const closeCallCount = (extracted.prose.match(/@@(?:END-MCP-CALL|END_MCP_CALL|\/MCP-CALL)@@/g) || []).length;
      const hasUnclosedCallBlock = openCallCount > closeCallCount || /@@MCP-[A-Z_-]*$/.test(extracted.prose);
      const quietMs = now - Math.max(runState.lastActiveAt || runState.startedAt, runState.lastMutationAt || runState.startedAt);
      // Background/collapsed tabs in Chrome throttle timers and Angular streaming renders up to 10-15s;
      // NEVER cut off an unclosed @@MCP-CALL@@ after 4.5s! Wait at least 20s for unclosed blocks.
      const requiredQuietMs = hasUnclosedCallBlock ? 20000 : 1800;

      if (!isStillGenerating && runState.sawActivity && extracted.prose.length > 0 && quietMs >= requiredQuietMs) {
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
        rememberCompletedTurn(requestId, completePayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(completePayload);
        pushStatusToBackground();
        scheduleDomMasking();
        return;
      }

      if (!isStillGenerating && runState.sawActivity && extracted.prose.length === 0 && quietMs >= 7000) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        const errPayload = {
          type: "turn_error",
          requestId,
          error: "AI Studio finished with an empty response (possible transient hiccup or rate limit).",
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        pushStatusToBackground();
        return;
      }

      if (!runState.sawActivity && elapsed >= 4000) {
        const bannerErr = detectStudioErrorBannerText();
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

      const preGenTimeoutMs = runState.userTurnAccepted ? 95000 : 60000;
      if (!runState.sawActivity && elapsed > preGenTimeoutMs) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        const errPayload = {
          type: "turn_error",
          requestId,
          error: `AI Studio did not start generating within ${Math.round(preGenTimeoutMs / 1000)}s (background tab throttle, API key dialog, or rate limit).`,
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        pushStatusToBackground();
        return;
      }

      if (elapsed > 20 * 60 * 1000) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        const errPayload = {
          type: "turn_error",
          requestId,
          error: "Generation timed out after 20 minutes.",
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
        if (tickCounter % 3 === 0) {
          window.dispatchEvent(new CustomEvent("__bridge_unvirtualize_turns"));
          if (activeRun && typeof activeRun.pollStep === "function") {
            activeRun.pollStep();
          }
        }
      } catch (_) {}
      sendResponse({ ok: true });
      return false;
    }

    if (typeof msg.wsConnected === "boolean") wsConnected = msg.wsConnected;
    directIntercept = false;

    if (msg.type === "hub_connection_changed") {
      updateFloatingBar();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "reconcile_request") {
      const reqId = msg.requestId;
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
          tokenCount: tok.tokenCount,
          tokenText: tok.tokenText,
          url: location.href,
        });
        sendResponse({ ok: true, status: "running" });
        return false;
      }

      // Seamless adoption across Chrome Extension reloads OR Hub service restarts!
      const modeNow = detectMode();
      const liveStop = hasStopControl(modeNow);
      const curTurns = getModelTurnElements(modeNow);
      if (liveStop && !activeRun) {
        executePromptTurn(reqId, "", [], true);
        sendResponse({ ok: true, status: "running", adopted: true });
        return false;
      }
      if (!activeRun && curTurns.length > 0) {
        const latestTurn = curTurns[curTurns.length - 1];
        const extracted = extractModelTurn(latestTurn, false);
        if (extracted.prose && extracted.prose.length > 0) {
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
      }

      sendResponse({ ok: true, status: "missing" });
      return false;
    }

    if (msg.type === "set_direct_intercept") {
      directIntercept = false;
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

    if (msg.type === "extract_page_history") {
      extractStudioPageHistory(Boolean(msg.allowScroll))
        .then((r) => sendResponse(r))
        .catch((err) => sendResponse({ ok: false, turns: [], error: err instanceof Error ? err.message : String(err) }));
      return true;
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
      executePromptTurn(msg.requestId, msg.text, msg.attachments || []);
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

  let lastStateSig = "";
  let lastHref = location.href;
  const watchTimer = setInterval(() => {
    if (!isInstanceAlive()) {
      cleanupInstance();
      return;
    }
    ensureFloatingBar();
    scheduleDomMasking();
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

  let cleanedUp = false;
  function cleanupInstance() {
    if (cleanedUp) return;
    cleanedUp = true;
    clearInterval(watchTimer);
    clearAllPendingSleeps();
    if (activeRun?.timer) clearInterval(activeRun.timer);
    window.removeEventListener("keydown", onAltEnterKeydown, true);
    document.removeEventListener("__aistudio_bridge_supersede", onSupersede);
    try {
      chrome.runtime?.onMessage?.removeListener(onRuntimeMessage);
    } catch (_) {}
    purgeLegacyDomArtifacts();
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
