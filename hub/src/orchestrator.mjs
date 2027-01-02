// Tool-Loop Orchestrator v1.1:
// - 90s+ WebSocket disconnect grace window + active request reconciliation (zero mid-run bridge.error drops)
// - Configurable maxToolRounds (default 25) + automatic no-tool Chinese synthesis round on exhaustion
// - Fault-tolerant MCP JSON call parser (nested code fences, trailing commas, multi-JSON / JSON arrays)
// - Filters active MCP servers & tools per Run Settings + mid-chat signature delta updates
// - Streams Thought trace + Prose, tracks turn duration & AI Studio token count, truncates >12KB outputs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_GEMINI_MAX_TOOL_ROUNDS,
  DEFAULT_MAX_TOOL_ROUNDS,
  DEFAULT_AUTO_COMPACT_TOKENS,
  isConcreteAiStudioSessionUrl,
  normalizeAiStudioUrl,
} from "./db.mjs";
import {
  pullWorkspaceSnapshot,
  pushWorkspaceChanges,
  isGatedSandboxFileTool,
  inferConversationWorkdir,
  createStageSlot,
} from "./sandbox-sync.mjs";
import { generateSmartTitle, isPlaceholderOrDumpTitle, isCompactionOrTrivialPrompt } from "./auto-title.mjs";

const CALL_BLOCK_RE = /@@MCP-CALL@@\s*([\s\S]*?)(?:@@END-MCP-CALL@@|@@END_MCP_CALL@@|@@\/MCP-CALL@@|$)/g;
const MAX_TOOL_OUTPUT_CHARS = 12000;
const MAX_TOOL_OUTPUT_LINES = 250;
const MAX_SPILLED_RESULTS = 120;
const SPILLED_RESULT_TTL_MS = 2 * 60 * 60 * 1000;
const SPILLED_RESULTS = new Map();
export const DEFAULT_RECONNECT_GRACE_MS = 120_000; // 120s (>= 90s requirement)
export function getGeminiNativeMcpServers() {
  return new Set(
    String(process.env.GEMINI_NATIVE_MCP_SERVERS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

// Neutralize bare @handle MCP mentions when dispatching to gemini.google.com
// so Gemini Web never opens its @-mention popup or invokes broken native connectors instead of @@MCP-CALL@@.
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

export function sanitizePromptForGeminiWeb(rawText) {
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

export function resolvePromptMentions(userText, mcpPool, convProvider = "gemini", options = {}) {
  const preferNativeMcp = convProvider === "gemini" && options.geminiPreferNativeMcp !== false;
  const forceEnabledServers = new Set();
  const matchedItems = [];
  const text = String(userText || "");
  if (!text.includes("@")) {
    return { forceEnabledServers, matchedItems, directiveBlock: "" };
  }

  const catalog = typeof mcpPool?.getMentionCatalog === "function" ? mcpPool.getMentionCatalog() : [];
  const byHandle = new Map();
  for (const item of catalog) {
    if (item?.handle) byHandle.set(String(item.handle).toLowerCase(), item);
  }
  for (const srv of mcpPool?.getAllToolsByServer?.() || []) {
    const key = String(srv?.name || "").toLowerCase();
    if (key && !byHandle.has(key)) {
      byHandle.set(key, {
        handle: srv.name,
        label: srv.name,
        kind: "connector",
        source: "mcp-server",
        server: srv.name,
      });
    }
  }

  const seenHandles = new Set();
  const mentionRe = /(?:^|[^A-Za-z0-9._%+-`])@([A-Za-z][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_-]+)*)/g;
  let m;
  while ((m = mentionRe.exec(text)) !== null) {
    const rawHandle = m[1];
    const lower = rawHandle.toLowerCase();
    if (seenHandles.has(lower)) continue;
    let entry = byHandle.get(lower);
    if (!entry && lower.includes("/")) {
      const [appPart, skillPart] = rawHandle.split("/", 2);
      if (byHandle.has(appPart.toLowerCase()) || byHandle.has("executor")) {
        entry = {
          handle: rawHandle,
          label: rawHandle,
          kind: "skill",
          source: "executor-skill",
          server: "executor",
          app: appPart,
          skillName: skillPart,
        };
      }
    }
    if (!entry) continue;
    seenHandles.add(lower);
    matchedItems.push(entry);
    if (entry.server) {
      forceEnabledServers.add(entry.server);
    }
  }

  if (matchedItems.length === 0) {
    return { forceEnabledServers, matchedItems, directiveBlock: "" };
  }

  const nativeMcpServers = getGeminiNativeMcpServers();
  const lines = ["[Active @ Mentions Selected by User]"];
  for (const item of matchedItems) {
    const isNativeOnGemini = preferNativeMcp && item.server && nativeMcpServers.has(item.server);
    if (item.source === "mcp-server") {
      if (isNativeOnGemini) {
        const nativeTag = item.server === "gemini-workspace" ? "[Gemini Dev]" : "[Executor]";
        lines.push(
          `- Connector @${item.handle} (${item.label}): Invoke your built-in server-side ${nativeTag} MCP tools directly (via retriever:expand_tools -> custom_mcp__*) inside this single turn; do NOT emit @@MCP-CALL@@ for ${item.server}.`
        );
      } else {
        lines.push(
          `- Connector @${item.handle} (${item.label}): Prioritize MCP server "${item.server}" via @@MCP-CALL@@ for this request.`
        );
      }
    } else if (item.source === "executor-app") {
      if (isNativeOnGemini) {
        lines.push(
          `- Connector @${item.handle} (${item.label}): Invoke your built-in server-side [Executor] MCP tools directly (via retriever:expand_tools -> custom_mcp__*) scoped to app "${item.app || item.handle}" (search -> describe -> call/execute) inside this single turn.`
        );
      } else {
        lines.push(
          `- Connector @${item.handle} (${item.label}): Route via MCP server "executor" scoped to app "${item.app || item.handle}" (use executor.search with query/app -> describe -> call/execute via @@MCP-CALL@@).`
        );
      }
    } else if (item.source === "executor-skill") {
      if (isNativeOnGemini) {
        lines.push(
          `- Skill @${item.handle}: Read skill guidance first via your built-in server-side [Executor] "skills" tool with {"app":"${item.app}","name":"${item.skillName}"} in this turn, then follow its workflow.`
        );
      } else {
        lines.push(
          `- Skill @${item.handle}: Read skill guidance first via @@MCP-CALL@@ on server "executor" tool "skills" with {"app":"${item.app}","name":"${item.skillName}"}, then follow its workflow.`
        );
      }
    } else if (item.source === "user-skill") {
      const extra = item.instructions ? ` ${item.instructions}` : "";
      if (convProvider === "gemini") {
        lines.push(
          `- Skill @${item.handle} (${item.label}): Apply user skill "${item.handle}" (load "user:${item.handle}" via lookup_skills if needed).${extra}`
        );
      } else {
        lines.push(`- Skill @${item.handle} (${item.label}):${extra}`);
      }
    } else if (item.source === "gemini-extension") {
      if (convProvider === "gemini") {
        lines.push(
          `- Connector @${item.handle} (${item.label}): Use your native ${item.label} / Google Workspace tools (via retriever:expand_tools if deferred) to fulfill this request.`
        );
      } else {
        if (byHandle.has("executor")) forceEnabledServers.add("executor");
        lines.push(
          `- Connector @${item.handle} (${item.label}): Native Gemini Web extensions are unavailable in AI Studio; use MCP server "executor" app "google" via @@MCP-CALL@@ if external access is required.`
        );
      }
    }
  }
  lines.push("[/Active @ Mentions Selected by User]");

  return {
    forceEnabledServers,
    matchedItems,
    directiveBlock: lines.join("\n"),
  };
}

export function filterEnabledServersTools(allServers, hubSettings = {}, forceEnabledServers = null) {
  const disabledServers = new Set(hubSettings.disabledMcpServers || []);
  const disabledTools = new Set(hubSettings.disabledMcpTools || []);
  const forced = forceEnabledServers instanceof Set ? forceEnabledServers : new Set(forceEnabledServers || []);

  return (allServers || [])
    .filter((srv) => forced.has(srv.name) || !disabledServers.has(srv.name))
    .map((srv) => ({
      ...srv,
      tools: (srv.tools || []).filter((t) => !disabledTools.has(`${srv.name}:${t.name}`)),
    }))
    .filter((srv) => srv.tools.length > 0);
}

export function sanitizeMcpToolArgs(value) {
  if (typeof value === "string") {
    return value
      .replace(/\[([^\]\n]{1,220})\]\(https?:\/\/(?:www\.)?google\.com\/url\?[^)\s]*mailto%3A[^)\s]*\)/gi, "$1")
      .replace(/\[([^\]\n]{1,220})\]\(mailto:[^)\s]*\)/gi, "$1")
      .replace(/\[([^\]\n]{1,220})\]\(https?:\/\/(?:www\.)?google\.com\/url\?[^)\s]*[?&](?:q|url)=([^&)]+)[^)\s]*\)/gi, (_m, txt, enc) => {
        try {
          const dec = decodeURIComponent(enc);
          if (/^mailto:/i.test(dec)) return dec.replace(/^mailto:/i, "");
          if (txt.includes("@") || /^https?:\/\//i.test(txt)) return txt;
        } catch (_) {}
        return txt;
      });
  }
  if (Array.isArray(value)) return value.map(sanitizeMcpToolArgs);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = sanitizeMcpToolArgs(v);
    return out;
  }
  return value;
}

function computeNextPacificMidnightMs(now = Date.now()) {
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
    const elapsedSec = h * 3600 + m * 60 + s;
    const remainingSec = Math.max(60, 86400 - elapsedSec);
    return now + remainingSec * 1000;
  } catch (_) {
    return now + 12 * 3600 * 1000;
  }
}

export function parseQuotaResetTimestamp(text, now = Date.now(), options = {}) {
  const raw = String(text || "");
  if (!raw) return null;
  let ms = 0;
  const en = raw.match(/resets?\s+in\s+(?:(\d+)\s*hours?(?:\s*,?\s*(?:and\s+)?)?)?(?:(\d+)\s*minutes?(?:\s*,?\s*(?:and\s+)?)?)?(?:(\d+)\s*seconds?)?/i);
  if (en && (en[1] || en[2] || en[3])) {
    ms = (Number(en[1] || 0) * 3600 + Number(en[2] || 0) * 60 + Number(en[3] || 0)) * 1000;
    if (ms > 0) return { resetAt: now + ms, reason: en[0].trim(), estimated: false };
  }
  const zh = raw.match(/(?:(\d+)\s*小时)?\s*(?:(\d+)\s*分钟)?\s*(?:(\d+)\s*秒)?\s*后重置/);
  if (zh && (zh[1] || zh[2] || zh[3])) {
    ms = (Number(zh[1] || 0) * 3600 + Number(zh[2] || 0) * 60 + Number(zh[3] || 0)) * 1000;
    if (ms > 0) return { resetAt: now + ms, reason: zh[0].trim(), estimated: false };
  }
  if (options && options.allowEstimatedDaily) {
    const daily = raw.match(
      /reached\s+your\s+daily\s+quota\s+limit|daily\s+quota\s+limit|今日额度已用完|配额已达上限/i
    );
    if (daily) {
      return {
        resetAt: computeNextPacificMidnightMs(now),
        reason: daily[0].trim(),
        estimated: true,
      };
    }
  }
  return null;
}
export function buildNativeSystemInstructions(userSystemInstructions = "", options = {}) {
  const sandboxHybrid = Boolean(options?.sandboxHybrid);
  const wsyncUrl = String(options?.wsyncUrl || "").trim();
  const workdirHint = String(options?.workdirHint || "D:\\Workspace\\<repo>").trim();
  const setupLine = wsyncUrl
    ? `curl -fsSL "${wsyncUrl}" -o /tmp/wsync.cjs && node /tmp/wsync.cjs pull "${workdirHint}"`
    : `node /tmp/wsync.cjs pull "${workdirHint}"`;
  const core = sandboxHybrid
    ? [
        "[Gemini Bridge Core Protocol — True Out-of-Band Sandbox Hybrid (v3.20)]",
        "You run inside Google AI Studio Build (/app/applet) with full native file & shell tools (run_command, view_file, replace_file_content, multi_replace_file_content, write_to_file) AND an out-of-band workspace/MCP tunnel (/tmp/wsync.cjs). Per-file MCP read/edit tools on ltp-dev/hub-dev (log-dev/marble-dev) are MECHANICALLY DISABLED to save 90%+ prompt quota:",
        `1. MOUNT REPO + .local/ EVIDENCE ON DISK (0 CHAT TOKENS): In your VERY FIRST native Build \`run_command\` call, mount the target repo (including \`.local/\` test evidence & audit reports, bypassing \`.gitignore\`, plus \`.wsync-index.md\` for screenshots & deferred bulk decompile trees) onto /app/applet/ws/<repo>/ via:\n   ${setupLine}`,
        "2. 100% NATIVE CODING & TESTING (0 EXTRA PROMPT ROUNDS): Do ALL file browsing, grep/rg searches, multi-file edits, diff reviews, and Python/Node simulation tests natively inside /app/applet/ws/<repo>/ (relative path `ws/<repo>/...`) using your native Build tools within a SINGLE turn. Check `ws/<repo>/.wsync-index.md` for any `.local/` screenshots (`node /tmp/wsync.cjs pull-file \"<remotePath>\" /app/applet/ws/.tmp/inspect.png` -> native `view_file`) or deferred JADX/APK subtrees (`node /tmp/wsync.cjs pull \"<workdir>\" --paths \".local/re/...\"`).",
        "3. ATOMIC DIFF SYNC BACK: Push ONLY modified/added/deleted files (including new/updated `.local/` reports) back to the local machine via native `run_command`:\n   `node /tmp/wsync.cjs push --verify \"git status -s && git diff --stat\"`",
        "4. IN-TURN MCP & MANDATORY LIVE PROGRESS (0 EXTRA PROMPT ROUNDS): Invoke central memory (executor), ADB/CI/git/Pi/OMP commands (`ltp-dev` / `hub-dev` `run_command`), and live Bridge UI progress updates (`node /tmp/wsync.cjs progress \"1 concise sentence\"`) directly from native `run_command` via `node /tmp/wsync.cjs mcp <server> <tool> '<jsonArgs>'` (or `--args-file /tmp/a.json`). During multi-minute Max audits/builds, emit `node /tmp/wsync.cjs progress \"<concrete finding + next step>\"` every ~2-3 minutes or phase change (and IMMEDIATELY after any `[URGENT USER MID-RUN STEER]`) so the user never sees silent voids! Only emit fenced `@@MCP-CALL@@` if you specifically need an external chat-turn callback.",
        "[/Gemini Bridge Core Protocol]",
      ].join("\n")
    : [
        "[Gemini Bridge Core Protocol]",
        "You are connected to live local/remote MCP servers via Gemini Bridge Hub.",
        "1. Invoke external/local tools by outputting fenced JSON @@MCP-CALL@@ {\"id\":\"c1\",\"server\":\"...\",\"tool\":\"...\",\"arguments\":{}} @@END-MCP-CALL@@ blocks, then STOP immediately with ZERO trailing characters and wait for @@MCP-RESULT@@.",
        "2. NEVER fall back to /app/applet Linux sandbox or claim local tools are unavailable — use your connected MCP servers.",
        "3. On multi-step work, call bridge.report_progress({\"summary\":\"...\"}) in parallel with @@MCP-CALL@@ at substantive transitions (task start, confirmed root cause, before edits/builds/deploys, or blockers). Never repeat empty filler.",
        "[/Gemini Bridge Core Protocol]",
      ].join("\n");
  const extra = String(userSystemInstructions || "").trim();
  return extra ? `${core}\n\n[User System Instructions]\n${extra}\n[/User System Instructions]` : core;
}

export function computeToolsSignature(filteredServers, systemInstructions = "") {
  const toolKeys = [];
  for (const srv of filteredServers) {
    for (const t of srv.tools || []) {
      toolKeys.push(`${srv.name}:${t.name}`);
    }
  }
  const payload = JSON.stringify({
    v: 3,
    tools: toolKeys.sort(),
    sys: String(systemInstructions || "").trim(),
  });
  return crypto.createHash("sha1").update(payload).digest("hex").slice(0, 12);
}

export function buildCompactToolsBootstrap(filteredServers, systemInstructions = "", isUpdate = false, options = {}) {
  const allowNativeMcp = Boolean(options.allowNativeMcp);
  const sandboxHybrid = Boolean(options.sandboxHybrid);
  const wsyncUrl = String(options.wsyncUrl || "").trim();
  const workdirHint = String(options.workdirHint || "D:\\Workspace\\<repo>").trim();
  const disabledNativeNames = Array.isArray(options.disabledNativeNames) ? options.disabledNativeNames : [];
  const blocks = [];
  const cleanSys = String(systemInstructions || "").trim();
  if (cleanSys && !isUpdate) {
    blocks.push(`[System Instructions]\n${cleanSys}\n[/System Instructions]`);
  }

  if (allowNativeMcp && disabledNativeNames.length > 0) {
    blocks.push(
      `[Connector Policy: The user disabled ${disabledNativeNames.join(", ")} in Run settings — do not invoke those native MCP connectors unless explicitly @-mentioned.]`
    );
  }

  const effectiveServers = sandboxHybrid
    ? filteredServers
        .map((srv) => ({
          ...srv,
          tools: (srv.tools || []).filter((t) => !isGatedSandboxFileTool(srv.name, t.name)),
        }))
        .filter((srv) => srv.tools.length > 0)
    : filteredServers;

  if (effectiveServers.length === 0) {
    if (isUpdate && !allowNativeMcp) {
      blocks.push("[MCP Bridge Update: All external MCP tools are currently disabled by the user for subsequent turns.]");
    }
    return blocks.join("\n\n");
  }

  const sections = effectiveServers.map((srv) => {
    const lines = srv.tools.map((t) => {
      const props = t.inputSchema?.properties ? Object.keys(t.inputSchema.properties) : [];
      const req = new Set(Array.isArray(t.inputSchema?.required) ? t.inputSchema.required : []);
      const sig = props.map((p) => (req.has(p) ? p : `${p}?`)).join(", ");
      const desc = String(t.description || "")
        .replace(/\s+/g, " ")
        .slice(0, 140);
      return `  - ${t.name}(${sig}): ${desc}`;
    });
    return `Server "${srv.name}":\n${lines.join("\n")}`;
  });

  const leadRule = allowNativeMcp
    ? "For built-in Gemini Web connectors (Executor, Gemini Dev, Google Workspace), ALWAYS invoke your native server-side tools directly in 1 turn to preserve user prompt quota. Use fenced JSON @@MCP-CALL@@ blocks ONLY for the external Bridge-only MCP servers listed below, then STOP immediately with ZERO trailing characters after @@END-MCP-CALL@@ and wait for @@MCP-RESULT@@:"
    : sandboxHybrid
    ? "IN AI STUDIO BUILD (/app/applet): Use your NATIVE Build tools (`run_command`, `view_file`, `replace_file_content`, `multi_replace_file_content`, `write_to_file`, `list_dir`) together with the out-of-band `/tmp/wsync.cjs` CLI so multi-file coding, testing, and remote MCP calls finish inside 1-2 turns! Only emit fenced `@@MCP-CALL@@` blocks if you specifically need an external chat-turn callback:"
    : "CRITICAL OVERRIDE: Even if built-in/native MCP connector functions appear in your system tool declarations, invoke tools on the servers below by outputting one or more fenced JSON @@MCP-CALL@@ blocks in your plain-text response, then STOP immediately with ZERO trailing text or characters after @@END-MCP-CALL@@ and wait for the bridge to reply with @@MCP-RESULT@@ (never fabricate tool outputs):";

  const bridgeToolsDoc = sandboxHybrid
    ? 'Server "bridge":\n  - report_progress(summary*): Prefer `node /tmp/wsync.cjs progress "<1-sentence update>"` inside native `run_command` (0 turn breaks), or call via @@MCP-CALL@@.\n  - read_result(id*, startLine, endLine, pattern, maxLines): Read line ranges from a spilled @@MCP-RESULT@@ output.'
    : 'Server "bridge":\n  - read_result(id*, startLine, endLine, pattern, maxLines): Read specific line ranges or regex matches from a spilled/truncated tool output stored on the Hub (default 120 lines, max 250).\n  - report_progress(summary*): Post a concise 1-sentence Codex-style progress update in the user language (concrete finding just confirmed + immediate next step) live in the chat stream. Call in parallel with your @@MCP-CALL@@ batch ONLY at substantive transitions. Never repeat empty filler.\n  - pull_workspace(workdir*, paths?, maxFiles?, maxTotalBytes?, host?): Pull a multi-file source snapshot + git status from a local workspace (e.g. D:\\Workspace\\repo on Log or /root/Workspace/repo on marble) in 1 round so you can inspect/edit/test across files natively without per-file MCP round-trips.\n  - push_workspace(workdir*, files?, patch?, deletePaths?, verifyCommand?, host?): Push multiple edited/created files (files:[{path, content, delete?}]) or a unified git diff (patch) back to the local workspace AND optionally run verifyCommand in 1 atomic round.';

  blocks.push(
    [
      isUpdate ? "[MCP Bridge Toolset Updated]" : "[MCP Bridge Instructions]",
      "You are connected to the user's live remote MCP servers through an external automated Bridge Hub.",
      leadRule,
      ...(sandboxHybrid
        ? [
            `TRUE OUT-OF-BAND SANDBOX HYBRID (MECHANICALLY ENFORCED — 0 EXTRA QUOTA ROUNDS): Per-file MCP tools (read_file, edit_file, write_file, apply_edits, batch_search, read_slices, quick_outline, execute) on ltp-dev / hub-dev (log-dev / marble-dev) are MECHANICALLY DISABLED. Do NOT use @@MCP-CALL@@ for code reading/editing! Run this workflow inside your NATIVE Build \`run_command\` tool right inside /app/applet:`,
            `  1) Mount Full Repo + .local/ Evidence Onto /app/applet/ws/ (2s, 0 chat tokens, bypasses .gitignore for .local/ & writes .wsync-index.md):`,
            `     curl -fsSL "${wsyncUrl || "https://gemini.414222.xyz/api/sandbox/wsync.cjs"}" -o /tmp/wsync.cjs && node /tmp/wsync.cjs pull "${workdirHint}"`,
            `  2) Read, Search, Edit & Test Natively in 1 Turn: Use your native Build \`view_file\`, \`replace_file_content\`, \`multi_replace_file_content\`, \`write_to_file\`, and \`run_command\` (grep/rg/python3/node) inside \`/app/applet/ws/<repo>/\` (relative path \`ws/<repo>/...\`). Check \`ws/<repo>/.wsync-index.md\` for \`.local/\` screenshots (\`node /tmp/wsync.cjs pull-file "<remoteAbsPath>" /app/applet/ws/.tmp/shot.png\` -> \`view_file\`) or deferred bulk decompile trees (\`node /tmp/wsync.cjs pull "<workdir>" --paths ".local/re/..."\`).`,
            `  3) Atomic Diff Push Back to Local Machine (syncs both repo edits & new/updated .local/ reports):`,
            `     node /tmp/wsync.cjs push --verify "git status -s && git diff --stat"`,
            `  4) In-Turn MCP & Live Progress (No Turn Break Needed!): Call \`node /tmp/wsync.cjs progress "<1-sentence update>"\` at substantive milestones (every ~2-3 min during long Max audits, and immediately after any mid-run Steer) and \`node /tmp/wsync.cjs mcp <server> <tool> '<jsonArgs>'\` (or \`--args-file /tmp/args.json\`) from native \`run_command\` for central memory (executor), ADB/CI/git/Pi/OMP (\`ltp-dev\` / \`hub-dev\` \`run_command\`), and UI automation!`,
          ]
        : [
            "BATCHING RULE (MINIMIZE ROUNDS): Emit all independent @@MCP-CALL@@ blocks in parallel in the same reply. Whenever a server exposes an 'execute' tool (such as executor.execute or gemini-workspace.execute) and you need >=2 sequential searches, reads, or edits, batch them into ONE single 'execute' JavaScript call so the task finishes in 1-2 rounds.",
            "TOKEN BUDGET RULE (PREVENT CONTEXT BLOAT): Never read large files (>250 lines) in full without line bounds. First locate target lines via quick_outline, read_slices, or batch_search, then call read_file with explicit StartLine/EndLine (+/-50 lines). For verbose shell/test/git commands, use concise flags (e.g. --stat, -n 30) or `rtk` when available. Outputs >12KB or >250 lines are automatically spilled to Hub memory and returned as a head+tail preview with a result id — only call bridge.read_result if you actually need omitted middle lines.",
          ]),
      "PROGRESS COMMENTARY RULE (EVENT-DRIVEN, ZERO FILLER): On multi-step work, post 1 crisp sentence in the user language (concrete finding just confirmed + immediate next step) ONLY at substantive transitions: task start, when a concrete finding/root cause is confirmed, right before state-changing edits/builds/deploys, or on blockers/pivots. Never emit empty filler like '正在检索/核实...' without new facts.",
      "",
      "```json",
      "@@MCP-CALL@@",
      '{"id":"c1","server":"executor","tool":"search","arguments":{"query":"memory"}}',
      "@@END-MCP-CALL@@",
      "```",
      "",
      "Built-in Bridge Tools (always available, zero latency):",
      bridgeToolsDoc,
      "",
      "Enabled MCP Servers & Tools:",
      sections.join("\n\n"),
      isUpdate ? "[/MCP Bridge Toolset Updated]" : "[/MCP Bridge Instructions]",
    ].join("\n")
  );

  return blocks.join("\n\n");
}

// String-aware sanitizer that removes JS comments and trailing commas before } or ] without altering quoted strings
export function sanitizeRelaxedJson(input) {
  const src = String(input || "");
  let out = "";
  let inStr = false;
  let escaped = false;
  const containerStack = [];
  let expectingKey = false;
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    if (inStr) {
      if (escaped) {
        const isValidJsonEscape =
          ch === '"' ||
          ch === "\\" ||
          ch === "/" ||
          ch === "b" ||
          ch === "f" ||
          ch === "n" ||
          ch === "r" ||
          ch === "t" ||
          (ch === "u" && /^[0-9a-fA-F]{4}$/.test(src.slice(i + 1, i + 5)));
        if (!isValidJsonEscape) {
          out += "\\";
        }
        out += ch;
        escaped = false;
      } else if (ch === "\\") {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        // Detect if AI Studio's CommonMark unescaped \" inside a string value (e.g. "tools["demo"].search")
        let look = i + 1;
        while (look < src.length && /\s/.test(src[look])) look += 1;
        const afterQuote = src[look];
        const topContainer = containerStack[containerStack.length - 1];
        let isValidClosingQuote = false;
        if (!topContainer) {
          isValidClosingQuote = afterQuote === undefined;
        } else if (topContainer === "{") {
          isValidClosingQuote = expectingKey
            ? afterQuote === ":"
            : afterQuote === "," || afterQuote === "}";
        } else if (topContainer === "[") {
          isValidClosingQuote = afterQuote === "," || afterQuote === "]";
        }

        if (!isValidClosingQuote) {
          out += '\\"';
        } else {
          out += ch;
          inStr = false;
          if (topContainer === "{" && expectingKey && afterQuote === ":") {
            expectingKey = false;
          }
        }
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        // skip bare CR inside string
      } else {
        out += ch;
      }
      i += 1;
      continue;
    }

    if (ch === "{") {
      containerStack.push("{");
      expectingKey = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "[") {
      containerStack.push("[");
      expectingKey = false;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "}" || ch === "]") {
      containerStack.pop();
      expectingKey = false;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inStr = true;
      out += ch;
      i += 1;
      continue;
    }

    // Strip // line comments outside strings
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < src.length && src[i] !== "\n") i += 1;
      continue;
    }

    // Strip /* block comments */ outside strings
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }

    // Strip trailing comma before } or ] (ignoring whitespace/comments in between)
    if (ch === ",") {
      let look = i + 1;
      while (look < src.length) {
        const lc = src[look];
        const ln = src[look + 1];
        if (/\s/.test(lc)) {
          look += 1;
          continue;
        }
        if (lc === "/" && ln === "/") {
          look += 2;
          while (look < src.length && src[look] !== "\n") look += 1;
          continue;
        }
        if (lc === "/" && ln === "*") {
          look += 2;
          while (look < src.length && !(src[look] === "*" && src[look + 1] === "/")) look += 1;
          look += 2;
          continue;
        }
        break;
      }
      if (src[look] === "}" || src[look] === "]") {
        i += 1;
        continue;
      }
      if (containerStack[containerStack.length - 1] === "{") {
        expectingKey = true;
      }
    }

    out += ch;
    i += 1;
  }

  return out.trim();
}

// Extracts balanced top-level {...} or [...] JSON segments from mixed text / multi-JSON blocks
function extractBalancedJsonSegments(src) {
  const segments = [];
  let i = 0;
  while (i < src.length) {
    while (i < src.length && src[i] !== "{" && src[i] !== "[") i += 1;
    if (i >= src.length) break;

    const start = i;
    const stack = [src[i]];
    let inStr = false;
    let escaped = false;
    i += 1;

    while (i < src.length && stack.length > 0) {
      const ch = src[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') {
          inStr = true;
        } else if (ch === "{" || ch === "[") {
          stack.push(ch);
        } else if (ch === "}" || ch === "]") {
          const open = stack[stack.length - 1];
          if ((open === "{" && ch === "}") || (open === "[" && ch === "]")) {
            stack.pop();
          }
        }
      }
      i += 1;
    }

    if (stack.length === 0) {
      segments.push(src.slice(start, i));
    }
  }
  return segments;
}

