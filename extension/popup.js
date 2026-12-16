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

const IS_ZH = isZhLocale();
function t(zh, en) {
  return IS_ZH ? zh : en;
}

const STATIC_I18N = {
  checking: ["检测中", "Checking"],
  tabConn: ["页面与连接", "Connection"],
  tabMcp: ["MCP 管理", "MCP"],
  checkingTabs: ["正在检测 Gemini 与 AI Studio 标签页…", "Checking Gemini & AI Studio tabs…"],
  lblHubWsUrl: ["Hub WebSocket 地址", "Hub WebSocket URL"],
  lblBridgeToken: ["访问令牌 (BRIDGE_TOKEN)", "Access Token (BRIDGE_TOKEN)"],
  phBridgeToken: ["公网 Hub 必填", "Required for public Hub"],
  lblPinnedTab: ["目标 Gemini / AI Studio 标签页", "Target Gemini / AI Studio Tab"],
  optAutoTab: ["自动选择最近活跃标签页", "Auto-select most recent active tab"],
  swEnabled: ["启用远程桥接", "Enable remote bridge"],
  swDirectIntercept: ["AI Studio：回车 / 发送直连 MCP", "AI Studio: Enter / Send uses MCP"],
  swBridgeChatUi: ["AI Studio：启用 Bridge UI 视图", "AI Studio: Bridge Chat UI (1:1 Web)"],
  swWideBuildChat: ["AI Studio Build：宽屏对话（隐藏预览）", "AI Studio Build: Wide Chat (hide Preview)"],
  swNotifyOnComplete: ["任务完成时发送桌面通知（仅最终回复）", "Desktop notification on task finish"],
  lblTabGroupMode: ["远程会话标签页归类模式", "Remote Session Tab Grouping"],
  optTabGroupShared: ["共享折叠 Bridge 标签组（默认）", "Shared collapsed \"Bridge\" tab group (default)"],
  optTabGroupWindow: ["独立 Bridge 窗口", "Dedicated \"Bridge\" window"],
  optTabGroupNone: ["不分组", "No grouping"],
  btnRunDraft: ["执行草稿 (MCP)", "Run Draft (MCP)"],
  btnCompact: ["压缩上下文", "Compact"],
  tipCompact: ["压缩当前 AI Studio 会话并在新标签页接续 (/compact)", "Compact current AI Studio conversation into a fresh window (/compact)"],
  btnOpenWeb: ["打开工作台", "Open Workspace"],
  btnSaveReconnect: ["保存并重连", "Save & Reconnect"],
  phMcpSearch: ["搜索服务、工具名或功能描述…", "Search servers, tools, or descriptions…"],
  tipMcpReloadAll: ["刷新全部 MCP 服务与工具列表", "Refresh all MCP servers & tools"],
  ariaMcpReloadAll: ["刷新全部", "Refresh all"],
  btnAdd: ["新增", "Add"],
  edTitleAdd: ["新增远程 MCP 服务", "Add Remote MCP Server"],
  lblMcpName: ["服务名称（仅限字母/数字/._-，如 executor）", "Server Name (letters, digits, ._- e.g. executor)"],
  lblMcpUrl: ["远程 MCP HTTP / Streamable / SSE 地址", "Remote MCP HTTP / Streamable / SSE URL"],
  lblMcpAuth: ["认证方式", "Authentication"],
  optAuthAuto: ["自动探测 (OAuth 2.1 / Bearer)", "Auto-detect (OAuth 2.1 / Bearer)"],
  optAuthOauth: ["OAuth 2.1 网页登录 (PKCE)", "OAuth 2.1 Browser Sign-in (PKCE)"],
  optAuthBearer: ["静态 Bearer Token", "Static Bearer Token"],
  optAuthHeaders: ["自定义 HTTP Headers (JSON)", "Custom HTTP Headers (JSON)"],
  optAuthNone: ["无认证（公开接口）", "No Auth (Public Endpoint)"],
  lblMcpBearer: ["Bearer Token（留空保留原值或使用 OAuth）", "Bearer Token (leave blank to keep existing or use OAuth)"],
  phMcpBearer: ["可选静态 Bearer Token", "Optional static Bearer Token"],
  lblMcpScopes: ["OAuth Scopes（留空自动从 .well-known 发现）", "OAuth Scopes (blank = auto-discover from .well-known)"],
  phMcpScopes: ["例如 mcp offline_access", "e.g. mcp offline_access"],
  lblMcpHeaders: ["自定义 HTTP Headers (JSON)", "Custom HTTP Headers (JSON)"],
  btnReauth: ["重新 OAuth 授权", "Re-authorize OAuth"],
  btnCancel: ["取消", "Cancel"],
  btnSaveConnect: ["保存并连接", "Save & Connect"],
  mcpLoading: ["正在读取 MCP 服务列表…", "Loading MCP servers…"],
  lblMaxRounds: ["AI Studio 单次最大连续工具轮数", "Max consecutive tool rounds in AI Studio"],
};

