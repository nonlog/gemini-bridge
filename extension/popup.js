const wsBadge = document.getElementById("wsBadge");
const tabInfo = document.getElementById("tabInfo");
const hubWsUrlInput = document.getElementById("hubWsUrl");
const bridgeTokenInput = document.getElementById("bridgeToken");
const pinnedTabSelect = document.getElementById("pinnedTab");
const enabledSwitch = document.getElementById("enabled");
const directInterceptSwitch = document.getElementById("directIntercept");
const bridgeChatUiSwitch = document.getElementById("bridgeChatUi");
const wideBuildChatSwitch = document.getElementById("wideBuildChat");
const saveBtn = document.getElementById("saveBtn");
const openWebBtn = document.getElementById("openWebBtn");
const runTabMcpBtn = document.getElementById("runTabMcpBtn");
const runTabMcpLabel = document.getElementById("runTabMcpLabel");
const compactTabBtn = document.getElementById("compactTabBtn");
const compactTabLabel = document.getElementById("compactTabLabel");

// 2-Tab Controls
const tabBtnConn = document.getElementById("tabBtnConn");
const tabBtnMcp = document.getElementById("tabBtnMcp");
const mcpTabCount = document.getElementById("mcpTabCount");
const panelConn = document.getElementById("panelConn");
const panelMcp = document.getElementById("panelMcp");

// MCP Management Controls
const mcpSearchInput = document.getElementById("mcpSearchInput");
const mcpReloadAllBtn = document.getElementById("mcpReloadAllBtn");
const mcpAddServerBtn = document.getElementById("mcpAddServerBtn");
const mcpFeedbackBar = document.getElementById("mcpFeedbackBar");
const mcpEditorCard = document.getElementById("mcpEditorCard");
const mcpEditorTitle = document.getElementById("mcpEditorTitle");
const mcpEditName = document.getElementById("mcpEditName");
const mcpEditUrl = document.getElementById("mcpEditUrl");
const mcpEditAuthType = document.getElementById("mcpEditAuthType");
const mcpEditBearerWrap = document.getElementById("mcpEditBearerWrap");
const mcpEditBearer = document.getElementById("mcpEditBearer");
const mcpEditScopesWrap = document.getElementById("mcpEditScopesWrap");
const mcpEditScopes = document.getElementById("mcpEditScopes");
const mcpEditHeadersWrap = document.getElementById("mcpEditHeadersWrap");
const mcpEditHeaders = document.getElementById("mcpEditHeaders");
const mcpEditReauthBtn = document.getElementById("mcpEditReauthBtn");
const mcpEditCancelBtn = document.getElementById("mcpEditCancelBtn");
const mcpEditSaveBtn = document.getElementById("mcpEditSaveBtn");
const mcpServerList = document.getElementById("mcpServerList");
const mcpMaxRoundsInput = document.getElementById("mcpMaxRoundsInput");

const UI_SVG_PATHS = {
  refresh:
    "M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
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

function makeSvgIcon(name, cls = "ui-svg") {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", cls);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", UI_SVG_PATHS[name] || UI_SVG_PATHS.check);
  svg.appendChild(path);
  return svg;
}

function makeM3Switch(checked, small = false, title = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "m3-switch" + (small ? " sm" : "");
  btn.setAttribute("role", "switch");
  btn.setAttribute("aria-checked", checked ? "true" : "false");
  if (title) btn.title = title;
  return btn;
}

function setSwitchChecked(el, checked) {
  if (!el) return;
  el.setAttribute("aria-checked", checked ? "true" : "false");
}

function isSwitchChecked(el) {
  return el ? el.getAttribute("aria-checked") === "true" : true;
}