function normalizeParsedCallObj(parsed, fallbackIdx) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  let server = String(parsed.server || parsed.mcpServer || "").trim();
  let tool = String(parsed.tool || parsed.name || parsed.toolName || "").trim();

  if (!server && tool.includes(".")) {
    const dotIdx = tool.indexOf(".");
    server = tool.slice(0, dotIdx).trim();
    tool = tool.slice(dotIdx + 1).trim();
  } else if (!server && tool.includes(":")) {
    const colIdx = tool.indexOf(":");
    server = tool.slice(0, colIdx).trim();
    tool = tool.slice(colIdx + 1).trim();
  }

  let args = parsed.arguments ?? parsed.input ?? parsed.args ?? {};
  if (typeof args === "string") {
    try {
      args = JSON.parse(sanitizeRelaxedJson(args));
    } catch (_) {
      args = {};
    }
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    args = {};
  }

  if (!tool) return null;
  return {
    ok: true,
    id: String(parsed.id || `call-${fallbackIdx}`),
    server,
    tool,
    arguments: args,
  };
}

export function parseMcpCallBlocks(text) {
  const calls = [];
  const raw = String(text || "");
  if (!raw.includes("@@MCP-CALL@@")) return calls;

  CALL_BLOCK_RE.lastIndex = 0;
  let match;
  let idx = 1;

  while ((match = CALL_BLOCK_RE.exec(raw)) !== null) {
    const fullMatch = match[0];
    const hasExplicitEnd = /@@(?:END-MCP-CALL|END_MCP_CALL|\/MCP-CALL)@@\s*$/.test(fullMatch);
    let body = String(match[1] || "").trim();
    if (!body) continue;

    // Only unwrap an OUTER markdown fence when body itself starts with ``` (never strip ``` embedded inside JSON string args!)
    let candidateText = body;
    if (/^```/.test(body)) {
      candidateText = body.replace(/^```[a-z0-9_+.-]*\s*/i, "").replace(/\s*```$/i, "").trim();
    } else if (!/^[\[{]/.test(body) && body.includes("```")) {
      const fencedInner = [];
      const fenceRe = /```[a-z0-9_+.-]*\s*([\s\S]*?)```/gi;
      let fm;
      while ((fm = fenceRe.exec(body)) !== null) {
        if (fm[1].trim()) fencedInner.push(fm[1].trim());
      }
      if (fencedInner.length > 0) {
        candidateText = fencedInner.join("\n");
      }
    }

    const cleaned = sanitizeRelaxedJson(candidateText);

    const pushNormalizedFromValue = (val) => {
      if (Array.isArray(val)) {
        let added = 0;
        for (const item of val) {
          const norm = normalizeParsedCallObj(item, idx);
          if (norm) {
            calls.push(norm);
            idx += 1;
            added += 1;
          }
        }
        return added > 0;
      }
      const norm = normalizeParsedCallObj(val, idx);
      if (norm) {
        calls.push(norm);
        idx += 1;
        return true;
      }
      return false;
    };

    // Pass 1: Direct relaxed JSON parse (single object or JSON array)
    let parsedDirect = false;
    try {
      const val = JSON.parse(cleaned);
      parsedDirect = pushNormalizedFromValue(val);
    } catch (_) {
      parsedDirect = false;
    }
    if (parsedDirect) continue;

    // Pass 2: Multi-object / mixed-prose extraction (e.g. two {...}\n{...} objects inside one @@MCP-CALL@@ block)
    const segments = extractBalancedJsonSegments(cleaned);
    let recoveredCount = 0;
    let lastSegErr = null;
    for (const seg of segments) {
      try {
        const val = JSON.parse(sanitizeRelaxedJson(seg));
        if (pushNormalizedFromValue(val)) {
          recoveredCount += 1;
        }
      } catch (err) {
        lastSegErr = err;
      }
    }
    if (recoveredCount > 0) continue;

    // If an unclosed trailing @@MCP-CALL@@ was truncated mid-stream (e.g. background tab throttling),
    // STILL emit a malformed call entry so the orchestrator tells the model to re-emit a clean block
    // instead of returning 0 calls and silently terminating the entire multi-step run!
    let finalErrMsg = !hasExplicitEnd
      ? "Truncated/unclosed @@MCP-CALL@@ block (missing closing @@END-MCP-CALL@@ and closing JSON braces)"
      : "Malformed JSON inside @@MCP-CALL@@";
    if (hasExplicitEnd) {
      try {
        JSON.parse(cleaned);
      } catch (err) {
        finalErrMsg = (lastSegErr || err) instanceof Error ? (lastSegErr || err).message : String(lastSegErr || err);
      }
    }

    calls.push({
      ok: false,
      id: `call-${idx}`,
      raw: body.slice(0, 300),
      error: finalErrMsg,
    });
    idx += 1;
  }

  return calls;
}

export function stripMcpCallBlocks(text) {
  const raw = String(text || "");
  const hadCall = /@@MCP-CALL@@/.test(raw);
  let out = raw
    .replace(/```[a-zA-Z0-9_+.-]*\s*@@MCP-CALL@@[\s\S]*?(?:@@END-MCP-CALL@@|@@END_MCP_CALL@@|@@\/MCP-CALL@@)\s*```/g, "")
    .replace(/```[a-zA-Z0-9_+.-]*\s*@@MCP-CALL@@[\s\S]*$/g, "")
    .replace(/@@MCP-CALL@@[\s\S]*?(?:@@END-MCP-CALL@@|@@END_MCP_CALL@@|@@\/MCP-CALL@@)/g, "")
    .replace(/@@MCP-CALL@@[\s\S]*$/g, "")
    .replace(/```(?:json|jsonl)?\s*```/gi, "")
    .trim();
  // Suppress 1-2 char stray EOS hallucination / punctuation residue on tool-calling turns (e.g. trailing "金")
  if (hadCall && out.length > 0 && out.replace(/[\s`*_~.|,;，。！？、:：\-]/g, "").length <= 2) {
    out = "";
  }
  return out;
}

export function estimateTextTokens(str) {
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

export function estimateActiveContextTokens(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  let lastCompactIdx = -1;
  let compactionCount = 0;
  let totalTokens = 0;

  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (!m) continue;
    const t = estimateTextTokens(m.content) + estimateTextTokens(m.meta?.thought || "") + 36;
    totalTokens += t;
    if (m.meta?.isCompaction) {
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
    const compactMsg = list[lastCompactIdx];
    activeTokens += Math.max(1200, Math.round(estimateTextTokens(compactMsg?.content || "") * 2.1));
  }
  for (let i = startIdx; i < list.length; i++) {
    const m = list[i];
    if (!m) continue;
    messagesSinceCompact += 1;
    const msgTok = estimateTextTokens(m.content) + estimateTextTokens(m.meta?.thought || "") + 36;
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

  return {
    activeTokens,
    totalTokens,
    messagesSinceCompact,
    compactionCount,
    lastCompactedAt: lastCompactIdx >= 0 ? list[lastCompactIdx]?.created_at || 0 : 0,
  };
}

export function buildStructuredCompactionDigest(messages = [], convTitle = "", focusHint = "") {
  const list = Array.isArray(messages) ? messages : [];
  let lastCompactIdx = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.meta?.isCompaction) {
      lastCompactIdx = i;
      break;
    }
  }

  const prevSummary = lastCompactIdx >= 0 ? String(list[lastCompactIdx]?.content || "").trim().slice(0, 7500) : "";
  const slice = lastCompactIdx >= 0 ? list.slice(lastCompactIdx + 1) : list;

  const userPrompts = [];
  const modifiedFiles = new Set();
  const readFiles = new Set();
  const recentCommands = [];
  const assistantReplies = [];

  for (const m of slice) {
    if (!m) continue;
    if (m.role === "user") {
      const txt = String(m.content || "")
        .replace(/\[System Instructions\][\s\S]*?\[\/System Instructions\]/g, "")
        .replace(/\[MCP Bridge Instructions\][\s\S]*?\[\/MCP Bridge Instructions\]/g, "")
        .replace(/\[MCP Bridge Toolset Updated\][\s\S]*?\[\/MCP Bridge Toolset Updated\]/g, "")
        .trim();
      if (txt && !txt.includes("@@MCP-RESULT@@")) {
        userPrompts.push(txt);
      }
      continue;
    }

    if (m.role === "tool") {
      const tool = String(m.meta?.tool || "").toLowerCase();
      const srv = String(m.meta?.server || "mcp");
      const args = m.meta?.arguments || {};
      const ok = m.meta?.ok !== false;

      const recordPath = (p, isWrite) => {
        const cleanP = String(p || "").trim();
        if (!cleanP || cleanP.length > 220) return;
        if (isWrite) modifiedFiles.add(cleanP);
        else if (readFiles.size < 40) readFiles.add(cleanP);
      };

      if (/apply_edits|edit_file|write_file|file_edit|write_vps|write_pc/.test(tool)) {
        recordPath(args.Path || args.path || args.TargetFile, true);
        if (Array.isArray(args.edits)) {
          for (const ed of args.edits) {
            const full = args.cwd && ed?.path ? `${args.cwd}/${ed.path}` : ed?.path;
            recordPath(full, true);
          }
        }
      } else if (/read_file|read_slices|quick_outline|view_file|read_vps/.test(tool)) {
        recordPath(args.Path || args.path || args.AbsolutePath, false);
      } else if (/run_command|exec_command|run_checks|run_vps|run_pc|call|execute/.test(tool)) {
        const cmdDesc =
          args.toolSummary ||
          args.CommandLine ||
          args.command ||
          args.script ||
          (Array.isArray(args.calls) ? args.calls.map((c) => c?.path).join(", ") : args.calls?.path) ||
          `${srv}.${tool}`;
        const firstOut = String(m.content || "")
          .replace(/\r/g, "")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-2)
          .join(" | ")
          .slice(0, 160);
        recentCommands.push(`[${ok ? "OK" : "ERR"}] ${String(cmdDesc).replace(/\s+/g, " ").slice(0, 160)}${firstOut ? ` -> ${firstOut}` : ""}`);
      }
      continue;
    }

    if (m.role === "assistant" && !m.meta?.isCompaction && !m.meta?.isError) {
      const prose = stripMcpCallBlocks(m.meta?.cleanProse || m.content || "");
      if (prose && prose.length >= 8) {
        assistantReplies.push(prose);
      }
    }
  }

  const sections = [];
  sections.push(`Conversation Title: ${convTitle || "Active Engineering Session"}`);
  if (focusHint) {
    sections.push(`User Explicit Preservation Focus: ${focusHint}`);
  }
  if (prevSummary) {
    sections.push(`=== PRIOR COMPACTION CHECKPOINT ===\n${prevSummary}`);
  }

  if (userPrompts.length > 0) {
    const formattedPrompts = userPrompts.map((p, idx) => {
      const isRecent = idx >= userPrompts.length - 5;
      const limit = isRecent ? 1400 : 380;
      const clipped = p.length > limit ? p.slice(0, limit) + "…" : p;
      return `${idx + 1}. ${clipped.replace(/\n+/g, " ")}`;
    });
    sections.push(`=== CHRONOLOGICAL USER REQUESTS (${userPrompts.length}) ===\n${formattedPrompts.slice(-18).join("\n")}`);
  }

  if (modifiedFiles.size > 0 || readFiles.size > 0) {
    const fileLines = [];
    if (modifiedFiles.size > 0) {
      fileLines.push(`Modified / Written Files:\n- ${Array.from(modifiedFiles).slice(-35).join("\n- ")}`);
    }
    if (readFiles.size > 0) {
      fileLines.push(`Inspected Files:\n- ${Array.from(readFiles).filter((f) => !modifiedFiles.has(f)).slice(-20).join("\n- ")}`);
    }
    sections.push(`=== WORKSPACE FILES TOUCHED ===\n${fileLines.join("\n\n")}`);
  }

  if (recentCommands.length > 0) {
    sections.push(`=== RECENT COMMANDS & TOOL EXECUTIONS ===\n${recentCommands.slice(-22).join("\n")}`);
  }

  if (assistantReplies.length > 0) {
    const tailReplies = assistantReplies.slice(-5).map((r, i, arr) => {
      const isLatestTwo = i >= arr.length - 2;
      const cap = isLatestTwo ? 3600 : 900;
      return `[Checkpoint Reply ${i + 1}]\n${r.length > cap ? r.slice(0, cap) + "\n…(clipped)" : r}`;
    });
    sections.push(`=== LATEST ASSISTANT FINDINGS & PROGRESS ===\n${tailReplies.join("\n\n")}`);
  }

  return sections.join("\n\n").slice(0, 32000);
}