function applyStaticPopupI18n() {
  document.documentElement.lang = IS_ZH ? "zh-CN" : "en";
  for (const el of document.querySelectorAll("[data-i18n]")) {
    const pair = STATIC_I18N[el.getAttribute("data-i18n")];
    if (pair) el.textContent = IS_ZH ? pair[0] : pair[1];
  }
  for (const el of document.querySelectorAll("[data-i18n-placeholder]")) {
    const pair = STATIC_I18N[el.getAttribute("data-i18n-placeholder")];
    if (pair) el.setAttribute("placeholder", IS_ZH ? pair[0] : pair[1]);
  }
  for (const el of document.querySelectorAll("[data-i18n-title]")) {
    const pair = STATIC_I18N[el.getAttribute("data-i18n-title")];
    if (pair) el.setAttribute("title", IS_ZH ? pair[0] : pair[1]);
  }
  for (const el of document.querySelectorAll("[data-i18n-aria]")) {
    const pair = STATIC_I18N[el.getAttribute("data-i18n-aria")];
    if (pair) el.setAttribute("aria-label", IS_ZH ? pair[0] : pair[1]);
  }
}

applyStaticPopupI18n();

const wsBadge = document.getElementById("wsBadge");
const tabInfo = document.getElementById("tabInfo");
const hubWsUrlInput = document.getElementById("hubWsUrl");
const bridgeTokenInput = document.getElementById("bridgeToken");
const pinnedTabSelect = document.getElementById("pinnedTab");
const enabledSwitch = document.getElementById("enabled");
const directInterceptSwitch = document.getElementById("directIntercept");
const bridgeChatUiSwitch = document.getElementById("bridgeChatUi");
const wideBuildChatSwitch = document.getElementById("wideBuildChat");
const notifyOnCompleteSwitch = document.getElementById("notifyOnComplete");
const tabGroupModeSelect = document.getElementById("tabGroupMode");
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
        resolve(res || { ok: false, error: t("未收到后台服务响应。", "No response from background service.") });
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
  mcpTabCount.title = t(
    `${c.enabledServers}/${c.totalServers} 个服务在线且启用 · ${c.enabledTools}/${c.totalTools} 个工具已启用`,
    `${c.enabledServers}/${c.totalServers} servers online & enabled · ${c.enabledTools}/${c.totalTools} tools enabled`
  );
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
      empty.textContent = ack?.error || t("无法从 Hub 获取 MCP 状态，请先确认连接。", "Unable to load MCP state from Hub. Check connection first.");
      mcpServerList.appendChild(empty);
    }
    showMcpFeedback(ack?.error || t("获取 MCP 状态失败", "Failed to load MCP state"), "err");
    return;
  }
  if (ack.cached) {
    showMcpFeedback(t("当前显示最近缓存快照（Hub WebSocket 正在重连）", "Showing cached snapshot (Hub WebSocket reconnecting)"), "info");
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
    showMcpFeedback(
      t(`已打开 "${targetName}" 的 OAuth 2.1 授权标签页。`, `Opened OAuth 2.1 sign-in tab for "${targetName}".`),
      "ok"
    );
  } else {
    showMcpFeedback(ack?.error || t("启动 OAuth 授权失败", "Failed to start OAuth sign-in"), "err");
  }
});