function formatShortUrl(rawUrl) {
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

let activePopupTab = "conn";
let mcpState = {
  loaded: false,
  loading: false,
  servers: [],
  hubSettings: {
    disabledMcpServers: [],
    disabledMcpTools: [],
    maxToolRounds: 30,
  },
};
let editingExistingServerName = "";
const expandedToolDrawers = new Set();
const pendingDeleteConfirms = new Map();

function switchPopupTab(tab) {
  activePopupTab = tab === "mcp" ? "mcp" : "conn";
  const isMcp = activePopupTab === "mcp";
  tabBtnConn?.classList.toggle("active", !isMcp);
  tabBtnConn?.setAttribute("aria-selected", String(!isMcp));
  tabBtnMcp?.classList.toggle("active", isMcp);
  tabBtnMcp?.setAttribute("aria-selected", String(isMcp));
  if (panelConn) panelConn.hidden = isMcp;
  if (panelMcp) panelMcp.hidden = !isMcp;
  try {
    chrome.storage?.local?.set({ popupLastTab: activePopupTab });
  } catch (_) {}
  if (isMcp && !mcpState.loaded && !mcpState.loading) {
    fetchMcpAdminState();
  }
}

tabBtnConn?.addEventListener("click", () => switchPopupTab("conn"));
tabBtnMcp?.addEventListener("click", () => switchPopupTab("mcp"));

chrome.storage?.local?.get(["popupLastTab"], (res) => {
  if (res?.popupLastTab === "mcp") {
    switchPopupTab("mcp");
  }
});

function showMcpFeedback(msg, tone = "info") {
  if (!mcpFeedbackBar) return;
  while (mcpFeedbackBar.firstChild) mcpFeedbackBar.removeChild(mcpFeedbackBar.firstChild);
  if (!msg) {
    mcpFeedbackBar.hidden = true;
    return;
  }
  mcpFeedbackBar.hidden = false;
  mcpFeedbackBar.className = "mcp-feedback" + (tone === "err" ? " err" : tone === "ok" ? " ok" : "");
  mcpFeedbackBar.appendChild(makeSvgIcon(tone === "err" ? "warn" : "check", "ui-svg sm"));
  const span = document.createElement("span");
  span.textContent = String(msg);
  mcpFeedbackBar.appendChild(span);
}

function sendMcpAdmin(action, payload = {}, openTab = true) {
  return new Promise((resolve) => {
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
        resolve(res || { ok: false, error: "未收到后台服务响应。" });
      }
    );
  });
}

function applyMcpAck(ack) {
  if (!ack || !ack.ok) return false;
  if (Array.isArray(ack.mcpServers)) {
    mcpState.servers = ack.mcpServers;
    mcpState.loaded = true;
  }
  if (ack.hubSettings && typeof ack.hubSettings === "object") {
    mcpState.hubSettings = {
      ...mcpState.hubSettings,
      ...ack.hubSettings,
      disabledMcpServers: Array.isArray(ack.hubSettings.disabledMcpServers)
        ? ack.hubSettings.disabledMcpServers
        : [],
      disabledMcpTools: Array.isArray(ack.hubSettings.disabledMcpTools)
        ? ack.hubSettings.disabledMcpTools
        : [],
    };
  }
  if (mcpMaxRoundsInput && typeof mcpState.hubSettings.maxToolRounds === "number") {
    mcpMaxRoundsInput.value = String(mcpState.hubSettings.maxToolRounds);
  }
  updateMcpBadgeCount();
  renderMcpServers();
  return true;
}

function computeEnabledCounts() {
  const disabledServers = new Set(mcpState.hubSettings.disabledMcpServers || []);
  const disabledTools = new Set(mcpState.hubSettings.disabledMcpTools || []);
  let enabledServers = 0;
  const totalServers = mcpState.servers.length;
  let enabledTools = 0;
  let totalTools = 0;

  for (const srv of mcpState.servers) {
    const srvOn = !disabledServers.has(srv.name);
    if (srvOn && srv.connected && !srv.authRequired && !srv.error) enabledServers += 1;
    const tools = Array.isArray(srv.tools) ? srv.tools : [];
    for (const t of tools) {
      const tName = typeof t === "string" ? t : t?.name || "";
      if (!tName) continue;
      totalTools += 1;
      if (srvOn && !disabledTools.has(`${srv.name}:${tName}`)) {
        enabledTools += 1;
      }
    }
  }
  return { enabledServers, totalServers, enabledTools, totalTools };
}

function updateMcpBadgeCount() {
  if (!mcpTabCount) return;
  if (!mcpState.loaded) {
    mcpTabCount.textContent = "…";
    return;
  }
  const c = computeEnabledCounts();
  mcpTabCount.textContent = `${c.enabledServers}/${c.totalServers}`;
  mcpTabCount.title = `${c.enabledServers}/${c.totalServers} 个服务在线且启用 · ${c.enabledTools}/${c.totalTools} 个工具已启用`;
}

async function fetchMcpAdminState() {
  mcpState.loading = true;
  const ack = await sendMcpAdmin("get_state");
  mcpState.loading = false;
  if (!ack || !ack.ok) {
    if (mcpServerList && !mcpState.loaded) {
      mcpServerList.textContent = "";
      const empty = document.createElement("div");
      empty.className = "mcp-empty";
      empty.textContent = ack?.error || "无法从 Hub 获取 MCP 状态，请先确认连接。";
      mcpServerList.appendChild(empty);
    }
    showMcpFeedback(ack?.error || "获取 MCP 状态失败", "err");
    return;
  }
  if (ack.cached) {
    showMcpFeedback("当前显示最近缓存快照（Hub WebSocket 正在重连）", "info");
  } else {
    showMcpFeedback("");
  }
  applyMcpAck(ack);
}

