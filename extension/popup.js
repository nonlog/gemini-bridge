const wsBadge = document.getElementById("wsBadge");
const tabInfo = document.getElementById("tabInfo");
const hubWsUrlInput = document.getElementById("hubWsUrl");
const bridgeTokenInput = document.getElementById("bridgeToken");
const pinnedTabSelect = document.getElementById("pinnedTab");
const enabledCheckbox = document.getElementById("enabled");
const directInterceptCheckbox = document.getElementById("directIntercept");
const bridgeChatUiCheckbox = document.getElementById("bridgeChatUi");
const wideBuildChatCheckbox = document.getElementById("wideBuildChat");
const saveBtn = document.getElementById("saveBtn");
const openWebBtn = document.getElementById("openWebBtn");
const runTabMcpBtn = document.getElementById("runTabMcpBtn");
const compactTabBtn = document.getElementById("compactTabBtn");

runTabMcpBtn?.addEventListener("click", () => {
  runTabMcpBtn.disabled = true;
  const prev = runTabMcpBtn.textContent;
  runTabMcpBtn.textContent = "Dispatching to MCP Bridge…";
  chrome.runtime.sendMessage({ type: "popup_run_active_tab_mcp" }, (res) => {
    if (res && res.ok) {
      runTabMcpBtn.textContent = "✓ Running with MCP!";
      setTimeout(() => window.close(), 650);
    } else {
      runTabMcpBtn.disabled = false;
      runTabMcpBtn.textContent = prev;
      tabInfo.textContent = "⚠️ " + (res?.error || "Open a Gemini or AI Studio tab and type a prompt first.");
    }
  });
});

compactTabBtn?.addEventListener("click", () => {
  compactTabBtn.disabled = true;
  const prev = compactTabBtn.textContent;
  compactTabBtn.textContent = "Compacting…";
  chrome.runtime.sendMessage({ type: "popup_compact_active_tab" }, (res) => {
    if (res && res.ok) {
      compactTabBtn.textContent = "✓ Compacting!";
      setTimeout(() => window.close(), 650);
    } else {
      compactTabBtn.disabled = false;
      compactTabBtn.textContent = prev;
      tabInfo.textContent = "⚠️ " + (res?.error || "Open an active AI Studio conversation tab first.");
    }
  });
});

function deriveWebUrl(wsUrl, token) {
  try {
    const u = new URL(wsUrl.trim());
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    u.pathname = "/";
    u.search = "";
    if (token) u.hash = `token=${encodeURIComponent(token)}`;
    return u.toString();
  } catch (_) {
    return "http://127.0.0.1:8787/";
  }
}

function renderState(res) {
  if (!res || !res.ok) {
    wsBadge.textContent = "Error";
    wsBadge.className = "badge err";
    return;
  }

  const { wsConnected, settings, targetTab, tabs } = res;
  hubWsUrlInput.value = settings.hubWsUrl || "";
  bridgeTokenInput.value = settings.bridgeToken || "";
  enabledCheckbox.checked = settings.enabled !== false;
  if (directInterceptCheckbox) {
    directInterceptCheckbox.checked = settings.directIntercept !== false;
  }
  if (bridgeChatUiCheckbox) {
    bridgeChatUiCheckbox.checked = settings.bridgeChatUi !== false;
  }
  if (wideBuildChatCheckbox) {
    wideBuildChatCheckbox.checked = settings.wideBuildChat !== false;
  }

  pinnedTabSelect.innerHTML = '<option value="">Auto-select active provider tab</option>';
  for (const t of tabs || []) {
    const opt = document.createElement("option");
    opt.value = String(t.tabId);
    const provTag = t.provider === "gemini" ? "Gemini" : t.mode === "apps" ? "Studio·Build" : "Studio·Chat";
    opt.textContent = `[${provTag}] ${(t.model || t.title || t.url).slice(0, 30)}`;
    if (settings.pinnedTabId === t.tabId) opt.selected = true;
    pinnedTabSelect.appendChild(opt);
  }

  if (!settings.enabled) {
    wsBadge.textContent = "Paused";
    wsBadge.className = "badge";
  } else if (wsConnected && targetTab && targetTab.ready) {
    wsBadge.textContent = targetTab.busy ? "Running" : "Ready";
    wsBadge.className = targetTab.temporaryChat || targetTab.legacyMcpDetected ? "badge warn" : "badge ok";
  } else if (wsConnected) {
    wsBadge.textContent = "Standby";
    wsBadge.className = "badge warn";
  } else {
    wsBadge.textContent = "Reconnecting";
    wsBadge.className = "badge err";
  }

  if (targetTab) {
    const provName = targetTab.provider === "gemini" ? "Gemini Web" : targetTab.mode === "apps" ? "AI Studio · Build" : "AI Studio · Chat";
    const acctStr = targetTab.accountEmail ? ` (${targetTab.accountEmail})` : "";
    const warnings = [];
    if (targetTab.temporaryChat) warnings.push("⚠️ Temporary chat active");
    if (targetTab.legacyMcpDetected) warnings.push("⚠️ Legacy MCP extension detected");
    const warnLine = warnings.length > 0 ? `\n${warnings.join(" · ")}` : "";
    tabInfo.textContent = `Provider: ${provName}${acctStr}\nModel: ${targetTab.model || "Default"} (${targetTab.subMode || "-"})\nComposer: ${targetTab.ready ? "Ready" : "Not found"} | ${targetTab.url}${warnLine}`;
  } else {
    tabInfo.textContent = "No active tab open yet (a background tab opens automatically when you send a prompt).";
  }
}

chrome.runtime.sendMessage({ type: "popup_get_state" }, renderState);

directInterceptCheckbox?.addEventListener("change", () => {
  chrome.runtime.sendMessage(
    {
      type: "content_toggle_intercept",
      enabled: directInterceptCheckbox.checked,
    },
    () => {
      chrome.runtime.sendMessage({ type: "popup_get_state" }, renderState);
    }
  );
});

bridgeChatUiCheckbox?.addEventListener("change", () => {
  chrome.runtime.sendMessage({
    type: "content_toggle_bridge_ui",
    enabled: bridgeChatUiCheckbox.checked,
  });
});

wideBuildChatCheckbox?.addEventListener("change", () => {
  chrome.runtime.sendMessage({
    type: "content_toggle_wide_build",
    enabled: wideBuildChatCheckbox.checked,
  });
});

saveBtn.addEventListener("click", () => {
  const pinnedVal = pinnedTabSelect.value ? Number(pinnedTabSelect.value) : null;
  saveBtn.textContent = "Reconnecting…";
  chrome.runtime.sendMessage(
    {
      type: "popup_save_settings",
      hubWsUrl: hubWsUrlInput.value,
      bridgeToken: bridgeTokenInput.value,
      enabled: enabledCheckbox.checked,
      directIntercept: directInterceptCheckbox ? directInterceptCheckbox.checked : true,
      bridgeChatUi: bridgeChatUiCheckbox ? bridgeChatUiCheckbox.checked : true,
      wideBuildChat: wideBuildChatCheckbox ? wideBuildChatCheckbox.checked : true,
      pinnedTabId: pinnedVal,
    },
    () => {
      setTimeout(() => {
        saveBtn.textContent = "Save & Reconnect";
        chrome.runtime.sendMessage({ type: "popup_get_state" }, renderState);
      }, 450);
    }
  );
});

openWebBtn.addEventListener("click", () => {
  const url = deriveWebUrl(hubWsUrlInput.value, bridgeTokenInput.value);
  chrome.tabs.create({ url });
});