function openMcpEditor(srv = null) {
  if (!mcpEditorCard) return;
  editingExistingServerName = srv ? srv.name : "";
  mcpEditorTitle.textContent = srv
    ? t(`编辑 MCP 服务 · ${srv.name}`, `Edit MCP Server · ${srv.name}`)
    : t("新增远程 MCP 服务", "Add Remote MCP Server");
  mcpEditName.value = srv ? srv.name : "";
  mcpEditUrl.value = srv ? srv.url || "" : "";
  mcpEditAuthType.value = srv ? srv.authType || "auto" : "auto";
  mcpEditBearer.value = "";
  mcpEditBearer.placeholder =
    srv && srv.hasBearerToken
      ? t("已保存 Token（留空保持不变）", "Token saved (leave blank to keep)")
      : t("可选静态 Bearer Token", "Optional static Bearer Token");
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
    showMcpFeedback(t("请填写 MCP 服务名称与 URL。", "Please enter server name and URL."), "err");
    return;
  }
  if (authType === "headers" && (mcpEditHeaders.value || "").trim()) {
    try {
      headers = JSON.parse(mcpEditHeaders.value.trim());
    } catch (_) {
      showMcpFeedback(t("自定义 HTTP Headers 必须是合法的 JSON 对象。", "Custom HTTP Headers must be a valid JSON object."), "err");
      return;
    }
  }

  mcpEditSaveBtn.disabled = true;
  const prevLabel = mcpEditSaveBtn.textContent;
  mcpEditSaveBtn.textContent = t("连接中…", "Connecting…");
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
    showMcpFeedback(ack?.error || t("保存 MCP 服务失败。", "Failed to save MCP server."), "err");
    return;
  }
  closeMcpEditor();
  applyMcpAck(ack);
  if (ack.server?.authRequired) {
    showMcpFeedback(
      t(
        `已保存 "${name}"，点击服务卡片上的「去授权」完成 OAuth 登录。`,
        `Saved "${name}". Click "Sign in" on the server card to finish OAuth.`
      ),
      "info"
    );
  } else {
    showMcpFeedback(
      t(
        `MCP 服务 "${name}" 已保存并同步 (${ack.server?.toolCount || 0} 个工具)。`,
        `Saved & synced "${name}" (${ack.server?.toolCount || 0} tools).`
      ),
      "ok"
    );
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
    showMcpFeedback(ack?.error || t("刷新 MCP 服务失败。", "Failed to refresh MCP servers."), "err");
    return;
  }
  applyMcpAck(ack);
  const c = computeEnabledCounts();
  showMcpFeedback(
    t(
      `已刷新全部 MCP 服务（${c.enabledTools}/${c.totalTools} 个工具已启用）。`,
      `Refreshed all MCP servers (${c.enabledTools}/${c.totalTools} tools enabled).`
    ),
    "ok"
  );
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
    showMcpFeedback(
      t(
        `AI Studio 单次最大连续工具轮数已更新为 ${val} 轮。`,
        `Max consecutive tool rounds updated to ${val}.`
      ),
      "ok"
    );
  } else {
    showMcpFeedback(ack?.error || t("更新最大工具轮数失败。", "Failed to update max tool rounds."), "err");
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
    showMcpFeedback(ack?.error || t("更新服务启用状态失败。", "Failed to update server toggle."), "err");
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
    showMcpFeedback(ack?.error || t("更新工具启用状态失败。", "Failed to update tool toggle."), "err");
    fetchMcpAdminState();
  }
}