function syncEditorAuthFields() {
  const mode = mcpEditAuthType?.value || "auto";
  if (mcpEditBearerWrap) mcpEditBearerWrap.hidden = !(mode === "auto" || mode === "bearer");
  if (mcpEditScopesWrap) mcpEditScopesWrap.hidden = !(mode === "auto" || mode === "oauth2");
  if (mcpEditHeadersWrap) mcpEditHeadersWrap.hidden = mode !== "headers";
  if (mcpEditReauthBtn) {
    mcpEditReauthBtn.hidden = !(editingExistingServerName && (mode === "auto" || mode === "oauth2"));
  }
}

mcpEditAuthType?.addEventListener("change", syncEditorAuthFields);

mcpEditReauthBtn?.addEventListener("click", async () => {
  if (!editingExistingServerName) return;
  mcpEditReauthBtn.disabled = true;
  const targetName = editingExistingServerName;
  const ack = await sendMcpAdmin("start_oauth", { name: targetName }, true);
  mcpEditReauthBtn.disabled = false;
  if (ack && ack.ok) {
    closeMcpEditor();
    showMcpFeedback(`已打开 "${targetName}" 的 OAuth 2.1 授权标签页。`, "ok");
  } else {
    showMcpFeedback(ack?.error || "启动 OAuth 授权失败", "err");
  }
});

function openMcpEditor(srv = null) {
  if (!mcpEditorCard) return;
  editingExistingServerName = srv ? srv.name : "";
  mcpEditorTitle.textContent = srv ? `编辑 MCP 服务 · ${srv.name}` : "新增远程 MCP 服务";
  mcpEditName.value = srv ? srv.name : "";
  mcpEditUrl.value = srv ? srv.url || "" : "";
  mcpEditAuthType.value = srv ? srv.authType || "auto" : "auto";
  mcpEditBearer.value = "";
  mcpEditBearer.placeholder =
    srv && srv.hasBearerToken ? "已保存 Token（留空保持不变）" : "可选静态 Bearer Token";
  mcpEditScopes.value = srv ? srv.oauthScopes || "" : "";
  mcpEditHeaders.value =
    srv && srv.headers && Object.keys(srv.headers).length > 0
      ? JSON.stringify(srv.headers, null, 2)
      : "";
  syncEditorAuthFields();
  mcpEditorCard.hidden = false;
  mcpEditName.focus();
}

function closeMcpEditor() {
  if (mcpEditorCard) mcpEditorCard.hidden = true;
  editingExistingServerName = "";
}

mcpAddServerBtn?.addEventListener("click", () => {
  if (mcpEditorCard && !mcpEditorCard.hidden && !editingExistingServerName) {
    closeMcpEditor();
  } else {
    openMcpEditor(null);
  }
});

mcpEditCancelBtn?.addEventListener("click", () => closeMcpEditor());

mcpEditSaveBtn?.addEventListener("click", async () => {
  const name = (mcpEditName.value || "").trim();
  const url = (mcpEditUrl.value || "").trim();
  const authType = mcpEditAuthType.value || "auto";
  const bearerToken = (mcpEditBearer.value || "").trim();
  const oauthScopes = (mcpEditScopes.value || "").trim();
  let headers = {};

  if (!name || !url) {
    showMcpFeedback("请填写 MCP 服务名称与 URL。", "err");
    return;
  }
  if (authType === "headers" && (mcpEditHeaders.value || "").trim()) {
    try {
      headers = JSON.parse(mcpEditHeaders.value.trim());
    } catch (_) {
      showMcpFeedback("自定义 HTTP Headers 必须是合法的 JSON 对象。", "err");
      return;
    }
  }

  mcpEditSaveBtn.disabled = true;
  const prevLabel = mcpEditSaveBtn.textContent;
  mcpEditSaveBtn.textContent = "连接中…";
  showMcpFeedback("");

  const action = editingExistingServerName ? "update_server" : "create_server";
  const payload = {
    existingName: editingExistingServerName || undefined,
    name,
    url,
    authType,
    bearerToken,
    headers,
    oauthScopes,
  };
  const ack = await sendMcpAdmin(action, payload);
  mcpEditSaveBtn.disabled = false;
  mcpEditSaveBtn.textContent = prevLabel;

  if (!ack || !ack.ok) {
    showMcpFeedback(ack?.error || "保存 MCP 服务失败。", "err");
    return;
  }
  closeMcpEditor();
  applyMcpAck(ack);
  if (ack.server?.authRequired) {
    showMcpFeedback(`已保存 "${name}"，点击服务卡片上的「去授权」完成 OAuth 登录。`, "info");
  } else {
    showMcpFeedback(`MCP 服务 "${name}" 已保存并同步 (${ack.server?.toolCount || 0} 个工具)。`, "ok");
  }
});