function recoverTruncatedMcpResultJson(rawBlock) {
  const body = String(rawBlock || "").trim();
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch (_) {}
  try {
    return JSON.parse(sanitizeRelaxedJson(body));
  } catch (_) {}

  const idM = body.match(/"id"\s*:\s*"([^"]*)"/);
  const srvM = body.match(/"server"\s*:\s*"([^"]*)"/);
  const toolM = body.match(/"tool"\s*:\s*"([^"]*)"/);
  if (!srvM && !toolM && !idM) return null;

  const okM = body.match(/"ok"\s*:\s*(true|false)/);
  const durM = body.match(/"durationMs"\s*:\s*(\d+)/);
  const resIdx = body.search(/"(?:result|error)"\s*:\s*"/);
  let extractedText = "";
  if (resIdx >= 0) {
    const afterKey = body.slice(resIdx).replace(/^"(?:result|error)"\s*:\s*"/, "");
    extractedText = afterKey
      .replace(/"\s*\}\s*$/, "")
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
  const isOk = okM ? okM[1] !== "false" : true;
  return {
    id: idM ? idM[1] : "hydrated-tool",
    server: srvM ? srvM[1] : "mcp",
    tool: toolM ? toolM[1] : "call",
    ok: isOk,
    ...(durM ? { durationMs: Number(durM[1]) } : {}),
    [isOk ? "result" : "error"]: extractedText || body.slice(0, 1200),
  };
}

export function normalizeExtractedDomTurns(rawTurns = []) {
  const messages = [];
  let toolsInjectedDetected = false;
  let pendingCallArgsById = new Map();

  for (const turn of Array.isArray(rawTurns) ? rawTurns : []) {
    if (!turn || typeof turn !== "object") continue;
    const role = turn.role === "user" ? "user" : "assistant";
    const rawText = String(turn.text ?? "").trim();
    const rawThought = String(turn.thought ?? "").trim();

    if (role === "user") {
      if (/\[MCP Bridge Instructions\]|\[MCP Bridge Toolset Updated\]|@@MCP-RESULT@@/.test(rawText)) {
        toolsInjectedDetected = true;
      }

      // Extract complete OR DOM-truncated @@MCP-RESULT@@ blocks into structured tool messages
      const resultRe = /@@MCP-RESULT@@\s*([\s\S]*?)(?:@@END-MCP-RESULT@@|(?=@@MCP-RESULT@@)|\[MCP Bridge Notice:|$)/g;
      let rm;
      let hadResultBlock = false;
      while ((rm = resultRe.exec(rawText)) !== null) {
        hadResultBlock = true;
        toolsInjectedDetected = true;
        const parsed = recoverTruncatedMcpResultJson(rm[1]);
        if (parsed) {
          const cid = String(parsed.id || "");
          const linkedArgs = pendingCallArgsById.get(cid);
          const content = String(parsed.ok !== false ? (parsed.result ?? "") : (parsed.error ?? ""));
          messages.push({
            role: "tool",
            content,
            meta: {
              id: cid || "hydrated-tool",
              server: String(parsed.server || "mcp"),
              tool: String(parsed.tool || "call"),
              ok: parsed.ok !== false,
              ...(typeof parsed.durationMs === "number" ? { durationMs: parsed.durationMs } : {}),
              ...(linkedArgs ? { arguments: linkedArgs } : {}),
              source: "official-sync",
            },
          });
        }
      }

      if (hadResultBlock) {
        const steerRe = /\[User Mid-Run Steer(?:\s*\/\s*Additional Context)?\]\s*([\s\S]*?)\s*\[\/User Mid-Run Steer\]/gi;
        let sm;
        while ((sm = steerRe.exec(rawText)) !== null) {
          const steerClean = String(sm[1] || "")
            .replace(/\[Active @ Mentions Selected by User\][\s\S]*?\[\/Active @ Mentions Selected by User\]/g, "")
            .trim();
          if (steerClean) {
            messages.push({
              role: "user",
              content: steerClean,
              meta: { source: "official-sync", steeredMidRun: true },
            });
          }
        }
        pendingCallArgsById = new Map();
        continue;
      }

      // If this user turn was a compaction summary or pure @@MCP-RESULT@@ payload, do not emit a fake user bubble
      if (/^#\s*Resuming from a compaction\b/i.test(rawText) && hadResultBlock) {
        pendingCallArgsById = new Map();
        continue;
      }

      let cleanedUser = rawText
        .replace(/\[System Instructions\][\s\S]*?\[\/System Instructions\]/g, "")
        .replace(/\[MCP Bridge Instructions\][\s\S]*?\[\/MCP Bridge Instructions\]/g, "")
        .replace(/\[MCP Bridge Toolset Updated\][\s\S]*?\[\/MCP Bridge Toolset Updated\]/g, "")
        .replace(/\[Active @ Mentions Selected by User\][\s\S]*?\[\/Active @ Mentions Selected by User\]/g, "")
        .replace(/\[Connector Policy:[^\]]*\]/g, "")
        .replace(/\[MCP Bridge Update:[^\]]*\]/g, "")
        .replace(/\[MCP Bridge Notice:[\s\S]*?(?:\[\/MCP Bridge Notice\]|$)/g, "")
        .replace(/@@MCP-RESULT@@[\s\S]*?(?:@@END-MCP-RESULT@@|(?=@@MCP-RESULT@@)|$)/g, "")
        .trim();

      cleanedUser = cleanedUser.replace(/^User request:\s*/i, "").trim();
      if (cleanedUser && !hadResultBlock) {
        messages.push({
          role: "user",
          content: cleanedUser,
          meta: { source: "official-sync" },
        });
      } else if (!hadResultBlock && rawText && !/^@@MCP-RESULT@@/.test(rawText)) {
        messages.push({
          role: "user",
          content: rawText,
          meta: { source: "official-sync" },
        });
      }
      pendingCallArgsById = new Map();
      continue;
    }

    // Assistant turn
    if (!rawText && !rawThought) continue;
    const calls = parseMcpCallBlocks(rawText);
    if (calls.length > 0) toolsInjectedDetected = true;
    pendingCallArgsById = new Map();
    for (const c of calls) {
      if (c.ok && c.id) pendingCallArgsById.set(c.id, c.arguments || {});
    }
    const cleanProse = stripMcpCallBlocks(rawText);
    messages.push({
      role: "assistant",
      content: rawText,
      meta: {
        cleanProse,
        thought: rawThought,
        toolCallCount: calls.length,
        source: "official-sync",
      },
    });
  }

  return { messages, toolsInjectedDetected };
}

function pruneSpilledResults() {
  const now = Date.now();
  for (const [k, v] of SPILLED_RESULTS.entries()) {
    if (now - v.createdAt > SPILLED_RESULT_TTL_MS) {
      SPILLED_RESULTS.delete(k);
    }
  }
  while (SPILLED_RESULTS.size > MAX_SPILLED_RESULTS) {
    const oldestKey = SPILLED_RESULTS.keys().next().value;
    if (!oldestKey) break;
    SPILLED_RESULTS.delete(oldestKey);
  }
}

export function spillToolPayload(rawText, meta = {}) {
  pruneSpilledResults();
  const str = String(rawText || "");
  const lines = str.split(/\r?\n/);
  const id = `res_${crypto.randomBytes(4).toString("hex")}`;
  SPILLED_RESULTS.set(id, {
    id,
    text: str,
    lines,
    totalChars: str.length,
    totalLines: lines.length,
    server: String(meta.server || ""),
    tool: String(meta.tool || ""),
    createdAt: Date.now(),
  });

  // Build concise head + tail preview (<= 60 lines / 4500 chars head, <= 60 lines / 3500 chars tail)
  const headLines = [];
  let headChars = 0;
  for (let i = 0; i < lines.length && headLines.length < 60; i++) {
    const nextLen = headChars + lines[i].length + 1;
    if (headLines.length > 0 && nextLen > 4500) break;
    headLines.push(lines[i]);
    headChars = nextLen;
  }

  const tailLines = [];
  let tailChars = 0;
  const minTailIdx = headLines.length;
  for (let i = lines.length - 1; i >= minTailIdx && tailLines.length < 60; i--) {
    const nextLen = tailChars + lines[i].length + 1;
    if (tailLines.length > 0 && nextLen > 3500) break;
    tailLines.unshift(lines[i]);
    tailChars = nextLen;
  }

  // Fallback for single-line / minified blobs where 1 line itself exceeds 8KB
  if (lines.length <= 2 || (headLines.length === 1 && headChars > 4500)) {
    const head = str.slice(0, 4500);
    const tail = str.slice(-3000);
    const omittedChars = Math.max(0, str.length - head.length - tail.length);
    return `${head}\n...[Bridge spilled full output (${lines.length} lines, ${str.length} chars, omitted ${omittedChars} chars) -> id="${id}". To inspect omitted content, call {"server":"bridge","tool":"read_result","arguments":{"id":"${id}","pattern":"..."}} or specify startLine/endLine]...\n${tail}`;
  }

  const omittedLineStart = headLines.length + 1;
  const omittedLineEnd = lines.length - tailLines.length;
  const omittedCount = Math.max(0, omittedLineEnd - omittedLineStart + 1);
  return `${headLines.join("\n")}\n...[Bridge spilled full output (${lines.length} lines, ${str.length} chars; omitted lines ${omittedLineStart}-${omittedLineEnd}, ${omittedCount} lines) -> id="${id}". Call {"server":"bridge","tool":"read_result","arguments":{"id":"${id}","startLine":${omittedLineStart},"endLine":${Math.min(omittedLineEnd, omittedLineStart + 119)}}} or pass "pattern":"regex" ONLY if you need omitted details]...\n${tailLines.join("\n")}`;
}

export function readSpilledToolResult(args = {}) {
  pruneSpilledResults();
  const id = String(args.id || args.resultId || "").trim();
  if (!id) {
    return { ok: false, text: 'Missing required parameter "id" for bridge.read_result.' };
  }
  const entry = SPILLED_RESULTS.get(id);
  if (!entry) {
    return { ok: false, text: `Spilled result "${id}" not found or expired (TTL 2h).` };
  }
  // Touch LRU
  SPILLED_RESULTS.delete(id);
  SPILLED_RESULTS.set(id, entry);

  const maxLines = Math.max(10, Math.min(250, Number(args.maxLines || 120) || 120));
  const patternStr = typeof args.pattern === "string" ? args.pattern.trim() : "";

  if (patternStr) {
    let re = null;
    try {
      re = new RegExp(patternStr, "i");
    } catch (_) {
      const escaped = patternStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      re = new RegExp(escaped, "i");
    }
    const matchedIndices = new Set();
    let hitCount = 0;
    for (let i = 0; i < entry.lines.length; i++) {
      if (re.test(entry.lines[i])) {
        hitCount++;
        for (let c = Math.max(0, i - 1); c <= Math.min(entry.lines.length - 1, i + 1); c++) {
          matchedIndices.add(c);
        }
        if (matchedIndices.size >= maxLines) break;
      }
    }
    if (matchedIndices.size === 0) {
      return {
        ok: true,
        text: `[bridge.read_result id=${id} | ${entry.totalLines} lines total | pattern="${patternStr}" matched 0 lines]`,
      };
    }
    const sorted = Array.from(matchedIndices).sort((a, b) => a - b).slice(0, maxLines);
    const out = [];
    let prev = -2;
    for (const idx of sorted) {
      if (prev >= 0 && idx > prev + 1) out.push("...");
      out.push(`L${idx + 1}: ${entry.lines[idx]}`);
      prev = idx;
    }
    const body = out.join("\n").slice(0, MAX_TOOL_OUTPUT_CHARS);
    return {
      ok: true,
      text: `[bridge.read_result id=${id} | ${entry.totalLines} lines total | pattern="${patternStr}" (${hitCount} matches, showing ${sorted.length} lines)]\n${body}`,
    };
  }

  const startLine = Math.max(1, Math.min(entry.totalLines, Number(args.startLine || 1) || 1));
  const rawEnd = Number(args.endLine || startLine + maxLines - 1) || startLine + maxLines - 1;
  const endLine = Math.max(startLine, Math.min(entry.totalLines, startLine + maxLines - 1, rawEnd));
  const slice = entry.lines.slice(startLine - 1, endLine).map((l, idx) => `L${startLine + idx}: ${l}`);
  let body = slice.join("\n");
  if (body.length > MAX_TOOL_OUTPUT_CHARS) {
    body = body.slice(0, MAX_TOOL_OUTPUT_CHARS) + "\n...[line slice truncated at 12KB; narrow endLine]...";
  }
  return {
    ok: true,
    text: `[bridge.read_result id=${id} | lines ${startLine}-${endLine} of ${entry.totalLines} (${entry.totalChars} chars)]\n${body}`,
  };
}

const RTK_SAFE_CMD_RE = /^(?:git\s+(?:status|diff|log|show|branch)\b|rg\s+|grep\s+|npm\s+test\b|pnpm\s+test\b|pytest\b|cargo\s+(?:test|check|clippy|build)\b|tsc\b|eslint\b|vitest\b|jest\b)/i;

export function maybeWrapCommandWithRtk(commandStr) {
  if (process.env.BRIDGE_RTK === "0") return { wrapped: false, command: commandStr };
  const raw = String(commandStr || "").trim();
  if (!raw || /^rtk\b/i.test(raw)) return { wrapped: false, command: commandStr };
  // Never wrap multi-command chains, pipelines, redirections, subshells, or PowerShell variable assignments
  if (/[\r\n|&;<>`$]/.test(raw)) return { wrapped: false, command: commandStr };
  if (!RTK_SAFE_CMD_RE.test(raw)) return { wrapped: false, command: commandStr };
  return { wrapped: true, command: `rtk ${raw}` };
}

function isRtkFallbackError(rawRes) {
  const txt =
    typeof rawRes === "string"
      ? rawRes
      : Array.isArray(rawRes?.content)
        ? rawRes.content.map((c) => c?.text || "").join("\n")
        : JSON.stringify(rawRes || "");
  return /(?:not recognized as the name of a cmdlet|command not found|not found|'rtk' is not recognized|unknown subcommand|unrecognized subcommand|error: unexpected argument)/i.test(
    txt
  );
}

export function truncateToolPayload(value, maxChars = MAX_TOOL_OUTPUT_CHARS, meta = null) {
  const str = typeof value === "string" ? value : JSON.stringify(value);
  const lineCount = str.split(/\r?\n/).length;
  if (str.length <= maxChars && lineCount <= MAX_TOOL_OUTPUT_LINES) return str;
  if (meta && meta.spill !== false) {
    return spillToolPayload(str, meta);
  }
  const head = str.slice(0, 8000);
  const tail = str.slice(-3000);
  const omitted = str.length - head.length - tail.length;
  return `${head}\n...[Bridge truncated ${omitted} chars to keep AI Studio DOM responsive; use ranged/filtered queries if needed]...\n${tail}`;
}

function extractReadableToolResult(ok, payload, meta = null) {
  let compact = payload;
  if (payload && typeof payload === "object" && Array.isArray(payload.content)) {
    const texts = payload.content
      .map((item) => (typeof item.text === "string" ? item.text : JSON.stringify(item)))
      .join("\n");
    compact = texts;
  }
  return truncateToolPayload(compact, MAX_TOOL_OUTPUT_CHARS, meta || { spill: true });
}

const COMMON_PARAM_ALIASES = {
  filepath: "path",
  file_path: "path",
  targetfile: "path",
  target_file: "path",
  absolutepath: "path",
  absolute_path: "path",
  start_line: "startline",
  fromline: "startline",
  end_line: "endline",
  toline: "endline",
  byte_offset: "byteoffset",
  cmd: "commandline",
  command: "commandline",
  command_line: "commandline",
  wait_ms_before_async: "waitmsbeforeasync",
  notification_timeout_seconds: "notificationtimeoutseconds",
  summary: "toolsummary",
  tool_summary: "toolsummary",
  explanation: "toolsummary",
};

export function normalizeToolArgumentsAgainstSchema(rawArgs, inputSchema, serverName = "") {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) return {};
  if (!inputSchema || typeof inputSchema !== "object" || !inputSchema.properties) {
    return { ...rawArgs };
  }
  const schemaProps = inputSchema.properties;
  const propKeys = Object.keys(schemaProps);
  if (propKeys.length === 0) return { ...rawArgs };

  const canonicalByLower = new Map();
  for (const pk of propKeys) {
    canonicalByLower.set(pk.toLowerCase(), pk);
  }

  const out = {};
  let extractedCwd = "";

  // First pass: keep exact schema matches verbatim
  for (const [k, v] of Object.entries(rawArgs)) {
    if (Object.prototype.hasOwnProperty.call(schemaProps, k)) {
      out[k] = v;
    }
  }

  // Second pass: remap case-insensitive matches & common aliases when canonical key is not set yet
  for (const [k, v] of Object.entries(rawArgs)) {
    if (Object.prototype.hasOwnProperty.call(schemaProps, k)) continue;
    const lower = k.toLowerCase();
    const compactLower = lower.replace(/[_-]/g, "");

    if ((lower === "cwd" || lower === "workdir" || lower === "workingdirectory") && typeof v === "string" && v.trim()) {
      const directCwd = canonicalByLower.get(lower) || canonicalByLower.get("cwd");
      if (directCwd) {
        if (out[directCwd] === undefined) out[directCwd] = v;
        continue;
      }
      if (canonicalByLower.has("commandline")) {
        extractedCwd = v.trim();
        continue;
      }
    }

    const mappedCanonical =
      canonicalByLower.get(lower) ||
      canonicalByLower.get(compactLower) ||
      (COMMON_PARAM_ALIASES[lower] ? canonicalByLower.get(COMMON_PARAM_ALIASES[lower]) : undefined) ||
      (COMMON_PARAM_ALIASES[compactLower] ? canonicalByLower.get(COMMON_PARAM_ALIASES[compactLower]) : undefined);

    if (mappedCanonical && out[mappedCanonical] === undefined) {
      out[mappedCanonical] = v;
      continue;
    }

    const strictAdditional =
      inputSchema.additionalProperties === false || serverName === "gemini-workspace";
    if (!strictAdditional) {
      out[k] = v;
    }
  }

  if (extractedCwd && canonicalByLower.has("commandline")) {
    const cmdKey = canonicalByLower.get("commandline");
    if (typeof out[cmdKey] === "string" && out[cmdKey].trim()) {
      const safeCwd = extractedCwd.replace(/'/g, "''");
      out[cmdKey] = `Set-Location '${safeCwd}'; ${out[cmdKey]}`;
    }
  }

  return out;
}

function formatMcpResultPayload(call, ok, readableText, durationMs = undefined) {
  const bodyObj = {
    id: call.id,
    server: call.server,
    tool: call.tool,
    ok,
    ...(typeof durationMs === "number" ? { durationMs } : {}),
    [ok ? "result" : "error"]: readableText,
  };
  return `@@MCP-RESULT@@\n${JSON.stringify(bodyObj)}\n@@END-MCP-RESULT@@`;
}

export class BridgeOrchestrator {
  constructor({
    db,
    mcpPool,
    sendToExtension,
    broadcastToClients,
    getExtensionState,
    reconnectGraceMs = DEFAULT_RECONNECT_GRACE_MS,
    queueDrainDelayMs = 180,
    autoHealDelayMs = 3500,
    maxAutoHealAttempts = 3,
    publicHubUrl = "",
    dataDir = "",
    uploadsDir = "",
  }) {
    this.db = db;
    this.mcpPool = mcpPool;
    this.sendToExtension = sendToExtension;
    this.broadcastToClients = broadcastToClients;
    this.getExtensionState = getExtensionState;
    this.reconnectGraceMs = Math.max(500, Number(reconnectGraceMs) || DEFAULT_RECONNECT_GRACE_MS);
    this.queueDrainDelayMs = Math.max(1, Number(queueDrainDelayMs) || 180);
    this.autoHealDelayMs = Math.max(5, Number(autoHealDelayMs) || 3500);
    this.maxAutoHealAttempts = Math.max(0, Number(maxAutoHealAttempts ?? 3));
    this.publicHubUrl = String(publicHubUrl || process.env.PUBLIC_HUB_URL || "https://gemini.414222.xyz").replace(
      /\/+$/,
      ""
    );
    this.dataDir = dataDir ? path.resolve(dataDir) : "";
    this.uploadsDir = uploadsDir ? path.resolve(uploadsDir) : this.dataDir ? path.join(this.dataDir, "uploads") : "";
    let savedSbSecret = "";
    try {
      savedSbSecret = String(this.db.getSetting?.("sandboxSyncSecret", "") || "").trim();
      if (!savedSbSecret) {
        savedSbSecret = crypto.randomBytes(24).toString("base64url");
        this.db.setSetting?.("sandboxSyncSecret", savedSbSecret);
      }
    } catch (_) {
      savedSbSecret = crypto.randomBytes(24).toString("base64url");
    }
    this.sandboxToken = savedSbSecret;
    this.pendingRequests = new Map();
    this.pendingControls = new Map();
    this.activeRuns = new Map(); // Map<conversationId, runState> — true multi-session concurrent runs!
    this.conversationTabIds = new Map(); // Map<conversationId, chromeTabId> — isolated per-conversation worker tabs
    this._tabAcquireLock = Promise.resolve();
    this.pendingSteers = []; // Array<{ id, conversationId, text, attachments, attachmentMetas, createdAt }>
    this.pendingQueue = [];  // Array<{ id, conversationId, text, attachments, attachmentMetas, createdAt }>
    this.restoredCheckpoint = null;
    this.restoredCheckpoints = [];
    this.resumeInProgress = false;
    this.disconnectGraceTimer = null;
    this.disconnectedSince = 0;
    this.quotaReset = this._restorePersistedQuotaReset();

    // Load persisted activeRun checkpoint(s) if Hub restarted mid-generation
    try {
      const cp = this.db.getActiveRunCheckpoint?.();
      if (cp && Date.now() - (cp.updatedAt || cp.startedAt || 0) < 2 * 60 * 60 * 1000) {
        if (Array.isArray(cp.pendingSteers)) this.pendingSteers = cp.pendingSteers.map((x) => this._hydrateItemAttachmentsFromDisk(x));
        if (Array.isArray(cp.pendingQueue)) this.pendingQueue = cp.pendingQueue.map((x) => this._hydrateItemAttachmentsFromDisk(x));
        const runEntries =
          Array.isArray(cp.activeRuns) && cp.activeRuns.length > 0
            ? cp.activeRuns
            : cp.conversationId && cp.phase !== "idle"
            ? [cp]
            : [];
        for (const r of runEntries) {
          if (!r || !r.conversationId) continue;
          this.restoredCheckpoints.push(r);
          this.activeRuns.set(r.conversationId, {
            conversationId: r.conversationId,
            provider: r.provider || "aistudio",
            targetTabId: r.targetTabId || null,
            requestId: r.requestId || null,
            round: r.round || 1,
            maxToolRounds: r.maxToolRounds || DEFAULT_MAX_TOOL_ROUNDS,
            phase: r.phase || "streaming",
            startedAt: r.startedAt || Date.now(),
            reconnecting: true,
            cancelled: false,
            resumingFromCheckpoint: true,
          });
        }
        this.restoredCheckpoint = this.restoredCheckpoints[0] || null;
      } else if (cp) {
        this.db.setActiveRunCheckpoint?.(null);
      }

      // Optional pre-restart multi-run handoff file (bridges v3.20.0 single-run SIGTERM -> v3.20.4 multi-run)
      if (this.dataDir) {
        const handoffPath = path.join(this.dataDir, "pre-restart-runs.json");
        if (fs.existsSync(handoffPath)) {
          const ho = JSON.parse(fs.readFileSync(handoffPath, "utf8"));
          try { fs.rmSync(handoffPath, { force: true }); } catch (_) {}
          if (ho && Date.now() - Number(ho.savedAt || 0) < 90000) {
            for (const r of ho.activeRuns || []) {
              if (!r?.conversationId || this.activeRuns.has(r.conversationId)) continue;
              this.restoredCheckpoints.push(r);
              this.activeRuns.set(r.conversationId, {
                conversationId: r.conversationId,
                provider: r.provider || "aistudio",
                targetTabId: r.targetTabId || null,
                requestId: r.requestId || null,
                round: r.round || 1,
                maxToolRounds: r.maxToolRounds || DEFAULT_MAX_TOOL_ROUNDS,
                phase: r.phase || "streaming",
                startedAt: r.startedAt || Date.now(),
                reconnecting: true,
                cancelled: false,
                resumingFromCheckpoint: true,
              });
            }
            for (const st of ho.steers || []) {
              if (st?.id && !this.pendingSteers.some((x) => x.id === st.id)) {
                this.pendingSteers.push(this._hydrateItemAttachmentsFromDisk(st));
              }
            }
            for (const qu of ho.queued || []) {
              if (qu?.id && !this.pendingQueue.some((x) => x.id === qu.id)) {
                this.pendingQueue.push(this._hydrateItemAttachmentsFromDisk(qu));
              }
            }
            this.restoredCheckpoint = this.restoredCheckpoints[0] || this.restoredCheckpoint;
          }
        }
      }
    } catch (_) {}

    // Persistent 1s active-run heartbeat over /ws/extension:
    // 1. Resets Chrome MV3 Service Worker's 30s idle termination timer throughout multi-minute Build runs
    // 2. Self-restores background-tab bridge_tick pulses even after extension reloads
    // 3. Auto-reconciles any quiet active request every 12s so completed background turns never hang
    this.activeRunHeartbeatTimer = setInterval(() => {
      if (this.activeRuns.size === 0) return;
      const ext = this.getExtensionState?.();
      if (!ext || !ext.connected) return;
      const now = Date.now();
      this.sendToExtension({
        type: "hub_active_tick",
        activeRuns: this.getActiveRuns(),
      });
      for (const r of this.activeRuns.values()) {
        if (!r || !r.requestId || r.reconnecting) continue;
        const lastBeat = Math.max(r.lastStreamAt || 0, r.startedAt || 0);
        const lastRec = r.lastAutoReconcileAt || 0;
        if (now - lastBeat >= 12000 && now - lastRec >= 12000) {
          r.lastAutoReconcileAt = now;
          this.sendToExtension({
            type: "reconcile_request",
            provider: r.provider || "aistudio",
            ...(typeof r.targetTabId === "number" ? { targetTabId: r.targetTabId } : {}),
            requestId: r.requestId,
          });
        }
      }
    }, 1000);
    this.activeRunHeartbeatTimer.unref?.();
  }

  // Compatibility getter for tests/callers inspecting the primary active run
  get activeRun() {
    for (const r of this.activeRuns.values()) return r;
    return null;
  }

  getWsyncUrl(convId = "") {
    const base = `${this.publicHubUrl}/api/sandbox/wsync.cjs?t=${encodeURIComponent(this.sandboxToken)}`;
    return convId ? `${base}&c=${encodeURIComponent(convId)}` : base;
  }

  getConversationWorkdirHint(conv) {
    if (!conv) return "D:\\Workspace\\<your-repo>";
    let tail = [];
    try {
      tail = this.db.getMessagesTail
        ? this.db.getMessagesTail(conv.id, 10).messages
        : (this.db.getMessages?.(conv.id) || []).slice(-10);
    } catch (_) {}
    return inferConversationWorkdir(conv, tail);
  }

  resolveSandboxTargetConvId(convIdHint = "") {
    const cleanHint = String(convIdHint || "").trim();
    if (cleanHint && this.db.getConversation?.(cleanHint)) {
      return cleanHint;
    }
    for (const r of this.activeRuns.values()) {
      if (r && r.provider === "aistudio") return r.conversationId;
    }
    for (const r of this.activeRuns.values()) {
      if (r) return r.conversationId;
    }
    return "";
  }

  _readAttachmentBuffer(attOrMeta) {
    if (!attOrMeta) return null;
    if (typeof attOrMeta.dataUrl === "string" && attOrMeta.dataUrl.startsWith("data:")) {
      const m = attOrMeta.dataUrl.match(/^data:([^;,]+)?(?:;base64)?,([\s\S]+)$/);
      if (m) {
        return {
          buf: Buffer.from(m[2].replace(/\s+/g, ""), "base64"),
          mimeType: String(attOrMeta.mimeType || m[1] || "application/octet-stream").trim(),
          name: String(attOrMeta.name || "attachment"),
        };
      }
    }
    if (this.uploadsDir && typeof attOrMeta.url === "string" && attOrMeta.url.startsWith("/api/uploads/")) {
      const safeName = path.basename(attOrMeta.url.split("?")[0]);
      const fullPath = path.resolve(this.uploadsDir, safeName);
      if (fullPath.startsWith(this.uploadsDir) && fs.existsSync(fullPath)) {
        try {
          const buf = fs.readFileSync(fullPath);
          return {
            buf,
            mimeType: String(attOrMeta.mimeType || "application/octet-stream").trim(),
            name: String(attOrMeta.name || safeName),
          };
        } catch (_) {}
      }
    }
    return null;
  }

  _hydrateItemAttachmentsFromDisk(item) {
    if (!item || typeof item !== "object") return item;
    const metas = Array.isArray(item.attachmentMetas) ? item.attachmentMetas : [];
    const existing = Array.isArray(item.attachments) ? item.attachments : [];
    if (existing.length > 0 || metas.length === 0) return item;
    const hydrated = [];
    for (const meta of metas) {
      const loaded = this._readAttachmentBuffer(meta);
      if (loaded && loaded.buf) {
        hydrated.push({
          name: loaded.name,
          mimeType: loaded.mimeType,
          size: loaded.buf.length,
          dataUrl: `data:${loaded.mimeType};base64,${loaded.buf.toString("base64")}`,
        });
      }
    }
    return { ...item, attachments: hydrated };
  }

  consumePendingSteersForSandbox(convId = "", publicOrigin = "") {
    const targetConvId = this.resolveSandboxTargetConvId(convId);
    if (!targetConvId || this.pendingSteers.length === 0) return null;
    const steersForHere = [];
    this.pendingSteers = this.pendingSteers.filter((s) => {
      if (s && s.conversationId === targetConvId) {
        steersForHere.push(s);
        return false;
      }
      return true;
    });
    if (steersForHere.length === 0) return null;

    this._saveRunCheckpoint();
    this.broadcastQueueUpdate();

    const origin = String(publicOrigin || this.publicHubUrl || "https://gemini.414222.xyz").replace(/\/+$/, "");
    const steerFiles = [];
    const blocks = [];
    let fileCounter = 0;

    for (const stItem of steersForHere) {
      const steerUserMsg = this.db.addMessage(targetConvId, "user", stItem.text || "", {
        source: "bridge-steer",
        steeredMidRun: true,
        ...(Array.isArray(stItem.attachmentMetas) && stItem.attachmentMetas.length > 0
          ? { attachments: stItem.attachmentMetas }
          : {}),
      });
      this.broadcastToClients({ type: "message_added", conversationId: targetConvId, message: steerUserMsg });

      const sources =
        Array.isArray(stItem.attachmentMetas) && stItem.attachmentMetas.length > 0
          ? stItem.attachmentMetas
          : Array.isArray(stItem.attachments)
          ? stItem.attachments
          : [];
      const fileLines = [];
      for (const src of sources) {
        const loaded = this._readAttachmentBuffer(src);
        if (!loaded || !loaded.buf) continue;
        fileCounter += 1;
        const safeBase = loaded.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 72) || `steer_${fileCounter}.bin`;
        const stagedName = `${fileCounter}-${safeBase}`;
        const stageId = createStageSlot(loaded.buf, loaded.mimeType, 30 * 60 * 1000, false);
        const stageUrl = `${origin}/api/sandbox/stage/${stageId}`;
        steerFiles.push({
          name: stagedName,
          mimeType: loaded.mimeType,
          size: loaded.buf.length,
          stageUrl,
        });
        fileLines.push(
          `  - ${stagedName} (${loaded.mimeType}, ${Math.max(1, Math.round(loaded.buf.length / 1024))} KB):\n` +
            `    Download into your sandbox & inspect right now:\n` +
            `    mkdir -p /app/applet/ws/.steers && curl -fsSL "${stageUrl}" -o "/app/applet/ws/.steers/${stagedName}"\n` +
            `    Then call your native \`view_file\` tool on \`ws/.steers/${stagedName}\`!`
        );
      }

      blocks.push(
        [
          stItem.text ? `User message:\n${stItem.text}` : "User sent attached file(s):",
          ...(fileLines.length > 0 ? [`Attached file(s):\n${fileLines.join("\n")}`] : []),
        ].join("\n")
      );
    }

    const steerNoticeText = [
      "================================================================",
      "[URGENT USER MID-RUN STEER / NEW INSTRUCTION — READ IMMEDIATELY]",
      "The user just sent a live mid-run steer while you were working:",
      "",
      blocks.join("\n\n---\n\n"),
      "",
      "ACTION REQUIRED: Stop any obsolete checks that conflict with this steer, inspect any attached steer file(s), and incorporate the user's new instruction immediately in this turn!",
      "MANDATORY IMMEDIATE PROGRESS ACK: In your very next native `run_command`, run `node /tmp/wsync.cjs progress \"<1 concise sentence in user language confirming how you are applying this steer right now>\"` so the user gets immediate live confirmation!",
      "================================================================",
    ].join("\n");

    return { steerNoticeText, steerFiles };
  }

  recordSandboxActivity({
    convId = "",
    server = "sandbox",
    tool = "sync",
    args = {},
    ok = true,
    text = "",
    durationMs = 0,
    callId: providedCallId = "",
    skipRunningBroadcast = false,
  }) {
    const targetConvId = this.resolveSandboxTargetConvId(convId);
    if (!targetConvId) return null;
    const run = this._getRun(targetConvId);
    if (run) {
      run.sandboxSteps = (run.sandboxSteps || 0) + 1;
      run.lastStreamAt = Date.now();
      run.lastContentChangeAt = run.lastStreamAt;
    }
    const callId = providedCallId || `sb-${crypto.randomBytes(4).toString("hex")}`;
    if (!skipRunningBroadcast) {
      this.broadcastToClients({
        type: "tool_running",
        conversationId: targetConvId,
        round: run?.round || 1,
        outOfBandSandbox: true,
        calls: [{ id: callId, server, tool, arguments: args, outOfBandSandbox: true }],
      });
    }
    const toolMsg = this.db.addMessage(targetConvId, "tool", String(text || "").slice(0, 16000), {
      id: callId,
      server,
      tool,
      arguments: args,
      ok: Boolean(ok),
      durationMs: Number(durationMs) || 0,
      outOfBandSandbox: true,
    });
    this.broadcastToClients({ type: "message_added", conversationId: targetConvId, message: toolMsg });
    return toolMsg;
  }

  postSandboxProgress({ convId = "", summary = "" }) {
    const cleanSummary = String(summary || "").trim();
    const targetConvId = this.resolveSandboxTargetConvId(convId);
    if (!cleanSummary || !targetConvId) return null;
    const run = this._getRun(targetConvId);
    const conv = this.db.getConversation?.(targetConvId);
    const progMsg = this.db.addMessage(targetConvId, "assistant", cleanSummary, {
      round: run?.round || 1,
      isProgressUpdate: true,
      cleanProse: cleanSummary,
      toolCallCount: 0,
      model: conv?.model || "",
      outOfBandSandbox: true,
    });
    this.broadcastToClients({ type: "message_added", conversationId: targetConvId, message: progMsg });
    return progMsg;
  }

  async executeOutOfBandSandboxMcp({ convId = "", server = "", tool = "", arguments: rawArgs = {} }) {
    const targetConvId = this.resolveSandboxTargetConvId(convId);
    const conv = targetConvId ? this.db.getConversation?.(targetConvId) : null;
    const hubSettings = this.db.getHubSettings();
    const srvName = String(server || "").trim();
    const toolName = String(tool || "").trim();
    if (!srvName || !toolName) {
      return { ok: false, error: "Both server and tool are required." };
    }

    if (isGatedSandboxFileTool(srvName, toolName)) {
      const workdirHint = this.getConversationWorkdirHint(conv);
      const errMsg =
        `[MECHANICALLY BLOCKED] "${srvName}.${toolName}" is disabled in Build Sandbox Hybrid mode.\n` +
        `Mount the workspace onto /app/applet/ws/ via: node /tmp/wsync.cjs pull "${workdirHint}"\n` +
        `Then inspect, search, and edit files natively in /app/applet/ws/ with Build's view_file / replace_file_content / multi_replace_file_content / run_command, and push changes back via: node /tmp/wsync.cjs push --verify "git status -s && git diff --stat"`;
      this.recordSandboxActivity({
        convId: targetConvId,
        server: srvName,
        tool: toolName,
        args: rawArgs,
        ok: false,
        text: errMsg,
        durationMs: 0,
      });
      return { ok: false, error: errMsg };
    }

    const run = targetConvId ? this._getRun(targetConvId) : null;
    const forcedServers = run?.turnForcedServers instanceof Set ? run.turnForcedServers : null;
    if (!this.isToolEnabled(srvName, toolName, hubSettings, forcedServers)) {
      const errMsg = `Tool "${srvName}.${toolName}" is currently disabled in Run settings.`;
      this.recordSandboxActivity({
        convId: targetConvId,
        server: srvName,
        tool: toolName,
        args: rawArgs,
        ok: false,
        text: errMsg,
        durationMs: 0,
      });
      return { ok: false, error: errMsg };
    }

    const startedAt = Date.now();
    let effectiveArgs = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    try {
      const srvDef = (this.mcpPool.getAllToolsByServer?.() || []).find((s) => s.name === srvName);
      const toolDef = (srvDef?.tools || []).find((t) => t.name === toolName);
      if (toolDef?.inputSchema) {
        effectiveArgs = normalizeToolArgumentsAgainstSchema(effectiveArgs, toolDef.inputSchema, srvName);
      }
    } catch (_) {}

    const callId = `sb-${crypto.randomBytes(4).toString("hex")}`;
    const toolEntry = {
      id: callId,
      server: srvName,
      tool: toolName,
      arguments: effectiveArgs,
      outOfBandSandbox: true,
      startedAt,
    };
    if (targetConvId) {
      if (run) {
        run.lastStreamAt = Date.now();
        run.lastContentChangeAt = run.lastStreamAt;
        if (!Array.isArray(run.activeTools)) run.activeTools = [];
        run.activeTools = [...run.activeTools.filter((t) => t && t.id !== callId), toolEntry];
      }
      this.broadcastToClients({
        type: "tool_running",
        conversationId: targetConvId,
        round: run?.round || 1,
        outOfBandSandbox: true,
        calls: [toolEntry],
      });
    }

    try {
      let rtkOriginalArgs = null;
      let callArgs = effectiveArgs;
      if ((toolName === "run_command" || toolName === "exec_command") && effectiveArgs && typeof effectiveArgs === "object") {
        const cmdKey =
          typeof effectiveArgs.CommandLine === "string"
            ? "CommandLine"
            : typeof effectiveArgs.cmd === "string"
            ? "cmd"
            : null;
        if (cmdKey) {
          const rtkRes = maybeWrapCommandWithRtk(effectiveArgs[cmdKey]);
          if (rtkRes.wrapped) {
            rtkOriginalArgs = effectiveArgs;
            callArgs = { ...effectiveArgs, [cmdKey]: rtkRes.command };
          }
        }
      }
      callArgs = sanitizeMcpToolArgs(callArgs);
      if (rtkOriginalArgs) rtkOriginalArgs = sanitizeMcpToolArgs(rtkOriginalArgs);
      let rawRes = await this.mcpPool.callTool(srvName, toolName, callArgs);
      if (rtkOriginalArgs && (rawRes?.isError === true || isRtkFallbackError(rawRes))) {
        rawRes = await this.mcpPool.callTool(srvName, toolName, rtkOriginalArgs);
      }
      const isToolErr = Boolean(rawRes && typeof rawRes === "object" && rawRes.isError === true);
      const callOk = !isToolErr;
      let rawText = "";
      if (typeof rawRes === "string") rawText = rawRes;
      else if (rawRes && Array.isArray(rawRes.content)) {
        rawText = rawRes.content.map((item) => (typeof item?.text === "string" ? item.text : JSON.stringify(item))).join("\n");
      } else {
        rawText = JSON.stringify(rawRes ?? "");
      }
      const durationMs = Date.now() - startedAt;
      this.recordSandboxActivity({
        convId: targetConvId,
        server: srvName,
        tool: toolName,
        args: effectiveArgs,
        ok: callOk,
        text: rawText,
        durationMs,
        callId,
        skipRunningBroadcast: true,
      });
      const steered = this.consumePendingSteersForSandbox(targetConvId);
      const outTextWithSteer = steered ? `${rawText}\n\n${steered.steerNoticeText}` : rawText;
      return callOk
        ? {
            ok: true,
            text: outTextWithSteer,
            durationMs,
            ...(steered ? { steerText: steered.steerNoticeText, steerFiles: steered.steerFiles } : {}),
          }
        : {
            ok: false,
            error: outTextWithSteer,
            text: outTextWithSteer,
            durationMs,
            ...(steered ? { steerText: steered.steerNoticeText, steerFiles: steered.steerFiles } : {}),
          };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const durationMs = Date.now() - startedAt;
      this.recordSandboxActivity({
        convId: targetConvId,
        server: srvName,
        tool: toolName,
        args: effectiveArgs,
        ok: false,
        text: errMsg,
        durationMs,
        callId,
        skipRunningBroadcast: true,
      });
      const steered = this.consumePendingSteersForSandbox(targetConvId);
      const errWithSteer = steered ? `${errMsg}\n\n${steered.steerNoticeText}` : errMsg;
      return {
        ok: false,
        error: errWithSteer,
        durationMs,
        ...(steered ? { steerText: steered.steerNoticeText, steerFiles: steered.steerFiles } : {}),
      };
    } finally {
      if (run && Array.isArray(run.activeTools)) {
        run.activeTools = run.activeTools.filter((t) => t && t.id !== callId);
        run.lastContentChangeAt = Date.now();
      }
    }
  }

  _getRun(conversationId) {
    return conversationId ? this.activeRuns.get(conversationId) || null : null;
  }

  _getConflictingActiveRun(conversationId, _provider = null, targetTabId = null) {
    if (conversationId && this.activeRuns.has(conversationId)) {
      return this.activeRuns.get(conversationId);
    }
    if (typeof targetTabId === "number") {
      for (const r of this.activeRuns.values()) {
        if (typeof r.targetTabId === "number" && r.targetTabId === targetTabId) {
          return r;
        }
      }
    }
    return null;
  }

  getConflictingActiveRun(conversationId, targetTabId = null) {
    return this._serializeRun(this._getConflictingActiveRun(conversationId, null, targetTabId));
  }

  _getRunByRequestId(requestId) {
    if (!requestId) return null;
    for (const r of this.activeRuns.values()) {
      if (r.requestId === requestId) return r;
    }
    return null;
  }

  _stripLargeDataUrlsForCheckpoint(items = []) {
    return (items || []).map((it) => ({
      id: it.id,
      conversationId: it.conversationId,
      text: it.text || "",
      attachments: Array.isArray(it.attachments) ? it.attachments : [],
      attachmentMetas: Array.isArray(it.attachmentMetas) ? it.attachmentMetas : [],
      createdAt: it.createdAt || Date.now(),
    }));
  }

  _saveRunCheckpoint(extra = {}) {
    if (!this.db.setActiveRunCheckpoint) return;
    const primaryRun = this.activeRun;
    if (!primaryRun) {
      if (this.pendingQueue.length === 0 && this.pendingSteers.length === 0) {
        this.db.setActiveRunCheckpoint(null);
      } else {
        this.db.setActiveRunCheckpoint({
          conversationId: this.pendingQueue[0]?.conversationId || this.pendingSteers[0]?.conversationId || "",
          provider: "aistudio",
          targetTabId: null,
          requestId: null,
          round: 0,
          maxToolRounds: DEFAULT_MAX_TOOL_ROUNDS,
          phase: "idle",
          startedAt: Date.now(),
          updatedAt: Date.now(),
          pendingSteers: this._stripLargeDataUrlsForCheckpoint(this.pendingSteers),
          pendingQueue: this._stripLargeDataUrlsForCheckpoint(this.pendingQueue),
        });
      }
      this._syncRunStateToExtension();
      return;
    }
    const allRuns = Array.from(this.activeRuns.values()).map((r) => ({
      conversationId: r.conversationId,
      provider: r.provider || "aistudio",
      model: r.model || "",
      targetTabId: r.targetTabId || null,
      requestId: r.requestId || null,
      round: r.round || 1,
      maxToolRounds: r.maxToolRounds || DEFAULT_MAX_TOOL_ROUNDS,
      phase: r.phase || "thinking",
      startedAt: r.startedAt || Date.now(),
    }));
    this.db.setActiveRunCheckpoint({
      conversationId: primaryRun.conversationId,
      provider: primaryRun.provider || "aistudio",
      model: primaryRun.model || "",
      targetTabId: primaryRun.targetTabId || null,
      requestId: primaryRun.requestId || null,
      round: primaryRun.round || 1,
      maxToolRounds: primaryRun.maxToolRounds || DEFAULT_MAX_TOOL_ROUNDS,
      phase: primaryRun.phase || "thinking",
      startedAt: primaryRun.startedAt || Date.now(),
      updatedAt: Date.now(),
      activeRuns: allRuns,
      pendingSteers: this._stripLargeDataUrlsForCheckpoint(this.pendingSteers),
      pendingQueue: this._stripLargeDataUrlsForCheckpoint(this.pendingQueue),
      ...extra,
    });
    this._syncRunStateToExtension();
  }

  getQueueSnapshot() {
    const mapItem = (it, mode) => {
      const conv = it.conversationId ? this.db.getConversation?.(it.conversationId) : null;
      return {
        id: it.id,
        mode,
        conversationId: it.conversationId,
        aistudioUrl: conv?.aistudio_url || "",
        targetTabId: typeof it.targetTabId === "number" ? it.targetTabId : null,
        text: it.text || "",
        attachmentCount: Array.isArray(it.attachmentMetas) ? it.attachmentMetas.length : 0,
        attachmentMetas: Array.isArray(it.attachmentMetas) ? it.attachmentMetas : [],
        createdAt: it.createdAt,
      };
    };
    return {
      steers: this.pendingSteers.map((x) => mapItem(x, "steer")),
      queued: this.pendingQueue.map((x) => mapItem(x, "queue")),
    };
  }

  broadcastQueueUpdate() {
    this.broadcastToClients({
      type: "queue_updated",
      ...this.getQueueSnapshot(),
    });
    this._syncRunStateToExtension();
  }

  enqueueMidRunMessage(conversationId, text, mode = "steer", options = {}) {
    const cleanMode = mode === "queue" ? "queue" : "steer";
    const item = {
      id: `${cleanMode}-${crypto.randomUUID()}`,
      conversationId,
      targetTabId: typeof options.targetTabId === "number" ? options.targetTabId : null,
      fromNativeTab: Boolean(options.fromNativeTab),
      text: String(text || ""),
      attachments: Array.isArray(options.attachments) ? options.attachments : [],
      attachmentMetas: Array.isArray(options.attachmentMetas) ? options.attachmentMetas : [],
      createdAt: Date.now(),
    };
    const placedMode =
      cleanMode === "steer" && this.activeRuns.has(conversationId) ? "steer" : "queue";
    if (placedMode === "steer") {
      this.pendingSteers.push(item);
    } else {
      this.pendingQueue.push(item);
    }
    this._saveRunCheckpoint();
    this.broadcastQueueUpdate();
    if (!this._getConflictingActiveRun(conversationId, null, item.targetTabId)) {
      this._drainNextQueuedRun(conversationId);
    }
    return {
      id: item.id,
      mode: placedMode,
      queue: this.getQueueSnapshot(),
    };
  }

  removePendingItem(itemId) {
    const beforeS = this.pendingSteers.length;
    const beforeQ = this.pendingQueue.length;
    let removed = null;
    this.pendingSteers = this.pendingSteers.filter((x) => {
      if (x.id === itemId) {
        removed = { ...x, mode: "steer" };
        return false;
      }
      return true;
    });
    this.pendingQueue = this.pendingQueue.filter((x) => {
      if (x.id === itemId) {
        removed = { ...x, mode: "queue" };
        return false;
      }
      return true;
    });
    if (this.pendingSteers.length !== beforeS || this.pendingQueue.length !== beforeQ) {
      this._saveRunCheckpoint();
      this.broadcastQueueUpdate();
    }
    return removed;
  }

  togglePendingItemMode(itemId) {
    const sIdx = this.pendingSteers.findIndex((x) => x.id === itemId);
    if (sIdx !== -1) {
      const [item] = this.pendingSteers.splice(sIdx, 1);
      this.pendingQueue.push(item);
      this._saveRunCheckpoint();
      this.broadcastQueueUpdate();
      return { id: item.id, mode: "queue" };
    }
    const qIdx = this.pendingQueue.findIndex((x) => x.id === itemId);
    if (qIdx !== -1) {
      const [item] = this.pendingQueue.splice(qIdx, 1);
      if (this.activeRuns.has(item.conversationId)) {
        this.pendingSteers.push(item);
        this._saveRunCheckpoint();
        this.broadcastQueueUpdate();
        return { id: item.id, mode: "steer" };
      }
      this.pendingQueue.splice(qIdx, 0, item);
      return { id: item.id, mode: "queue" };
    }
    return null;
  }

  interruptWithPendingItem(itemId) {
    let target = null;
    const sIdx = this.pendingSteers.findIndex((x) => x.id === itemId);
    if (sIdx !== -1) {
      [target] = this.pendingSteers.splice(sIdx, 1);
    } else {
      const qIdx = this.pendingQueue.findIndex((x) => x.id === itemId);
      if (qIdx !== -1) {
        [target] = this.pendingQueue.splice(qIdx, 1);
      }
    }
    if (!target) return null;
    target = this._hydrateItemAttachmentsFromDisk(target);

    // Preserve any sibling pending steers for this same conversation by merging them into this interrupted turn!
    const siblingSteers = [];
    this.pendingSteers = this.pendingSteers.filter((s) => {
      if (s && s.conversationId === target.conversationId) {
        siblingSteers.push(this._hydrateItemAttachmentsFromDisk(s));
        return false;
      }
      return true;
    });
    if (siblingSteers.length > 0) {
      const texts = [target.text, ...siblingSteers.map((s) => s.text)].filter(Boolean);
      target.text = texts.join("\n\n");
      target.attachments = [...(target.attachments || []), ...siblingSteers.flatMap((s) => s.attachments || [])];
      target.attachmentMetas = [
        ...(target.attachmentMetas || []),
        ...siblingSteers.flatMap((s) => s.attachmentMetas || []),
      ];
    }

    const targetRun = this._getRun(target.conversationId);
    if (!target.targetTabId && targetRun?.targetTabId) {
      target.targetTabId = targetRun.targetTabId;
      target.fromNativeTab = true;
    }
    target._afterInterrupt = Boolean(targetRun);
    this.pendingQueue.unshift(target);
    if (targetRun) {
      this.cancelActiveRun(target.conversationId);
    } else {
      this._saveRunCheckpoint();
      this.broadcastQueueUpdate();
      this._drainNextQueuedRun(target.conversationId);
    }
    return { id: target.id, interrupted: true };
  }

  _drainNextQueuedRun(preferredConvId = null) {
    if (this.pendingQueue.length === 0) return;
    const ext = this.getExtensionState?.();
    if (!ext || !ext.connected) return;
    let pickIdx = -1;
    if (preferredConvId) {
      pickIdx = this.pendingQueue.findIndex(
        (q) => q && q.conversationId === preferredConvId && !this._getConflictingActiveRun(q.conversationId, null, q.targetTabId)
      );
    }
    if (pickIdx === -1) {
      pickIdx = this.pendingQueue.findIndex(
        (q) => q && q.conversationId && !this._getConflictingActiveRun(q.conversationId, null, q.targetTabId)
      );
    }
    if (pickIdx === -1) return;
    const [rawNext] = this.pendingQueue.splice(pickIdx, 1);
    const next = this._hydrateItemAttachmentsFromDisk(rawNext);
    const drainDelay = next?._afterInterrupt ? Math.max(1100, this.queueDrainDelayMs) : this.queueDrainDelayMs;
    if (next) delete next._afterInterrupt;
    this._saveRunCheckpoint();
    this.broadcastQueueUpdate();
    if (!next || !next.conversationId) return;
    setTimeout(() => {
      const extNow = this.getExtensionState?.();
      if (this._getConflictingActiveRun(next.conversationId, null, next.targetTabId) || !extNow || !extNow.connected) {
        this.pendingQueue.unshift(next);
        this._saveRunCheckpoint();
        this.broadcastQueueUpdate();
        return;
      }
      this.runUserMessage(next.conversationId, next.text, {
        attachments: next.attachments,
        attachmentMetas: next.attachmentMetas,
        ...(next.fromNativeTab || typeof next.targetTabId === "number"
          ? { fromNativeTab: true, targetTabId: next.targetTabId }
          : {}),
      }).catch(() => {});
    }, drainDelay);
  }

  _serializeRun(run) {
    if (!run) return null;
    const conv = run.conversationId ? this.db.getConversation?.(run.conversationId) : null;
    return {
      conversationId: run.conversationId,
      provider: run.provider || "aistudio",
      model: conv?.model || run.model || "",
      targetTabId: typeof run.targetTabId === "number" ? run.targetTabId : null,
      aistudioUrl: conv?.aistudio_url || "",
      requestId: run.requestId,
      round: run.round,
      maxToolRounds: run.maxToolRounds || DEFAULT_MAX_TOOL_ROUNDS,
      phase: run.phase || "thinking",
      nativeStep: run.nativeStep || "",
      nativeStepCount: Number(run.nativeStepCount) || 0,
      activeTools: Array.isArray(run.activeTools) ? run.activeTools : [],
      startedAt: run.startedAt,
      lastActivityAt: run.lastContentChangeAt || run.lastStreamAt || run.startedAt,
      reconnecting: Boolean(run.reconnecting),
      steerCount: this.pendingSteers.filter((s) => s.conversationId === run.conversationId).length,
      queueCount: this.pendingQueue.filter((q) => q.conversationId === run.conversationId).length,
    };
  }

  getActiveRun(conversationId = null) {
    const run = conversationId ? this._getRun(conversationId) : this.activeRun;
    return this._serializeRun(run);
  }

  _restorePersistedQuotaReset() {
    try {
      const saved = this.db?.getSetting?.("quotaReset", null);
      if (saved && typeof saved.resetAt === "number" && saved.resetAt > Date.now()) {
        return saved;
      }
      if (this.db?.db) {
        const rows = this.db.db
          .prepare(
            `SELECT m.content, m.created_at, c.provider, c.model
             FROM messages m
             LEFT JOIN conversations c ON c.id = m.conversation_id
             WHERE m.role = 'assistant'
               AND (m.content LIKE '%resets in%' OR m.content LIKE '%后重置%')
             ORDER BY m.created_at DESC
             LIMIT 6`
          )
          .all();
        for (const r of rows) {
          const parsed = parseQuotaResetTimestamp(r.content, Number(r.created_at) || Date.now());
          if (parsed && parsed.resetAt > Date.now()) {
            const restored = {
              resetAt: parsed.resetAt,
              reason: parsed.reason,
              provider: r.provider || "aistudio",
              model: r.model || "",
              detectedAt: Number(r.created_at) || Date.now(),
            };
            this.db.setSetting?.("quotaReset", restored);
            return restored;
          }
        }
      }
    } catch (_) {}
    return null;
  }

  getQuotaReset() {
    if (this.quotaReset && this.quotaReset.resetAt <= Date.now()) {
      this.quotaReset = null;
      try {
        this.db?.setSetting?.("quotaReset", null);
      } catch (_) {}
    }
    return this.quotaReset;
  }

  recordQuotaResetFromText(text, provider = "aistudio", model = "", options = {}) {
    const parsed = parseQuotaResetTimestamp(text, Date.now(), options);
    if (!parsed) return null;
    this.quotaReset = {
      resetAt: parsed.resetAt,
      reason: parsed.reason,
      estimated: Boolean(parsed.estimated),
      provider,
      model: String(model || "").trim(),
      detectedAt: Date.now(),
    };
    try {
      this.db?.setSetting?.("quotaReset", this.quotaReset);
    } catch (_) {}
    this.broadcastToClients({ type: "quota_reset_updated", quotaReset: this.quotaReset });
    return this.quotaReset;
  }

  clearQuotaReset(completedModel = "") {
    if (!this.quotaReset) return;
    if (
      completedModel &&
      this.quotaReset.model &&
      completedModel.trim().toLowerCase() !== this.quotaReset.model.trim().toLowerCase()
    ) {
      return;
    }
    this.quotaReset = null;
    try {
      this.db?.setSetting?.("quotaReset", null);
    } catch (_) {}
    this.broadcastToClients({ type: "quota_reset_updated", quotaReset: null });
  }

  _scheduleSmartTitleUpdate(conversationId, userText, assistantText = "", targetTabId = null) {
    (async () => {
      const cur = this.db?.getConversation?.(conversationId);
      if (!cur || !isPlaceholderOrDumpTitle(cur.title)) return;
      const aiTitle = await generateSmartTitle({
        userText,
        assistantText,
        fallback: "",
      });
      if (!aiTitle || aiTitle === cur.title) return;
      const latest = this.db?.getConversation?.(conversationId);
      if (!latest || !isPlaceholderOrDumpTitle(latest.title)) return;
      const updated = this.db.updateConversation(conversationId, { title: aiTitle, touch: false });
      this.broadcastToClients({ type: "conversation_updated", conversation: updated });
      if (
        updated.provider === "aistudio" &&
        updated.aistudio_url &&
        /\/apps\/[^/?#]+/i.test(updated.aistudio_url)
      ) {
        this.sendControlCommand(
          {
            action: "rename_session",
            provider: "aistudio",
            url: updated.aistudio_url,
            title: aiTitle.slice(0, 48),
            force: true,
            ...(typeof targetTabId === "number" ? { targetTabId } : {}),
          },
          10000
        ).catch(() => {});
      }
    })().catch(() => {});
  }

  async autoRenameMessyBuildConversations() {
    const convs = (this.db?.listConversations?.() || []).filter(
      (c) => c.provider === "aistudio" && Number(c.message_count || 0) > 0 && isPlaceholderOrDumpTitle(c.title)
    );
    const renamed = [];
    for (const c of convs) {
      const head = this.db.getHeadMessages ? this.db.getHeadMessages(c.id, 10) : this.db.getMessages(c.id).slice(0, 10);
      const userCandidates = head
        .filter((m) => m.role === "user" && !isCompactionOrTrivialPrompt(m.content))
        .map((m) => m.content);
      const goalPrefix = c.goal ? `Session Goal: ${c.goal}\n` : "";
      const firstUser = goalPrefix + userCandidates.slice(0, 2).join("\n---\n");
      const firstAsst =
        head.find((m) => m.role === "assistant" && !isCompactionOrTrivialPrompt(m.content))?.content || "";
      if (!firstUser.trim() && !firstAsst.trim()) continue;
      const nextTitle = await generateSmartTitle({ userText: firstUser, assistantText: firstAsst, fallback: "" });
      if (nextTitle && nextTitle !== c.title && !isPlaceholderOrDumpTitle(nextTitle)) {
        const updated = this.db.updateConversation(c.id, { title: nextTitle, touch: false });
        this.broadcastToClients({ type: "conversation_updated", conversation: updated });
        if (c.aistudio_url && /\/apps\/(?:drive\/)?[A-Za-z0-9_.-]+/i.test(c.aistudio_url)) {
          this.sendControlCommand(
            {
              action: "rename_session",
              provider: "aistudio",
              mode: c.mode || "apps",
              url: c.aistudio_url,
              title: nextTitle,
              force: true,
            },
            6000
          ).catch(() => {});
        }
        renamed.push({ id: c.id, from: c.title, to: nextTitle });
      }
    }
    return renamed;
  }

  getActiveRuns() {
    return Array.from(this.activeRuns.values()).map((r) => this._serializeRun(r)).filter(Boolean);
  }

  async bounceConversationTab(conversationId) {
    const conv = this.db.getConversation?.(conversationId);
    if (!conv || !conv.aistudio_url || !isConcreteAiStudioSessionUrl(conv.aistudio_url)) {
      return { ok: false, error: "No concrete AI Studio URL on conversation" };
    }
    const desiredProvider = conv.provider === "gemini" ? "gemini" : "aistudio";
    const desiredMode = desiredProvider === "gemini" ? "chat" : conv.mode === "chat" ? "chat" : "apps";
    const excludeTabIds = Array.from(this.activeRuns.values())
      .filter((r) => r && r.conversationId !== conv.id && typeof r.targetTabId === "number")
      .map((r) => r.targetTabId);
    const preferredTabId = this.conversationTabIds.get(conv.id) || null;
    const prefixMatch = String(conv.aistudio_url).match(/\/u\/\d+/i);
    const acctPrefix = prefixMatch ? prefixMatch[0] : "/u/0";
    const blankResetUrl =
      desiredProvider === "gemini"
        ? `https://gemini.google.com${acctPrefix}/app`
        : `https://aistudio.google.com${acctPrefix}/${desiredMode === "chat" ? "prompts/new_chat" : "apps"}`;

    const firstAcq = await this.sendControlCommand(
      {
        action: "acquire_worker_tab",
        provider: desiredProvider,
        targetMode: desiredMode,
        url: conv.aistudio_url,
        preferredTabId: preferredTabId && !excludeTabIds.includes(preferredTabId) ? preferredTabId : undefined,
        excludeTabIds,
      },
      45000
    );
    const tid = firstAcq?.tabId;
    if (typeof tid !== "number" || excludeTabIds.includes(tid)) {
      return { ok: false, error: "Could not acquire idle worker tab for bounce" };
    }
    await this.sendControlCommand(
      {
        action: "acquire_worker_tab",
        provider: desiredProvider,
        targetMode: desiredMode,
        url: blankResetUrl,
        preferredTabId: tid,
        excludeTabIds,
      },
      30000
    );
    const reloaded = await this.sendControlCommand(
      {
        action: "acquire_worker_tab",
        provider: desiredProvider,
        targetMode: desiredMode,
        url: conv.aistudio_url,
        preferredTabId: tid,
        excludeTabIds,
      },
      48000
    );
    if (typeof reloaded?.tabId === "number") {
      this.conversationTabIds.set(conv.id, reloaded.tabId);
    }
    return { ok: Boolean(reloaded?.ok), tabId: reloaded?.tabId || tid, url: reloaded?.url || conv.aistudio_url };
  }

  releaseConversationTab(conversationId, provider = "aistudio") {
    const tabId = this.conversationTabIds.get(conversationId);
    this.conversationTabIds.delete(conversationId);
    if (typeof tabId !== "number") return;
    const stillShared = Array.from(this.conversationTabIds.values()).includes(tabId);
    const stillRunning = Array.from(this.activeRuns.values()).some((r) => r.targetTabId === tabId);
    if (!stillShared && !stillRunning && this.getExtensionState()?.connected) {
      this.sendControlCommand({ action: "release_worker_tab", tabId, provider }, 4000).catch(() => {});
    }
  }

  _syncRunStateToExtension() {
    try {
      this.sendToExtension?.({
        type: "hub_run_state",
        activeRun: this.getActiveRun(),
        activeRuns: this.getActiveRuns(),
        queue: this.getQueueSnapshot(),
      });
    } catch (_) {}
  }

  onExtensionStream(msg) {
    const pending = this.pendingRequests.get(msg.requestId);
    if (!pending) return;
    if (pending.reconcileAckTimer) {
      clearTimeout(pending.reconcileAckTimer);
      pending.reconcileAckTimer = null;
    }
    if (msg.adoptedSteer && !pending.adoptedSteerEnqueued) {
      pending.adoptedSteerEnqueued = true;
      const steerRaw = String(pending.rawUserText || "").trim();
      if (steerRaw && !/^(?:继续|continue|resume)$/i.test(steerRaw)) {
        this.pendingSteers.push({
          id: "steer-" + crypto.randomUUID(),
          conversationId: pending.conversationId,
          text: steerRaw,
          attachments: [],
          attachmentMetas: [],
          createdAt: Date.now(),
        });
        this._saveRunCheckpoint();
        this.broadcastQueueUpdate();
      }
    }
    const run = this._getRunByRequestId(msg.requestId) || this._getRun(pending.conversationId);
    const nextTextLen = String(msg.fullText || "").length;
    const nextThoughtLen = String(msg.thoughtText || "").length;
    const nextNativeSig = String(msg.nativeActivitySig || "");
    if (run && run.requestId === msg.requestId) {
      const nowTs = Date.now();
      run.lastStreamAt = nowTs;
      if (msg.nativeStep !== undefined) {
        run.nativeStep = String(msg.nativeStep || "");
      }
      if (typeof msg.nativeStepCount === "number") {
        run.nativeStepCount = msg.nativeStepCount;
      }
      if (
        run.lastStreamTextLen !== nextTextLen ||
        run.lastThoughtTextLen !== nextThoughtLen ||
        (nextNativeSig && run.lastNativeActivitySig !== nextNativeSig) ||
        !run.lastContentChangeAt
      ) {
        run.lastStreamTextLen = nextTextLen;
        run.lastThoughtTextLen = nextThoughtLen;
        if (nextNativeSig) run.lastNativeActivitySig = nextNativeSig;
        run.lastContentChangeAt = nowTs;
      }
      if (run.phase !== "compacting" && run.phase !== "synthesizing") {
        run.phase = msg.phase || "streaming";
      }
      run.reconnecting = false;
      // Persist the concrete AI Studio /apps/<id> or /prompts/<id> URL IMMEDIATELY on the first stream event!
      // Otherwise, if Turn 1 is cancelled/stopped/stalled before turn_complete, conv.aistudio_url stays ""
      // and the next "Continue" message opens a brand-new blank Build app and loses Turn 1 + all pulled files.
      if (msg.url && isConcreteAiStudioSessionUrl(msg.url) && pending.conversationId) {
        const convNow = this.db.getConversation?.(pending.conversationId);
        if (convNow && !isConcreteAiStudioSessionUrl(convNow.aistudio_url)) {
          const earlyPatch = { aistudio_url: msg.url };
          if (run.pendingToolsInjected) {
            earlyPatch.tools_injected = true;
            earlyPatch.tools_signature = run.pendingToolsSignature || "";
            run.pendingToolsInjected = false;
          }
          const updatedEarly = this.db.updateConversation(pending.conversationId, earlyPatch);
          if (updatedEarly) {
            this.broadcastToClients({ type: "conversation_updated", conversation: updatedEarly });
          }
        }
      }
    }
    const effectivePhase =
      run?.phase === "compacting" || run?.phase === "synthesizing"
        ? run.phase
        : msg.phase || "streaming";
    this.broadcastToClients({
      type: "stream_chunk",
      conversationId: pending.conversationId,
      requestId: msg.requestId,
      round: run?.round || 1,
      phase: effectivePhase,
      text: msg.fullText || "",
      thought: msg.thoughtText || "",
      nativeStep: run?.nativeStep || msg.nativeStep || "",
      nativeStepCount: typeof run?.nativeStepCount === "number" ? run.nativeStepCount : Number(msg.nativeStepCount) || 0,
      lastActivityAt: run?.lastContentChangeAt || run?.startedAt || Date.now(),
      tokenCount: typeof msg.tokenCount === "number" ? msg.tokenCount : undefined,
      tokenText: msg.tokenText || "",
    });
  }

  onExtensionComplete(msg) {
    const pending = this.pendingRequests.get(msg.requestId);
    if (!pending) return;
    this.pendingRequests.delete(msg.requestId);
    pending.resolve(msg);
  }

  onExtensionError(msg) {
    const pending = this.pendingRequests.get(msg.requestId);
    if (!pending) return;
    this.pendingRequests.delete(msg.requestId);
    pending.reject(new Error(msg.error || "AI Studio execution failed"));
  }

  onControlResult(msg) {
    const pending = this.pendingControls.get(msg.requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingControls.delete(msg.requestId);
    if (msg.ok === false) {
      pending.reject(new Error(msg.error || "Remote control command failed"));
    } else {
      pending.resolve(msg);
    }
  }

  // Called when /ws/extension closes: preserve activeRun inside reconnectGraceMs (>=90s)!
  onExtensionSocketClosed(customGraceMs) {
    const grace = Math.max(500, Number(customGraceMs) || this.reconnectGraceMs);
    this.disconnectedSince = Date.now();

    if (this.pendingRequests.size === 0 && this.activeRuns.size === 0) {
      return;
    }

    for (const run of this.activeRuns.values()) {
      run.reconnecting = true;
      this.broadcastToClients({
        type: "bridge_reconnecting",
        conversationId: run.conversationId,
        graceMs: grace,
      });
    }

    if (this.disconnectGraceTimer) {
      clearTimeout(this.disconnectGraceTimer);
    }

    this.disconnectGraceTimer = setTimeout(() => {
      this.disconnectGraceTimer = null;
      this._expireDisconnectedRun();
    }, grace);
  }

  _expireDisconnectedRun() {
    this.disconnectedSince = 0;
    for (const [reqId, pending] of this.pendingRequests.entries()) {
      this.pendingRequests.delete(reqId);
      pending.reject(
        new Error(
          `Chrome extension disconnected and did not reconnect within ${Math.round(this.reconnectGraceMs / 1000)}s.`
        )
      );
    }
    for (const [ctlId, pending] of this.pendingControls.entries()) {
      clearTimeout(pending.timer);
      this.pendingControls.delete(ctlId);
      pending.reject(new Error("Chrome extension disconnected."));
    }
  }

  // Legacy alias only used on server shutdown
  onExtensionDisconnected() {
    if (this.disconnectGraceTimer) {
      clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
    this._expireDisconnectedRun();
  }

  // Pause grace expiry immediately upon TCP upgrade before hello arrives
  pauseDisconnectTimerOnUpgrade() {
    if (this.disconnectGraceTimer) {
      clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
  }

  // Called once per WS connection upon hello / initial bridge_status: reconcile in-flight or completed turns seamlessly!
  onExtensionReconnected(_extState = {}) {
    this.pauseDisconnectTimerOnUpgrade();
    this.disconnectedSince = 0;

    for (const run of this.activeRuns.values()) {
      if (run.reconnecting) {
        run.reconnecting = false;
        this.broadcastToClients({
          type: "bridge_reconnected",
          conversationId: run.conversationId,
        });
      }
    }

    for (const [requestId, pending] of this.pendingRequests.entries()) {
      if (!pending.dispatched) {
        const sent = this.sendToExtension({
          type: "submit_prompt",
          provider: pending.provider || "aistudio",
          ...(pending.targetTabId ? { targetTabId: pending.targetTabId } : {}),
          ...(pending.attachments ? { attachments: pending.attachments } : {}),
          requestId,
          text: pending.promptText,
        });
        if (sent) pending.dispatched = true;
      } else {
        this.sendToExtension({
          type: "reconcile_request",
          provider: pending.provider || "aistudio",
          ...(pending.targetTabId ? { targetTabId: pending.targetTabId } : {}),
          requestId,
        });
      }
    }

    for (const [requestId, ctl] of this.pendingControls.entries()) {
      const act = String(ctl.payload?.action || "");
      const isIdempotentRead =
        act === "extract_session_history" ||
        act === "probe" ||
        act === "discover_accounts" ||
        act === "discover_official_sessions";
      if (!ctl.dispatched || isIdempotentRead) {
        const sent = this.sendToExtension({
          type: "control_command",
          requestId,
          ...ctl.payload,
        });
        if (sent) ctl.dispatched = true;
      }
    }

    // If Hub restarted while one or more turns were in-flight, seamlessly adopt and continue all restored runs!
    const toResume = (this.restoredCheckpoints && this.restoredCheckpoints.length > 0
      ? this.restoredCheckpoints
      : this.restoredCheckpoint
      ? [this.restoredCheckpoint]
      : []
    ).filter((c) => c?.conversationId && this._getRun(c.conversationId)?.resumingFromCheckpoint);
    if (toResume.length > 0 && !this.resumeInProgress) {
      this.restoredCheckpoint = null;
      this.restoredCheckpoints = [];
      this.resumeInProgress = true;
      for (const c of toResume) {
        const r = this._getRun(c.conversationId);
        if (r) {
          r.reconnecting = false;
          r.resumingFromCheckpoint = false;
        }
      }
      Promise.allSettled(toResume.map((c) => this._resumeFromRestoredCheckpoint(c))).finally(() => {
        this.resumeInProgress = false;
      });
      return;
    }

    if (this.pendingQueue.length > 0) {
      this._drainNextQueuedRun();
    }
  }

  async _resumeFromRestoredCheckpoint(cp) {
    const conversationId = cp.conversationId;
    let conv = this.db.getConversation(conversationId);
    if (!conv) {
      this.activeRuns.delete(conversationId);
      this.db.setActiveRunCheckpoint?.(null);
      this._syncRunStateToExtension();
      return;
    }
    const convProvider = cp.provider === "gemini" ? "gemini" : "aistudio";
    if (cp.phase === "compacting") {
      this.activeRuns.delete(conversationId);
      this._saveRunCheckpoint();
      try {
        await this.compactConversation(conversationId, {
          autoTriggered: false,
          ...(typeof cp.targetTabId === "number" ? { targetTabId: cp.targetTabId } : {}),
        });
      } catch (_) {}
      return;
    }
    try {
      let adoptedRes = null;
      if (cp.requestId) {
        adoptedRes = await new Promise((resolve, reject) => {
          let ackTimer = setTimeout(() => {
            ackTimer = null;
            this.pendingRequests.delete(cp.requestId);
            reject(new Error("Timed out reconciling interrupted run after Hub restart. Please resend."));
          }, 18000);
          const entry = {
            reconcileAckTimer: ackTimer,
            resolve: (val) => {
              if (entry.reconcileAckTimer) {
                clearTimeout(entry.reconcileAckTimer);
                entry.reconcileAckTimer = null;
              }
              resolve(val);
            },
            reject: (err) => {
              if (entry.reconcileAckTimer) {
                clearTimeout(entry.reconcileAckTimer);
                entry.reconcileAckTimer = null;
              }
              reject(err);
            },
            conversationId,
            provider: convProvider,
            targetTabId: cp.targetTabId || null,
            promptText: cp.outboundPrompt || "继续",
            dispatched: true,
            retriedAfterMissing: false,
          };
          this.pendingRequests.set(cp.requestId, entry);
          this.sendToExtension({
            type: "reconcile_request",
            provider: convProvider,
            ...(cp.targetTabId ? { targetTabId: cp.targetTabId } : {}),
            requestId: cp.requestId,
          });
        });
      }
      await this.runUserMessage(conversationId, "", {
        adoptedTurnResult: adoptedRes,
        adoptedCheckpoint: cp,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.activeRuns.delete(conversationId);
      this._saveRunCheckpoint();
      this.broadcastToClients({ type: "run_finished", conversationId, error: errMsg });
      this._drainNextQueuedRun(conversationId);
    }
  }

  // If content.js reports it never received submit_prompt before the socket died, re-dispatch once
  onReconcileMissing(msg) {
    const pending = this.pendingRequests.get(msg.requestId);
    if (!pending) return;
    if (!pending.retriedAfterMissing) {
      if (pending.reconcileAckTimer) {
        clearTimeout(pending.reconcileAckTimer);
        pending.reconcileAckTimer = null;
      }
      pending.retriedAfterMissing = true;
      this.sendToExtension({
        type: "submit_prompt",
        provider: pending.provider || "aistudio",
        ...(pending.targetTabId ? { targetTabId: pending.targetTabId } : {}),
        ...(pending.attachments ? { attachments: pending.attachments } : {}),
        requestId: msg.requestId,
        text: pending.promptText,
      });
    } else {
      this.pendingRequests.delete(msg.requestId);
      pending.reject(new Error("Browser tab lost the in-flight turn (tab may have been closed or refreshed)."));
    }
  }

  sendControlCommand(payload, timeoutMs = 18000) {
    const ext = this.getExtensionState();
    const inGrace = this.disconnectedSince > 0 && Date.now() - this.disconnectedSince < this.reconnectGraceMs;
    if ((!ext || !ext.connected) && !inGrace) {
      return Promise.reject(new Error("Home Chrome extension is offline."));
    }
    const requestId = "ctl-" + crypto.randomUUID();
    const p = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingControls.delete(requestId);
        reject(new Error("Timed out waiting for Chrome extension response."));
      }, timeoutMs);

      const entry = { resolve, reject, timer, payload, dispatched: false };
      this.pendingControls.set(requestId, entry);
      const ok = this.sendToExtension({
        type: "control_command",
        requestId,
        ...payload,
      });
      if (ok) {
        entry.dispatched = true;
      } else if (!inGrace) {
        clearTimeout(timer);
        this.pendingControls.delete(requestId);
        reject(new Error("Failed to send control command to Chrome extension."));
      }
    });

    const act = String(payload?.action || "");
    if (
      act === "new_aistudio_session" ||
      act === "new_session" ||
      act === "switch_provider" ||
      act === "switch_workspace_mode" ||
      act === "navigate_url" ||
      act === "switch_mode"
    ) {
      const tracked = p.catch(() => {}).finally(() => {
        if (this.inFlightNavPromise === tracked) {
          this.inFlightNavPromise = null;
        }
      });
      this.inFlightNavPromise = tracked;
    }

    return p;
  }

  cancelActiveRun(targetConversationId = null) {
    const targets = targetConversationId
      ? (this._getRun(targetConversationId) ? [this._getRun(targetConversationId)] : [])
      : Array.from(this.activeRuns.values());
    if (targets.length === 0) return false;
    this.restoredCheckpoint = null;
    for (const run of targets) {
      const { conversationId, requestId, provider, targetTabId } = run;
      run.cancelled = true;
      this.pendingSteers = this.pendingSteers.filter((s) => s.conversationId !== conversationId);
      if (requestId) {
        this.sendToExtension({
          type: "cancel_turn",
          provider: provider || "aistudio",
          ...(targetTabId ? { targetTabId } : {}),
          requestId,
        });
        const pending = this.pendingRequests.get(requestId);
        if (pending) {
          this.pendingRequests.delete(requestId);
          pending.reject(new Error("Generation stopped."));
        }
      }
    }
    this._saveRunCheckpoint();
    this.broadcastQueueUpdate();
    if (this.activeRuns.size === 0 && this.disconnectGraceTimer) {
      clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
    return true;
  }

  // Graceful Hub restart: preserve SQLite checkpoint without sending cancel_turn to browser!
  prepareForGracefulRestart() {
    if (this.disconnectGraceTimer) {
      clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
    if (this.activeRuns.size > 0) {
      this._saveRunCheckpoint();
    }
  }

  _dispatchPromptAndWait(
    conversationId,
    promptText,
    provider = "aistudio",
    targetTabId = null,
    attachments = [],
    options = {}
  ) {
    const requestId = "req-" + crypto.randomUUID();
    const run = this._getRun(conversationId);
    if (run) {
      run.requestId = requestId;
      run.lastStreamAt = Date.now();
      run.lastAutoReconcileAt = 0;
      run.activeTools = [];
      if (run.phase !== "synthesizing" && run.phase !== "compacting") {
        run.phase = "thinking";
      }
      this._saveRunCheckpoint({ outboundPrompt: String(promptText || "").slice(0, 24000) });
    }

    return new Promise((resolve, reject) => {
      const effectiveProvider = provider === "gemini" ? "gemini" : "aistudio";
      const safePrompt = effectiveProvider === "gemini" ? sanitizePromptForGeminiWeb(promptText) : promptText;
      const validAtts = Array.isArray(attachments) && attachments.length > 0 ? attachments : undefined;
      const adoptInPlace = Boolean(options?.adoptInPlace);
      const hardTimeoutMs = Number(options?.timeoutMs) > 0 ? Number(options.timeoutMs) : 0;
      let hardTimer = null;
      const entry = {
        resolve: (val) => {
          if (hardTimer) clearTimeout(hardTimer);
          resolve(val);
        },
        reject: (err) => {
          if (hardTimer) clearTimeout(hardTimer);
          reject(err);
        },
        conversationId,
        provider: effectiveProvider,
        targetTabId: targetTabId || null,
        promptText: safePrompt,
        rawUserText: typeof options?.rawUserText === "string" ? options.rawUserText : "",
        attachments: validAtts,
        adoptInPlace,
        dispatched: false,
        retriedAfterMissing: false,
      };
      if (hardTimeoutMs > 0) {
        hardTimer = setTimeout(() => {
          if (this.pendingRequests.get(requestId) === entry) {
            this.pendingRequests.delete(requestId);
            reject(new Error(`Timed out waiting for turn response (${Math.round(hardTimeoutMs / 1000)}s)`));
          }
        }, hardTimeoutMs);
        hardTimer.unref?.();
      }
      this.pendingRequests.set(requestId, entry);
      const convForExpected = !options?.skipExpectedUrl && conversationId ? this.db.getConversation?.(conversationId) : null;
      const expectedUrl = convForExpected?.aistudio_url && isConcreteAiStudioSessionUrl(convForExpected.aistudio_url) ? convForExpected.aistudio_url : "";
      let expectedHasHistory = false;
      let lastAssistantHead = "";
      if (expectedUrl && conversationId && typeof this.db.getMessages === "function") {
        try {
          const msgs = this.db.getMessages(conversationId) || [];
          let lastCompactIdx = -1;
          for (let i = msgs.length - 1; i >= 0; i--) {
            if (msgs[i]?.meta?.isCompactionBoundary) {
              lastCompactIdx = i;
              break;
            }
          }
          for (let i = msgs.length - 1; i > lastCompactIdx; i--) {
            const m = msgs[i];
            if (
              m &&
              m.role === "assistant" &&
              !m.meta?.isError &&
              !m.meta?.isProgressUpdate &&
              String(m.content || "").trim()
            ) {
              expectedHasHistory = true;
              lastAssistantHead = stripMcpCallBlocks(String(m.content || ""))
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 220);
              break;
            }
          }
          if (!expectedHasHistory && convForExpected?.tools_injected) {
            expectedHasHistory = true;
          }
        } catch (_) {}
      }
      const sent = this.sendToExtension({
        type: "submit_prompt",
        provider: entry.provider,
        ...(targetTabId ? { targetTabId } : {}),
        ...(expectedUrl ? { expectedUrl } : {}),
        ...(expectedHasHistory ? { expectedHasHistory: true } : {}),
        ...(lastAssistantHead ? { lastAssistantHead } : {}),
        ...(validAtts ? { attachments: validAtts } : {}),
        ...(adoptInPlace ? { adoptInPlace: true } : {}),
        requestId,
        text: safePrompt,
      });
      if (sent) {
        entry.dispatched = true;
        return;
      }
      // If socket dropped mid-run, hold inside grace window and auto-flush upon reconnect!
      const inGrace =
        Boolean(this.activeRun) ||
        (this.disconnectedSince > 0 && Date.now() - this.disconnectedSince < this.reconnectGraceMs);
      if (inGrace) {
        this.onExtensionSocketClosed(this.reconnectGraceMs);
        return;
      }
      this.pendingRequests.delete(requestId);
      reject(new Error("Cannot send prompt: Chrome extension is disconnected."));
    });
  }

  async _dispatchPromptWithAutoHeal({
    conversationId,
    conv,
    promptText,
    rawUserText = "",
    provider = "aistudio",
    targetTabId = null,
    attachments = [],
    round = 1,
    roundStartedAt = Date.now(),
  }) {
    let promptToSend = promptText;
    let attsToSend = Array.isArray(attachments) ? attachments : [];
    let adoptRunningTurn = false;
    const maxAttempts = 1 + this.maxAutoHealAttempts;

    for (let dispatchAttempt = 1; dispatchAttempt <= maxAttempts; dispatchAttempt++) {
      try {
        return await this._dispatchPromptAndWait(
          conversationId,
          promptToSend,
          provider,
          targetTabId,
          attsToSend,
          { adoptInPlace: adoptRunningTurn, rawUserText }
        );
      } catch (dispatchErr) {
        const msg = dispatchErr instanceof Error ? dispatchErr.message : String(dispatchErr);
        const curRun = this._getRun(conversationId);
        const isHardFatal =
          Boolean(curRun?.cancelled) ||
          /HTTP\s*40[13]\b|CreateApplet|API\s*key|permission\s*denied/i.test(msg);
        if (isHardFatal || dispatchAttempt >= maxAttempts) {
          throw dispatchErr;
        }

        // Autonomous Self-Heal: never stop a multi-round or synthesis turn and force the human to manually type "继续"!
        this.broadcastToClients({
          type: "stream_chunk",
          conversationId,
          requestId: curRun?.requestId || `heal-${round}-${dispatchAttempt}`,
          round,
          phase: curRun?.phase === "synthesizing" ? "synthesizing" : "thinking",
          text: "",
          thought: `⚡ Auto-recovering turn (${dispatchAttempt}/${this.maxAutoHealAttempts}): ${msg}`,
        });

        // 1) If extension WebSocket is momentarily offline, wait up to reconnectGraceMs for it to come back
        const waitDeadline = Date.now() + Math.min(this.reconnectGraceMs, 90000);
        while (!this._getRun(conversationId)?.cancelled && Date.now() < waitDeadline) {
          const extCheck = this.getExtensionState?.();
          if (extCheck && extCheck.connected) break;
          await new Promise((r) => setTimeout(r, Math.min(400, this.autoHealDelayMs)));
        }
        if (this._getRun(conversationId)?.cancelled) throw dispatchErr;

        await new Promise((r) => setTimeout(r, this.autoHealDelayMs * dispatchAttempt));
        if (this._getRun(conversationId)?.cancelled) throw dispatchErr;

        // 2) Inspect live browser DOM to see whether the model actually finished generating or is still running!
        let adoptedFromDom = null;
        let promptAlreadyInDom = false;
        let tabStillBusy = false;
        let historyTimedOutOrNotReady = false;
        try {
          for (let pollIdx = 0; pollIdx < 3; pollIdx++) {
            if (this._getRun(conversationId)?.cancelled) break;
            const extSnap = this.getExtensionState?.();
            const provSnap = extSnap?.providers?.[provider] || extSnap;
            tabStillBusy = Boolean(provSnap?.busy);
            if (!provSnap?.ready) historyTimedOutOrNotReady = true;

            const hist = await this.sendControlCommand(
              {
                action: "extract_session_history",
                provider,
                ...(conv?.aistudio_url ? { url: conv.aistudio_url } : {}),
                allowScroll: false,
                ...(targetTabId ? { targetTabId } : {}),
              },
              14000
            );
            historyTimedOutOrNotReady = false;
            if (conv?.aistudio_url && isConcreteAiStudioSessionUrl(conv.aistudio_url) && hist?.url && normalizeAiStudioUrl(hist.url) !== normalizeAiStudioUrl(conv.aistudio_url)) {
              break;
            }
            if (hist?.busy || hist?.history?.busy) {
              tabStillBusy = true;
            }
            const domTurns = Array.isArray(hist?.history?.turns)
              ? hist.history.turns
              : Array.isArray(hist?.turns)
              ? hist.turns
              : [];
            const lastDom = domTurns.length > 0 ? domTurns[domTurns.length - 1] : null;
            const prevDom = domTurns.length > 1 ? domTurns[domTurns.length - 2] : null;
            const liveMsgs = this.db.getMessages(conversationId);
            const lastDbAsst = [...liveMsgs]
              .reverse()
              .find((m) => m.role === "assistant" && !m.meta?.isError);
            const lastDbAsstText = lastDbAsst ? String(lastDbAsst.content || "").trim() : "";

            if (lastDom && lastDom.role === "assistant") {
              const domTxt = String(lastDom.text || "").trim();
              if (domTxt && domTxt !== lastDbAsstText) {
                const unclosedCalls =
                  (domTxt.match(/@@MCP-CALL@@/g) || []).length >
                  (domTxt.match(/@@(?:END-MCP-CALL|END_MCP_CALL|\/MCP-CALL)@@/g) || []).length;
                if ((unclosedCalls || tabStillBusy) && pollIdx < 2) {
                  await new Promise((r) => setTimeout(r, this.autoHealDelayMs));
                  continue;
                }
                adoptedFromDom = {
                  fullText: domTxt,
                  thoughtText: String(lastDom.thought || ""),
                  durationMs: Date.now() - roundStartedAt,
                  model: hist?.model || conv?.model || "",
                  url: hist?.url || conv?.aistudio_url || "",
                };
                break;
              }
              if (!domTxt && prevDom && prevDom.role === "user") {
                promptAlreadyInDom = true;
              }
            } else if (lastDom && lastDom.role === "user") {
              promptAlreadyInDom = true;
            }

            if (tabStillBusy && pollIdx < 2) {
              await new Promise((r) => setTimeout(r, this.autoHealDelayMs));
              continue;
            }
            break;
          }
        } catch (_) {
          historyTimedOutOrNotReady = true;
        }

        // If the worker tab renderer wedged (IPC timeout / composer not ready), autonomously respawn/re-align it!
        if (!this._getRun(conversationId)?.cancelled && !adoptedFromDom && historyTimedOutOrNotReady && conv?.aistudio_url && isConcreteAiStudioSessionUrl(conv.aistudio_url)) {
          try {
            await this.sendControlCommand(
              { action: "navigate_url", provider, url: conv.aistudio_url },
              26000
            );
            const histAfter = await this.sendControlCommand(
              {
                action: "extract_session_history",
                provider,
                url: conv.aistudio_url,
                allowScroll: false,
              },
              14000
            );
            const turnsAfter = Array.isArray(histAfter?.history?.turns)
              ? histAfter.history.turns
              : Array.isArray(histAfter?.turns)
              ? histAfter.turns
              : [];
            const lastAfter = turnsAfter.length > 0 ? turnsAfter[turnsAfter.length - 1] : null;
            const liveMsgs = this.db.getMessages(conversationId);
            const lastDbAsst = [...liveMsgs]
              .reverse()
              .find((m) => m.role === "assistant" && !m.meta?.isError);
            const lastDbAsstText = lastDbAsst ? String(lastDbAsst.content || "").trim() : "";
            if (lastAfter && lastAfter.role === "assistant") {
              const domTxt = String(lastAfter.text || "").trim();
              if (domTxt && domTxt !== lastDbAsstText) {
                adoptedFromDom = {
                  fullText: domTxt,
                  thoughtText: String(lastAfter.thought || ""),
                  durationMs: Date.now() - roundStartedAt,
                  model: histAfter?.model || conv?.model || "",
                  url: histAfter?.url || conv?.aistudio_url || "",
                };
              }
            } else if (lastAfter && lastAfter.role === "user") {
              promptAlreadyInDom = true;
            }
          } catch (_) {}
        }

        if (this.activeRun?.cancelled) throw dispatchErr;
        if (adoptedFromDom) {
          return adoptedFromDom;
        }
        if (tabStillBusy) {
          // Tab is actively thinking/streaming right now! Adopt the in-flight turn in-place WITHOUT touching the composer or queueing "继续"!
          adoptRunningTurn = true;
          attsToSend = [];
          await new Promise((r) => setTimeout(r, this.autoHealDelayMs));
          continue;
        }
        adoptRunningTurn = false;
        // Never double-inject a 10KB @@MCP-RESULT@@ if the user prompt is already at the tail of an IDLE DOM!
        if (promptAlreadyInDom) {
          promptToSend = "继续";
          attsToSend = [];
        }
      }
    }
    throw new Error("Auto-heal exhausted maximum attempts.");
  }

  async _alignTabForConversation(conv, options = {}, hubSettings = {}, run = null) {
    if (options.fromNativeTab) return typeof options.targetTabId === "number" ? options.targetTabId : null;
    const prevLock = this._tabAcquireLock || Promise.resolve();
    let releaseLock = null;
    this._tabAcquireLock = new Promise((r) => {
      releaseLock = r;
    });
    await prevLock;
    try {
      return await this._alignTabForConversationInner(conv, options, hubSettings, run);
    } finally {
      if (releaseLock) releaseLock();
    }
  }

  async _alignTabForConversationInner(conv, options = {}, hubSettings = {}, run = null) {
    if (options.fromNativeTab) return typeof options.targetTabId === "number" ? options.targetTabId : null;
    if (this.inFlightNavPromise) {
      await this.inFlightNavPromise;
    }
    const ext = this.getExtensionState();
    if (!ext || !ext.connected) return null;

    const desiredProvider = conv.provider === "gemini" ? "gemini" : "aistudio";
    const provState = ext.providers?.[desiredProvider] || (ext.provider === desiredProvider ? ext : null);
    const desiredMode =
      desiredProvider === "gemini"
        ? "chat"
        : conv.mode === "chat" || conv.mode === "apps"
        ? conv.mode
        : provState?.mode === "chat" || provState?.mode === "apps"
        ? provState.mode
        : "apps";
    const preferredEmail = String(
      hubSettings?.defaultAccountByProvider?.[desiredProvider] || hubSettings?.defaultAccountEmail || ""
    )
      .trim()
      .toLowerCase();

    // True multi-tab isolation: ask extension to acquire an idle or newly-created worker tab for this conversation,
    // excluding all tabIds currently occupied by OTHER concurrent active runs!
    const excludeTabIds = Array.from(this.activeRuns.values())
      .filter((r) => r && r.conversationId !== conv.id && typeof r.targetTabId === "number")
      .map((r) => r.targetTabId);
    const preferredTabId =
      (run && typeof run.targetTabId === "number" ? run.targetTabId : null) ||
      this.conversationTabIds.get(conv.id) ||
      null;
    const concreteUrl = conv.aistudio_url && isConcreteAiStudioSessionUrl(conv.aistudio_url) ? conv.aistudio_url : "";
    let needPostQuotaHardReload = false;
    if (concreteUrl && desiredProvider === "aistudio" && (!run || !run.round || run.round <= 1)) {
      try {
        const tailMsgs = this.db.getMessagesTail ? this.db.getMessagesTail(conv.id, 4).messages : this.db.getMessages(conv.id).slice(-4);
        const lastAsst = [...tailMsgs].reverse().find((m) => m && m.role === "assistant");
        if (
          lastAsst &&
          /Link an API key to continue|reached your .* limit|Quota limits exceeded/i.test(String(lastAsst.content || ""))
        ) {
          needPostQuotaHardReload = true;
        }
      } catch (_) {}
    }
    try {
      let acquired = await this.sendControlCommand(
        {
          action: "acquire_worker_tab",
          provider: desiredProvider,
          targetMode: desiredMode,
          url: concreteUrl || undefined,
          accountEmail: preferredEmail || undefined,
          preferredTabId: preferredTabId && !excludeTabIds.includes(preferredTabId) ? preferredTabId : undefined,
          excludeTabIds,
        },
        48000
      );
      if (needPostQuotaHardReload && acquired && acquired.ok && typeof acquired.tabId === "number" && !excludeTabIds.includes(acquired.tabId)) {
        const prefixMatch = String(concreteUrl).match(/\/u\/\d+/i);
        const acctPrefix = prefixMatch ? prefixMatch[0] : "/u/0";
        const bounceUrl = `https://aistudio.google.com${acctPrefix}/${desiredMode === "chat" ? "prompts/new_chat" : "apps"}`;
        await this.sendControlCommand(
          {
            action: "acquire_worker_tab",
            provider: desiredProvider,
            targetMode: desiredMode,
            url: bounceUrl,
            preferredTabId: acquired.tabId,
            excludeTabIds,
          },
          28000
        ).catch(() => {});
        acquired = await this.sendControlCommand(
          {
            action: "acquire_worker_tab",
            provider: desiredProvider,
            targetMode: desiredMode,
            url: concreteUrl,
            accountEmail: preferredEmail || undefined,
            preferredTabId: acquired.tabId,
            excludeTabIds,
          },
          48000
        );
      }
      if (acquired && acquired.ok && typeof acquired.tabId === "number") {
        if (desiredProvider === "aistudio" && !conv.tools_injected) {
          const useHybridSys = desiredMode === "apps" && hubSettings?.buildSandboxHybrid !== false;
          await this.sendControlCommand(
            {
              action: "set_system_instructions",
              provider: "aistudio",
              targetTabId: acquired.tabId,
              url: concreteUrl || undefined,
              text: buildNativeSystemInstructions(hubSettings?.systemInstructions || "", {
                sandboxHybrid: useHybridSys,
                wsyncUrl: this.getWsyncUrl(conv.id),
                workdirHint: this.getConversationWorkdirHint(conv),
              }),
            },
            4500
          ).catch(() => {});
        }
        if (run) run.targetTabId = acquired.tabId;
        this.conversationTabIds.set(conv.id, acquired.tabId);
        this._saveRunCheckpoint();
        // Enforce this conversation's own selected model on its isolated worker tab!
        const desiredModel = String(conv.model || "").trim();
        const tabModel = String(acquired.model || "").trim();
        if (desiredModel && (!tabModel || tabModel.toLowerCase() !== desiredModel.toLowerCase())) {
          await this.sendControlCommand(
            {
              action: "select_model",
              provider: desiredProvider,
              targetMode: desiredMode,
              model: desiredModel,
              targetTabId: acquired.tabId,
              url: concreteUrl || undefined,
            },
            14000
          ).catch(() => {});
        }
        return acquired.tabId;
      }
    } catch (acqErr) {
      // Only fall back to legacy single-tab alignment if extension predates acquire_worker_tab (never double-reload on timeout!)
      const msg = acqErr instanceof Error ? acqErr.message : String(acqErr || "");
      if (!/unknown control action/i.test(msg)) {
        throw acqErr;
      }
    }

    const currentProvUrl = provState?.url || (ext.provider === desiredProvider ? ext.url : "") || "";

    if (concreteUrl) {
      const targetNorm = normalizeAiStudioUrl(concreteUrl);
      const currentNorm = normalizeAiStudioUrl(currentProvUrl);
      if (targetNorm && (targetNorm !== currentNorm || ext.provider !== desiredProvider || !provState?.ready)) {
        await this.sendControlCommand(
          { action: "navigate_url", provider: desiredProvider, url: concreteUrl },
          24000
        );
      }
      return null;
    }

    if (!conv.aistudio_url) {
      const boundOther = currentProvUrl ? this.db.findConversationByAiStudioUrl(currentProvUrl) : null;
      const providerMismatch = ext.provider !== desiredProvider;
      const modeMismatch =
        desiredProvider === "aistudio" &&
        (desiredMode === "apps" || desiredMode === "chat") &&
        provState?.mode !== desiredMode;
      const currentEmail = String(provState?.accountEmail || "").trim().toLowerCase();
      const accountMismatch = Boolean(preferredEmail && currentEmail && preferredEmail !== currentEmail);
      const tabOnExistingSession = Boolean(
        !conv.tools_injected && currentProvUrl && isConcreteAiStudioSessionUrl(currentProvUrl)
      );
      const tabDirty =
        Boolean(boundOther && boundOther.id !== conv.id) ||
        tabOnExistingSession ||
        (!conv.tools_injected && Number(provState?.turnCount || 0) > 0);

      if (providerMismatch || modeMismatch || accountMismatch || tabDirty || !provState?.ready) {
        await this.sendControlCommand(
          {
            action: "new_session",
            provider: desiredProvider,
            targetMode: desiredMode,
            accountEmail: preferredEmail || undefined,
          },
          24000
        );
      }

      const extAfter = this.getExtensionState();
      const provAfter = extAfter?.providers?.[desiredProvider] || extAfter;
      if (
        hubSettings.autoDisableTemporaryChat !== false &&
        provAfter &&
        (provAfter.mode === "chat" || desiredProvider === "gemini") &&
        extAfter?.temporaryChat
      ) {
        await this.sendControlCommand(
          { action: "disable_temporary_chat", provider: desiredProvider },
          12000
        ).catch(() => {});
      }
    }
  }

  isToolEnabled(serverName, toolName, hubSettings, forceEnabledServers = null) {
    const forced = forceEnabledServers instanceof Set ? forceEnabledServers : null;
    if (!(forced && forced.has(serverName)) && (hubSettings.disabledMcpServers || []).includes(serverName)) {
      return false;
    }
    if ((hubSettings.disabledMcpTools || []).includes(`${serverName}:${toolName}`)) return false;
    return true;
  }

  async _executeCompactionToFreshSession(conv, options = {}) {
    const conversationId = conv.id;
    const convProvider = conv.provider === "gemini" ? "gemini" : "aistudio";
    const hubSettings = this.db.getHubSettings();
    let allMessages = this.db.getMessages(conversationId);
    let beforeStats = estimateActiveContextTokens(allMessages);
    if (beforeStats.messagesSinceCompact < 2 && conv.aistudio_url && isConcreteAiStudioSessionUrl(conv.aistudio_url)) {
      try {
        const extRes = await this.sendControlCommand(
          {
            action: "extract_session_history",
            provider: convProvider,
            url: conv.aistudio_url,
          },
          30000
        );
        const normalized = normalizeExtractedDomTurns(extRes?.turns || []);
        if (normalized.messages.length >= 2) {
          this.db.hydrateConversationMessages(conversationId, normalized.messages, {
            title: extRes?.title || "",
            model: extRes?.model || "",
            mode: extRes?.mode || "",
            tools_injected: normalized.toolsInjectedDetected,
          });
          allMessages = this.db.getMessages(conversationId);
          beforeStats = estimateActiveContextTokens(allMessages);
        }
      } catch (_) {}
    }
    if (allMessages.length === 0 || (!options.targetSubMode && beforeStats.messagesSinceCompact < 2)) {
      throw new Error("Not enough messages since last compaction to compact.");
    }

    const compactStartedAt = Date.now();
    const compactRun = this._getRun(conversationId);
    if (compactRun) compactRun.phase = "compacting";
    this._saveRunCheckpoint();
    this.broadcastToClients({
      type: "compaction_started",
      conversationId,
      beforeTokens: beforeStats.activeTokens,
      autoTriggered: Boolean(options.autoTriggered),
    });

    const ext = this.getExtensionState();
    const provState = ext?.providers?.[convProvider] || (ext?.provider === convProvider ? ext : null);
    // Always prioritize the conversation's own selected model (e.g. user switched to Gemini Carbon before clicking Compact!)
    const preservedModel = String(conv.model || provState?.model || "").trim();
    const preservedSubMode = String(options.targetSubMode || provState?.subMode || "").trim();
    const desiredMode =
      convProvider === "gemini"
        ? "chat"
        : conv.mode === "chat" || conv.mode === "apps"
        ? conv.mode
        : provState?.mode === "chat"
        ? "chat"
        : "apps";
    const preferredEmail = String(
      hubSettings?.defaultAccountByProvider?.[convProvider] || hubSettings?.defaultAccountEmail || ""
    )
      .trim()
      .toLowerCase();

    // 1. Acquire an isolated clean worker tab for compaction (NEVER hijack another active conversation tab!)
    let compactTabId = typeof options.targetTabId === "number" ? options.targetTabId : null;
    const excludeTabIds = Array.from(this.activeRuns.values())
      .filter((r) => r && r.conversationId !== conversationId && typeof r.targetTabId === "number")
      .map((r) => r.targetTabId);
    let acquiredForCompact = false;
    let acquiredTabModel = "";
    try {
      const acq = await this.sendControlCommand(
        {
          action: "acquire_worker_tab",
          provider: convProvider,
          targetMode: desiredMode,
          accountEmail: preferredEmail || undefined,
          preferredTabId: compactTabId && !excludeTabIds.includes(compactTabId) ? compactTabId : undefined,
          excludeTabIds,
        },
        26000
      );
      if (acq && acq.ok && typeof acq.tabId === "number") {
        compactTabId = acq.tabId;
        acquiredTabModel = String(acq.model || "").trim();
        this.conversationTabIds.set(conversationId, compactTabId);
        if (compactRun) {
          compactRun.targetTabId = compactTabId;
          compactRun.model = preservedModel;
        }
        this._saveRunCheckpoint();
        acquiredForCompact = true;
      }
    } catch (_) {}
    if (!acquiredForCompact) {
      await this.sendControlCommand(
        {
          action: "new_session",
          provider: convProvider,
          targetMode: desiredMode,
          accountEmail: preferredEmail || undefined,
          ...(typeof compactTabId === "number" ? { targetTabId: compactTabId } : {}),
        },
        24000
      );
    }

    const extAfter = this.getExtensionState();
    const provAfter = extAfter?.providers?.[convProvider] || extAfter;
    if (
      preservedModel &&
      (!acquiredForCompact || !acquiredTabModel || acquiredTabModel.toLowerCase() !== preservedModel.toLowerCase())
    ) {
      await this.sendControlCommand(
        {
          action: "select_model",
          provider: convProvider,
          targetMode: desiredMode,
          model: preservedModel,
          ...(typeof compactTabId === "number" ? { targetTabId: compactTabId } : {}),
        },
        14000
      ).catch(() => {});
    }
    // CRITICAL: Google AI Studio Build permanently locks out Max mode ("Max mode is only available in new apps")
    // if Turn 1 of a newly created /apps tab is submitted in Default or Plan mode!
    // Never downgrade preservedSubMode ("Max") to "Default" on Turn 1, and ALWAYS apply compactSubMode explicitly
    // on the freshly navigated /apps landing page (do not skip based on pre-navigation provAfter.subMode).
    const compactSubMode = preservedSubMode;
    if (compactSubMode) {
      await this.sendControlCommand(
        {
          action: "select_submode",
          provider: convProvider,
          targetMode: desiredMode,
          subMode: compactSubMode,
          ...(typeof compactTabId === "number" ? { targetTabId: compactTabId } : {}),
        },
        12000
      ).catch(() => {});
    }
    if (
      hubSettings.autoDisableTemporaryChat !== false &&
      provAfter &&
      (provAfter.mode === "chat" || convProvider === "gemini") &&
      extAfter?.temporaryChat
    ) {
      await this.sendControlCommand(
        {
          action: "disable_temporary_chat",
          provider: convProvider,
          ...(typeof compactTabId === "number" ? { targetTabId: compactTabId } : {}),
        },
        12000
      ).catch(() => {});
    }
    if (convProvider === "aistudio" && typeof compactTabId === "number") {
      const useHybridSys = desiredMode === "apps" && hubSettings?.buildSandboxHybrid !== false;
      await this.sendControlCommand(
        {
          action: "set_system_instructions",
          provider: "aistudio",
          targetTabId: compactTabId,
          text: buildNativeSystemInstructions(hubSettings?.systemInstructions || "", {
            sandboxHybrid: useHybridSys,
            wsyncUrl: this.getWsyncUrl(conv.id),
            workdirHint: this.getConversationWorkdirHint(conv),
          }),
        },
        4500
      ).catch(() => {});
    }

    // 2. Synthesize structured engineering handoff summary in Turn 1 of the clean tab
    const focusHint = [conv.goal ? `Session Goal: ${conv.goal}` : "", String(options.focusHint || "").trim()].filter(Boolean).join(" | ");
    const digest = buildStructuredCompactionDigest(allMessages, conv.title, focusHint);
    const handoffPrompt = [
      "[Context Compaction & Session Handoff]",
      "You are compacting an ongoing multi-turn engineering conversation into a fresh context window so the next turn can continue seamlessly with zero prior memory.",
      "HARD RULE: Output ONLY a dense, plain-text **Context Handoff Brief** in the user's primary language (e.g. Chinese if the user writes in Chinese) and STOP IMMEDIATELY. Do NOT call any tools, do NOT emit @@MCP-CALL@@, do NOT edit files, do NOT run commands, and do NOT execute any pending next step.",
      "CRITICAL RULES:",
      "1. Treat the user's messages as the highest-authority specification. Preserve the original task, every constraint, preference, and later correction (state old requirement -> final position). Never let an assistant plan override user intent.",
      "2. Distinguish tool-verified facts from verbal claims: state clearly what tool evidence confirms as completed vs. what was only discussed or planned.",
      "3. Preserve exact identifiers verbatim: file paths, repo locations, symbol/function names, URLs, hostnames, ports, versions, git commit hashes, commands, and raw error text. Keep failure -> root cause -> tried-and-failed dead ends -> fix -> verification chains together.",
      "4. NEVER emit any @@MCP-CALL@@ block and NEVER invoke any built-in or external tools in this summary turn.",
      "5. Put continuation-critical state first with adaptive length (target 2,000-6,000 tokens normally, up to 8,000 for complex sessions). No preamble or fluff.",
      "6. Structure under these headings (omit empty sections): (1) TASK, (2) USER SPECIFICATION, (3) CURRENT STATE, (4) DONE, (5) IN PROGRESS, (6) PLANNED / DECIDED, (7) FAILED / UNRESOLVED, (8) FILES & CODE, (9) VERIFICATION & ENVIRONMENT, (10) PENDING NEXT STEP (record only — DO NOT EXECUTE NOW; quote user's latest instruction verbatim if applicable).",
      focusHint ? `7. Compaction focus (prioritize preserving): ${focusHint}` : "",
      "",
      digest,
      "",
      "[HARD STOP] Output ONLY the plain-text Context Handoff Brief above and end your reply immediately. Do NOT call any tools, do NOT emit @@MCP-CALL@@, do NOT run commands, do NOT edit files, and do NOT act on PENDING NEXT STEP. Wait for the user's next message.",
      "[/Context Compaction & Session Handoff]",
    ]
      .filter(Boolean)
      .join("\n");

    let turnRes;
    try {
      turnRes = await this._dispatchPromptAndWait(
        conversationId,
        handoffPrompt,
        convProvider,
        compactTabId || options.targetTabId || null,
        [],
        { skipExpectedUrl: true, timeoutMs: 210000 }
      );
    } catch (compactDispatchErr) {
      // Rescue completed compaction summary directly from compactTabId DOM if turn_complete IPC was dropped
      if (typeof compactTabId === "number") {
        try {
          const hist = await this.sendControlCommand(
            {
              action: "extract_session_history",
              provider: convProvider,
              targetTabId: compactTabId,
              allowScroll: false,
            },
            14000
          );
          const turnsList = Array.isArray(hist?.history?.turns)
            ? hist.history.turns
            : Array.isArray(hist?.turns)
            ? hist.turns
            : [];
          const lastModelTurn = [...turnsList].reverse().find((t) => t && t.role === "assistant" && String(t.text || "").trim().length >= 200);
          if (lastModelTurn) {
            turnRes = {
              fullText: String(lastModelTurn.text || "").trim(),
              url: hist?.url || "",
              model: hist?.model || preservedModel,
            };
          }
        } catch (_) {}
      }
      if (!turnRes) throw compactDispatchErr;
    }

    // Note: compactSubMode was already set BEFORE Turn 1 so Max mode stays permanently unlocked on the new Build app.

    let summaryText = stripMcpCallBlocks(turnRes.fullText || "").trim();
    if (!summaryText) {
      summaryText = `### 已自动整理历史上下文摘要\n\n\`\`\`text\n${digest.slice(0, 6000)}\n\`\`\``;
    }

    const oldUrl = conv.aistudio_url || "";
    const newUrl = turnRes.url && turnRes.url !== oldUrl ? turnRes.url : "";
    const updatedConv = this.db.updateConversation(conversationId, {
      aistudio_url: newUrl,
      ...(oldUrl ? { archive_url: oldUrl } : {}),
      // Force fresh MCP tool declarations to inject cleanly on the next user prompt in the new tab!
      tools_injected: false,
      tools_signature: "",
      ...(turnRes.model ? { model: turnRes.model } : {}),
    });
    this.broadcastToClients({ type: "conversation_updated", conversation: updatedConv });

    const afterTokens = Math.max(1200, Math.round(estimateTextTokens(summaryText) * 2.1));
    if (convProvider === "aistudio" && newUrl && /\/apps\/[^/?#]+/i.test(newUrl)) {
      const carryTitle = String(updatedConv?.title || conv?.title || "").trim();
      if (carryTitle && !/^(?:new\s+chat|新对话|untitled(?:\s+prompt|\s+app)?|build)$/i.test(carryTitle)) {
        this.sendControlCommand(
          {
            action: "rename_session",
            provider: "aistudio",
            url: newUrl,
            title: carryTitle.slice(0, 48),
            force: true,
            ...(typeof compactTabId === "number" ? { targetTabId: compactTabId } : typeof options.targetTabId === "number" ? { targetTabId: options.targetTabId } : {}),
          },
          8000
        ).catch(() => {});
      }
      // Auto-delete the superseded pre-compaction Build app from AI Studio My apps so Untitled/old duplicates never pile up!
      if (
        oldUrl &&
        oldUrl !== newUrl &&
        /\/apps\/[0-9a-f-]{20,}/i.test(oldUrl) &&
        hubSettings.autoCleanOldBuildApps !== false
      ) {
        const cleanupTimer = setTimeout(() => {
          try {
            const allActiveUrls = (this.db?.listConversations?.() || [])
              .map((c) => c.aistudio_url)
              .filter(Boolean);
            this.sendControlCommand(
              {
                action: "delete_studio_apps",
                urls: [oldUrl],
                purgeUntitled: false,
                protectedUrls: [newUrl, ...allActiveUrls],
              },
              35000
            ).catch(() => {});
          } catch (_) {}
        }, 4000);
        cleanupTimer.unref?.();
      }
    }
    const compactDurationMs = Date.now() - compactStartedAt;
    const compactMsg = this.db.addMessage(conversationId, "assistant", summaryText, {
      isCompaction: true,
      cleanProse: summaryText,
      autoTriggered: Boolean(options.autoTriggered),
      focusHint,
      beforeTokens: beforeStats.activeTokens,
      afterTokens,
      compactedMessages: beforeStats.messagesSinceCompact,
      archivedUrl: oldUrl,
      newUrl,
      durationMs: compactDurationMs,
      toolCallCount: 0,
      model: turnRes.model || updatedConv.model || "",
    });
    this.broadcastToClients({ type: "message_added", conversationId, message: compactMsg });

    return {
      conversation: updatedConv,
      message: compactMsg,
      tabId: typeof compactTabId === "number" ? compactTabId : null,
      beforeTokens: beforeStats.activeTokens,
      afterTokens,
      durationMs: compactDurationMs,
    };
  }

  async compactConversation(conversationId, options = {}) {
    if (this.activeRuns.has(conversationId)) {
      throw new Error("A run is currently in progress in this conversation. Wait or click Stop before compacting.");
    }
    const extBefore = this.getExtensionState();
    if (!extBefore || !extBefore.connected) {
      throw new Error("Home Chrome extension is offline.");
    }
    const conv = this.db.getConversation(conversationId);
    if (!conv) throw new Error("Conversation not found.");

    const convProvider = conv.provider === "gemini" ? "gemini" : "aistudio";
    const startedAt = Date.now();
    const run = {
      conversationId,
      provider: convProvider,
      model: String(conv.model || "").trim(),
      targetTabId: options.targetTabId || null,
      requestId: null,
      round: 1,
      maxToolRounds: 1,
      phase: "compacting",
      startedAt,
      reconnecting: false,
      cancelled: false,
    };
    this.activeRuns.set(conversationId, run);
    this._saveRunCheckpoint();
    this.broadcastToClients({
      type: "run_started",
      conversationId,
      provider: convProvider,
      model: run.model,
      startedAt,
      maxToolRounds: 1,
      phase: "compacting",
    });

    try {
      const res = await this._executeCompactionToFreshSession(conv, options);
      this.activeRuns.delete(conversationId);
      this._saveRunCheckpoint();
      this.broadcastToClients({
        type: "run_finished",
        conversationId,
        error: null,
        durationMs: Date.now() - startedAt,
        compacted: true,
        beforeTokens: res.beforeTokens,
        afterTokens: res.afterTokens,
      });
      this._drainNextQueuedRun(conversationId);
      return res;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const wasCancelled = Boolean(run.cancelled);
      this.activeRuns.delete(conversationId);
      this._saveRunCheckpoint();
      if (!wasCancelled) {
        const freshConv = this.db.getConversation?.(conversationId) || conv;
        this.recordQuotaResetFromText(errMsg, convProvider, freshConv?.model || "", { allowEstimatedDaily: true });
        const errAssistantMsg = this.db.addMessage(
          conversationId,
          "assistant",
          `⚠️ **Context compaction failed**: ${errMsg}`,
          {
            isError: true,
            model: freshConv?.model || "",
          }
        );
        this.broadcastToClients({ type: "message_added", conversationId, message: errAssistantMsg });
      }
      this.broadcastToClients({ type: "run_finished", conversationId, error: errMsg });
      this._drainNextQueuedRun(conversationId);
      throw err;
    }
  }

  async runUserMessage(conversationId, userText, options = {}) {
    const adoptedCheckpoint = options.adoptedCheckpoint || null;
    let adoptedTurnResult = options.adoptedTurnResult || null;
    if (this.activeRuns.has(conversationId) && !adoptedCheckpoint) {
      throw new Error("Another generation is already running in this conversation.");
    }
    const extBefore = this.getExtensionState();
    if ((!extBefore || !extBefore.connected) && !adoptedCheckpoint) {
      throw new Error("Home Chrome extension is offline.");
    }

    let conv = this.db.getConversation(conversationId);
    if (!conv) throw new Error("Conversation not found.");

    const initialAttachments = Array.isArray(options.attachments) ? options.attachments : [];
    const attachmentMetas = Array.isArray(options.attachmentMetas) ? options.attachmentMetas : [];

    // Slash command `/goal [text | clear]`: clear stops immediately; setting a goal pins it AND runs immediately!
    const goalCmdMatch = !adoptedCheckpoint && initialAttachments.length === 0 ? String(userText || "").trim().match(/^\/goal(?:\s+([\s\S]*))?$/i) : null;
    if (goalCmdMatch) {
      const rawGoal = String(goalCmdMatch[1] || "").trim();
      if (!rawGoal) return { conversation: conv, goal: conv.goal || "" };
      const isClear = /^(?:clear|off|none|reset|清除)$/i.test(rawGoal);
      conv = this.db.updateConversation(conversationId, { goal: isClear ? "" : rawGoal, touch: !isClear });
      this.broadcastToClients({ type: "conversation_updated", conversation: conv });
      if (isClear) {
        return { conversation: conv, goal: "", goalCleared: true };
      }
      userText = rawGoal;
    }

    // Slash command `/compact [optional focus]` directly compacts the active conversation without cluttering user bubbles!
    const compactCmdMatch =
      !adoptedCheckpoint && initialAttachments.length === 0
        ? String(userText || "")
            .trim()
            .match(/^\/compact(?:\s+([\s\S]*))?$/i)
        : null;
    if (compactCmdMatch) {
      return await this.compactConversation(conversationId, {
        focusHint: String(compactCmdMatch[1] || "").trim(),
        autoTriggered: false,
        targetTabId: options.targetTabId || null,
      });
    }

    const deriveCleanInitialTitle = (rawText, fallback) => {
      let s = String(rawText || "")
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/https?:\/\/\S+/g, " ")
        .replace(/(?:^|\s)@[a-zA-Z0-9_.:-]+/g, " ")
        .replace(/[#*`>_~|]+/g, " ")
        .replace(/---+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!s) return fallback;
      const firstClause = s.split(/[。！？!?\n；;]/)[0].trim() || s;
      const clipped = firstClause.length > 32 ? firstClause.slice(0, 32).trim() + "…" : firstClause;
      return clipped || fallback;
    };

    const isPlaceholderConvTitle = (t) =>
      /^(?:new\s+chat|新对话|untitled(?:\s+prompt|\s+app)?|gemini(?:\s+chat)?|ai\s+studio(?:\s+chat)?)$/i.test(
        String(t || "").trim()
      );

    let initialAutoSlug = "";
    if (!adoptedCheckpoint && isPlaceholderConvTitle(conv.title)) {
      const fallbackAttTitle = attachmentMetas[0]?.name ? `Attachment: ${attachmentMetas[0].name}` : "New chat";
      const shortTitle = deriveCleanInitialTitle(userText, fallbackAttTitle);
      initialAutoSlug = shortTitle;
      conv = this.db.updateConversation(conversationId, { title: shortTitle });
      this.broadcastToClients({ type: "conversation_updated", conversation: conv });
    }

    const convProvider = conv.provider === "gemini" ? "gemini" : "aistudio";
    const turnStartedAt = adoptedCheckpoint?.startedAt || Date.now();
    const initialSettings = this.db.getHubSettings();
    const preRunMessages = !adoptedCheckpoint ? this.db.getMessages(conversationId) : [];
    const preRunCtx = !adoptedCheckpoint ? estimateActiveContextTokens(preRunMessages) : null;
    const autoCompactLimit =
      convProvider === "gemini"
        ? Math.min(initialSettings.autoCompactTokens || DEFAULT_AUTO_COMPACT_TOKENS, 180000)
        : initialSettings.autoCompactTokens || DEFAULT_AUTO_COMPACT_TOKENS;
    const shouldAutoCompactFirst = Boolean(
      !adoptedCheckpoint &&
        !options.fromNativeTab &&
        initialSettings.autoCompactEnabled !== false &&
        preRunCtx &&
        preRunCtx.activeTokens >= autoCompactLimit &&
        preRunCtx.messagesSinceCompact >= 6
    );

    if (!adoptedCheckpoint && !shouldAutoCompactFirst) {
      const userMsg = this.db.addMessage(conversationId, "user", userText, {
        source: options.fromNativeTab
          ? convProvider === "gemini"
            ? "gemini-web"
            : "aistudio-web"
          : "bridge-pwa",
        ...(attachmentMetas.length > 0 ? { attachments: attachmentMetas } : {}),
      });
      this.broadcastToClients({ type: "message_added", conversationId, message: userMsg });
    }
    const GOAL_UNBOUNDED_ROUNDS = 100000;
    const resolveEffectiveMaxRounds = (s, goalText = conv?.goal) => {
      if (String(goalText || "").trim()) {
        return GOAL_UNBOUNDED_ROUNDS;
      }
      return Math.max(
        1,
        Math.min(
          200,
          Number(convProvider === "gemini" ? s.geminiMaxToolRounds : s.maxToolRounds) ||
            (convProvider === "gemini" ? DEFAULT_GEMINI_MAX_TOOL_ROUNDS : DEFAULT_MAX_TOOL_ROUNDS)
        )
      );
    };
    const initialMaxRounds = resolveEffectiveMaxRounds(initialSettings, conv?.goal);

    let explicitTargetTabId =
      adoptedCheckpoint?.targetTabId ||
      (options.fromNativeTab && typeof options.targetTabId === "number" ? options.targetTabId : null);

    const startingRound = Math.max(1, Number(adoptedCheckpoint?.round) || 1);

    const run = {
      conversationId,
      provider: convProvider,
      targetTabId: explicitTargetTabId,
      requestId: adoptedCheckpoint?.requestId || null,
      round: adoptedCheckpoint ? startingRound : 0,
      maxToolRounds: initialMaxRounds,
      phase: adoptedCheckpoint ? "streaming" : "preparing",
      startedAt: turnStartedAt,
      reconnecting: false,
      cancelled: false,
      sandboxSteps: 0,
      turnForcedServers: null,
    };
    this.activeRuns.set(conversationId, run);
    this._saveRunCheckpoint();
    this.broadcastToClients({
      type: "run_started",
      conversationId,
      provider: convProvider,
      startedAt: turnStartedAt,
      maxToolRounds: initialMaxRounds,
      resumed: Boolean(adoptedCheckpoint),
    });

    let totalToolSteps = 0;
    let roundsSinceProgress = 0;
    let totalThoughts = 0;
    let latestTokenCount = 0;
    let peakTokenCount = 0;
    let latestTokenText = "";
    let lastFinalProse = "";
    let midLoopCompactionsThisRun = 0;

    try {
      if (shouldAutoCompactFirst) {
        const compactOut = await this._executeCompactionToFreshSession(conv, {
          autoTriggered: true,
          focusHint: String(userText || "").slice(0, 240),
          targetTabId: explicitTargetTabId,
        });
        conv = compactOut.conversation;
        if (typeof compactOut.tabId === "number") {
          explicitTargetTabId = compactOut.tabId;
          run.targetTabId = compactOut.tabId;
        }
        const userMsg = this.db.addMessage(conversationId, "user", userText, {
          source: "bridge-pwa",
          ...(attachmentMetas.length > 0 ? { attachments: attachmentMetas } : {}),
        });
        this.broadcastToClients({ type: "message_added", conversationId, message: userMsg });
        run.phase = "preparing";
      }

      if (!adoptedCheckpoint) {
        const acquiredTabId = await this._alignTabForConversation(conv, options, initialSettings, run);
        if (typeof acquiredTabId === "number") {
          explicitTargetTabId = acquiredTabId;
          run.targetTabId = acquiredTabId;
        }

        const extNow = this.getExtensionState();
        const provNow = extNow?.providers?.[convProvider] || (extNow?.provider === convProvider ? extNow : null);
        const composerReady = Boolean(
          options.fromNativeTab ||
            typeof explicitTargetTabId === "number" ||
            provNow?.ready ||
            (extNow?.provider === convProvider && extNow?.ready)
        );
        if (!extNow || (!composerReady && !run.reconnecting)) {
          throw new Error(
            `${convProvider === "gemini" ? "Gemini Web" : "AI Studio"} tab composer is not ready.`
          );
        }

        const detectedMode = provNow?.mode || extNow?.mode;
        const detectedModel = provNow?.model || extNow?.model;
        if (extNow && (detectedMode === "apps" || detectedMode === "chat" || convProvider === "gemini")) {
          const metaPatch = { mode: convProvider === "gemini" ? "chat" : detectedMode };
          if (detectedModel) metaPatch.model = detectedModel;
          conv = this.db.updateConversation(conversationId, metaPatch);
          this.broadcastToClients({ type: "conversation_updated", conversation: conv });
        }
      }

      const hubSettings = this.db.getHubSettings();
      const useGeminiNativeMcp = convProvider === "gemini" && hubSettings.geminiPreferNativeMcp !== false;
      let effectiveUserPrompt =
        userText || (initialAttachments.length > 0 ? "Please inspect the attached image/file(s) and respond." : "");
      const mentionResolution = resolvePromptMentions(effectiveUserPrompt, this.mcpPool, convProvider, {
        geminiPreferNativeMcp: useGeminiNativeMcp,
      });
      const turnForcedServers = mentionResolution.forceEnabledServers;
      run.turnForcedServers = turnForcedServers;

      const enabledServers = filterEnabledServersTools(
        this.mcpPool.getAllToolsByServer(),
        hubSettings,
        turnForcedServers
      );
      const nativeMcpServers = getGeminiNativeMcpServers();
      const bridgeServers = useGeminiNativeMcp
        ? enabledServers.filter((srv) => !nativeMcpServers.has(srv.name))
        : enabledServers;
      const disabledNativeNames = useGeminiNativeMcp
        ? Array.from(nativeMcpServers).filter(
            (n) => (hubSettings.disabledMcpServers || []).includes(n) && !turnForcedServers.has(n)
          )
        : [];
      const isSandboxHybrid =
        convProvider === "aistudio" &&
        (conv.mode || "apps") === "apps" &&
        hubSettings.buildSandboxHybrid !== false;
      const workdirHint = this.getConversationWorkdirHint(conv);
      const wsyncUrl = this.getWsyncUrl(conv.id);
      const bootstrapOpts = {
        allowNativeMcp: useGeminiNativeMcp,
        disabledNativeNames,
        sandboxHybrid: isSandboxHybrid,
        wsyncUrl,
        workdirHint,
      };
      const currentSig = computeToolsSignature(
        bridgeServers,
        `${hubSettings.systemInstructions || ""}||gemNat:${useGeminiNativeMcp}||disNat:${disabledNativeNames.join(",")}||hyb2:${isSandboxHybrid}:${isSandboxHybrid ? workdirHint : ""}`
      );

      // Support explicit /reinject (or /inject alias) [optional prompt] to force full MCP protocol + tool re-injection
      let forceReinjectTools = false;
      if (/^\/(?:re)?inject(?:\s|$)/i.test(effectiveUserPrompt)) {
        forceReinjectTools = true;
        effectiveUserPrompt = effectiveUserPrompt.replace(/^\/(?:re)?inject\s*/i, "").trim() || "继续";
      }
      const isInPlaceSummarizePrompt =
        /\[Context Compaction\b|我们正在压缩当前会话|We are compacting this conversation|structured operational handoff summary/i.test(
          effectiveUserPrompt
        );

      const goalDirective = conv.goal ? `[Session Goal (Highest Priority — Do Not Drift)]\n${conv.goal}\n[/Session Goal]` : "";
      const promptParts = [];
      if (goalDirective) promptParts.push(goalDirective);
      if (mentionResolution.directiveBlock) promptParts.push(mentionResolution.directiveBlock);
      promptParts.push(promptParts.length > 0 ? `User request:\n${effectiveUserPrompt}` : effectiveUserPrompt);
      const promptWithMentions = promptParts.join("\n\n");

      let outboundPrompt = adoptedCheckpoint?.outboundPrompt || promptWithMentions || "继续";
      let nextRoundAttachments = initialAttachments;
      let markToolsInjectedAfterRound1 = false;
      if (!adoptedCheckpoint && !isInPlaceSummarizePrompt) {
        if (!conv.tools_injected || forceReinjectTools) {
          const bootstrap = buildCompactToolsBootstrap(
            bridgeServers,
            hubSettings.systemInstructions,
            false,
            bootstrapOpts
          );
          if (bootstrap) {
            outboundPrompt = mentionResolution.directiveBlock
              ? `${bootstrap}\n\n${mentionResolution.directiveBlock}\n\nUser request:\n${effectiveUserPrompt}`
              : `${bootstrap}\n\nUser request:\n${effectiveUserPrompt}`;
          }
          markToolsInjectedAfterRound1 = true;
        } else if (conv.tools_signature !== currentSig) {
          if (convProvider === "aistudio" && typeof explicitTargetTabId === "number") {
            await this.sendControlCommand(
              {
                action: "set_system_instructions",
                provider: "aistudio",
                targetTabId: explicitTargetTabId,
                url: conv.aistudio_url || undefined,
                text: buildNativeSystemInstructions(hubSettings.systemInstructions || "", {
                  sandboxHybrid: isSandboxHybrid,
                  wsyncUrl,
                  workdirHint,
                }),
              },
              4500
            ).catch(() => {});
          }
          const delta = buildCompactToolsBootstrap(
            bridgeServers,
            hubSettings.systemInstructions,
            true,
            bootstrapOpts
          );
          if (delta) {
            outboundPrompt = mentionResolution.directiveBlock
              ? `${delta}\n\n${mentionResolution.directiveBlock}\n\nUser request:\n${effectiveUserPrompt}`
              : `${delta}\n\nUser request:\n${effectiveUserPrompt}`;
          }
          markToolsInjectedAfterRound1 = true;
        }
      }

      // Smart Resume on "继续" / "continue":
      // Inspect live browser DOM first to distinguish where the previous multi-round loop stopped:
      // Case A: Browser DOM's latest turn is an assistant @@MCP-CALL@@ NOT yet recorded in SQLite -> adopt & execute those calls immediately!
      // Case B: SQLite has trailing executed role="tool" messages whose @@MCP-RESULT@@ never reached the browser DOM -> re-send @@MCP-RESULT@@!
      // Case C: Browser already received @@MCP-RESULT@@ (or plain prompt) and produced an empty/aborted reply -> send "继续".
      if (!adoptedCheckpoint && !adoptedTurnResult && /^(?:继续|continue|resume)$/i.test(String(userText || "").trim())) {
        const nonErrHistory = preRunMessages.filter((m) => !(m.role === "assistant" && m.meta?.isError));
        const lastDbAssistant = [...nonErrHistory].reverse().find((m) => m.role === "assistant");
        const tailTools = [];
        for (let i = nonErrHistory.length - 1; i >= 0; i--) {
          if (nonErrHistory[i].role === "tool") {
            tailTools.unshift(nonErrHistory[i]);
          } else {
            break;
          }
        }

        let lastDomTurn = null;
        let histMeta = null;
        try {
          histMeta = await this.sendControlCommand(
            {
              action: "extract_session_history",
              provider: convProvider,
              ...(conv.aistudio_url ? { url: conv.aistudio_url } : {}),
              allowScroll: false,
              ...(explicitTargetTabId ? { targetTabId: explicitTargetTabId } : {}),
            },
            12000
          );
          const domTurns = Array.isArray(histMeta?.history?.turns)
            ? histMeta.history.turns
            : Array.isArray(histMeta?.turns)
            ? histMeta.turns
            : [];
          if (domTurns.length > 0) {
            lastDomTurn = domTurns[domTurns.length - 1];
          }
        } catch (_) {}

        const domText = lastDomTurn ? String(lastDomTurn.text || "").trim() : "";
        const lastDbAssistantText = lastDbAssistant ? String(lastDbAssistant.content || "").trim() : "";

        if (lastDomTurn && lastDomTurn.role === "assistant" && domText.includes("@@MCP-CALL@@")) {
          const domCalls = parseMcpCallBlocks(domText).filter((c) => c.ok);
          if (domCalls.length > 0 && domText !== lastDbAssistantText) {
            adoptedTurnResult = {
              fullText: domText,
              thoughtText: String(lastDomTurn.thought || ""),
              durationMs: 0,
              model: histMeta?.model || conv.model || "",
              url: histMeta?.url || conv.aistudio_url || "",
            };
          } else if (tailTools.length > 0 && domText === lastDbAssistantText) {
            outboundPrompt = tailTools
              .map((tm) =>
                formatMcpResultPayload(
                  {
                    id: tm.meta?.id || "c1",
                    server: tm.meta?.server || "mcp",
                    tool: tm.meta?.tool || "call",
                  },
                  tm.meta?.ok !== false,
                  String(tm.content || ""),
                  tm.meta?.durationMs
                )
              )
              .join("\n\n");
          }
        } else if (
          tailTools.length > 0 &&
          !(lastDomTurn && lastDomTurn.role === "user" && domText.includes("@@MCP-RESULT@@"))
        ) {
          outboundPrompt = tailTools
            .map((tm) =>
              formatMcpResultPayload(
                {
                  id: tm.meta?.id || "c1",
                  server: tm.meta?.server || "mcp",
                  tool: tm.meta?.tool || "call",
                },
                tm.meta?.ok !== false,
                String(tm.content || ""),
                tm.meta?.durationMs
              )
            )
            .join("\n\n");
        }
      }

      let maxToolRounds = resolveEffectiveMaxRounds(hubSettings, conv?.goal);
      let reachedRoundLimitWithTools = false;
      let autoReinjectCountThisRun = 0;

      for (let round = startingRound; round <= maxToolRounds; round++) {
        if (run.cancelled) break;
        const liveConvSnapshot = this.db.getConversation?.(conversationId);
        if (liveConvSnapshot) {
          conv.goal = liveConvSnapshot.goal || "";
        }
        const liveSettings = this.db.getHubSettings();
        maxToolRounds = resolveEffectiveMaxRounds(liveSettings, conv?.goal);
        run.round = round;
        run.maxToolRounds = maxToolRounds;

        const roundStartedAt = Date.now();
        let turnRes;
        if (adoptedTurnResult) {
          turnRes = adoptedTurnResult;
          adoptedTurnResult = null;
        } else {
          const attsToSend = nextRoundAttachments;
          nextRoundAttachments = [];
          run.pendingToolsInjected = Boolean(markToolsInjectedAfterRound1);
          run.pendingToolsSignature = currentSig || "";
          turnRes = await this._dispatchPromptWithAutoHeal({
            conversationId,
            conv,
            promptText: outboundPrompt,
            rawUserText: round === startingRound ? String(userText || "") : "",
            provider: convProvider,
            targetTabId: explicitTargetTabId,
            attachments: attsToSend,
            round,
            roundStartedAt,
          });
          // Hub Anti-Echo Guard: if a freshly navigated concrete AI Studio tab returned an exact copy
          // of the previous assistant message in <8s because historical DOM turns finished hydrating late,
          // reject the stale echo, wait 2.2s for hydration to settle, and re-send outboundPrompt once!
          if (round === startingRound && !adoptedCheckpoint && !run.cancelled) {
            const lastPrevAsst = [...preRunMessages]
              .reverse()
              .find(
                (m) =>
                  m &&
                  m.role === "assistant" &&
                  !m.meta?.isError &&
                  !m.meta?.isProgressUpdate &&
                  String(m.content || "").trim()
              );
            const prevAsstNorm = lastPrevAsst
              ? stripMcpCallBlocks(String(lastPrevAsst.content || "")).replace(/\s+/g, " ").trim()
              : "";
            const curAsstNorm = stripMcpCallBlocks(String(turnRes?.fullText || "")).replace(/\s+/g, " ").trim();
            const fastEchoMs = typeof turnRes?.durationMs === "number" ? turnRes.durationMs : Date.now() - roundStartedAt;
            if (
              prevAsstNorm.length >= 40 &&
              curAsstNorm === prevAsstNorm &&
              fastEchoMs < 8500
            ) {
              this.broadcastToClients({
                type: "stream_chunk",
                conversationId,
                requestId: run.requestId || `echo-guard-${round}`,
                round,
                phase: "thinking",
                text: "",
                thought: "⚡ Detected late-hydrated historical DOM echo; waiting for history settle and re-sending prompt…",
              });
              await new Promise((r) => setTimeout(r, 2200));
              if (!run.cancelled) {
                turnRes = await this._dispatchPromptWithAutoHeal({
                  conversationId,
                  conv,
                  promptText: outboundPrompt,
                  provider: convProvider,
                  targetTabId: explicitTargetTabId,
                  attachments: attsToSend,
                  round,
                  roundStartedAt: Date.now(),
                });
              }
            }
          }
        }
        const roundDurationMs =
          typeof turnRes.durationMs === "number" && turnRes.durationMs > 0
            ? turnRes.durationMs
            : Date.now() - roundStartedAt;
        let assistantText = String(turnRes.fullText || "").trim();
        const thoughtText = String(turnRes.thoughtText || "").trim();
        const thoughtDurationMs =
          typeof turnRes.thoughtDurationMs === "number" && turnRes.thoughtDurationMs > 0
            ? turnRes.thoughtDurationMs
            : undefined;

        if (thoughtText) totalThoughts += 1;
        let serverSideCompactedThisRound = false;
        if (typeof turnRes.tokenCount === "number" && turnRes.tokenCount > 0) {
          if (peakTokenCount >= 120000 && turnRes.tokenCount < peakTokenCount * 0.8) {
            serverSideCompactedThisRound = true;
            peakTokenCount = turnRes.tokenCount;
          } else if (turnRes.tokenCount > peakTokenCount) {
            peakTokenCount = turnRes.tokenCount;
          }
          latestTokenCount = turnRes.tokenCount;
        }
        if (turnRes.tokenText) {
          latestTokenText = String(turnRes.tokenText);
        }

        const patch = {};
        if (isInPlaceSummarizePrompt && round === startingRound) {
          // After an in-place "Summarize Here" turn, force fresh MCP protocol re-injection on the next user turn!
          patch.tools_injected = false;
          patch.tools_signature = "";
          markToolsInjectedAfterRound1 = false;
        } else if (markToolsInjectedAfterRound1) {
          patch.tools_injected = true;
          patch.tools_signature = currentSig;
          markToolsInjectedAfterRound1 = false;
        }
        if (
          turnRes.url &&
          turnRes.url !== conv.aistudio_url &&
          (!isConcreteAiStudioSessionUrl(conv.aistudio_url) ||
            normalizeAiStudioUrl(turnRes.url) === normalizeAiStudioUrl(conv.aistudio_url))
        ) {
          patch.aistudio_url = turnRes.url;
        }
        if (turnRes.model && turnRes.model !== conv.model) {
          patch.model = turnRes.model;
        }
        if (turnRes.title) {
          const cleanOfficial = String(turnRes.title)
            .replace(/\s*[-|·]\s*Google\s+(?:AI\s+Studio|Gemini).*$/i, "")
            .replace(/\b(?:edit|more_vert|lock|share|check)\b/gi, "")
            .replace(/\s+/g, " ")
            .trim();
          const isBadOfficial =
            !cleanOfficial ||
            /^(?:new\s+chat|untitled(?:\s+prompt|\s+app)?|google\s+ai\s+studio|ai\s+studio|google\s+gemini|gemini|build|playground)$/i.test(
              cleanOfficial
            ) ||
            /^mcp\s+bridge\b/i.test(cleanOfficial);
          const curTitle = String(conv.title || "").trim();
          const hasCompactedHistory = Array.isArray(conv.archived_urls) && conv.archived_urls.length > 0;
          const canUpgradeTitle =
            isPlaceholderConvTitle(curTitle) ||
            (!hasCompactedHistory &&
              ((initialAutoSlug && curTitle === initialAutoSlug) ||
                curTitle.endsWith("…") ||
                curTitle.length >= 36));
          if (!isBadOfficial && canUpgradeTitle && cleanOfficial !== curTitle) {
            patch.title = cleanOfficial.slice(0, 80);
          }
        }
        if (Object.keys(patch).length > 0) {
          conv = this.db.updateConversation(conversationId, patch);
          this.broadcastToClients({ type: "conversation_updated", conversation: conv });
        }

        // Auto-rename untitled AI Studio Build apps (/apps/<uuid>) right after Round 1 using the session's concise title
        if (
          round === startingRound &&
          convProvider === "aistudio" &&
          conv.aistudio_url &&
          /\/apps\/[^/?#]+/i.test(conv.aistudio_url) &&
          !isInPlaceSummarizePrompt
        ) {
          const cleanPageTitle = String(turnRes.title || "")
            .replace(/\s*[-|·]\s*Google\s+(?:AI\s+Studio|Gemini).*$/i, "")
            .replace(/\b(?:edit|more_vert|lock|share|check)\b/gi, "")
            .replace(/\s+/g, " ")
            .trim();
          const pageNeedsRename =
            !cleanPageTitle ||
            /^(?:new\s+chat|untitled(?:\s+prompt|\s+app)?|google\s+ai\s+studio|ai\s+studio|build)$/i.test(
              cleanPageTitle
            );
          const candidateTitle = String(conv.title || "").trim();
          if (pageNeedsRename && candidateTitle && !isPlaceholderConvTitle(candidateTitle)) {
            this.sendControlCommand(
              {
                action: "rename_session",
                provider: "aistudio",
                url: conv.aistudio_url,
                title: candidateTitle.slice(0, 48),
                ...(explicitTargetTabId ? { targetTabId: explicitTargetTabId } : {}),
              },
              8000
            ).catch(() => {});
          }
        }

        let calls = isInPlaceSummarizePrompt ? [] : parseMcpCallBlocks(assistantText);

        // Server-side truncation recovery (works even before reloading the Chrome extension!):
        // If a background tab fired turn_complete prematurely while an unclosed @@MCP-CALL@@ was still streaming,
        // wait 3.5s and re-read the latest assistant turn directly from the browser tab DOM!
        const hasMalformedOrUnclosed =
          !isInPlaceSummarizePrompt &&
          (calls.some((c) => !c.ok) ||
            (assistantText.match(/@@MCP-CALL@@/g) || []).length >
              (assistantText.match(/@@(?:END-MCP-CALL|END_MCP_CALL|\/MCP-CALL)@@/g) || []).length);
        if (hasMalformedOrUnclosed && !run.cancelled) {
          for (let waitPass = 1; waitPass <= 2; waitPass++) {
            await new Promise((r) => setTimeout(r, 3500));
            if (run.cancelled) break;
            try {
              const hist = await this.sendControlCommand(
                {
                  action: "extract_session_history",
                  provider: convProvider,
                  ...(conv.aistudio_url ? { url: conv.aistudio_url } : {}),
                  allowScroll: false,
                  ...(explicitTargetTabId ? { targetTabId: explicitTargetTabId } : {}),
                },
                14000
              );
              const turnsList = Array.isArray(hist?.history?.turns)
                ? hist.history.turns
                : Array.isArray(hist?.turns)
                ? hist.turns
                : [];
              const lastModelTurn = [...turnsList].reverse().find((t) => t && t.role === "assistant" && t.text);
              if (lastModelTurn && String(lastModelTurn.text).length > assistantText.length) {
                assistantText = String(lastModelTurn.text).trim();
                calls = parseMcpCallBlocks(assistantText);
                const stillBroken =
                  calls.some((c) => !c.ok) ||
                  ((assistantText.match(/@@MCP-CALL@@/g) || []).length >
                    (assistantText.match(/@@(?:END-MCP-CALL|END_MCP_CALL|\/MCP-CALL)@@/g) || []).length);
                if (!stillBroken && calls.length > 0) break;
              }
            } catch (_) {}
          }
        }

        const cleanProse = stripMcpCallBlocks(assistantText);
        if (cleanProse) lastFinalProse = cleanProse;
        if (parseQuotaResetTimestamp(assistantText)) {
          this.recordQuotaResetFromText(assistantText, convProvider, turnRes.model || conv.model || "");
        }
        if (round === startingRound && !isInPlaceSummarizePrompt && isPlaceholderOrDumpTitle(conv.title)) {
          this._scheduleSmartTitleUpdate(conversationId, effectiveUserPrompt, cleanProse, explicitTargetTabId);
        }
        let isFinalRound = isInPlaceSummarizePrompt || calls.length === 0 || run.cancelled;

        // Auto-heal MCP tool amnesia (e.g. after AI Studio server-side context compression or in-place summary):
        // If the model reports missing MCP/local bridge tools or /app/applet sandbox isolation while enabled
        // bridgeServers exist, automatically re-inject the full MCP protocol + tool catalog and retry immediately!
        const amnesiaRegex = isSandboxHybrid
          ? /(?:无法调用(?:外部|本地)(?:工具|命令)|无法访问\s*(?:Windows|本地)|丢失了?[^\n。]{0,30}(?:MCP|桥接|工具|gemini-workspace|executor)|重新(?:连接|挂载|注入)[^\n。]{0,30}(?:MCP|桥接|工作区|本地|工具|gemini-workspace|executor)|断开[^\n。]{0,30}(?:本地|仓库|连接|桥接)|没有[^\n。]{0,30}(?:MCP|桥接|外部工具|本地[^\n。]{0,12}文件|gemini-workspace|agentdock)|缺少[^\n。]{0,20}(?:MCP|桥接)|未注入[^\n。]{0,20}(?:MCP|工具)|桥接(?:调用)?协议[^\n。]{0,20}(?:清掉|丢失|缺失|没有)|no\s+(?:mcp|external|local)\s+tools|lost\s+(?:the\s+)?(?:mcp|bridge|local|gemini-workspace|executor)\s+tools?|re-?(?:mount|attach|inject)\s+(?:the\s+)?(?:mcp|bridge|gemini-workspace)|cannot\s+call\s+(?:external|local)\s+(?:tools|commands)|disconnected\s+from\s+(?:local|workspace)|mcp\s+bridge\s+protocol\s+(?:missing|lost|not\s+available))/i
          : /(?:无法调用(?:外部|本地)(?:工具|命令)|无法访问\s*(?:Windows|本地)|仅[有在]?[^\n。]{0,16}Linux\s*沙箱|丢失了?[^\n。]{0,30}(?:MCP|桥接|工具|gemini-workspace|executor)|重新(?:连接|挂载|注入)[^\n。]{0,30}(?:MCP|桥接|工作区|本地|工具|gemini-workspace|executor)|断开[^\n。]{0,30}(?:本地|仓库|连接|桥接)|\/app\/applet|隔离的\s*Linux|没有[^\n。]{0,30}(?:MCP|桥接|外部工具|本地[^\n。]{0,12}文件|gemini-workspace|agentdock)|缺少[^\n。]{0,20}(?:MCP|桥接)|未注入[^\n。]{0,20}(?:MCP|工具)|桥接(?:调用)?协议[^\n。]{0,20}(?:清掉|丢失|缺失|没有)|no\s+(?:mcp|external|local)\s+tools|lost\s+(?:the\s+)?(?:mcp|bridge|local|gemini-workspace|executor)\s+tools?|re-?(?:mount|attach|inject)\s+(?:the\s+)?(?:mcp|bridge|gemini-workspace)|cannot\s+call\s+(?:external|local)\s+(?:tools|commands)|disconnected\s+from\s+(?:local|workspace)|mcp\s+bridge\s+protocol\s+(?:missing|lost|not\s+available))/i;
        const looksLikeToolAmnesia =
          isFinalRound &&
          !run.cancelled &&
          autoReinjectCountThisRun < 2 &&
          !isInPlaceSummarizePrompt &&
          bridgeServers.length > 0 &&
          amnesiaRegex.test(cleanProse);
        if (looksLikeToolAmnesia && round < maxToolRounds) {
          autoReinjectCountThisRun += 1;
          conv = this.db.updateConversation(conversationId, {
            tools_injected: false,
            tools_signature: "",
          });
          this.broadcastToClients({ type: "conversation_updated", conversation: conv });
          const bootstrap = buildCompactToolsBootstrap(
            bridgeServers,
            hubSettings.systemInstructions,
            false,
            bootstrapOpts
          );
          if (bootstrap) {
            const reinjectHint = isSandboxHybrid
              ? `[MCP Bridge Auto-Reinjected: Context compression cleared earlier MCP declarations; True Out-of-Band Sandbox Hybrid (/tmp/wsync.cjs -> ${workdirHint}) is restored above. Continue completing the user's task now.]`
              : "[MCP Bridge Auto-Reinjected: AI Studio context compression cleared earlier instructions; full MCP protocol and local tool catalog have been restored above. Do NOT use /app/applet — immediately continue executing the user's task using @@MCP-CALL@@ now.]";
            outboundPrompt = `${bootstrap}\n\n${reinjectHint}\n\nUser request:\n${effectiveUserPrompt}`;
            markToolsInjectedAfterRound1 = true;
            isFinalRound = false;
            continue;
          }
        }

        // If the model finished without tool calls right as a Steer arrived, keep the run open for the Steer!
        const waitingSteersOnFinal =
          isFinalRound && !run.cancelled
            ? this.pendingSteers.filter((s) => s.conversationId === conversationId)
            : [];
        if (waitingSteersOnFinal.length > 0 && round < maxToolRounds) {
          isFinalRound = false;
        }

        const assistantMeta = {
          round,
          cleanProse,
          thought: thoughtText,
          thoughtDurationMs,
          durationMs: roundDurationMs,
          toolCallCount: calls.length,
          model: turnRes.model || conv.model || "",
          ...(typeof turnRes.tokenCount === "number" && turnRes.tokenCount > 0 ? { tokenCount: turnRes.tokenCount } : {}),
          ...(turnRes.tokenText ? { tokenText: String(turnRes.tokenText) } : {}),
        };

        if (isFinalRound) {
          assistantMeta.turnDurationMs = Date.now() - turnStartedAt;
          assistantMeta.totalToolSteps = totalToolSteps + (run.sandboxSteps || 0);
          assistantMeta.totalThoughts = totalThoughts;
          if (latestTokenCount > 0) assistantMeta.tokenCount = latestTokenCount;
          if (latestTokenText) assistantMeta.tokenText = latestTokenText;
        }

        const persistedAssistantText = isInPlaceSummarizePrompt && cleanProse ? cleanProse : assistantText;
        const assistantMsg = this.db.addMessage(conversationId, "assistant", persistedAssistantText, assistantMeta);
        this.broadcastToClients({ type: "message_added", conversationId, message: assistantMsg });

        if (isFinalRound) {
          break;
        }

        let resultBlocks = [];
        if (calls.length > 0) {
          totalToolSteps += calls.length;
          run.phase = "tool";
          run.activeTools = calls.map((c) => ({
            id: c.id,
            server: c.server || "bridge",
            tool: c.tool || "json-parser",
          }));
          this._saveRunCheckpoint();
          this.broadcastToClients({
            type: "tool_running",
            conversationId,
            round,
            calls: calls.map((c) => ({
              id: c.id,
              server: c.server || "bridge",
              tool: c.tool || "json-parser",
              arguments: c.arguments || {},
            })),
          });

          const latestHubSettings = this.db.getHubSettings();
          resultBlocks = await Promise.all(
            calls.map(async (call) => {
              if (!call.ok) {
                const errStr = `Invalid JSON inside @@MCP-CALL@@ (${call.error}). Please output valid JSON.`;
                const toolMsg = this.db.addMessage(conversationId, "tool", errStr, {
                  id: call.id,
                  server: "bridge",
                  tool: "json-parser",
                  ok: false,
                  durationMs: 0,
                });
                this.broadcastToClients({ type: "message_added", conversationId, message: toolMsg });
                return formatMcpResultPayload({ id: call.id, server: "bridge", tool: "json-parser" }, false, errStr, 0);
              }

              if (call.server === "bridge" && (call.tool === "report_progress" || call.tool === "update_topic")) {
                const summary = String(call.arguments?.summary || call.arguments?.message || call.arguments?.text || "").trim();
                if (summary) {
                  roundsSinceProgress = 0;
                  const progMsg = this.db.addMessage(conversationId, "assistant", summary, {
                    round,
                    isProgressUpdate: true,
                    cleanProse: summary,
                    toolCallCount: 0,
                    model: turnRes.model || conv.model || "",
                  });
                  this.broadcastToClients({ type: "message_added", conversationId, message: progMsg });
                }
                return formatMcpResultPayload(call, true, summary ? "Progress update shown to user." : "Empty summary ignored.", 0);
              }

              if (call.server === "bridge" && call.tool === "read_result") {
                const startedAt = Date.now();
                const res = readSpilledToolResult(call.arguments || {});
                const durationMs = Date.now() - startedAt;
                const block = formatMcpResultPayload(call, res.ok, res.text, durationMs);
                const toolMsg = this.db.addMessage(conversationId, "tool", res.text, {
                  id: call.id,
                  server: "bridge",
                  tool: "read_result",
                  arguments: call.arguments || {},
                  ok: res.ok,
                  durationMs,
                });
                this.broadcastToClients({ type: "message_added", conversationId, message: toolMsg });
                return block;
              }

              if (call.server === "bridge" && (call.tool === "pull_workspace" || call.tool === "push_workspace")) {
                const startedAt = Date.now();
                let syncRes;
                try {
                  syncRes =
                    call.tool === "pull_workspace"
                      ? await pullWorkspaceSnapshot({
                          mcpPool: this.mcpPool,
                          hubSettings: latestHubSettings,
                          publicHubUrl: this.publicHubUrl,
                          wsyncScriptUrl: isSandboxHybrid ? wsyncUrl : "",
                          turnForcedServers,
                          args: sanitizeMcpToolArgs(call.arguments || {}),
                        })
                      : await pushWorkspaceChanges({
                          mcpPool: this.mcpPool,
                          hubSettings: latestHubSettings,
                          publicHubUrl: this.publicHubUrl,
                          turnForcedServers,
                          args: sanitizeMcpToolArgs(call.arguments || {}),
                        });
                } catch (err) {
                  syncRes = { ok: false, text: err instanceof Error ? err.message : String(err) };
                }
                const readable = extractReadableToolResult(syncRes.ok, syncRes.text, {
                  server: "bridge",
                  tool: call.tool,
                  spill: true,
                });
                const durationMs = Date.now() - startedAt;
                const block = formatMcpResultPayload(call, syncRes.ok, readable, durationMs);
                const toolMsg = this.db.addMessage(conversationId, "tool", readable, {
                  id: call.id,
                  server: "bridge",
                  tool: call.tool,
                  arguments: call.arguments || {},
                  ok: syncRes.ok,
                  durationMs,
                });
                this.broadcastToClients({ type: "message_added", conversationId, message: toolMsg });
                return block;
              }

              if (isSandboxHybrid && isGatedSandboxFileTool(call.server, call.tool)) {
                const gateStr =
                  `[MECHANICALLY BLOCKED IN BUILD SANDBOX HYBRID] Tool "${call.server}.${call.tool}" is disabled to prevent per-file chat quota drain and 12KB truncation.\n` +
                  `Run this 1-line command in your NATIVE Build \`run_command\` tool right now to mount the full repo onto /app/applet/ws/:\n` +
                  `curl -fsSL "${wsyncUrl}" -o /tmp/wsync.cjs && node /tmp/wsync.cjs pull "${workdirHint}"\n` +
                  `Then inspect, search, edit, and test natively inside /app/applet/ws/ using Build's native view_file / replace_file_content / multi_replace_file_content / run_command, and push changes back via: node /tmp/wsync.cjs push --verify "git status -s && git diff --stat"`;
                const toolMsg = this.db.addMessage(conversationId, "tool", gateStr, {
                  id: call.id,
                  server: call.server,
                  tool: call.tool,
                  arguments: call.arguments,
                  ok: false,
                  durationMs: 0,
                });
                this.broadcastToClients({ type: "message_added", conversationId, message: toolMsg });
                return formatMcpResultPayload(call, false, gateStr, 0);
              }

              if (!this.isToolEnabled(call.server, call.tool, latestHubSettings, turnForcedServers)) {
                const errStr = `Tool "${call.server}.${call.tool}" is currently disabled by user settings.`;
                const toolMsg = this.db.addMessage(conversationId, "tool", errStr, {
                  id: call.id,
                  server: call.server,
                  tool: call.tool,
                  arguments: call.arguments,
                  ok: false,
                  durationMs: 0,
                });
                this.broadcastToClients({ type: "message_added", conversationId, message: toolMsg });
                return formatMcpResultPayload(call, false, errStr, 0);
              }

              const startedAt = Date.now();
              let effectiveArgs = call.arguments || {};
              try {
                const srvDef = (this.mcpPool.getAllToolsByServer?.() || []).find((s) => s.name === call.server);
                const toolDef = (srvDef?.tools || []).find((t) => t.name === call.tool);
                if (toolDef?.inputSchema) {
                  effectiveArgs = normalizeToolArgumentsAgainstSchema(effectiveArgs, toolDef.inputSchema, call.server);
                }
              } catch (_) {}
              try {
                let rtkOriginalArgs = null;
                let callArgs = effectiveArgs;
                if (
                  (call.tool === "run_command" || call.tool === "exec_command") &&
                  effectiveArgs &&
                  typeof effectiveArgs === "object"
                ) {
                  const cmdKey =
                    typeof effectiveArgs.CommandLine === "string"
                      ? "CommandLine"
                      : typeof effectiveArgs.cmd === "string"
                        ? "cmd"
                        : null;
                  if (cmdKey) {
                    const rtkRes = maybeWrapCommandWithRtk(effectiveArgs[cmdKey]);
                    if (rtkRes.wrapped) {
                      rtkOriginalArgs = effectiveArgs;
                      callArgs = { ...effectiveArgs, [cmdKey]: rtkRes.command };
                    }
                  }
                }
                callArgs = sanitizeMcpToolArgs(callArgs);
                if (rtkOriginalArgs) rtkOriginalArgs = sanitizeMcpToolArgs(rtkOriginalArgs);
                let rawRes = await this.mcpPool.callTool(call.server, call.tool, callArgs);
                if (rtkOriginalArgs && (rawRes?.isError === true || isRtkFallbackError(rawRes))) {
                  rawRes = await this.mcpPool.callTool(call.server, call.tool, rtkOriginalArgs);
                }
                const isToolErr = Boolean(rawRes && typeof rawRes === "object" && rawRes.isError === true);
                const callOk = !isToolErr;
                const readable = extractReadableToolResult(callOk, rawRes, {
                  server: call.server,
                  tool: call.tool,
                  spill: true,
                });
                const durationMs = Date.now() - startedAt;
                const block = formatMcpResultPayload(call, callOk, readable, durationMs);
                const toolMsg = this.db.addMessage(conversationId, "tool", readable, {
                  id: call.id,
                  server: call.server,
                  tool: call.tool,
                  arguments: effectiveArgs,
                  ok: callOk,
                  durationMs,
                });
                this.broadcastToClients({ type: "message_added", conversationId, message: toolMsg });
                return block;
              } catch (err) {
                const errMsg = err instanceof Error ? err.message : String(err);
                const readable = extractReadableToolResult(false, errMsg);
                const durationMs = Date.now() - startedAt;
                const block = formatMcpResultPayload(call, false, readable, durationMs);
                const toolMsg = this.db.addMessage(conversationId, "tool", readable, {
                  id: call.id,
                  server: call.server,
                  tool: call.tool,
                  arguments: call.arguments,
                  ok: false,
                  durationMs,
                });
                this.broadcastToClients({ type: "message_added", conversationId, message: toolMsg });
                return block;
              }
            })
          );
        }

        // Inject any pending Steer messages (+ attachments!) right after this round's tool results
        const steersForHere = [];
        this.pendingSteers = this.pendingSteers.filter((s) => {
          if (s.conversationId === conversationId) {
            steersForHere.push(s);
            return false;
          }
          return true;
        });

        const steerBlocks = [];
        if (steersForHere.length > 0) {
          this.broadcastQueueUpdate();
          for (const rawStItem of steersForHere) {
            const stItem = this._hydrateItemAttachmentsFromDisk(rawStItem);
            const stText = stItem.text || (stItem.attachments?.length ? "Please inspect the newly attached file(s)." : "");
            const steerUserMsg = this.db.addMessage(conversationId, "user", stItem.text || "", {
              source: "bridge-steer",
              steeredMidRun: true,
              round,
              ...(stItem.attachmentMetas?.length ? { attachments: stItem.attachmentMetas } : {}),
            });
            this.broadcastToClients({ type: "message_added", conversationId, message: steerUserMsg });
            if (Array.isArray(stItem.attachments) && stItem.attachments.length > 0) {
              nextRoundAttachments.push(...stItem.attachments);
            }
            const stMentions = resolvePromptMentions(stText, this.mcpPool, convProvider, {
              geminiPreferNativeMcp: useGeminiNativeMcp,
            });
            for (const srvName of stMentions.forceEnabledServers) {
              turnForcedServers.add(srvName);
            }
            steerBlocks.push(
              [
                "[User Mid-Run Steer / Additional Context]",
                ...(stMentions.directiveBlock ? [stMentions.directiveBlock, ""] : []),
                stText,
                "[/User Mid-Run Steer]",
              ].join("\n")
            );
          }
        }

        // If AI Studio silently compressed context mid-run (sharp token drop), re-prepend full MCP bootstrap!
        // Always include a tiny 30-token MCP Bridge Notice reminder on tool result rounds so the model never
        // forgets @@MCP-CALL@@ syntax or falls back to /app/applet even if server-side compression runs next!
        const resultPrefixBlocks = [];
        if (serverSideCompactedThisRound && bridgeServers.length > 0) {
          const restoredBoot = buildCompactToolsBootstrap(
            bridgeServers,
            hubSettings.systemInstructions,
            false,
            bootstrapOpts
          );
          if (restoredBoot) resultPrefixBlocks.push(restoredBoot);
        }
        roundsSinceProgress += 1;
        const needProgressNudge = roundsSinceProgress >= 3;
        const baseKeepaliveMsg = isSandboxHybrid
          ? `[MCP Bridge Notice: True Out-of-Band Sandbox Hybrid active — mount & code natively in /app/applet/ws/ via /tmp/wsync.cjs pull/push ("${workdirHint}"), and call external MCP tools in-turn via \`node /tmp/wsync.cjs mcp <server> <tool> '<json>'\` with 0 extra prompt rounds.]`
          : '[MCP Bridge Notice: Local MCP tools remain connected. Continue invoking local tools via @@MCP-CALL@@ {"id":"...","server":"...","tool":"...","args":{}} @@END-MCP-CALL@@ — never fall back to /app/applet sandbox.]';
        const keepaliveFooter =
          resultBlocks.length > 0 && bridgeServers.length > 0
            ? [
                needProgressNudge
                  ? `${baseKeepaliveMsg.slice(0, -1)} IMPORTANT: You have run ${roundsSinceProgress} tool rounds without a progress update; include bridge.report_progress({"summary":"1 concise sentence in user language: concrete finding + next step"}) in parallel with your next @@MCP-CALL@@ batch.]`
                  : baseKeepaliveMsg,
              ]
            : [];
        outboundPrompt = [...resultPrefixBlocks, ...resultBlocks, ...keepaliveFooter, ...steerBlocks].join("\n\n");
        const midLoopSettings = this.db.getHubSettings();
        const midLoopAutoCompactLimit =
          convProvider === "gemini"
            ? Math.min(midLoopSettings.autoCompactTokens || DEFAULT_AUTO_COMPACT_TOKENS, 180000)
            : midLoopSettings.autoCompactTokens || DEFAULT_AUTO_COMPACT_TOKENS;
        const hasActiveGoalNow = Boolean(String(conv?.goal || "").trim());
        if (
          !run.cancelled &&
          !options.fromNativeTab &&
          round < maxToolRounds &&
          (hasActiveGoalNow || midLoopCompactionsThisRun < 3) &&
          midLoopSettings.autoCompactEnabled !== false
        ) {
          const midCtx = estimateActiveContextTokens(this.db.getMessages(conversationId));
          const liveOfficialTok =
            latestTokenCount > 0 && !String(latestTokenText || "").trim().startsWith("~") ? latestTokenCount : 0;
          const effectiveMidTokens = Math.max(midCtx.activeTokens, liveOfficialTok);
          if (effectiveMidTokens >= midLoopAutoCompactLimit && midCtx.messagesSinceCompact >= 6) {
            midLoopCompactionsThisRun += 1;
            const prevPhase = run.phase;
            run.phase = "compacting";
            this._saveRunCheckpoint();
            try {
              const compactOut = await this._executeCompactionToFreshSession(conv, {
                autoTriggered: true,
                focusHint: String(effectiveUserPrompt || userText || "").slice(0, 240),
                targetTabId: explicitTargetTabId,
              });
              conv = compactOut.conversation;
              if (typeof compactOut.tabId === "number") {
                explicitTargetTabId = compactOut.tabId;
                run.targetTabId = compactOut.tabId;
                this.conversationTabIds.set(conversationId, compactOut.tabId);
              }
              latestTokenCount = compactOut.afterTokens || 0;
              peakTokenCount = latestTokenCount;
              latestTokenText = latestTokenCount ? `~${latestTokenCount}` : "";
              const freshBoot =
                bridgeServers.length > 0
                  ? buildCompactToolsBootstrap(bridgeServers, midLoopSettings.systemInstructions, false, bootstrapOpts)
                  : "";
              const midResumeHeader =
                "[Auto-Compacted Mid-Run: Context was automatically compacted into this fresh session and full MCP tools have been restored above. Below are the latest tool results from the step you just executed — immediately continue completing the user task without waiting for confirmation.]";
              outboundPrompt = [...(freshBoot ? [freshBoot] : []), midResumeHeader, ...resultBlocks, ...steerBlocks].join("\n\n");
              markToolsInjectedAfterRound1 = true;
              run.phase = "thinking";
              this._saveRunCheckpoint();
            } catch (_) {
              run.phase = prevPhase || "thinking";
              this._saveRunCheckpoint();
            }
          }
        }
        if (round === maxToolRounds && !run.cancelled) {
          reachedRoundLimitWithTools = true;
        }
      }

      // Graceful wrap-up synthesis turn when MAX_TOOL_ROUNDS is reached and model was still requesting tools
      if (reachedRoundLimitWithTools && !run.cancelled) {
        const synthRound = maxToolRounds + 1;
        run.round = synthRound;
        run.phase = "synthesizing";
        this._saveRunCheckpoint();
        this.broadcastToClients({
          type: "synthesis_started",
          conversationId,
          round: synthRound,
          maxToolRounds,
        });

        const synthesisPrompt = [
          outboundPrompt,
          "",
          "[MCP Bridge Notice: Max Tool Rounds Reached]",
          `The configured maximum tool-call round limit (${maxToolRounds} rounds) has been reached. External MCP tool execution is disabled for this wrap-up turn (do NOT emit any @@MCP-CALL@@ block).`,
          "Based on all tool results and context gathered above, immediately write a clear, accurate, well-structured final response in the same language as the user's request, noting any remaining next steps if applicable.",
          "[/MCP Bridge Notice]",
        ].join("\n");

        const synthStartedAt = Date.now();
        const synthRes = await this._dispatchPromptWithAutoHeal({
          conversationId,
          conv,
          promptText: synthesisPrompt,
          provider: convProvider,
          targetTabId: explicitTargetTabId,
          attachments: nextRoundAttachments,
          round: synthRound,
          roundStartedAt: synthStartedAt,
        });
        const synthDurationMs =
          typeof synthRes.durationMs === "number" && synthRes.durationMs > 0
            ? synthRes.durationMs
            : Date.now() - synthStartedAt;
        const synthThought = String(synthRes.thoughtText || "").trim();
        const synthThoughtDurationMs =
          typeof synthRes.thoughtDurationMs === "number" && synthRes.thoughtDurationMs > 0
            ? synthRes.thoughtDurationMs
            : undefined;
        if (synthThought) totalThoughts += 1;
        if (typeof synthRes.tokenCount === "number" && synthRes.tokenCount > 0) {
          latestTokenCount = synthRes.tokenCount;
        }
        if (synthRes.tokenText) {
          latestTokenText = String(synthRes.tokenText);
        }

        let finalCleanProse = stripMcpCallBlocks(synthRes.fullText || "");
        if (!finalCleanProse) {
          finalCleanProse = `Reached the maximum tool-call round limit (${maxToolRounds} rounds). All ${totalToolSteps} prior tool results are saved in the worklog above — expand to inspect details, or increase "Max tool rounds" in Run settings to continue.`;
        }
        lastFinalProse = finalCleanProse;

        const synthMsg = this.db.addMessage(conversationId, "assistant", finalCleanProse, {
          round: synthRound,
          cleanProse: finalCleanProse,
          thought: synthThought,
          thoughtDurationMs: synthThoughtDurationMs,
          durationMs: synthDurationMs,
          toolCallCount: 0,
          synthesizedAfterMaxRounds: true,
          maxToolRounds,
          turnDurationMs: Date.now() - turnStartedAt,
          totalToolSteps,
          totalThoughts,
          ...(latestTokenCount > 0 ? { tokenCount: latestTokenCount } : {}),
          ...(latestTokenText ? { tokenText: latestTokenText } : {}),
          model: synthRes.model || conv.model || "",
        });
        this.broadcastToClients({ type: "message_added", conversationId, message: synthMsg });
      }

      const hitQuotaInProse = Boolean(lastFinalProse && parseQuotaResetTimestamp(lastFinalProse));
      const looksLikeQuotaBlock =
        hitQuotaInProse ||
        /Link an API key to continue|You[’']ve reached your .* limit|Quota limits exceeded/i.test(
          String(lastFinalProse || "")
        );
      if (hitQuotaInProse) {
        this.recordQuotaResetFromText(lastFinalProse, convProvider, conv?.model || "");
      } else if (!run.cancelled && !looksLikeQuotaBlock && lastFinalProse) {
        this.clearQuotaReset(conv?.model || "");
      }
      const totalElapsedMs = Date.now() - turnStartedAt;
      this.activeRuns.delete(conversationId);
      this._saveRunCheckpoint();
      this.broadcastToClients({
        type: "run_finished",
        conversationId,
        error: null,
        durationMs: totalElapsedMs,
        steps: totalToolSteps + (run.sandboxSteps || 0),
        thoughts: totalThoughts,
        tokenCount: latestTokenCount,
        tokenText: latestTokenText,
      });
      if (!run.cancelled) {
        this.sendToExtension({
          type: "run_finished_notify",
          conversationId,
          title: conv?.title || "Gemini Bridge",
          provider: convProvider,
          targetTabId: run?.targetTabId || null,
          aistudioUrl: conv?.aistudio_url || "",
          ok: true,
          error: null,
          durationMs: totalElapsedMs,
          steps: totalToolSteps + (run.sandboxSteps || 0),
          preview: String(lastFinalProse || "").replace(/\s+/g, " ").trim().slice(0, 110),
        });
      }
      this._drainNextQueuedRun(conversationId);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const wasCancelled = Boolean(run?.cancelled);
      const stoppedRound = run?.round || 1;
      const totalElapsedMs = Date.now() - turnStartedAt;
      this.activeRuns.delete(conversationId);
      this._saveRunCheckpoint();

      if (!wasCancelled) {
        this.recordQuotaResetFromText(errMsg, convProvider, conv?.model || "", { allowEstimatedDaily: true });
        const noticeText = `⚠️ **Run interrupted at round ${stoppedRound}**: ${errMsg}\n\nSend **"继续"** to resume from the last completed tool result.`;
        const errAssistantMsg = this.db.addMessage(conversationId, "assistant", noticeText, {
          round: stoppedRound,
          cleanProse: noticeText,
          isError: true,
          error: errMsg,
          toolCallCount: 0,
          turnDurationMs: totalElapsedMs,
          totalToolSteps,
          totalThoughts,
        });
        this.broadcastToClients({ type: "message_added", conversationId, message: errAssistantMsg });
        this.sendToExtension({
          type: "run_finished_notify",
          conversationId,
          title: conv?.title || "Gemini Bridge",
          provider: convProvider,
          targetTabId: run?.targetTabId || null,
          aistudioUrl: conv?.aistudio_url || "",
          ok: false,
          error: errMsg,
          durationMs: totalElapsedMs,
          steps: totalToolSteps,
          preview: String(errMsg || "").slice(0, 110),
        });
      }

      this.broadcastToClients({ type: "run_finished", conversationId, error: errMsg });
      this._drainNextQueuedRun();
      throw err;
    }
  }
}