async function batchSetServerTools(srv, enableAll) {
  const tools = Array.isArray(srv.tools) ? srv.tools : [];
  const set = new Set(mcpState.hubSettings.disabledMcpTools || []);
  for (const tItem of tools) {
    const tName = typeof tItem === "string" ? tItem : tItem?.name || "";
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
    showMcpFeedback(ack?.error || t("批量更新工具开关失败。", "Failed to batch update tool toggles."), "err");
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
    empty.textContent = t(
      "暂无已配置的远程 MCP 服务。点击右上角「新增」即可直接添加。",
      'No remote MCP servers configured yet. Click "Add" above to add one.'
    );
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
    titleBtn.title = normTools.length > 0 ? t("点击展开或收起子工具开关", "Click to expand or collapse tool toggles") : srv.url || srv.name;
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
      ? t("待授权", "Auth needed")
      : !isConnected && normTools.length === 0
        ? t("离线", "Offline")
        : `${enabledToolCount}/${normTools.length}`;
    titleBtn.appendChild(countChip);
    top.appendChild(titleBtn);

    const rightCluster = document.createElement("div");
    rightCluster.className = "mcp-right-cluster";

    const reloadBtn = document.createElement("button");
    reloadBtn.type = "button";
    reloadBtn.className = "icon-btn sm";
    reloadBtn.title = t("重新连接并刷新工具", "Reconnect and refresh tools");
    reloadBtn.appendChild(makeSvgIcon("refresh"));
    reloadBtn.addEventListener("click", async () => {
      reloadBtn.disabled = true;
      reloadBtn.classList.add("spinning");
      const ack = await sendMcpAdmin("reload_server", { name: srv.name });
      reloadBtn.disabled = false;
      reloadBtn.classList.remove("spinning");
      if (ack && ack.ok) {
        applyMcpAck(ack);
        showMcpFeedback(
          t(
            `"${srv.name}" 已刷新 (${ack.server?.toolCount || 0} 个工具)。`,
            `Refreshed "${srv.name}" (${ack.server?.toolCount || 0} tools).`
          ),
          "ok"
        );
      } else {
        showMcpFeedback(ack?.error || t(`重连 "${srv.name}" 失败。`, `Failed to reconnect "${srv.name}".`), "err");
      }
    });
    rightCluster.appendChild(reloadBtn);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "icon-btn sm";
    editBtn.title = t("编辑服务配置 / 重新授权", "Edit server config / Re-authorize");
    editBtn.appendChild(makeSvgIcon("edit"));
    editBtn.addEventListener("click", () => openMcpEditor(srv));
    rightCluster.appendChild(editBtn);

    const confirmingDelete = pendingDeleteConfirms.has(srv.name);
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    if (confirmingDelete) {
      delBtn.className = "mini-btn xs danger";
      delBtn.textContent = t("确认删除", "Confirm");
    } else {
      delBtn.className = "icon-btn sm danger-hover";
      delBtn.title = t("删除此 MCP 服务", "Remove this MCP server");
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
        showMcpFeedback(t(`已删除 MCP 服务 "${srv.name}"。`, `Removed MCP server "${srv.name}".`), "ok");
      } else {
        showMcpFeedback(ack?.error || t(`删除 "${srv.name}" 失败。`, `Failed to remove "${srv.name}".`), "err");
        renderMcpServers();
      }
    });
    rightCluster.appendChild(delBtn);

    const srvSwitch = makeM3Switch(
      srvEnabled,
      false,
      srvEnabled ? t("点击停用此 MCP 服务", "Disable this MCP server") : t("点击启用此 MCP 服务", "Enable this MCP server")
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
      authStatus.textContent = t("已停用", "Disabled");
    } else if (isConnected) {
      authStatus.className = "mcp-auth-status ok";
      authStatus.appendChild(makeSvgIcon("check", "ui-svg xs"));
      const txt = document.createElement("span");
      txt.textContent = srv.hasOAuthToken
        ? t("OAuth 已授权", "OAuth authorized")
        : srv.hasBearerToken
          ? t("Token 已认证", "Token verified")
          : srv.authType === "headers"
            ? t("Headers 已连接", "Headers connected")
            : t("已连接", "Connected");
      authStatus.appendChild(txt);
    } else if (showSignInBtn) {
      authStatus.className = "mcp-auth-status warn";
      authStatus.textContent = t("未完成 OAuth 授权", "OAuth sign-in required");
    } else {
      authStatus.className = "mcp-auth-status err";
      authStatus.textContent = t("连接失败", "Connection failed");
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
        ? t("需要完成 OAuth 2.1 登录以加载该服务的工具", "OAuth 2.1 sign-in is required to load tools for this server")
        : String(srv.error || t("连接远程 MCP 服务失败", "Failed to connect to remote MCP server"));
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
        lbl.textContent = t("去授权", "Sign in");
        oauthBtn.appendChild(lbl);
        oauthBtn.addEventListener("click", async () => {
          oauthBtn.disabled = true;
          const ack = await sendMcpAdmin("start_oauth", { name: srv.name }, true);
          oauthBtn.disabled = false;
          if (!ack || !ack.ok) {
            showMcpFeedback(
              ack?.error || t(`启动 "${srv.name}" OAuth 授权失败。`, `Failed to start OAuth for "${srv.name}".`),
              "err"
            );
          } else {
            showMcpFeedback(
              t(`已打开 "${srv.name}" OAuth 授权页，完成后自动生效。`, `Opened OAuth sign-in for "${srv.name}". Tools will sync automatically.`),
              "ok"
            );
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
        ? t(`匹配 ${matchingTools.length}/${normTools.length} 个工具`, `Matched ${matchingTools.length}/${normTools.length} tools`)
        : t(`工具列表 (${enabledToolCount}/${normTools.length} 已启用)`, `Tools (${enabledToolCount}/${normTools.length} enabled)`);
      bar.appendChild(barInfo);

      const batchWrap = document.createElement("div");
      batchWrap.style.display = "flex";
      batchWrap.style.gap = "4px";

      const allOnBtn = document.createElement("button");
      allOnBtn.type = "button";
      allOnBtn.className = "mini-btn xs";
      allOnBtn.textContent = t("全开", "All on");
      allOnBtn.addEventListener("click", () => batchSetServerTools(srv, true));

      const allOffBtn = document.createElement("button");
      allOffBtn.type = "button";
      allOffBtn.className = "mini-btn xs";
      allOffBtn.textContent = t("全关", "All off");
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
    empty.textContent = t(`未找到匹配 "${query}" 的 MCP 服务或工具。`, `No MCP servers or tools matching "${query}".`);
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
  const prev = runTabMcpLabel ? runTabMcpLabel.textContent : t("执行草稿 (MCP)", "Run Draft (MCP)");
  if (runTabMcpLabel) runTabMcpLabel.textContent = t("派发中…", "Dispatching…");
  chrome.runtime.sendMessage({ type: "popup_run_active_tab_mcp" }, (res) => {
    if (res && res.ok) {
      if (runTabMcpLabel) runTabMcpLabel.textContent = t("执行中", "Running");
      setTimeout(() => window.close(), 650);
    } else {
      runTabMcpBtn.disabled = false;
      if (runTabMcpLabel) runTabMcpLabel.textContent = prev;
      tabInfo.textContent =
        res?.error || t("请先打开 Gemini 或 AI Studio 标签页并输入提示词。", "Open a Gemini or AI Studio tab and type a prompt first.");
    }
  });
});

compactTabBtn?.addEventListener("click", () => {
  compactTabBtn.disabled = true;
  const prev = compactTabLabel ? compactTabLabel.textContent : t("压缩上下文", "Compact");
  if (compactTabLabel) compactTabLabel.textContent = t("压缩中…", "Compacting…");
  chrome.runtime.sendMessage({ type: "popup_compact_active_tab" }, (res) => {
    if (res && res.ok) {
      if (compactTabLabel) compactTabLabel.textContent = t("已启动", "Started");
      setTimeout(() => window.close(), 650);
    } else {
      compactTabBtn.disabled = false;
      if (compactTabLabel) compactTabLabel.textContent = prev;
      tabInfo.textContent =
        res?.error || t("请先打开一个活跃的 AI Studio 会话标签页。", "Open an active AI Studio conversation tab first.");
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
    wsBadge.textContent = t("异常", "Error");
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
  setSwitchChecked(notifyOnCompleteSwitch, settings.notifyOnComplete !== false);
  if (tabGroupModeSelect) {
    tabGroupModeSelect.value =
      settings.tabGroupMode === "window" || settings.tabGroupMode === "none" ? settings.tabGroupMode : "group";
  }

  pinnedTabSelect.textContent = "";
  const autoOpt = document.createElement("option");
  autoOpt.value = "";
  autoOpt.textContent = t("自动选择最近活跃标签页", "Auto-select most recent active tab");
  pinnedTabSelect.appendChild(autoOpt);
  for (const tabItem of tabs || []) {
    const opt = document.createElement("option");
    opt.value = String(tabItem.tabId);
    const provTag = tabItem.provider === "gemini" ? "Gemini" : tabItem.mode === "apps" ? "Studio·Build" : "Studio·Chat";
    opt.textContent = `[${provTag}] ${(tabItem.model || tabItem.title || tabItem.url).slice(0, 34)}`;
    if (settings.pinnedTabId === tabItem.tabId) opt.selected = true;
    pinnedTabSelect.appendChild(opt);
  }

  if (!settings.enabled) {
    wsBadge.textContent = t("已暂停", "Paused");
    wsBadge.className = "badge";
  } else if (wsConnected && targetTab && targetTab.ready) {
    wsBadge.textContent = targetTab.busy ? t("运行中", "Running") : t("就绪", "Ready");
    wsBadge.className = targetTab.temporaryChat || targetTab.legacyMcpDetected ? "badge warn" : "badge ok";
  } else if (wsConnected) {
    wsBadge.textContent = t("待命", "Standby");
    wsBadge.className = "badge warn";
  } else {
    wsBadge.textContent = t("重连中", "Reconnecting");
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
    if (targetTab.temporaryChat) warnings.push(t("临时对话已开启", "Temporary chat active"));
    if (targetTab.legacyMcpDetected) warnings.push(t("检测到旧版 MCP 插件冲突", "Legacy MCP extension detected"));
    const warnLine = warnings.length > 0 ? `\n${t("提示", "Notice")}: ${warnings.join(" · ")}` : "";
    tabInfo.textContent = `${t("页面", "Provider")}: ${provName}${acctStr}\n${t("模型", "Model")}: ${targetTab.model || t("默认", "Default")} (${targetTab.subMode || "-"})\n${t("输入框", "Composer")}: ${targetTab.ready ? t("就绪", "Ready") : t("未找到", "Not found")} | ${targetTab.url}${warnLine}`;
  } else {
    tabInfo.textContent = t(
      "暂无已打开的目标标签页（发送提示词时会自动在后台打开）。",
      "No active tab open yet (a background tab opens automatically when you send a prompt)."
    );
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

notifyOnCompleteSwitch?.addEventListener("click", () => {
  const next = !isSwitchChecked(notifyOnCompleteSwitch);
  setSwitchChecked(notifyOnCompleteSwitch, next);
  chrome.runtime.sendMessage({ type: "content_toggle_notify", enabled: next });
});

tabGroupModeSelect?.addEventListener("change", () => {
  const next = tabGroupModeSelect.value || "group";
  chrome.runtime.sendMessage({ type: "content_set_tab_group_mode", mode: next });
});

saveBtn.addEventListener("click", () => {
  const pinnedVal = pinnedTabSelect.value ? Number(pinnedTabSelect.value) : null;
  saveBtn.textContent = t("重连中…", "Reconnecting…");
  chrome.runtime.sendMessage(
    {
      type: "popup_save_settings",
      hubWsUrl: hubWsUrlInput.value,
      bridgeToken: bridgeTokenInput.value,
      enabled: isSwitchChecked(enabledSwitch),
      directIntercept: isSwitchChecked(directInterceptSwitch),
      bridgeChatUi: isSwitchChecked(bridgeChatUiSwitch),
      wideBuildChat: isSwitchChecked(wideBuildChatSwitch),
      notifyOnComplete: isSwitchChecked(notifyOnCompleteSwitch),
      tabGroupMode: tabGroupModeSelect ? tabGroupModeSelect.value || "group" : "group",
      pinnedTabId: pinnedVal,
    },
    () => {
      setTimeout(() => {
        saveBtn.textContent = t("保存并重连", "Save & Reconnect");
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