mcpReloadAllBtn?.addEventListener("click", async () => {
  mcpReloadAllBtn.disabled = true;
  mcpReloadAllBtn.classList.add("spinning");
  showMcpFeedback("");
  const ack = await sendMcpAdmin("reload_all");
  mcpReloadAllBtn.disabled = false;
  mcpReloadAllBtn.classList.remove("spinning");
  if (!ack || !ack.ok) {
    showMcpFeedback(ack?.error || "刷新 MCP 服务失败。", "err");
    return;
  }
  applyMcpAck(ack);
  const c = computeEnabledCounts();
  showMcpFeedback(`已刷新全部 MCP 服务（${c.enabledTools}/${c.totalTools} 个工具已启用）。`, "ok");
});

mcpSearchInput?.addEventListener("input", () => {
  renderMcpServers();
});

mcpMaxRoundsInput?.addEventListener("change", async () => {
  const val = Math.max(1, Math.min(100, Number(mcpMaxRoundsInput.value) || 30));
  mcpMaxRoundsInput.value = String(val);
  const ack = await sendMcpAdmin("update_settings", { maxToolRounds: val });
  if (ack && ack.ok) {
    applyMcpAck(ack);
    showMcpFeedback(`AI Studio 单次最大连续工具轮数已更新为 ${val} 轮。`, "ok");
  } else {
    showMcpFeedback(ack?.error || "更新最大工具轮数失败。", "err");
  }
});

async function toggleServerEnabled(serverName, enabled) {
  const set = new Set(mcpState.hubSettings.disabledMcpServers || []);
  if (enabled) set.delete(serverName);
  else set.add(serverName);
  const nextList = Array.from(set);
  mcpState.hubSettings.disabledMcpServers = nextList;
  updateMcpBadgeCount();
  renderMcpServers();
  const ack = await sendMcpAdmin("update_settings", { disabledMcpServers: nextList });
  if (ack && ack.ok) {
    applyMcpAck(ack);
  } else {
    showMcpFeedback(ack?.error || "更新服务启用状态失败。", "err");
    fetchMcpAdminState();
  }
}

async function toggleToolEnabled(serverName, toolName, enabled) {
  const key = `${serverName}:${toolName}`;
  const set = new Set(mcpState.hubSettings.disabledMcpTools || []);
  if (enabled) set.delete(key);
  else set.add(key);
  const nextList = Array.from(set);
  mcpState.hubSettings.disabledMcpTools = nextList;
  updateMcpBadgeCount();
  renderMcpServers();
  const ack = await sendMcpAdmin("update_settings", { disabledMcpTools: nextList });
  if (ack && ack.ok) {
    applyMcpAck(ack);
  } else {
    showMcpFeedback(ack?.error || "更新工具启用状态失败。", "err");
    fetchMcpAdminState();
  }
}

async function batchSetServerTools(srv, enableAll) {
  const tools = Array.isArray(srv.tools) ? srv.tools : [];
  const set = new Set(mcpState.hubSettings.disabledMcpTools || []);
  for (const t of tools) {
    const tName = typeof t === "string" ? t : t?.name || "";
    if (!tName) continue;
    const key = `${srv.name}:${tName}`;
    if (enableAll) set.delete(key);
    else set.add(key);
  }
  const nextList = Array.from(set);
  mcpState.hubSettings.disabledMcpTools = nextList;
  updateMcpBadgeCount();
  renderMcpServers();
  const ack = await sendMcpAdmin("update_settings", { disabledMcpTools: nextList });
  if (ack && ack.ok) {
    applyMcpAck(ack);
  } else {
    showMcpFeedback(ack?.error || "批量更新工具开关失败。", "err");
    fetchMcpAdminState();
  }
}

