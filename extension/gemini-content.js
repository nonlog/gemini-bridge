// Gemini & AI Studio Remote Bridge v2.0.0 - Gemini Web (gemini.google.com) Content Script
// 100% Trusted-Types Safe (ZERO innerHTML assignments anywhere — complies with gemini.google.com CSP!)
// - Supports both Angular (lr26 / Chrome) & React/Base-UI Island Gemini Web frontends
// - Auto-ensures "Chat" mode (over "Task" mode) before submitting bridge prompts so no VM / connector limits apply
// - Streams <model-thoughts> + <model-response> GFM Markdown cleanly across unlimited Hub MCP tool rounds
// - Supports remote Model switching & Thinking level (High / Medium / Low) switching
// - Lossless MutationObserver DOM Masking for MCP prompts, @@MCP-CALL@@, and @@MCP-RESULT@@
// - Collapsible bottom-right status pill (#gemini-remote-bridge-bar) + native Enter / Send interception

(() => {
  const INSTANCE_ID = "gb-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
  try {
    document.documentElement?.setAttribute("data-gemini-bridge-cs-id", INSTANCE_ID);
    document.dispatchEvent(new CustomEvent("__gemini_bridge_supersede", { detail: INSTANCE_ID }));
  } catch (_) {}
  if (typeof window.__geminiRemoteBridgeCleanup === "function") {
    try {
      window.__geminiRemoteBridgeCleanup();
    } catch (_) {}
  }
  function isInstanceAlive() {
    try {
      return (
        Boolean(chrome?.runtime?.id) &&
        document.documentElement?.getAttribute("data-gemini-bridge-cs-id") === INSTANCE_ID
      );
    } catch (_) {
      return false;
    }
  }

  const BRIDGE_MARKER_RE =
    /\[System Instructions\]|\[MCP Bridge Instructions\]|\[MCP Bridge Toolset Updated\]|\[MCP Bridge Update:|\[MCP Bridge Notice:|@@MCP-CALL@@|@@MCP-RESULT@@/;

  const MODEL_RESPONSE_SELECTOR =
    'model-response, [data-test-id="model-response"], [data-testid="model-response"], .model-response, response-container, [data-message-author-role="model"]';
  const USER_TURN_SELECTOR =
    'user-query, [data-test-id="user-query"], [data-testid="user-query"], .user-query-container, [data-message-author-role="user"]';
  const THOUGHT_CONTAINER_SELECTOR = [
    "model-thoughts",
    '[data-test-id="model-thoughts"]',
    '[data-testid="model-thoughts"]',
    '[data-testid="spark-thinking-steps"]',
    '[data-testid*="thinking-steps"]',
    ".thoughts-container",
    ".thoughts-wrapper",
    ".thinking-process",
  ].join(", ");

  const EXCLUDED_RESPONSE_SELECTOR = [
    "model-thoughts",
    ".thoughts-container",
    ".thoughts-wrapper",
    ".thinking-process",
    '[data-test-id="model-thoughts"]',
    '[data-test-id*="thought"]',
    '[data-testid="spark-thinking-steps"]',
    '[data-testid*="thinking-step"]',
    "[data-step-type]",
    '[data-test-id*="tool"]',
    '[data-test-id*="code-execution"]',
    '[data-testid="chat-response-action-bar"]',
    '[data-test-id="chat-response-action-bar"]',
    '[data-testid="elicitation"]',
    '[data-test-id="elicitation"]',
    '[data-testid="user-turn-actions"]',
    '[data-testid="response-language-live-region"]',
    ".katex-mathml",
    "math",
    "annotation",
    ".tool-call",
    ".tool-calls-container",
    ".tool-use",
    ".code-execution",
    ".execution-status",
    ".chip-container",
    "mat-expansion-panel",
    "expansion-panel",
    ".response-container-header",
    ".model-response-header",
    "message-actions",
    ".response-footer",
    ".feedback-buttons",
    "tts-control",
    ".copy-button",
    "button",
    "mat-icon",
    "svg",
    "script",
    "style",
    '[aria-hidden="true"]',
    '[data-mcp-bridge-mask="1"]',
  ].join(", ");

  const DEFAULT_GEMINI_MODELS = ["Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Hydrogen", "Auto"];
  const DEFAULT_GEMINI_SUBMODES = ["High", "Medium", "Low"];

  let activeRun = null;
  const recentCompletedTurns = new Map();
  const MAX_RECENT_TURNS = 20;

  let isProgrammaticSubmit = false;
  let wsConnected = true;
  let directIntercept = true;
  let cachedModels = [...DEFAULT_GEMINI_MODELS];
  let cachedSubModes = [...DEFAULT_GEMINI_SUBMODES];
  let cachedAccountEmail = "";
  let cachedAccountName = "";
  let cachedAccountAvatar = "";
  let cachedAccountTier = "";

  // Native composer interception & DOM bubble mutation permanently disabled in v3.3+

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

  function clearChildren(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function rememberCompletedTurn(requestId, payload) {
    if (!requestId) return;
    recentCompletedTurns.set(requestId, payload);
    while (recentCompletedTurns.size > MAX_RECENT_TURNS) {
      const oldest = recentCompletedTurns.keys().next().value;
      recentCompletedTurns.delete(oldest);
    }
  }

  function isVisible(el) {
    if (!el || !el.isConnected || el.hidden || el.closest?.("[hidden]")) return false;
    const st = window.getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse") return false;
    const r = el.getBoundingClientRect?.();
    return !r || (r.width > 0 && r.height > 0);
  }

  function stripMaterialLigatures(str) {
    return String(str || "")
      .replace(
        /\b(?:keyboard_arrow_down|expand_more|expand_less|arrow_drop_down|check_small|check|done|auto_awesome|spark|chat_spark|chevron_right|bolt|psychology)\b/gi,
        " "
      )
      .replace(/\s+/g, " ")
      .trim();
  }

  function getAccountPrefix() {
    const m = location.pathname.match(/^\/u\/\d+(?=\/|$)/);
    return m ? m[0] : "";
  }

  function isRealAvatarSrc(src) {
    const s = String(src || "").trim();
    if (!s || s.startsWith("data:image/svg")) return false;
    if (/gstatic\.com\/gb\/images\/|\/images\/ring\//i.test(s)) return false;
    return /googleusercontent\.com|lh\d+\.google\.com|ggpht\.com/i.test(s);
  }

  function detectAccountProfile() {
    let email = "";
    let name = "";
    let avatar = "";
    let tier = "";

    const els = document.querySelectorAll(
      '[aria-label*="Google Account" i], [aria-label*="Google 账号"], [aria-label*="@"], a[href*="SignOutOptions"], sidenav-mavatar-footer'
    );
    for (const el of els) {
      const aria = el.getAttribute("aria-label") || "";
      const txt = (el.textContent || "").trim();
      const combined = `${aria} ${txt}`;
      const nm = aria.match(/Google\s*(?:Account|账号)\s*:\s*([^\n(]+?)\s*\(/i);
      if (nm && !name) name = nm[1].trim();
      const m = combined.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
      if (m && !email) email = m[1].toLowerCase();
      if (!avatar) {
        const imgs = el.tagName === "IMG" ? [el] : Array.from(el.querySelectorAll?.("img") || []);
        for (const img of imgs) {
          if (isRealAvatarSrc(img.src)) {
            avatar = img.src;
            break;
          }
        }
      }
    }

    if (!avatar) {
      const imgs = document.querySelectorAll(
        'img[src*="googleusercontent.com"], img[src*="lh3.google.com"], img[src*="ggpht.com"]'
      );
      for (const img of imgs) {
        if (isRealAvatarSrc(img.src)) {
          avatar = img.src;
          break;
        }
      }
    }

    if (!avatar) {
      const bgNodes = document.querySelectorAll(
        '.gbii, a[href*="SignOutOptions"] *, [aria-label*="Google Account" i] *, sidenav-mavatar-footer *'
      );
      for (const node of bgNodes) {
        const bg = window.getComputedStyle(node).backgroundImage || "";
        const m = bg.match(/url\(["']?(https:\/\/[^"')]+)["']?\)/i);
        if (m && isRealAvatarSrc(m[1])) {
          avatar = m[1];
          break;
        }
      }
    }

    const headerTxt = (
      (document.querySelector("top-bar-actions")?.innerText || "") +
      " " +
      (document.querySelector("bard-sidenav, side-navigation-v2, [data-testid='side-nav']")?.innerText || "")
    ).slice(0, 800);
    if (/\bUltra\b/i.test(headerTxt) || document.querySelector('img[src*="gstatic.com/gb/images/ring/pr_"]')) tier = "ULTRA";
    else if (/\bAdvanced\b|\bPro\b/i.test(headerTxt)) tier = "PRO";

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

  // --- Composer, Send, Stop, & Chat-vs-Task Mode ---
  function findComposerInput() {
    const selectors = [
      '[data-testid="prompt-input"]',
      '[data-test-id="prompt-input"]',
      'input-area-v2 rich-textarea .ql-editor[contenteditable="true"]',
      'rich-textarea .ql-editor[contenteditable="true"]',
      '[data-test-id="input-area"] [contenteditable="true"]',
      'div[role="textbox"][aria-label*="Gemini" i]',
      'div[role="textbox"][aria-label*="prompt" i]',
      'div[role="textbox"][contenteditable]',
      'div[role="textbox"]',
      "input-area-v2 textarea",
    ];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (isVisible(el) && (el.isContentEditable || el.tagName === "TEXTAREA" || el.getAttribute("role") === "textbox")) {
          return el;
        }
      }
    }
    return null;
  }

  function findSendButton() {
    const selectors = [
      '[data-testid="send-button"]',
      '[data-test-id="send-button"]',
      'button[jslog^="173899;"]',
      'button.send-button:not(.stop)',
      'button[aria-label="Send message" i]',
      'button[aria-label*="Send message" i]',
      'button[aria-label="发送消息"]',
      'button[aria-label*="发送"]',
      'input-area-v2 button[mattooltip*="Send" i]',
    ];
    for (const sel of selectors) {
      for (const btn of document.querySelectorAll(sel)) {
        if (isVisible(btn) && !/stop|停止/i.test(btn.getAttribute("aria-label") || "")) {
          return btn;
        }
      }
    }
    return null;
  }

  function isButtonEnabled(btn) {
    return Boolean(
      btn &&
        isVisible(btn) &&
        !btn.disabled &&
        btn.getAttribute("aria-disabled") !== "true" &&
        !btn.classList.contains("disabled") &&
        !btn.classList.contains("mat-mdc-button-disabled")
    );
  }

  function findStopControl() {
    const controls = document.querySelectorAll(
      '[data-testid="stop-button"], [data-test-id="stop-button"], button[jslog^="188689;"], .send-button.stop, button[aria-label*="Stop response" i], button[aria-label*="Stop generating" i], input-area-v2 button[aria-label*="Stop" i], button[aria-label*="停止回答"], button[aria-label*="停止生成"], input-area-v2 button[aria-label*="停止"], send-button mat-icon[fonticon="stop"], send-button [data-mat-icon-name="stop"]'
    );
    for (const el of controls) {
      if (!isVisible(el)) continue;
      const btn = el.tagName === "BUTTON" ? el : el.closest("button") || el;
      if (isVisible(btn)) return btn;
    }
    return null;
  }

  function classifyDraftModeTab(el) {
    if (!el) return null;
    const jslog = el.getAttribute("jslog") || "";
    if (jslog.startsWith("370080;")) return "task";
    if (jslog.startsWith("370079;")) return "chat";
    const parentVal = el.closest?.("gem-segmented-button")?.getAttribute("data-value");
    if (parentVal === "40") return "task";
    if (parentVal === "0") return "chat";
    const label = stripMaterialLigatures(el.innerText || el.textContent || "");
    if (/^(?:task|tasks|任务)$/i.test(label)) return "task";
    if (/^(?:chat|chats|对话|聊天)$/i.test(label)) return "chat";
    return null;
  }

  function isDraftModeTabSelected(el) {
    if (!el) return false;
    if (el.getAttribute("aria-pressed") === "true") return true;
    if (el.getAttribute("aria-selected") === "true") return true;
    if (el.hasAttribute("data-active") || el.hasAttribute("data-selected")) return true;
    if (el.closest?.("gem-segmented-button.gem-segmented-button-selected")) return true;
    return false;
  }

  async function ensureGeminiChatMode() {
    const candidates = Array.from(
      document.querySelectorAll(
        'button[jslog^="370079;"], button[jslog^="370080;"], .gem-segmented-button-action, [role="tablist"] [role="tab"], [role="tab"]'
      )
    ).filter(isVisible);
    let chatTab = null;
    let taskTab = null;
    for (const item of candidates) {
      const kind = classifyDraftModeTab(item);
      if (kind === "chat") chatTab = item;
      if (kind === "task") taskTab = item;
    }
    if (chatTab && !isDraftModeTabSelected(chatTab) && (isDraftModeTabSelected(taskTab) || /\/app\/?$/.test(location.pathname))) {
      chatTab.click();
      await sleep(240);
    }
  }

  function detectTemporaryChat() {
    const offBtn = document.querySelector(
      'button[aria-label*="Turn off temporary chat" i], button[aria-label*="退出临时对话"], button[aria-label*="关闭临时对话"]'
    );
    if (offBtn && isVisible(offBtn)) return true;
    const banner = document.querySelector('[data-test-id*="temp-chat"], .temp-chat-banner');
    if (banner && isVisible(banner) && /temporary chat|临时对话/i.test(banner.textContent || "")) return true;
    return false;
  }

  async function disableTemporaryChatInDom() {
    const offBtn = document.querySelector(
      'button[aria-label*="Turn off temporary chat" i], button[aria-label*="退出临时对话"], button[aria-label*="关闭临时对话"]'
    );
    if (offBtn && isVisible(offBtn)) {
      offBtn.click();
      await sleep(320);
    }
    return getStatusPayload();
  }

  // --- Model Picker & Thinking Level ---
  function findModePickerButton() {
    const btns = Array.from(
      document.querySelectorAll(
        '[data-test-id="bard-mode-menu-button"], [data-testid="bard-mode-menu-button"], bard-mode-switcher button, button[aria-label^="Selected model:"], button[aria-label*="mode picker" i], button[aria-label*="已选择的模型"], button[aria-label*="选择模型"], simplified-input-menu button[aria-haspopup="menu"], simplified-input-menu button[aria-haspopup="true"]'
      )
    );
    for (const btn of btns) {
      const aria = (btn.getAttribute("aria-label") || "").toLowerCase();
      if (aria.includes("upload") || aria.includes("tools") || aria.includes("dictate")) continue;
      if (isVisible(btn)) return btn;
    }
    return null;
  }

  function detectModelAndThinking() {
    const btn = findModePickerButton();
    if (!btn) {
      return { model: "Gemini Pro", subMode: "High" };
    }
    const aria = (btn.getAttribute("aria-label") || "").trim();
    const rawText = stripMaterialLigatures(btn.innerText || btn.textContent || "");
    const ariaMatch = aria.match(/(?:currently|selected\s+model\s*:)\s*(.+)$/i);
    const ariaSel = ariaMatch ? stripMaterialLigatures(ariaMatch[1]) : "";
    const combined = `${rawText} ${ariaSel}`.trim();

    let subMode = "High";
    if (/\bextra\s*high\b/i.test(combined)) subMode = "Extra High";
    else if (/\bhigh\b|(?:^|\s)高(?:$|\s)/i.test(combined)) subMode = "High";
    else if (/\bmedium\b|(?:^|\s)中(?:$|\s)/i.test(combined)) subMode = "Medium";
    else if (/\blow\b|(?:^|\s)低(?:$|\s)/i.test(combined)) subMode = "Low";

    let model =
      (rawText || ariaSel)
        .replace(/\b(?:extra\s+high|high|medium|low)\b/gi, "")
        .replace(/\s*[·•-]\s*$/g, "")
        .replace(/\s+/g, " ")
        .trim() || "Gemini 4 Neon";
    if (/^(?:neon|carbon|hydrogen|argon)$/i.test(model)) {
      model = `Gemini 4 ${model.charAt(0).toUpperCase()}${model.slice(1).toLowerCase()}`;
    } else if (!/^gemini\b/i.test(model) && /^(?:pro|thinking|fast|flash|2\.5|3\.0|3\.5|4\b)/i.test(model)) {
      model = `Gemini ${model}`;
    }
    return { model, subMode };
  }

  function closeOpenOverlays(triggerBtn) {
    try {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      const backdrop = document.querySelector(".cdk-overlay-backdrop");
      if (backdrop) backdrop.click();
      else if (triggerBtn && triggerBtn.getAttribute("aria-expanded") === "true") triggerBtn.click();
    } catch (_) {}
  }

  function isModelOptionItem(el) {
    if (!el) return false;
    if (el.hasAttribute("data-mode-id")) return true;
    const testId = el.getAttribute("data-test-id") || el.getAttribute("data-testid") || "";
    if (testId.startsWith("bard-mode-option-")) return true;
    const jslog = el.getAttribute("jslog") || "";
    if (/^(?:242569|359084);/.test(jslog)) return true;
    return false;
  }

  function extractModelOptionLabel(item) {
    const leafSpans = Array.from(item.querySelectorAll("span, div"))
      .filter((s) => s.children.length === 0)
      .map((s) => stripMaterialLigatures(s.textContent || ""))
      .filter(Boolean);
    if (leafSpans.length >= 2) {
      const last = leafSpans[leafSpans.length - 1];
      if (/^(?:\d+(?:\.\d+)?\s+)?(?:hydrogen|neon|carbon|argon|flash|pro|thinking|fast)\b/i.test(last)) {
        return /^gemini\b/i.test(last) ? last : `Gemini ${last}`;
      }
      if (/^auto$/i.test(leafSpans[0])) return "Auto";
    }
    const titleEl = item.querySelector(".title, .mode-title, .label, span") || item;
    const raw = stripMaterialLigatures(titleEl.textContent || item.textContent || "");
    if (!raw) return "";
    const shortTitle = raw.split(/\n|  +/)[0].trim();
    if (/^(?:gemini|auto)\b/i.test(shortTitle)) return shortTitle;
    return `Gemini ${shortTitle}`;
  }

  async function selectModelInDom(targetModel) {
    const btn = findModePickerButton();
    if (!btn) throw new Error("Gemini model picker button is not visible on this page");
    const normTarget = String(targetModel || "")
      .replace(/^gemini\s+(?:4\s+)?/i, "")
      .trim()
      .toLowerCase();

    btn.click();
    await sleep(300);

    const items = Array.from(
      document.querySelectorAll(
        '[data-testid^="bard-mode-option-"], [data-test-id^="bard-mode-option-"], gem-menu-item[role="menuitemradio"], [role="menuitemradio"], .cdk-overlay-container [role="menuitem"], .cdk-overlay-container button[mat-menu-item]'
      )
    );
    const discovered = [];
    let chosen = null;

    for (const item of items) {
      if (!isVisible(item)) continue;
      const raw = stripMaterialLigatures(item.textContent || "");
      if (!raw || /thinking\s*level|思考/i.test(raw)) continue;
      if (isModelOptionItem(item) || /^(?:auto|neon|fast|thinking|pro|2\.|3\.|4|gemini)/i.test(raw)) {
        const display = extractModelOptionLabel(item);
        if (!display) continue;
        discovered.push(display);
        const cleanShort = display.replace(/^gemini\s+(?:4\s+)?/i, "").toLowerCase();
        if (
          cleanShort === normTarget ||
          display.toLowerCase() === String(targetModel || "").trim().toLowerCase() ||
          cleanShort.includes(normTarget) ||
          raw.toLowerCase().includes(normTarget)
        ) {
          chosen = item;
        }
      }
    }

    if (discovered.length > 0) cachedModels = Array.from(new Set(discovered));

    if (!chosen) {
      closeOpenOverlays(btn);
      throw new Error(`Model option "${targetModel}" not found in Gemini Web`);
    }
    chosen.click();
    await sleep(260);
    closeOpenOverlays(btn);
    return getStatusPayload();
  }

  async function selectSubModeInDom(targetSubMode) {
    const btn = findModePickerButton();
    if (!btn) throw new Error("Gemini model picker button is not visible on this page");
    const norm = String(targetSubMode || "").trim().toLowerCase();
    const targetLevel = norm.includes("high") ? "high" : norm.includes("med") ? "medium" : "low";

    btn.click();
    await sleep(280);

    const findLevelItem = (root) => {
      const radios = Array.from(
        (root || document).querySelectorAll('gem-menu-item[role="menuitemradio"], [role="menuitemradio"]')
      );
      for (const r of radios) {
        if (isModelOptionItem(r)) continue;
        const txt = stripMaterialLigatures(r.querySelector(".label")?.textContent || r.textContent || "");
        if (targetLevel === "high" && /^(?:high(?:\b|[A-Z])|高)/i.test(txt)) return r;
        if (targetLevel === "medium" && /^(?:medium(?:\b|[A-Z])|中)/i.test(txt)) return r;
        if (targetLevel === "low" && /^(?:low(?:\b|[A-Z])|低)/i.test(txt)) return r;
      }
      return null;
    };

    let hit = findLevelItem(document);
    if (!hit) {
      const menuItems = Array.from(
        document.querySelectorAll('[role="menuitem"][aria-haspopup], gem-menu-item[role="menuitem"], [role="menuitem"]')
      );
      const subTrigger = menuItems.find((el) => {
        const jslog = el.getAttribute("jslog") || "";
        if (jslog.startsWith("323337;")) return true;
        return /thinking\s*level|思考/i.test(stripMaterialLigatures(el.textContent || ""));
      });
      if (subTrigger) {
        subTrigger.click();
        await sleep(220);
        hit = findLevelItem(document);
      }
    }

    if (hit) {
      if (hit.getAttribute("aria-checked") !== "true") {
        hit.click();
        await sleep(200);
      }
      closeOpenOverlays(btn);
      return getStatusPayload();
    }

    closeOpenOverlays(btn);
    return getStatusPayload();
  }

  // --- Quill / ContentEditable Safe Input & Submit ---
  function readInputDraft(input) {
    if (!input) return "";
    if ("value" in input && typeof input.value === "string") return input.value;
    return (input.innerText || input.textContent || "").replace(/\u00a0/g, " ").trim();
  }

  const GEMINI_NATIVE_SAFE_MENTIONS = new Set([
    "gmail",
    "google-drive",
    "google-docs",
    "google-calendar",
    "google-tasks",
    "google-keep",
    "youtube",
    "google-maps",
  ]);

  function sanitizePromptForGeminiWeb(rawText) {
    return String(rawText || "").replace(
      /(^|[^A-Za-z0-9._%+-`])@([A-Za-z][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_-]+)*)/g,
      (full, prefix, handle) => {
        if (GEMINI_NATIVE_SAFE_MENTIONS.has(String(handle).toLowerCase())) {
          return `${prefix}@${handle}`;
        }
        return `${prefix}\`@${handle}\``;
      }
    );
  }

  function dismissMentionPopupsOnly() {
    try {
      const mentionMenu = document.querySelector(
        '.cdk-overlay-pane [role="listbox"], .cdk-overlay-pane mat-option, [data-testid*="mention"], .mention-menu'
      );
      if (mentionMenu && isVisible(mentionMenu)) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      }
    } catch (_) {}
  }

  function setComposerText(input, rawText) {
    if (!input) return;
    const text = rawText ? sanitizePromptForGeminiWeb(rawText) : "";

    // First try MAIN-world Quill / DataTransfer paste bridge (works reliably even in unfocused background tabs!)
    try {
      const root = document.documentElement;
      root.removeAttribute("data-bridge-prompt-ack");
      root.setAttribute("data-bridge-prompt-payload", JSON.stringify({ text }));
      window.dispatchEvent(new CustomEvent("__bridge_set_gemini_prompt"));
      const ack = root.getAttribute("data-bridge-prompt-ack") || "";
      root.removeAttribute("data-bridge-prompt-ack");
      if (ack.startsWith("ok:")) {
        const curDraft = readInputDraft(input);
        if (text ? curDraft.length > 0 : curDraft.length === 0) {
          dismissMentionPopupsOnly();
          return;
        }
      }
    } catch (_) {}

    if ("value" in input && typeof input.value === "string") {
      input.focus();
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    input.focus();
    try {
      document.execCommand("selectAll", false, null);
    } catch (_) {
      const sel = window.getSelection?.();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(input);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }

    let inserted = false;
    try {
      if (!text) {
        inserted = document.execCommand("delete", false, null);
      } else {
        inserted = document.execCommand("insertText", false, text);
      }
    } catch (_) {
      inserted = false;
    }

    const currentDraft = readInputDraft(input);
    if (inserted && (text ? currentDraft.length > 0 : currentDraft.length === 0)) {
      dismissMentionPopupsOnly();
      return;
    }

    clearChildren(input);
    if (text) {
      const lines = String(text).split("\n");
      for (const line of lines) {
        const p = document.createElement("p");
        if (line) {
          p.textContent = line;
        } else {
          p.appendChild(document.createElement("br"));
        }
        input.appendChild(p);
      }
    } else {
      const p = document.createElement("p");
      p.appendChild(document.createElement("br"));
      input.appendChild(p);
    }
    input.classList.toggle("ql-blank", !text);

    try {
      input.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: true,
          inputType: text ? "insertText" : "deleteContentBackward",
          data: text || null,
        })
      );
    } catch (_) {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    dismissMentionPopupsOnly();
  }

  function triggerEnterSubmit(input) {
    if (!input) return;
    input.focus();
    const opts = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    };
    input.dispatchEvent(new KeyboardEvent("keydown", opts));
    input.dispatchEvent(new KeyboardEvent("keypress", opts));
    input.dispatchEvent(new KeyboardEvent("keyup", opts));
  }

  // --- Turn & Thought Extraction (GFM Markdown) ---
  function deduplicateElements(elements) {
    return elements.filter((el) => !elements.some((other) => other !== el && other.contains?.(el)));
  }

  function getModelTurnElements() {
    return deduplicateElements(Array.from(document.querySelectorAll(MODEL_RESPONSE_SELECTOR)).filter(isVisible));
  }

  function isExcludedResponseNode(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.__bridgeIsThoughtContainer) return true;
    if (el.matches?.(EXCLUDED_RESPONSE_SELECTOR)) return true;
    const tag = String(el.tagName || "").toUpperCase();
    if (
      tag === "MODEL-THOUGHTS" ||
      tag === "BUTTON" ||
      tag === "SVG" ||
      tag === "MAT-ICON" ||
      tag === "SCRIPT" ||
      tag === "STYLE"
    ) {
      return true;
    }
    if (el.getAttribute("aria-hidden") === "true") return true;
    return false;
  }

  function detectCodeBlockLanguage(preEl) {
    const codeEl = preEl.querySelector?.("code");
    const cls = `${preEl.className || ""} ${codeEl?.className || ""}`;
    const m = cls.match(/language-([A-Za-z0-9_+#.-]+)/i);
    if (m) return m[1];
    const parent = preEl.parentElement;
    const header = parent?.querySelector?.('.code-block-decoration, .language-label, [data-test-id="code-language"]');
    const langText = (header?.textContent || "").trim().split(/\s+/)[0] || "";
    return /^[A-Za-z0-9_+#.-]{1,20}$/.test(langText) ? langText.toLowerCase() : "";
  }

  function serializeChildren(node, ctx) {
    let out = "";
    for (const child of Array.from(node.childNodes || [])) {
      out += serializeNodeToMarkdown(child, ctx);
    }
    return out;
  }

  function serializeList(listEl, ordered, ctx) {
    const items = Array.from(listEl.children || []).filter(
      (c) => String(c.tagName || "").toUpperCase() === "LI" && !isExcludedResponseNode(c)
    );
    const indent = "  ".repeat(ctx.listDepth || 0);
    const lines = [];
    items.forEach((li, idx) => {
      const prefix = ordered ? `${idx + 1}. ` : "- ";
      const raw = serializeChildren(li, { ...ctx, listDepth: (ctx.listDepth || 0) + 1 })
        .replace(/\n{2,}/g, "\n")
        .trim();
      if (!raw) return;
      const parts = raw.split("\n");
      lines.push(`${indent}${prefix}${parts[0]}`);
      for (let i = 1; i < parts.length; i++) {
        lines.push(parts[i] ? `${indent}  ${parts[i]}` : "");
      }
    });
    return lines.length > 0 ? `\n${lines.join("\n")}\n\n` : "";
  }

  function serializeTable(tableEl, ctx) {
    const rows = Array.from(tableEl.querySelectorAll?.("tr") || []);
    if (rows.length === 0) return "";
    const matrix = rows
      .map((tr) =>
        Array.from(tr.children || [])
          .filter((c) => /^(TD|TH)$/i.test(c.tagName || ""))
          .map((cell) => serializeChildren(cell, ctx).replace(/\s+/g, " ").trim().replace(/\|/g, "\\|"))
      )
      .filter((r) => r.length > 0);
    if (matrix.length === 0) return "";
    const colCount = Math.max(...matrix.map((r) => r.length));
    const padRow = (r) => Array.from({ length: colCount }, (_, i) => r[i] || "");
    const header = padRow(matrix[0]);
    const sep = Array.from({ length: colCount }, () => "---");
    const bodyRows = matrix.slice(1).map(padRow);
    const lines = [
      `| ${header.join(" | ")} |`,
      `| ${sep.join(" | ")} |`,
      ...bodyRows.map((r) => `| ${r.join(" | ")} |`),
    ];
    return `\n${lines.join("\n")}\n\n`;
  }

  function serializeNodeToMarkdown(node, ctx = { listDepth: 0, inPre: false }) {
    if (!node) return "";
    if (node.nodeType === 3) {
      const txt = node.textContent || "";
      return ctx.inPre ? txt : txt.replace(/\s+/g, " ");
    }
    if (node.nodeType !== 1) return "";
    if (isExcludedResponseNode(node)) return "";

    const tag = String(node.tagName || "").toUpperCase();
    if (tag === "BR") return "\n";
    if (tag === "HR") return "\n\n---\n\n";

    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const inner = serializeChildren(node, ctx).trim();
      return inner ? `\n\n${"#".repeat(level)} ${inner}\n\n` : "";
    }

    if (tag === "PRE") {
      const lang = detectCodeBlockLanguage(node);
      const codeNode = node.querySelector?.("code") || node;
      const codeText = (codeNode.textContent || "").replace(/^\n+|\n+$/g, "");
      const fence = codeText.includes("```") ? "````" : "```";
      return `\n\n${fence}${lang}\n${codeText}\n${fence}\n\n`;
    }

    if (tag === "CODE") {
      if (ctx.inPre) return node.textContent || "";
      const raw = (node.textContent || "").trim();
      if (!raw) return "";
      return raw.includes("`") ? `\`\` ${raw} \`\`` : `\`${raw}\``;
    }

    if (tag === "STRONG" || tag === "B") {
      const inner = serializeChildren(node, ctx).trim();
      return inner ? `**${inner}**` : "";
    }

    if (tag === "EM" || tag === "I") {
      const inner = serializeChildren(node, ctx).trim();
      return inner ? `*${inner}*` : "";
    }

    if (tag === "DEL" || tag === "S") {
      const inner = serializeChildren(node, ctx).trim();
      return inner ? `~~${inner}~~` : "";
    }

    if (tag === "A") {
      const inner = serializeChildren(node, ctx).trim();
      const href = node.getAttribute?.("href") || "";
      if (!inner) return "";
      return href ? `[${inner}](${href})` : inner;
    }

    if (tag === "BLOCKQUOTE") {
      const inner = serializeChildren(node, ctx).trim();
      if (!inner) return "";
      const quoted = inner
        .split("\n")
        .map((l) => (l ? `> ${l}` : ">"))
        .join("\n");
      return `\n\n${quoted}\n\n`;
    }

    if (tag === "UL") return serializeList(node, false, ctx);
    if (tag === "OL") return serializeList(node, true, ctx);
    if (tag === "TABLE") return serializeTable(node, ctx);

    const inner = serializeChildren(node, ctx);
    if (/^(P|DIV|SECTION|ARTICLE|MESSAGE-CONTENT)$/.test(tag)) {
      const trimmed = inner.trim();
      return trimmed ? `\n\n${trimmed}\n\n` : "";
    }
    return inner;
  }

  function extractThoughtFromTurn(respEl, allowAutoExpand = false) {
    if (!respEl) return { thought: "", stillThinking: false };
    const foundContainers = Array.from(respEl.querySelectorAll(THOUGHT_CONTAINER_SELECTOR));

    // React Island fallback: disclosure button with "Show thinking" / "Thought for Xs" / "显示思路"
    const islandBtns = Array.from(respEl.querySelectorAll("button[aria-expanded]"));
    for (const btn of islandBtns) {
      if (btn.closest('[data-testid="chat-response-action-bar"], [data-test-id="chat-response-action-bar"], [data-testid="elicitation"]')) {
        continue;
      }
      const label = stripMaterialLigatures(`${btn.getAttribute("aria-label") || ""} ${btn.textContent || ""}`);
      if (/^(?:show\s+thinking|hide\s+thinking|thinking|thought(?:\s+for\b|\s+process\b|$)|显示思路|隐藏思路|展开思考|收起思考|思考过程|思考了)/i.test(label)) {
        const host = btn.closest("[data-hide-from-message-actions]") || btn.parentElement;
        if (host && host !== respEl) {
          host.__bridgeIsThoughtContainer = true;
          foundContainers.push(host);
        }
      }
    }

    const containers = deduplicateElements(foundContainers);
    if (containers.length === 0) return { thought: "", stillThinking: false };

    const chunks = [];
    let stillThinking = false;

    for (const c of containers) {
      if (allowAutoExpand && !c.__bridgeExpandedOnce) {
        const toggleBtn = c.querySelector(
          'button[aria-expanded="false"], button.thoughts-header-button, [data-test-id="thoughts-header-button"]'
        );
        if (toggleBtn && isVisible(toggleBtn)) {
          c.__bridgeExpandedOnce = true;
          try {
            toggleBtn.click();
          } catch (_) {}
        }
      }

      const hdrText = (
        c.querySelector('.thoughts-header, [data-test-id="thoughts-header"], button')?.textContent || ""
      ).trim();
      if (/thinking\.{2,}|思考中|正在思考/i.test(hdrText)) {
        stillThinking = true;
      }

      const bodyNode =
        c.querySelector(
          '.thoughts-content, [data-test-id="thoughts-content"], .thoughts-body, .markdown, message-content'
        ) || c;
      let raw = (bodyNode.innerText || bodyNode.textContent || "").trim();
      raw = raw
        .replace(/^(?:show\s+thinking|hide\s+thinking|thinking\s+process|thought\s+process|显示思路|隐藏思路|展开思考|收起思考|思考过程|思路)\s*/i, "")
        .replace(/\b(?:expand_more|expand_less|keyboard_arrow_down|keyboard_arrow_up|psychology|auto_awesome)\b/gi, "")
        .trim();
      if (raw) chunks.push(raw);
    }

    return {
      thought: chunks.join("\n\n").trim(),
      stillThinking,
    };
  }

  function extractModelTurn(respEl, allowAutoExpand = false) {
    if (!respEl) return { prose: "", thought: "", stillThinking: false };


    const th = extractThoughtFromTurn(respEl, allowAutoExpand);
    const contentNodes = deduplicateElements(
      Array.from(
        respEl.querySelectorAll(
          'message-content, .markdown-main-panel, [data-test-id="model-response-text"], [data-model-response-turn-id], [data-inline-copy-host]'
        )
      ).filter((el) => !el.closest(EXCLUDED_RESPONSE_SELECTOR))
    );

    const targets = contentNodes.length > 0 ? contentNodes : [respEl];
    const prose = targets
      .map((t) => t.__bridgeRawText || serializeNodeToMarkdown(t))
      .join("\n\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    return {
      prose,
      thought: th.thought,
      stillThinking: th.stillThinking,
    };
  }

  // --- Clean Native Page Restoration (Trusted-Types Safe, ZERO innerHTML!) ---
  function purgeLegacyDomArtifacts() {
    try {
      document.getElementById("gemini-remote-bridge-bar")?.remove();
      document.getElementById("aistudio-remote-bridge-bar")?.remove();
      document.getElementById("gemini-bridge-mcp-pill-host")?.remove();
      document.getElementById("gemini-bridge-mask-styles")?.remove();
      document.getElementById("aistudio-bridge-mask-style")?.remove();
      document.querySelectorAll('[data-mcp-bridge-mask="1"]').forEach((el) => el.remove());
      document.querySelectorAll('[data-mcp-bridge-masked-host="1"]').forEach((el) => {
        el.removeAttribute("data-mcp-bridge-masked-host");
        delete el.__bridgeRawText;
      });
      if (!document.getElementById("mcp-bridge-clean-v3")) {
        const st = document.createElement("style");
        st.id = "mcp-bridge-clean-v3";
        st.textContent = [
          "#gemini-remote-bridge-bar, #aistudio-remote-bridge-bar,",
          ".gb-mask-view[data-mcp-bridge-mask=\"1\"], .ab-mask-view[data-mcp-bridge-mask=\"1\"] { display: none !important; }",
          "[data-mcp-bridge-masked-host=\"1\"] { font-size: inherit !important; line-height: inherit !important; color: inherit !important; }",
          "[data-mcp-bridge-masked-host=\"1\"] > :not([data-mcp-bridge-mask=\"1\"]) { display: revert !important; }",
        ].join("\n");
        (document.head || document.documentElement)?.appendChild(st);
      }
    } catch (_) {}
  }

  function scheduleDomMasking() {
    purgeLegacyDomArtifacts();
  }

  function isGeminiTaskDraftSelected() {
    const candidates = Array.from(
      document.querySelectorAll(
        'button[jslog^="370080;"], button[jslog^="370079;"], .gem-segmented-button-action, [role="tablist"] [role="tab"], [role="tab"]'
      )
    ).filter(isVisible);
    for (const item of candidates) {
      if (classifyDraftModeTab(item) === "task" && isDraftModeTabSelected(item)) {
        return true;
      }
    }
    return false;
  }

  function isGeminiTaskModeActive() {
    return isExistingGeminiTaskConversation() || isGeminiTaskDraftSelected();
  }

  function ensureFloatingBar() {
    purgeLegacyDomArtifacts();
  }

  function updateFloatingBar() {}

  function isExistingGeminiTaskConversation() {
    if (
      document.querySelector(
        '[data-test-id="remy-vm-command-execution-button"], [data-test-id="remy-plan-pill"], [data-test-id^="remy-"], [data-testid^="remy-"], button[jslog^="323568;"], button[jslog^="322654;"], [data-testid*="task-plan"], [data-test-id*="task-plan"]'
      )
    ) {
      return true;
    }
    // React/Base-UI Island Task threads render a top-right plan/status pill button (e.g. "Getting started") or "Ask a follow-up" composer inside a Task session
    const topBtns = Array.from(document.querySelectorAll("button, [role='button']"));
    for (const b of topBtns) {
      const tid = (b.getAttribute("data-testid") || b.getAttribute("data-test-id") || "").toLowerCase();
      if (tid.includes("remy") || tid.includes("task-artifact") || tid.includes("plan-pill")) return true;
      const txt = stripMaterialLigatures(b.textContent || "");
      if (/^(?:Getting started|Task plan|View plan|查看计划)$/i.test(txt)) return true;
    }
    return false;
  }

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
      el.style.background = tone === "err" ? "#b3261e" : tone === "warn" ? "#b06000" : "#0b57d0";
      el.style.color = "#ffffff";
      el.style.opacity = "1";
      el.textContent = String(message || "");
      if (bridgeToastTimer) clearTimeout(bridgeToastTimer);
      bridgeToastTimer = setTimeout(() => {
        el?.remove();
      }, 2800);
    } catch (_) {}
  }

  function cleanGeminiDocumentTitle() {
    const raw = (document.title || "")
      .replace(/\s*[-|·]\s*Google\s+Gemini.*$/i, "")
      .replace(/^Google\s+Gemini$/i, "")
      .replace(/^Gemini$/i, "")
      .trim();
    return raw;
  }

  let nativeDispatchPending = false;
  async function triggerOnDemandMcpSubmit() {
    if (!isInstanceAlive()) {
      cleanupInstance();
      return { ok: false, error: "Extension reloaded — please retry Alt+Enter." };
    }
    if (isGeminiTaskModeActive()) {
      const msg = "Gemini Task mode uses Google's native sandbox VM — switch to Chat mode for Alt+Enter MCP (or press Enter for native Task).";
      showBridgeToast(msg, "warn");
      return { ok: false, error: msg };
    }
    if (nativeDispatchPending || activeRun || findStopControl()) {
      showBridgeToast("A response is already generating on this tab.", "warn");
      return { ok: false, error: "A response is already generating on this tab." };
    }

    const input = findComposerInput();
    if (!input) {
      showBridgeToast("No Gemini prompt input found on this page.", "warn");
      return { ok: false, error: "No Gemini prompt input found on this page." };
    }
    const draft = readInputDraft(input).trim();
    if (!draft) {
      showBridgeToast("Type a prompt first, then press Alt+Enter for MCP.", "warn");
      return { ok: false, error: "Composer input is empty." };
    }
    if (BRIDGE_MARKER_RE.test(draft)) {
      return { ok: false, error: "Draft already contains MCP markers." };
    }

    await ensureGeminiChatMode();

    nativeDispatchPending = true;
    showBridgeToast("⚡ Connecting to MCP Bridge…", "info");
    const { model } = detectModelAndThinking();

    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: "native_user_submit",
            provider: "gemini",
            text: draft,
            url: location.href,
            title: cleanGeminiDocumentTitle(),
            mode: "chat",
            model,
          },
          (ack) => {
            nativeDispatchPending = false;
            if (chrome.runtime.lastError || !ack || !ack.ok) {
              const errMsg =
                ack?.error ||
                chrome.runtime.lastError?.message ||
                "MCP Bridge is offline (press Enter for native send).";
              showBridgeToast(errMsg, "err");
              resolve({ ok: false, error: errMsg });
              return;
            }
            if (!activeRun && !isProgrammaticSubmit) {
              const curInput = findComposerInput();
              if (curInput) setComposerText(curInput, "");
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

  // NEVER hijack native Enter / Ctrl+Enter / Send clicks on Gemini Web (preserves Task mode, native @MCP, Gems, Canvas).
  // Only explicit Alt+Enter triggers MCP Bridge on Gemini Web, and never when Task mode is selected.
  function onAltEnterKeydown(ev) {
    if (!isInstanceAlive()) {
      cleanupInstance();
      return;
    }
    if (!ev.isTrusted || isProgrammaticSubmit || ev.isComposing || ev.keyCode === 229) return;
    if (ev.key !== "Enter" || !ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    const input = findComposerInput();
    if (!input || (target !== input && !input.contains(target))) return;

    const draft = readInputDraft(input).trim();
    if (!draft || BRIDGE_MARKER_RE.test(draft)) return;

    ev.preventDefault();
    ev.stopPropagation();
    triggerOnDemandMcpSubmit();
  }

  window.addEventListener("keydown", onAltEnterKeydown, true);

  function cleanGeminiSidebarTitle(rawText) {
    return stripMaterialLigatures(rawText)
      .replace(/\b(?:push_pin|more_vert|more_horiz|keep|keep_filled|edit|delete|share|pinned|more options)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
  }

  function collectGeminiSidebarItemsOnce() {
    const prefix = getAccountPrefix();
    const sessions = [];
    const seen = new Set();

    const addConv = (convId, rawTitle, fullPathOverride = "") => {
      const cleanId = String(convId || "").replace(/^app:/, "").replace(/^c_/, "").trim();
      if (!cleanId || cleanId === "draft" || cleanId === "new" || cleanId === "download") return;
      if (seen.has(cleanId)) return;
      seen.add(cleanId);
      const pathPart = fullPathOverride || ("/app/" + cleanId);
      const url = location.origin + (prefix && !pathPart.startsWith("/u/") ? prefix : "") + pathPart;
      const title = cleanGeminiSidebarTitle(rawTitle) || ("Gemini chat " + cleanId.slice(0, 6));
      sessions.push({
        provider: "gemini",
        mode: "chat",
        url,
        title,
      });
    };

    const links = Array.from(
      document.querySelectorAll(
        'aside[data-test-id="side-nav"] a[href*="/app/"], [data-testid="side-nav"] a[href*="/app/"], sidenav-island-host a[href*="/app/"], bard-sidenav a[href*="/app/"], side-navigation-content a[href*="/app/"], side-navigation-v2 a[href*="/app/"], conversations-list a[href*="/app/"]'
      )
    );
    for (const a of links) {
      if (a.closest("#gxu-projects-section")) continue;
      const href = a.getAttribute("href") || "";
      const m = href.match(/\/app\/([A-Za-z0-9_-]+)(?:$|[/?#])/);
      if (m) {
        const titleNode = a.querySelector(".conversation-title, [data-test-id='conversation-title']") || a;
        addConv(m[1], titleNode.innerText || titleNode.textContent || a.getAttribute("aria-label") || "");
      }
    }

    const attrNodes = Array.from(
      document.querySelectorAll(
        'bard-sidenav [data-conversation-id], side-navigation-content [data-conversation-id], side-navigation-v2 [data-conversation-id], conversations-list [data-conversation-id], aside[data-test-id="side-nav"] [data-conversation-id], sidenav-island-host [data-conversation-id]'
      )
    );
    for (const node of attrNodes) {
      if (node.closest("#gxu-projects-section")) continue;
      const cid = node.getAttribute("data-conversation-id") || "";
      const titleNode = node.querySelector(".conversation-title, a, button") || node;
      addConv(cid, titleNode.innerText || titleNode.textContent || "");
    }

    const convRows = Array.from(
      document.querySelectorAll(
        '[data-test-id="conversation"], [data-testid="conversation"], .conversation-items-container .conversation'
      )
    );
    for (const row of convRows) {
      if (row.closest("#gxu-projects-section")) continue;
      const link = row.matches?.('a[href*="/app/"]') ? row : row.querySelector?.('a[href*="/app/"]');
      if (link) {
        const hm = (link.getAttribute("href") || "").match(/\/app\/([A-Za-z0-9_-]+)/);
        if (hm) {
          addConv(hm[1], row.querySelector(".conversation-title")?.textContent || link.textContent || "");
          continue;
        }
      }
      const jslog = row.getAttribute("jslog") || row.querySelector("[jslog]")?.getAttribute("jslog") || "";
      const jm = jslog.match(/\bc_([A-Za-z0-9_-]{10,})\b/);
      if (jm) {
        const titleEl = row.querySelector(".conversation-title") || row;
        addConv(jm[1], titleEl.innerText || titleEl.textContent || "");
      }
    }

    return sessions;
  }

  async function scrapeGeminiSessionList(allowOpenSidenav = false) {
    let sessions = collectGeminiSidebarItemsOnce();
    if (sessions.length === 0 && allowOpenSidenav) {
      const menuBtn = document.querySelector(
        'button[data-test-id="side-nav-menu-button"], button[data-testid="side-nav-menu-button"], button[aria-label*="Main menu" i], button[aria-label*="Expand menu" i], button[aria-label*="主菜单"]'
      );
      if (menuBtn && isVisible(menuBtn)) {
        try {
          menuBtn.click();
        } catch (_) {}
        const waitStart = Date.now();
        while (Date.now() - waitStart < 2600) {
          await sleep(260);
          sessions = collectGeminiSidebarItemsOnce();
          if (sessions.length > 0) break;
        }
      }
    }
    return {
      ok: true,
      sessions,
      debug: { route: location.pathname, matched: sessions.length },
    };
  }

  function cleanScrapedUserPromptText(raw) {
    return String(raw || "")
      .replace(/^\s*(?:You said|你说|你說)\s*[:：]?\s*/i, "")
      .replace(/\b(?:keyboard_arrow_down|keyboard_arrow_up|expand_more|expand_less|content_copy)\b/gi, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function extractGeminiUserTurnText(userEl) {
    if (!userEl) return "";
    const queryLines = userEl.querySelectorAll?.(".query-text-line");
    if (queryLines && queryLines.length > 0) {
      const joined = Array.from(queryLines)
        .map((l) => (l.textContent || "").trim())
        .filter(Boolean)
        .join("\n");
      if (joined) {
        return cleanScrapedUserPromptText(joined);
      }
    }
    const bubble =
      userEl.querySelector?.(
        '[data-testid="user-prompt-content"], [data-testid="user-prompt-bubble"], .user-query-bubble-with-background, .query-text, .user-query-text'
      ) || userEl;
    const clone = bubble.cloneNode(true);
    clone
      .querySelectorAll?.(
        "button, mat-icon, svg, [role='button'], .mat-icon, .google-symbols, .material-symbols-outlined, [data-mcp-bridge-mask]"
      )
      .forEach((n) => n.remove());
    return cleanScrapedUserPromptText(clone.innerText || clone.textContent || "");
  }

  async function extractGeminiPageHistory(allowScroll = false) {
    const waitStart = Date.now();
    while (Date.now() - waitStart < 4500) {
      if (
        document.querySelectorAll(USER_TURN_SELECTOR).length > 0 ||
        document.querySelectorAll(MODEL_RESPONSE_SELECTOR).length > 0
      ) {
        break;
      }
      await sleep(220);
    }
    await sleep(300);

    if (allowScroll) {
      const scroller = document.querySelector("#chat-history, infinite-scroller.chat-history, .chat-history-scroll-container");
      if (scroller && scroller.scrollTop > 0) {
        scroller.scrollTop = 0;
        await sleep(350);
        scroller.scrollTop = scroller.scrollHeight;
        await sleep(180);
      }
    }

    const userEls = deduplicateElements(Array.from(document.querySelectorAll(USER_TURN_SELECTOR)));
    const modelEls = deduplicateElements(Array.from(document.querySelectorAll(MODEL_RESPONSE_SELECTOR)));
    const combined = [
      ...userEls.map((el) => ({ role: "user", el })),
      ...modelEls.map((el) => ({ role: "assistant", el })),
    ];

    combined.sort((a, b) => {
      if (a.el === b.el) return 0;
      const pos = a.el.compareDocumentPosition(b.el);
      return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });

    const turns = [];
    for (const item of combined) {
      if (item.role === "user") {
        const text = extractGeminiUserTurnText(item.el);
        if (text) turns.push({ role: "user", text });
      } else {
        const extracted = extractModelTurn(item.el, false);
        if (extracted.prose || extracted.thought) {
          turns.push({ role: "assistant", text: extracted.prose, thought: extracted.thought });
        }
      }
    }

    const { model } = detectModelAndThinking();
    return {
      ok: true,
      provider: "gemini",
      mode: "chat",
      url: location.href,
      title: cleanGeminiDocumentTitle(),
      model,
      isTaskSession: isGeminiTaskModeActive(),
      turns,
    };
  }

  function getStatusPayload() {
    const input = findComposerInput();
    const stopBtn = findStopControl();
    const { model, subMode } = detectModelAndThinking();
    const turns = getModelTurnElements();
    const acct = detectAccountProfile();

    return {
      ok: true,
      provider: "gemini",
      url: location.href,
      title: document.title || "Gemini",
      accountPrefix: getAccountPrefix(),
      accountEmail: acct.accountEmail,
      accountName: acct.accountName,
      accountAvatar: acct.accountAvatar,
      accountTier: acct.accountTier,
      mode: "chat",
      model,
      availableModels: cachedModels,
      subMode,
      availableSubModes: cachedSubModes,
      nativeTools: { googleSearch: true, urlContext: true, codeExecution: true },
      temporaryChat: detectTemporaryChat(),
      legacyMcpDetected: false,
      tokenCount: 0,
      tokenText: "",
      turnCount: turns.length,
      directIntercept,
      isTaskSession: isGeminiTaskModeActive(),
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
            if (typeof res.directIntercept === "boolean") {
              directIntercept = res.directIntercept;
            }
            updateFloatingBar();
          }
        }
      );
    } catch (_) {}
  }

  // --- Execute Multi-Round Prompt Turn on Gemini Web ---
  async function waitUntilIdleBeforeSend(maxMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      if (!findStopControl()) return true;
      await sleep(220);
    }
    return !findStopControl();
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

      // Wait briefly for preview chips to mount and upload spinners to complete
      await sleep(500);
      const waitUploadStart = Date.now();
      while (Date.now() - waitUploadStart < 12000) {
        const uploadingSpinner = document.querySelector(
          'input-area-v2 mat-progress-spinner, input-area-v2 mat-spinner, input-area-v2 [role="progressbar"], input-area-v2 [aria-label*="Uploading" i], [data-test-id="input-area"] [role="progressbar"]'
        );
        if (!uploadingSpinner || !isVisible(uploadingSpinner)) break;
        await sleep(220);
      }
      await sleep(250);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function executePromptTurn(requestId, text, attachments = [], adoptInPlace = false) {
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
      bestThoughtText: "",
      lastStreamText: "",
      lastThoughtText: "",
      lastPhase: adoptInPlace ? "streaming" : "thinking",
      lastActiveAt: Date.now(),
      lastMutationAt: Date.now(),
      timer: null,
    };
    activeRun = runState;
    updateFloatingBar();

    let baselineTurns;
    let baselineCount;
    let baselineUserCount;

    if (adoptInPlace) {
      const curTurns = getModelTurnElements();
      const prior = curTurns.length > 0 ? curTurns.slice(0, -1) : [];
      baselineTurns = new WeakSet(prior);
      baselineCount = prior.length;
      baselineUserCount = Math.max(0, document.querySelectorAll(USER_TURN_SELECTOR).length - 1);
    } else {
      const idle = await waitUntilIdleBeforeSend(6000);
      if (runState.cancelled) return;
      if (!idle) {
        if (activeRun === runState) activeRun = null;
        const errPayload = {
          type: "turn_error",
          provider: "gemini",
          requestId,
          error: "Gemini Web is still generating the previous turn. Please wait or click Stop.",
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        return;
      }

      await ensureGeminiChatMode();

      const input = findComposerInput();
      if (!input) {
        if (activeRun === runState) activeRun = null;
        const errPayload = {
          type: "turn_error",
          provider: "gemini",
          requestId,
          error: "Could not find Gemini Web prompt input (make sure you are signed in to gemini.google.com).",
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        return;
      }

      const initialTurns = getModelTurnElements();
      baselineTurns = new WeakSet(initialTurns);
      baselineCount = initialTurns.length;
      baselineUserCount = document.querySelectorAll(USER_TURN_SELECTOR).length;

      isProgrammaticSubmit = true;
      const shouldCloakMarker = BRIDGE_MARKER_RE.test(text);
      const cloakedInputs = new Map();
      const cloakTargetInput = (el) => {
        if (!shouldCloakMarker || !el || !el.style || cloakedInputs.has(el)) return;
        cloakedInputs.set(el, {
          opacity: el.style.opacity || "",
          color: el.style.color || "",
        });
        el.style.opacity = "0";
        el.style.color = "transparent";
      };
      const restoreCloakedInputs = () => {
        for (const [el, prev] of cloakedInputs.entries()) {
          try {
            el.style.opacity = prev.opacity;
            el.style.color = prev.color;
          } catch (_) {}
        }
        cloakedInputs.clear();
      };
      try {
        if (Array.isArray(attachments) && attachments.length > 0) {
          await attachFilesInMainWorld(attachments);
        }
        const attemptSubmitOnce = async (targetInput) => {
          cloakTargetInput(targetInput);
          setComposerText(targetInput, text);
          await sleep(200);

          let clicked = false;
          const maxSendWaitMs = Array.isArray(attachments) && attachments.length > 0 ? 15000 : 3500;
          const submitStart = Date.now();
          while (Date.now() - submitStart < maxSendWaitMs) {
            const btn = findSendButton();
            if (btn && isButtonEnabled(btn)) {
              btn.click();
              clicked = true;
              break;
            }
            await sleep(150);
          }
          if (!clicked) {
            triggerEnterSubmit(targetInput);
          }
        };

        const startHref = location.href;
        await attemptSubmitOnce(input);

        const confirmStart = Date.now();
        let confirmed = false;
        while (Date.now() - confirmStart < 2200) {
          if (
            location.href !== startHref ||
            findStopControl() ||
            getModelTurnElements().length > baselineCount ||
            document.querySelectorAll(USER_TURN_SELECTOR).length > baselineUserCount
          ) {
            confirmed = true;
            break;
          }
          const liveInput = findComposerInput();
          if (liveInput && readInputDraft(liveInput).trim() === "") {
            confirmed = true;
            break;
          }
          await sleep(150);
        }
        if (!confirmed && !runState.cancelled && location.href === startHref) {
          const retryInput = findComposerInput();
          if (retryInput && readInputDraft(retryInput).trim() !== "") await attemptSubmitOnce(retryInput);
        }
      } finally {
        restoreCloakedInputs();
        setTimeout(() => {
          isProgrammaticSubmit = false;
          scheduleDomMasking();
        }, 180);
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
      const stopBtn = findStopControl();
      const turns = getModelTurnElements();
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

      const busySpinner = Boolean(
        latestNewTurn?.querySelector?.('[aria-busy="true"], mat-spinner, .loading-indicator')
      );
      const turnStatus = latestNewTurn?.getAttribute?.("data-turn-status") || "";
      const unsettledIslandTurn = Boolean(
        turnStatus && turnStatus !== "settled" && turnStatus !== "complete" && turnStatus !== "completed"
      );
      const isStillGenerating = Boolean(stopBtn || extracted.stillThinking || busySpinner || unsettledIslandTurn);
      if (isStillGenerating) {
        runState.lastActiveAt = now;
      }
      const phase = extracted.prose ? "streaming" : "thinking";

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
          provider: "gemini",
          requestId,
          phase,
          fullText: extracted.prose,
          thoughtText: effectiveThought,
          url: location.href,
        });
      }

      const openCallCount = (extracted.prose.match(/@@MCP-CALL@@/g) || []).length;
      const closeCallCount = (extracted.prose.match(/@@(?:END-MCP-CALL|END_MCP_CALL|\/MCP-CALL)@@/g) || []).length;
      const hasUnclosedCallBlock = openCallCount > closeCallCount || /@@MCP-[A-Z_-]*$/.test(extracted.prose);
      const quietMs = now - Math.max(runState.lastActiveAt || runState.startedAt, runState.lastMutationAt || runState.startedAt);
      const requiredQuietMs = hasUnclosedCallBlock ? 4500 : 1400;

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

        const { model, subMode } = detectModelAndThinking();
        const acct = detectAccountProfile();
        const completePayload = {
          type: "turn_complete",
          provider: "gemini",
          requestId,
          fullText: extracted.prose,
          thoughtText: effectiveThought,
          durationMs: now - runState.startedAt,
          thoughtDurationMs,
          tokenCount: 0,
          tokenText: "",
          url: location.href,
          model,
          subMode,
          accountEmail: acct.accountEmail,
          accountAvatar: acct.accountAvatar,
          accountTier: acct.accountTier,
          nativeTools: { googleSearch: true, urlContext: true, codeExecution: true },
          temporaryChat: detectTemporaryChat(),
          legacyMcpDetected: false,
          turnCount: turns.length,
          title: cleanGeminiDocumentTitle(),
        };
        rememberCompletedTurn(requestId, completePayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(completePayload);
        pushStatusToBackground();
        scheduleDomMasking();
        return;
      }

      if (!runState.sawActivity && elapsed > 38000) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        const errPayload = {
          type: "turn_error",
          provider: "gemini",
          requestId,
          error: "Gemini Web did not start generating within 38s (check if signed out or rate-limited).",
        };
        rememberCompletedTurn(requestId, errPayload);
        updateFloatingBar();
        chrome.runtime.sendMessage(errPayload);
        pushStatusToBackground();
        return;
      }

      const maxGeminiTurnMs = stopBtn ? 2 * 60 * 60 * 1000 : 20 * 60 * 1000;
      if (elapsed > maxGeminiTurnMs) {
        clearInterval(runState.timer);
        if (activeRun === runState) activeRun = null;
        const mins = Math.round(maxGeminiTurnMs / 60000);
        const errPayload = {
          type: "turn_error",
          provider: "gemini",
          requestId,
          error: `Gemini Web generation timed out after ${mins} minutes.`,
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
    if (typeof msg.directIntercept === "boolean") directIntercept = msg.directIntercept;

    if (msg.type === "hub_connection_changed") {
      updateFloatingBar();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "reconcile_request") {
      const reqId = msg.requestId;
      if (recentCompletedTurns.has(reqId)) {
        chrome.runtime.sendMessage(recentCompletedTurns.get(reqId));
        sendResponse({ ok: true, status: "completed" });
        return false;
      }
      if (activeRun && activeRun.requestId === reqId) {
        chrome.runtime.sendMessage({
          type: "turn_stream",
          provider: "gemini",
          requestId: reqId,
          phase: activeRun.lastPhase || "thinking",
          fullText: activeRun.lastStreamText || "",
          thoughtText: activeRun.lastThoughtText || "",
          url: location.href,
        });
        sendResponse({ ok: true, status: "running" });
        return false;
      }

      // Seamless adoption across Extension reload / Hub restart on Gemini Web
      const liveStop = findStopControl();
      const curTurns = getModelTurnElements();
      if (liveStop && !activeRun) {
        executePromptTurn(reqId, "", [], true);
        sendResponse({ ok: true, status: "running", adopted: true });
        return false;
      }
      if (!activeRun && curTurns.length > 0) {
        const latestEl = curTurns[curTurns.length - 1];
        const extracted = extractModelTurn(latestEl);
        if (extracted.prose && extracted.prose.length > 0) {
          const { model, subMode } = detectModelAndThinking();
          const acct = detectAccountProfile();
          const completePayload = {
            type: "turn_complete",
            provider: "gemini",
            requestId: reqId,
            fullText: extracted.prose,
            thoughtText: extracted.thought || "",
            durationMs: 1000,
            thoughtDurationMs: 0,
            url: location.href,
            title: cleanGeminiDocumentTitle(),
            model,
            subMode,
            accountEmail: acct.accountEmail,
            accountAvatar: acct.accountAvatar,
            accountTier: acct.accountTier,
            nativeTools: { googleSearch: true, urlContext: true, codeExecution: true },
            temporaryChat: detectTemporaryChat(),
            legacyMcpDetected: false,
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
      directIntercept = Boolean(msg.enabled);
      updateFloatingBar();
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
      triggerOnDemandMcpSubmit()
        .then((r) => sendResponse(r))
        .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "scrape_session_list") {
      scrapeGeminiSessionList(Boolean(msg.allowOpenSidenav))
        .then((r) => sendResponse(r))
        .catch((err) => sendResponse({ ok: false, sessions: [], error: err instanceof Error ? err.message : String(err) }));
      return true;
    }

    if (msg.type === "extract_page_history") {
      extractGeminiPageHistory(Boolean(msg.allowScroll))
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
      // Gemini Web Chat mode natively includes Search, URL browsing, and Python execution
      sendResponse(getStatusPayload());
      return false;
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
      const stopBtn = findStopControl();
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
      temporaryChat: st.temporaryChat,
      turnCount: st.turnCount,
    });
    if (sig !== lastStateSig) {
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
    document.removeEventListener("__gemini_bridge_supersede", onSupersede);
    try {
      chrome.runtime?.onMessage?.removeListener(onRuntimeMessage);
    } catch (_) {}
    purgeLegacyDomArtifacts();
  }
  function onSupersede(ev) {
    if (ev?.detail && ev.detail !== INSTANCE_ID) cleanupInstance();
  }
  document.addEventListener("__gemini_bridge_supersede", onSupersede);
  window.__geminiRemoteBridgeCleanup = cleanupInstance;

  purgeLegacyDomArtifacts();
  setTimeout(() => {
    if (!isInstanceAlive()) return;
    ensureFloatingBar();
    scheduleDomMasking();
    pushStatusToBackground();
  }, 250);
})();
