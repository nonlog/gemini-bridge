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
const mcpEditCancelBtn = document.getElementById("mcpEditCancelBtn");
const mcpEditSaveBtn = document.getElementById("mcpEditSaveBtn");
const mcpServerList = document.getElementById("mcpServerList");
const mcpMaxRoundsInput = document.getElementById("mcpMaxRoundsInput");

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
  if (!msg) {
    mcpFeedbackBar.hidden = true;
    mcpFeedbackBar.textContent = "";
    return;
  }
  mcpFeedbackBar.hidden = false;
  mcpFeedbackBar.className = "mcp-feedback" + (tone === "err" ? " err" : tone === "ok" ? " ok" : "");
  mcpFeedbackBar.textContent = String(msg);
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
  let totalServers = mcpState.servers.length;
  let enabledTools = 0;
  let totalTools = 0;

  for (const srv of mcpState.servers) {
    const srvOn = !disabledServers.has(srv.name);
    if (srvOn && srv.connected) enabledServers += 1;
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
  mcpTabCount.title = `${c.enabledServers}/${c.totalServers} 个服务在线且启用 · ${c.enabledTools}/${c.totalTools} 个工具启用`;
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
}

mcpEditAuthType?.addEventListener("change", syncEditorAuthFields);

function openMcpEditor(srv = null) {
  if (!mcpEditorCard) return;
  editingExistingServerName = srv ? srv.name : "";
  mcpEditorTitle.textContent = srv ? `编辑 MCP 服务: ${srv.name}` : "新增远程 MCP 服务";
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
    showMcpFeedback(`已保存 "${name}"，该服务需要点击 🔑 授权 完成 OAuth 登录。`, "info");
  } else {
    showMcpFeedback(`✓ MCP 服务 "${name}" 已保存并同步 (${ack.server?.toolCount || 0} 个工具)。`, "ok");
  }
});