function renderMcpServers() {
  if (!mcpServerList) return;
  mcpServerList.textContent = "";

  const query = String(mcpSearchInput?.value || "").trim().toLowerCase();
  const disabledServers = new Set(mcpState.hubSettings.disabledMcpServers || []);
  const disabledTools = new Set(mcpState.hubSettings.disabledMcpTools || []);

  if (!Array.isArray(mcpState.servers) || mcpState.servers.length === 0) {
    const empty = document.createElement("div");
    empty.className = "mcp-empty";
    empty.textContent = "暂无已配置的远程 MCP 服务。点击右上角「新增」即可直接添加。";
    mcpServerList.appendChild(empty);
    return;
  }

  let matchedCount = 0;

  for (const srv of mcpState.servers) {
    const rawTools = Array.isArray(srv.tools) ? srv.tools : [];
    const normTools = rawTools
      .map((t) =>
        typeof t === "string"
          ? { name: t, description: "" }
          : { name: t?.name || "", description: t?.description || "" }
      )
      .filter((t) => t.name);

    const serverMatches =
      !query ||
      srv.name.toLowerCase().includes(query) ||
      String(srv.url || "").toLowerCase().includes(query);
    const matchingTools = query
      ? normTools.filter(
          (t) => t.name.toLowerCase().includes(query) || t.description.toLowerCase().includes(query)
        )
      : normTools;

    if (query && !serverMatches && matchingTools.length === 0) {
      continue;
    }
    matchedCount += 1;

    const srvEnabled = !disabledServers.has(srv.name);
    const enabledToolCount = srvEnabled
      ? normTools.filter((t) => !disabledTools.has(`${srv.name}:${t.name}`)).length
      : 0;

    const needsAuth = Boolean(srv.authRequired);
    const hasErr = Boolean(srv.error);
    const canOAuth = srv.authType !== "none" && srv.authType !== "headers" && srv.authType !== "bearer";
    const hasSavedAuth = Boolean(srv.hasOAuthToken || srv.hasBearerToken);
    const isConnected = Boolean(srv.connected) && !needsAuth && !hasErr;
    const showSignInBtn = canOAuth && (needsAuth || (!srv.connected && !hasSavedAuth && !hasErr));
    const isExpanded = expandedToolDrawers.has(srv.name) || (Boolean(query) && matchingTools.length > 0);

    const card = document.createElement("div");
    card.className =
      "mcp-card" +
      (srvEnabled ? "" : " disabled") +
      (isExpanded ? " expanded" : "") +
      (!isConnected && srvEnabled ? " has-issue" : "");

    // Row 1: Clickable Title Header + Right Icon Cluster + M3 Pill Switch
    const top = document.createElement("div");
    top.className = "mcp-card-top";

    const titleBtn = document.createElement("button");
    titleBtn.type = "button";
    titleBtn.className = "mcp-title-btn";
    titleBtn.title = normTools.length > 0 ? "点击展开或收起子工具开关" : srv.url || srv.name;
    titleBtn.addEventListener("click", () => {
      if (normTools.length === 0) return;
      if (expandedToolDrawers.has(srv.name)) expandedToolDrawers.delete(srv.name);
      else expandedToolDrawers.add(srv.name);
      renderMcpServers();
    });

    const chev = document.createElement("span");
    chev.className = "mcp-chev" + (normTools.length === 0 ? " hidden-chev" : "");
    chev.appendChild(makeSvgIcon("chevron"));
    titleBtn.appendChild(chev);

    const dot = document.createElement("span");
    dot.className = "mcp-dot " + (isConnected ? "ok" : showSignInBtn ? "warn" : "err");
    titleBtn.appendChild(dot);

    const nameSpan = document.createElement("span");
    nameSpan.className = "mcp-srv-name";
    nameSpan.textContent = srv.name;
    titleBtn.appendChild(nameSpan);

    const countChip = document.createElement("span");
    countChip.className =
      "mcp-chip" + (isConnected && srvEnabled ? " ok" : showSignInBtn ? " warn" : !isConnected ? " err" : "");
    countChip.textContent = showSignInBtn
      ? "待授权"
      : !isConnected && normTools.length === 0
        ? "离线"
        : `${enabledToolCount}/${normTools.length}`;
    titleBtn.appendChild(countChip);
    top.appendChild(titleBtn);

    const rightCluster = document.createElement("div");
    rightCluster.className = "mcp-right-cluster";

    const reloadBtn = document.createElement("button");
    reloadBtn.type = "button";
    reloadBtn.className = "icon-btn sm";
    reloadBtn.title = "重新连接并刷新工具";
    reloadBtn.appendChild(makeSvgIcon("refresh"));
    reloadBtn.addEventListener("click", async () => {
      reloadBtn.disabled = true;
      reloadBtn.classList.add("spinning");
      const ack = await sendMcpAdmin("reload_server", { name: srv.name });
      reloadBtn.disabled = false;
      reloadBtn.classList.remove("spinning");
      if (ack && ack.ok) {
        applyMcpAck(ack);
        showMcpFeedback(`"${srv.name}" 已刷新 (${ack.server?.toolCount || 0} 个工具)。`, "ok");
      } else {
        showMcpFeedback(ack?.error || `重连 "${srv.name}" 失败。`, "err");
      }
    });
    rightCluster.appendChild(reloadBtn);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "icon-btn sm";
    editBtn.title = "编辑服务配置 / 重新授权";
    editBtn.appendChild(makeSvgIcon("edit"));
    editBtn.addEventListener("click", () => openMcpEditor(srv));
    rightCluster.appendChild(editBtn);

    const confirmingDelete = pendingDeleteConfirms.has(srv.name);
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    if (confirmingDelete) {
      delBtn.className = "mini-btn xs danger";
      delBtn.textContent = "确认删除";
    } else {
      delBtn.className = "icon-btn sm danger-hover";
      delBtn.title = "删除此 MCP 服务";
      delBtn.appendChild(makeSvgIcon("trash"));
    }
    delBtn.addEventListener("click", async () => {
      if (!pendingDeleteConfirms.has(srv.name)) {
        const timer = setTimeout(() => {
          pendingDeleteConfirms.delete(srv.name);
          renderMcpServers();
        }, 3500);
        pendingDeleteConfirms.set(srv.name, timer);
        renderMcpServers();
        return;
      }
      clearTimeout(pendingDeleteConfirms.get(srv.name));
      pendingDeleteConfirms.delete(srv.name);
      delBtn.disabled = true;
      const ack = await sendMcpAdmin("delete_server", { name: srv.name });
      if (ack && ack.ok) {
        expandedToolDrawers.delete(srv.name);
        applyMcpAck(ack);
        showMcpFeedback(`已删除 MCP 服务 "${srv.name}"。`, "ok");
      } else {
        showMcpFeedback(ack?.error || `删除 "${srv.name}" 失败。`, "err");
        renderMcpServers();
      }
    });
    rightCluster.appendChild(delBtn);

    const srvSwitch = makeM3Switch(
      srvEnabled,
      false,
      srvEnabled ? "点击停用此 MCP 服务" : "点击启用此 MCP 服务"
    );
    srvSwitch.addEventListener("click", () => {
      toggleServerEnabled(srv.name, !isSwitchChecked(srvSwitch));
    });
    rightCluster.appendChild(srvSwitch);

    top.appendChild(rightCluster);
    card.appendChild(top);

    // Row 2: Explicit Auth Status + Short Host/Path
    const metaRow = document.createElement("div");
    metaRow.className = "mcp-meta-row";

    const authStatus = document.createElement("span");
    if (!srvEnabled) {
      authStatus.className = "mcp-auth-status muted";
      authStatus.textContent = "已停用";
    } else if (isConnected) {
      authStatus.className = "mcp-auth-status ok";
      authStatus.appendChild(makeSvgIcon("check", "ui-svg xs"));
      const txt = document.createElement("span");
      txt.textContent = srv.hasOAuthToken
        ? "OAuth 已授权"
        : srv.hasBearerToken
          ? "Token 已认证"
          : srv.authType === "headers"
            ? "Headers 已连接"
            : "已连接";
      authStatus.appendChild(txt);
    } else if (showSignInBtn) {
      authStatus.className = "mcp-auth-status warn";
      authStatus.textContent = "未完成 OAuth 授权";
    } else {
      authStatus.className = "mcp-auth-status err";
      authStatus.textContent = "连接失败";
    }
    metaRow.appendChild(authStatus);

    const shortUrl = formatShortUrl(srv.url);
    if (shortUrl) {
      const urlLine = document.createElement("span");
      urlLine.className = "mcp-srv-url";
      urlLine.textContent = shortUrl;
      urlLine.title = srv.url || "";
      metaRow.appendChild(urlLine);
    }
    card.appendChild(metaRow);

    // Conditional Auth / Error Banner ONLY when unauthorized or errored
    if (showSignInBtn || (!isConnected && hasErr)) {
      const callout = document.createElement("div");
      callout.className = "mcp-callout " + (showSignInBtn ? "warn" : "err");

      const msgEl = document.createElement("span");
      msgEl.className = "mcp-callout-msg";
      msgEl.textContent = showSignInBtn
        ? "需要完成 OAuth 2.1 登录以加载该服务的工具"
        : String(srv.error || "连接远程 MCP 服务失败");
      callout.appendChild(msgEl);

      if (showSignInBtn) {
        const oauthBtn = document.createElement("button");
        oauthBtn.type = "button";
        oauthBtn.className = "mini-btn xs primary";
        oauthBtn.style.borderRadius = "999px";
        oauthBtn.style.height = "25px";
        oauthBtn.style.padding = "0 9px";
        oauthBtn.appendChild(makeSvgIcon("key", "ui-svg xs"));
        const lbl = document.createElement("span");
        lbl.textContent = "去授权";
        oauthBtn.appendChild(lbl);
        oauthBtn.addEventListener("click", async () => {
          oauthBtn.disabled = true;
          const ack = await sendMcpAdmin("start_oauth", { name: srv.name }, true);
          oauthBtn.disabled = false;
          if (!ack || !ack.ok) {
            showMcpFeedback(ack?.error || `启动 "${srv.name}" OAuth 授权失败。`, "err");
          } else {
            showMcpFeedback(`已打开 "${srv.name}" OAuth 授权页，完成后自动生效。`, "ok");
          }
        });
        callout.appendChild(oauthBtn);
      }
      card.appendChild(callout);
    }

    // Expandable Per-Tool Drawer
    if (isExpanded && normTools.length > 0) {
      const drawer = document.createElement("div");
      drawer.className = "mcp-tools-drawer";

      const bar = document.createElement("div");
      bar.className = "mcp-tools-bar";
      const barInfo = document.createElement("span");
      barInfo.textContent = query
        ? `匹配 ${matchingTools.length}/${normTools.length} 个工具`
        : `工具列表 (${enabledToolCount}/${normTools.length} 已启用)`;
      bar.appendChild(barInfo);

      const batchWrap = document.createElement("div");
      batchWrap.style.display = "flex";
      batchWrap.style.gap = "4px";

      const allOnBtn = document.createElement("button");
      allOnBtn.type = "button";
      allOnBtn.className = "mini-btn xs";
      allOnBtn.textContent = "全开";
      allOnBtn.addEventListener("click", () => batchSetServerTools(srv, true));

      const allOffBtn = document.createElement("button");
      allOffBtn.type = "button";
      allOffBtn.className = "mini-btn xs";
      allOffBtn.textContent = "全关";
      allOffBtn.addEventListener("click", () => batchSetServerTools(srv, false));

      batchWrap.appendChild(allOnBtn);
      batchWrap.appendChild(allOffBtn);
      bar.appendChild(batchWrap);
      drawer.appendChild(bar);

      const toolsList = document.createElement("div");
      toolsList.className = "mcp-tools-list";
      const displayTools = query && matchingTools.length > 0 ? matchingTools : normTools;

      for (const tool of displayTools) {
        const row = document.createElement("div");
        row.className = "mcp-tool-row";

        const info = document.createElement("div");
        info.className = "mcp-tool-info";
        info.title = tool.description ? `${tool.name}\n${tool.description}` : tool.name;

        const tNameEl = document.createElement("div");
        tNameEl.className = "mcp-tool-name";
        tNameEl.textContent = tool.name;
        info.appendChild(tNameEl);

        if (tool.description) {
          const tDescEl = document.createElement("div");
          tDescEl.className = "mcp-tool-desc";
          tDescEl.textContent = tool.description;
          info.appendChild(tDescEl);
        }
        row.appendChild(info);

        const toolEnabled = srvEnabled && !disabledTools.has(`${srv.name}:${tool.name}`);
        const tSwitch = makeM3Switch(toolEnabled, true);
        tSwitch.disabled = !srvEnabled;
        tSwitch.addEventListener("click", () => {
          if (!srvEnabled) return;
          toggleToolEnabled(srv.name, tool.name, !isSwitchChecked(tSwitch));
        });
        row.appendChild(tSwitch);
        toolsList.appendChild(row);
      }

      drawer.appendChild(toolsList);
      card.appendChild(drawer);
    }

    mcpServerList.appendChild(card);
  }

  if (matchedCount === 0) {
    const empty = document.createElement("div");
    empty.className = "mcp-empty";
    empty.textContent = `未找到匹配 "${query}" 的 MCP 服务或工具。`;
    mcpServerList.appendChild(empty);
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "mcp_state_push") {
    applyMcpAck({ ok: true, mcpServers: msg.mcpServers, hubSettings: msg.hubSettings });
  }
});

// Existing Tab 1 Actions
runTabMcpBtn?.addEventListener("click", () => {
  runTabMcpBtn.disabled = true;
  const prev = runTabMcpLabel ? runTabMcpLabel.textContent : "Run Draft (MCP)";
  if (runTabMcpLabel) runTabMcpLabel.textContent = "Dispatching…";
  chrome.runtime.sendMessage({ type: "popup_run_active_tab_mcp" }, (res) => {
    if (res && res.ok) {
      if (runTabMcpLabel) runTabMcpLabel.textContent = "Running";
      setTimeout(() => window.close(), 650);
    } else {
      runTabMcpBtn.disabled = false;
      if (runTabMcpLabel) runTabMcpLabel.textContent = prev;
      tabInfo.textContent = res?.error || "Open a Gemini or AI Studio tab and type a prompt first.";
    }
  });
});

compactTabBtn?.addEventListener("click", () => {
  compactTabBtn.disabled = true;
  const prev = compactTabLabel ? compactTabLabel.textContent : "Compact";
  if (compactTabLabel) compactTabLabel.textContent = "Compacting…";
  chrome.runtime.sendMessage({ type: "popup_compact_active_tab" }, (res) => {
    if (res && res.ok) {
      if (compactTabLabel) compactTabLabel.textContent = "Started";
      setTimeout(() => window.close(), 650);
    } else {
      compactTabBtn.disabled = false;
      if (compactTabLabel) compactTabLabel.textContent = prev;
      tabInfo.textContent = res?.error || "Open an active AI Studio conversation tab first.";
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
    return "http:" + "//" + "127.0" + ".0.1:8787/";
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
  setSwitchChecked(enabledSwitch, settings.enabled !== false);
  setSwitchChecked(directInterceptSwitch, settings.directIntercept !== false);
  setSwitchChecked(bridgeChatUiSwitch, settings.bridgeChatUi !== false);
  setSwitchChecked(wideBuildChatSwitch, settings.wideBuildChat !== false);

  pinnedTabSelect.innerHTML = '<option value="">Auto-select active provider tab</option>';
  for (const t of tabs || []) {
    const opt = document.createElement("option");
    opt.value = String(t.tabId);
    const provTag = t.provider === "gemini" ? "Gemini" : t.mode === "apps" ? "Studio·Build" : "Studio·Chat";
    opt.textContent = `[${provTag}] ${(t.model || t.title || t.url).slice(0, 34)}`;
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
    const provName =
      targetTab.provider === "gemini"
        ? "Gemini Web"
        : targetTab.mode === "apps"
          ? "AI Studio · Build"
          : "AI Studio · Chat";
    const acctStr = targetTab.accountEmail ? ` (${targetTab.accountEmail})` : "";
    const warnings = [];
    if (targetTab.temporaryChat) warnings.push("Temporary chat active");
    if (targetTab.legacyMcpDetected) warnings.push("Legacy MCP extension detected");
    const warnLine = warnings.length > 0 ? `\nNotice: ${warnings.join(" · ")}` : "";
    tabInfo.textContent = `Provider: ${provName}${acctStr}\nModel: ${targetTab.model || "Default"} (${targetTab.subMode || "-"})\nComposer: ${targetTab.ready ? "Ready" : "Not found"} | ${targetTab.url}${warnLine}`;
  } else {
    tabInfo.textContent = "No active tab open yet (a background tab opens automatically when you send a prompt).";
  }

  if (wsConnected && !mcpState.loaded && !mcpState.loading) {
    fetchMcpAdminState();
  }
}

chrome.runtime.sendMessage({ type: "popup_get_state" }, renderState);

enabledSwitch?.addEventListener("click", () => {
  setSwitchChecked(enabledSwitch, !isSwitchChecked(enabledSwitch));
});

directInterceptSwitch?.addEventListener("click", () => {
  const next = !isSwitchChecked(directInterceptSwitch);
  setSwitchChecked(directInterceptSwitch, next);
  chrome.runtime.sendMessage({ type: "content_toggle_intercept", enabled: next }, () => {
    chrome.runtime.sendMessage({ type: "popup_get_state" }, renderState);
  });
});

bridgeChatUiSwitch?.addEventListener("click", () => {
  const next = !isSwitchChecked(bridgeChatUiSwitch);
  setSwitchChecked(bridgeChatUiSwitch, next);
  chrome.runtime.sendMessage({ type: "content_toggle_bridge_ui", enabled: next });
});

wideBuildChatSwitch?.addEventListener("click", () => {
  const next = !isSwitchChecked(wideBuildChatSwitch);
  setSwitchChecked(wideBuildChatSwitch, next);
  chrome.runtime.sendMessage({ type: "content_toggle_wide_build", enabled: next });
});

saveBtn.addEventListener("click", () => {
  const pinnedVal = pinnedTabSelect.value ? Number(pinnedTabSelect.value) : null;
  saveBtn.textContent = "Reconnecting…";
  chrome.runtime.sendMessage(
    {
      type: "popup_save_settings",
      hubWsUrl: hubWsUrlInput.value,
      bridgeToken: bridgeTokenInput.value,
      enabled: isSwitchChecked(enabledSwitch),
      directIntercept: isSwitchChecked(directInterceptSwitch),
      bridgeChatUi: isSwitchChecked(bridgeChatUiSwitch),
      wideBuildChat: isSwitchChecked(wideBuildChatSwitch),
      pinnedTabId: pinnedVal,
    },
    () => {
      setTimeout(() => {
        saveBtn.textContent = "Save & Reconnect";
        mcpState.loaded = false;
        chrome.runtime.sendMessage({ type: "popup_get_state" }, renderState);
      }, 450);
    }
  );
});

openWebBtn.addEventListener("click", () => {
  const url = deriveWebUrl(hubWsUrlInput.value, bridgeTokenInput.value);
  chrome.tabs.create({ url });
});