mcpReloadAllBtn?.addEventListener("click", async () => {
  mcpReloadAllBtn.disabled = true;
  const prev = mcpReloadAllBtn.textContent;
  mcpReloadAllBtn.textContent = "刷新中…";
  showMcpFeedback("");
  const ack = await sendMcpAdmin("reload_all");
  mcpReloadAllBtn.disabled = false;
  mcpReloadAllBtn.textContent = prev;
  if (!ack || !ack.ok) {
    showMcpFeedback(ack?.error || "刷新 MCP 服务失败。", "err");
    return;
  }
  applyMcpAck(ack);
  const c = computeEnabledCounts();
  showMcpFeedback(`✓ 已刷新全部 MCP 服务（${c.enabledTools}/${c.totalTools} 个工具已启用）。`, "ok");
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
    showMcpFeedback(`✓ AI Studio 单次最大连续工具轮数已更新为 ${val} 轮。`, "ok");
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
    empty.textContent = "暂无已配置的远程 MCP 服务。点击右上角「＋ 新增」即可直接添加，无需打开网页端。";
    mcpServerList.appendChild(empty);
    return;
  }

  let matchedCount = 0;

  for (const srv of mcpState.servers) {
    const rawTools = Array.isArray(srv.tools) ? srv.tools : [];
    const normTools = rawTools
      .map((t) => (typeof t === "string" ? { name: t, description: "" } : { name: t?.name || "", description: t?.description || "" }))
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
    const enabledToolCount = normTools.filter((t) => !disabledTools.has(`${srv.name}:${t.name}`)).length;

    const card = document.createElement("div");
    card.className = "mcp-card" + (srvEnabled ? "" : " disabled");

    // Top row: dot + name + auth badge + tool count + switch
    const top = document.createElement("div");
    top.className = "mcp-card-top";

    const titleWrap = document.createElement("div");
    titleWrap.className = "mcp-srv-title";

    const dot = document.createElement("span");
    dot.className =
      "mcp-dot " + (srv.connected ? "ok" : srv.authRequired ? "warn" : "err");
    dot.title = srv.connected ? "已连接" : srv.authRequired ? "需要 OAuth 授权" : "连接异常";
    titleWrap.appendChild(dot);

    const nameSpan = document.createElement("span");
    nameSpan.className = "mcp-srv-name";
    nameSpan.textContent = srv.name;
    titleWrap.appendChild(nameSpan);

    const authChip = document.createElement("span");
    authChip.className = "mcp-chip";
    authChip.textContent =
      srv.authRequired
        ? "需授权"
        : srv.hasOAuthToken || srv.authType === "oauth2"
          ? "OAuth"
          : srv.hasBearerToken || srv.authType === "bearer"
            ? "Bearer"
            : srv.authType === "headers"
              ? "Headers"
              : "MCP";
    titleWrap.appendChild(authChip);

    const countChip = document.createElement("span");
    countChip.className = "mcp-chip";
    countChip.textContent = `${enabledToolCount}/${normTools.length}`;
    countChip.title = `已启用 ${enabledToolCount} / 共 ${normTools.length} 个工具`;
    titleWrap.appendChild(countChip);

    top.appendChild(titleWrap);

    const srvToggle = document.createElement("input");
    srvToggle.type = "checkbox";
    srvToggle.checked = srvEnabled;
    srvToggle.title = srvEnabled ? "点击停用此 MCP 服务" : "点击启用此 MCP 服务";
    srvToggle.addEventListener("change", () => {
      toggleServerEnabled(srv.name, srvToggle.checked);
    });
    top.appendChild(srvToggle);
    card.appendChild(top);

    const urlLine = document.createElement("div");
    urlLine.className = "mcp-srv-url";
    urlLine.textContent = srv.url || "";
    urlLine.title = srv.url || "";
    card.appendChild(urlLine);

    if (srv.error && !srv.connected) {
      const errLine = document.createElement("div");
      errLine.className = "mcp-srv-err";
      errLine.textContent = srv.authRequired ? "🔒 需要 OAuth 2.1 登录授权" : `⚠️ ${srv.error}`;
      card.appendChild(errLine);
    }

    // Action Buttons Row
    const acts = document.createElement("div");
    acts.className = "mcp-card-actions";

    const isExpanded = expandedToolDrawers.has(srv.name) || (Boolean(query) && matchingTools.length > 0);
    if (normTools.length > 0) {
      const toolsBtn = document.createElement("button");
      toolsBtn.type = "button";
      toolsBtn.className = "mini-btn";
      toolsBtn.textContent = `${isExpanded ? "▾" : "▸"} 工具 (${enabledToolCount}/${normTools.length})`;
      toolsBtn.addEventListener("click", () => {
        if (expandedToolDrawers.has(srv.name)) expandedToolDrawers.delete(srv.name);
        else expandedToolDrawers.add(srv.name);
        renderMcpServers();
      });
      acts.appendChild(toolsBtn);
    }

    if (srv.authRequired || srv.authType === "oauth2" || srv.hasOAuthToken || srv.authType === "auto") {
      const oauthBtn = document.createElement("button");
      oauthBtn.type = "button";
      oauthBtn.className = "mini-btn" + (srv.authRequired ? " warn" : "");
      oauthBtn.textContent = srv.authRequired ? "🔑 立即授权" : "🔑 重新授权";
      oauthBtn.addEventListener("click", async () => {
        oauthBtn.disabled = true;
        const prev = oauthBtn.textContent;
        oauthBtn.textContent = "打开授权页…";
        const ack = await sendMcpAdmin("start_oauth", { name: srv.name }, true);
        oauthBtn.disabled = false;
        oauthBtn.textContent = prev;
        if (!ack || !ack.ok) {
          showMcpFeedback(ack?.error || `启动 "${srv.name}" OAuth 授权失败。`, "err");
        } else {
          showMcpFeedback(`已在新标签页打开 "${srv.name}" OAuth 授权，完成后将自动生效。`, "ok");
        }
      });
      acts.appendChild(oauthBtn);
    }

    const reloadBtn = document.createElement("button");
    reloadBtn.type = "button";
    reloadBtn.className = "mini-btn";
    reloadBtn.textContent = "↻ 重连";
    reloadBtn.addEventListener("click", async () => {
      reloadBtn.disabled = true;
      reloadBtn.textContent = "重连中…";
      const ack = await sendMcpAdmin("reload_server", { name: srv.name });
      reloadBtn.disabled = false;
      reloadBtn.textContent = "↻ 重连";
      if (ack && ack.ok) {
        applyMcpAck(ack);
        showMcpFeedback(`✓ "${srv.name}" 已刷新 (${ack.server?.toolCount || 0} 个工具)。`, "ok");
      } else {
        showMcpFeedback(ack?.error || `重连 "${srv.name}" 失败。`, "err");
      }
    });
    acts.appendChild(reloadBtn);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "mini-btn";
    editBtn.textContent = "✎ 编辑";
    editBtn.addEventListener("click", () => openMcpEditor(srv));
    acts.appendChild(editBtn);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    const confirmingDelete = pendingDeleteConfirms.has(srv.name);
    delBtn.className = "mini-btn" + (confirmingDelete ? " danger" : "");
    delBtn.textContent = confirmingDelete ? "确认删除?" : "🗑";
    delBtn.title = "删除此 MCP 服务";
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
      delBtn.textContent = "删除中…";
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
    acts.appendChild(delBtn);

    card.appendChild(acts);

    // Expandable Per-Tool Drawer
    if (isExpanded && normTools.length > 0) {
      const drawer = document.createElement("div");
      drawer.className = "mcp-tools-drawer";

      const bar = document.createElement("div");
      bar.className = "mcp-tools-bar";
      const barInfo = document.createElement("span");
      barInfo.textContent = query
        ? `匹配 ${matchingTools.length}/${normTools.length} 个工具`
        : `工具列表 (${enabledToolCount}/${normTools.length} 启用)`;
      bar.appendChild(barInfo);

      const batchWrap = document.createElement("div");
      batchWrap.style.display = "flex";
      batchWrap.style.gap = "4px";

      const allOnBtn = document.createElement("button");
      allOnBtn.type = "button";
      allOnBtn.className = "mini-btn";
      allOnBtn.style.height = "21px";
      allOnBtn.style.padding = "0 6px";
      allOnBtn.style.fontSize = "10.5px";
      allOnBtn.textContent = "全开";
      allOnBtn.addEventListener("click", () => batchSetServerTools(srv, true));

      const allOffBtn = document.createElement("button");
      allOffBtn.type = "button";
      allOffBtn.className = "mini-btn";
      allOffBtn.style.height = "21px";
      allOffBtn.style.padding = "0 6px";
      allOffBtn.style.fontSize = "10.5px";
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

        const tSwitch = document.createElement("input");
        tSwitch.type = "checkbox";
        tSwitch.checked = !disabledTools.has(`${srv.name}:${tool.name}`);
        tSwitch.addEventListener("change", () => {
          toggleToolEnabled(srv.name, tool.name, tSwitch.checked);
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
    if (targetTab.temporaryChat) warnings.push("⚠️ Temporary chat active");
    if (targetTab.legacyMcpDetected) warnings.push("⚠️ Legacy MCP extension detected");
    const warnLine = warnings.length > 0 ? `\n${warnings.join(" · ")}` : "";
    tabInfo.textContent = `Provider: ${provName}${acctStr}\nModel: ${targetTab.model || "Default"} (${targetTab.subMode || "-"})\nComposer: ${targetTab.ready ? "Ready" : "Not found"} | ${targetTab.url}${warnLine}`;
  } else {
    tabInfo.textContent = "No active tab open yet (a background tab opens automatically when you send a prompt).";
  }

  if (wsConnected && !mcpState.loaded && !mcpState.loading) {
    fetchMcpAdminState();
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
