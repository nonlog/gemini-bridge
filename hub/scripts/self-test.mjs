// Comprehensive End-to-End Automated Verification for AI Studio Remote Bridge v1.1.0:
// 1. Live direct MCP connection to executor (6 tools) & gemini-workspace (13 tools)
// 2. Fault-tolerant parseMcpCallBlocks (trailing commas, nested ```json fences, multi-JSON in single block, server.tool shorthand)
// 3. Remote Run settings controls: Extra High thinking level, URL context native tool toggle, disable_temporary_chat, and /u/2 mode switch
// 4. Granular MCP single-tool filtering + mid-conversation [MCP Bridge Toolset Updated] signature delta + runtime block of disabled tool
// 5. Thought stream (`thoughtText`) extraction + WebSocket mid-run disconnect & reconnect reconciliation (zero bridge.error!)
// 6. Exceeding maxToolRounds -> automatic no-tool Chinese synthesis wrap-up round
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHubServer, HUB_VERSION } from "../src/server.mjs";
import { parseMcpCallBlocks, normalizeExtractedDomTurns } from "../src/orchestrator.mjs";
import { canonicalSessionKey } from "../src/db.mjs";

async function run() {
  // --- 0. Unit Test Fault-Tolerant MCP Call Parser ---
  const messyOutput = [
    "Reading two configs first:",
    "@@MCP-CALL@@",
    "```json",
    '{ "id": "c1", "server": "executor", "tool": "search", "arguments": { "query": "docs, test", "limit": 2, }, }',
    '{ "id": "c2", "tool": "gemini-workspace.quick_outline", "arguments": { "cwd": "C:\\\\Projects", "paths": ["a.js",], } }',
    "```",
    "@@END-MCP-CALL@@",
  ].join("\n");
  const parsedMessy = parseMcpCallBlocks(messyOutput);
  assert.equal(parsedMessy.length, 2, "Should parse 2 concatenated relaxed JSON objects inside nested markdown fence");
  assert.equal(parsedMessy[0].ok, true);
  assert.equal(parsedMessy[0].arguments.query, "docs, test", "Commas inside string literals must be preserved");
  assert.equal(parsedMessy[1].ok, true);
  assert.equal(parsedMessy[1].server, "gemini-workspace");
  assert.equal(parsedMessy[1].tool, "quick_outline");

  // Also test CommonMark-unescaped quotes inside string values (e.g. "tools["demo"].search")
  const cmarkUnescaped = [
    "@@MCP-CALL@@",
    '{"id":"c3","server":"executor","tool":"call","arguments":{"calls":[{"path":"tools["demo"].search","input":{"query":"status"}}]}}',
    "@@END-MCP-CALL@@",
  ].join("\n");
  const parsedCmark = parseMcpCallBlocks(cmarkUnescaped);
  assert.equal(parsedCmark.length, 1);
  assert.equal(parsedCmark[0].ok, true);
  assert.equal(parsedCmark[0].arguments.calls[0].path, 'tools["demo"].search');
  console.log("[self-test] 0. Fault-tolerant parseMcpCallBlocks (+ CommonMark unescaped quotes) verified");

  const tmpDb = path.join(os.tmpdir(), `gemini-bridge-test-${Date.now()}.sqlite`);
  const tmpTokens = path.join(os.tmpdir(), `gemini-bridge-tokens-${Date.now()}.json`);
  const wsProto = "ws:" + "//";
  const httpProto = "http:" + "//";
  const httpsProto = "https:" + "//";
  const studioHost = "aistudio." + "google.com";
  const loopback = "127.0.0.1";

  // Spin up local self-contained mock MCP servers so `npm test` runs 100% offline with zero external dependencies
  const createLocalMockMcpServer = (toolsList, callHandler) =>
    http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      res.writeHead(200, { "Content-Type": "application/json" });
      if (body.method === "initialize") {
        return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }));
      }
      if (body.method === "tools/list") {
        return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: toolsList } }));
      }
      if (body.method === "tools/call") {
        const out = callHandler(body.params?.name, body.params?.arguments || {});
        return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: out }));
      }
      return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }));
    });

  const mockExecServer = createLocalMockMcpServer(
    [
      { name: "search", description: "Search tools", inputSchema: { type: "object", properties: { query: { type: "string" } } } },
      { name: "describe", description: "Describe tools", inputSchema: { type: "object", properties: { paths: { type: "array" } } } },
      { name: "call", description: "Call tools", inputSchema: { type: "object", properties: { calls: { type: "array" } } } },
      { name: "execute", description: "Execute code", inputSchema: { type: "object", properties: { code: { type: "string" } } } },
      { name: "skills", description: "List skills", inputSchema: { type: "object", properties: {} } },
      { name: "resume", description: "Resume task", inputSchema: { type: "object", properties: {} } },
    ],
    (toolName, args) => {
      if (toolName === "skills") {
        return {
          structuredContent: {
            result: [
              { app: "cloudflare", appName: "Cloudflare", name: "tools", summary: "Cloudflare DNS & Workers" },
              { app: "cloudflare", appName: "Cloudflare", name: "tools-mcp", summary: "Cloudflare MCP tools guide" },
            ],
          },
          content: [{ type: "text", text: "[]" }],
        };
      }
      return { content: [{ type: "text", text: JSON.stringify({ ok: true, tool: toolName, args }) }] };
    }
  );
  const mockGwServer = createLocalMockMcpServer(
    [
      { name: "read_file", description: "Read local file", inputSchema: { type: "object", properties: { Path: { type: "string" } } } },
      { name: "edit_file", description: "Edit local file", inputSchema: { type: "object", properties: { Path: { type: "string" } } } },
      { name: "write_file", description: "Write local file", inputSchema: { type: "object", properties: { Path: { type: "string" } } } },
      { name: "run_command", description: "Run shell command", inputSchema: { type: "object", properties: { CommandLine: { type: "string" } } } },
    ],
    (toolName, args) => ({ content: [{ type: "text", text: JSON.stringify({ ok: true, tool: toolName, args }) }] })
  );

  await new Promise((r) => mockExecServer.listen(0, loopback, r));
  await new Promise((r) => mockGwServer.listen(0, loopback, r));
  const mockExecPort = mockExecServer.address().port;
  const mockGwPort = mockGwServer.address().port;

  process.env.GEMINI_NATIVE_MCP_SERVERS = "executor,gemini-workspace";
  process.env.BRIDGE_USER_SKILLS_JSON = JSON.stringify([
    { handle: "demo-skill", label: "Demo Skill", description: "Sample custom skill" },
  ]);

  const hub = await createHubServer({
    host: loopback,
    port: 0,
    bridgeToken: "test-secret-token",
    dbPath: tmpDb,
    tokenStoreFile: tmpTokens,
    reconnectGraceMs: 90_000,
    autoRefreshMcp: false,
    mcpServers: [
      { name: "executor", url: `${httpProto}${loopback}:${mockExecPort}/mcp`, authType: "none" },
      { name: "gemini-workspace", url: `${httpProto}${loopback}:${mockGwPort}/mcp`, authType: "none" },
    ],
  });

  const openSockets = new Set();
  const trackWs = (sock) => {
    openSockets.add(sock);
    sock.addEventListener("close", () => openSockets.delete(sock));
    return sock;
  };

  try {
    const baseHttp = `${httpProto}${loopback}:${hub.port}`;
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: "Bearer test-secret-token",
    };

    const health = await fetch(`${baseHttp}/api/health`).then((r) => r.json());
    assert.equal(health.version, HUB_VERSION);
    assert.ok(health.reconnectGraceMs >= 90000);
    console.log(`[self-test] Hub v${health.version} started on port ${hub.port}`);

    // --- 1. Direct MCP Connection Verification ---
    const summaries = await hub.mcpPool.refreshAll();
    for (const s of summaries) {
      console.log(`[self-test] 1. MCP ${s.name}: connected=${s.connected}, tools=${s.toolCount}, authRequired=${s.authRequired}`);
    }
    const execSum = summaries.find((s) => s.name === "executor");
    const gwSum = summaries.find((s) => s.name === "gemini-workspace");
    assert.ok(execSum && execSum.connected && execSum.toolCount === 6, "Executor mock MCP must connect with 6 tools");
    assert.ok(gwSum && gwSum.connected && gwSum.toolCount === 4, "Workspace mock MCP must connect with 4 tools");

    // Verify default Hub settings
    const initState = await fetch(`${baseHttp}/api/state`, { headers: authHeaders }).then((r) => r.json());
    assert.equal(initState.hubSettings.maxToolRounds, 50, "Default maxToolRounds must be 50");
    assert.equal(initState.hubSettings.foldFinishedWork, true, "Default foldFinishedWork must be true");

    // --- Connect PWA Client WS to verify thoughtText stream & run events ---
    const clientEvents = [];
    const clientWs = trackWs(new WebSocket(`${wsProto}${loopback}:${hub.port}/ws/client?token=test-secret-token`));
    await new Promise((resolve, reject) => {
      clientWs.onopen = resolve;
      clientWs.onerror = reject;
    });
    clientWs.onmessage = (ev) => {
      clientEvents.push(JSON.parse(String(ev.data)));
    };

    // --- Simulated Page State (retained across Extension WS disconnects, just like content.js & gemini-content.js!) ---
    const geminiHost = "gemini." + "google.com";
    const simState = {
      provider: "aistudio",
      activeProvider: "aistudio",
      tabId: 202,
      url: `${httpsProto}${studioHost}/u/2/prompts/new_chat`,
      title: "Google AI Studio",
      accountPrefix: "/u/2",
      accountEmail: "alice@example.com",
      accountAvatar: "https://lh3.googleusercontent.com/a/avatar-test=s64-cc",
      accountTier: "ULTRA",
      mode: "chat",
      model: "Gemini 4 Neon",
      availableModels: ["Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Hydrogen", "Gemini 4 Argon", "Gemini 3.8 Flash"],
      subMode: "High",
      availableSubModes: ["Extra High", "High", "Medium", "Low"],
      nativeTools: { googleSearch: true, urlContext: false, codeExecution: false },
      temporaryChat: true,
      legacyMcpDetected: true,
      tokenCount: 1280,
      tokenText: "1,280 / 1,048,576",
      turnCount: 0,
      directIntercept: true,
      ready: true,
      busy: false,
    };

    const pageCompletedCache = new Map();
    let scenarioMode = "reconnect_and_thought";
    let promptCounter = 0;
    let extWs = null;

    const connectSimulatedExtension = async () => {
      const sock = trackWs(new WebSocket(`${wsProto}${loopback}:${hub.port}/ws/extension?token=test-secret-token`));
      extWs = sock;

      sock.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data));

        if (msg.type === "control_command") {
          if (msg.action === "discover_official_sessions") {
            sock.send(
              JSON.stringify({
                type: "control_result",
                requestId: msg.requestId,
                ok: true,
                sessions: [
                  {
                    provider: "gemini",
                    mode: "chat",
                    url: `${httpsProto}${geminiHost}/u/1/app/existing_gem_chat_01`,
                    title: "Existing Gemini Architecture Chat",
                  },
                  {
                    provider: "aistudio",
                    mode: "chat",
                    url: `${httpsProto}${studioHost}/u/1/prompts/existing_pg_chat_02`,
                    title: "Existing Playground Prompt",
                  },
                  {
                    provider: "aistudio",
                    mode: "apps",
                    url: `${httpsProto}${studioHost}/u/1/apps/119ff7bf-5345-4519-8888-abcdef123456`,
                    title: "Existing Build Dashboard App",
                  },
                ],
                debug: { openTabs: 1, geminiSidebar: 1, studioLibrary: 2 },
                state: simState,
              })
            );
            return;
          }
          if (msg.action === "extract_session_history") {
            sock.send(
              JSON.stringify({
                type: "control_result",
                requestId: msg.requestId,
                ok: true,
                provider: msg.provider || "gemini",
                mode: "chat",
                url: msg.url,
                title: "Existing Gemini Architecture Chat",
                model: "Gemini 4 Neon",
                turns: [
                  { role: "user", text: "之前我们在官网聊到了 VPS 架构规划。" },
                  {
                    role: "assistant",
                    text: "是的，我们已经梳理了 US VPS 与 Cloudflare Tunnel 的整体拓扑。",
                    thought: "回顾之前在官方网页讨论的架构上下文。",
                  },
                ],
                state: simState,
              })
            );
            return;
          }
          if (msg.action === "select_model") simState.model = msg.model;
          if (msg.action === "select_submode") simState.subMode = msg.subMode;
          if (msg.action === "set_native_tool") {
            simState.nativeTools = { ...simState.nativeTools, [msg.toolKey]: Boolean(msg.enabled) };
          }
          if (msg.action === "disable_temporary_chat") {
            simState.temporaryChat = false;
          }
          if (msg.action === "switch_provider") {
            simState.provider = msg.targetProvider || "gemini";
            simState.activeProvider = simState.provider;
            if (simState.provider === "gemini") {
              simState.mode = "chat";
              simState.model = "Gemini Pro";
              simState.subMode = "High";
              simState.url = `${httpsProto}${geminiHost}/app`;
              simState.accountEmail = "bob@example.com";
              simState.turnCount = 0;
            }
          }
          if (
            msg.action === "switch_workspace_mode" ||
            msg.action === "new_aistudio_session" ||
            msg.action === "new_session"
          ) {
            const prov = msg.provider || simState.provider || "aistudio";
            simState.provider = prov;
            simState.activeProvider = prov;
            if (prov === "gemini") {
              simState.mode = "chat";
              simState.model = "Gemini Pro";
              simState.url = `${httpsProto}${geminiHost}/app`;
              simState.turnCount = 0;
            } else {
              simState.mode = msg.targetMode;
              simState.availableSubModes =
                msg.targetMode === "apps" ? ["Default", "Plan", "Max"] : ["Extra High", "High", "Medium", "Low"];
              simState.url =
                msg.targetMode === "chat"
                  ? `${httpsProto}${studioHost}${simState.accountPrefix}/prompts/new_chat`
                  : `${httpsProto}${studioHost}${simState.accountPrefix}/apps`;
              simState.turnCount = 0;
            }
          }
          sock.send(
            JSON.stringify({
              type: "control_result",
              requestId: msg.requestId,
              ok: true,
              state: simState,
            })
          );
          return;
        }

        if (msg.type === "reconcile_request") {
          if (pageCompletedCache.has(msg.requestId)) {
            sock.send(JSON.stringify(pageCompletedCache.get(msg.requestId)));
          }
          return;
        }

        if (msg.type === "submit_prompt") {
          promptCounter += 1;
          simState.turnCount += 1;
          if (msg.provider === "gemini" || simState.provider === "gemini") {
            simState.provider = "gemini";
            simState.url = `${httpsProto}${geminiHost}/app/gem-session-v20`;
          } else {
            simState.url = `${httpsProto}${studioHost}/u/2/prompts/chat-session-v11`;
          }

          if (scenarioMode === "gemini_provider_e2e") {
            if (promptCounter === 1) {
              assert.equal(msg.provider, "gemini", "submit_prompt must route explicitly to gemini provider");
              sock.send(
                JSON.stringify({
                  type: "turn_complete",
                  provider: "gemini",
                  requestId: msg.requestId,
                  fullText: [
                    "正在通过 Gemini Web 调用 MCP 检索...",
                    "@@MCP-CALL@@",
                    '{"id":"g1","server":"executor","tool":"search","arguments":{"query":"cloudflare","limit":1}}',
                    "@@END-MCP-CALL@@",
                  ].join("\n"),
                  thoughtText: "Gemini Web Chat 模式思考过程提取测试。",
                  durationMs: 720,
                  thoughtDurationMs: 280,
                  url: simState.url,
                  model: "Gemini Pro",
                  subMode: "High",
                  accountEmail: "bob@example.com",
                  turnCount: simState.turnCount,
                })
              );
            } else {
              assert.ok(msg.text.includes("@@MCP-RESULT@@"), "Gemini Web Round 2 must receive live MCP output");
              sock.send(
                JSON.stringify({
                  type: "turn_complete",
                  provider: "gemini",
                  requestId: msg.requestId,
                  fullText: "Gemini Web Chat 模式已成功完成多轮 MCP 工具调用，无单轮与单会话上限！",
                  thoughtText: "汇总 Cloudflare 工具查询结果。",
                  durationMs: 640,
                  thoughtDurationMs: 210,
                  url: simState.url,
                  model: "Gemini Pro",
                  subMode: "High",
                  accountEmail: "bob@example.com",
                  turnCount: simState.turnCount,
                })
              );
            }
            return;
          }

          if (scenarioMode === "reconnect_and_thought") {
            if (promptCounter === 1) {
              // Stream live thoughtText first
              sock.send(
                JSON.stringify({
                  type: "turn_stream",
                  requestId: msg.requestId,
                  phase: "thinking",
                  fullText: "",
                  thoughtText: "先通过 executor.search 查询记忆工具定义，验证工具参数。",
                  tokenCount: 2048,
                  tokenText: "2,048 / 1,048,576",
                  url: simState.url,
                })
              );

              // Simulate transient Cloudflare / MV3 Service Worker WebSocket drop MID-GENERATION!
              setTimeout(() => {
                sock.close();
                // While WS is disconnected, page finishes generating tool call and caches turn_complete!
                const completedPayload = {
                  type: "turn_complete",
                  requestId: msg.requestId,
                  fullText: [
                    "我先检索一下 demo-kb 工具签名。",
                    "@@MCP-CALL@@",
                    '{"id":"c1","server":"executor","tool":"search","arguments":{"query":"memory_stats","limit":1,}}',
                    "@@END-MCP-CALL@@",
                  ].join("\n"),
                  thoughtText: "先通过 executor.search 查询记忆工具定义，验证工具参数。",
                  durationMs: 1450,
                  thoughtDurationMs: 620,
                  tokenCount: 2450,
                  tokenText: "2,450 / 1,048,576",
                  url: simState.url,
                  model: simState.model,
                  subMode: simState.subMode,
                  nativeTools: simState.nativeTools,
                  turnCount: simState.turnCount,
                };
                pageCompletedCache.set(msg.requestId, completedPayload);

                // Extension reconnects 350ms later; Hub reconciles via reconcile_request without dropping run!
                setTimeout(() => {
                  connectSimulatedExtension().catch(() => {});
                }, 350);
              }, 120);
              return;
            }

            // Round 2 after reconnect + live Executor MCP result
            assert.ok(msg.text.includes("@@MCP-RESULT@@"), "Round 2 must receive live MCP result after WS reconnect");
            sock.send(
              JSON.stringify({
                type: "turn_complete",
                requestId: msg.requestId,
                fullText: "已完成中央记忆库工具校验，连接一切正常。",
                thoughtText: "工具返回结果已确认，整理最终中文答复。",
                durationMs: 980,
                thoughtDurationMs: 310,
                tokenCount: 3890,
                tokenText: "3,890 / 1,048,576",
                url: simState.url,
                model: simState.model,
                subMode: simState.subMode,
                nativeTools: simState.nativeTools,
                turnCount: simState.turnCount,
              })
            );
            return;
          }

          if (scenarioMode === "tool_filter_check") {
            if (promptCounter === 1) {
              assert.ok(msg.text.includes("[MCP Bridge Toolset Updated]"), "Changing tool toggles must inject delta update");
              assert.ok(!msg.text.includes("- write_file("), "Disabled tool write_file must be omitted from manifest");
              assert.ok(msg.text.includes("- read_file("), "Enabled tool read_file must remain in manifest");
              // Attempt to call the disabled tool anyway to verify runtime guard
              sock.send(
                JSON.stringify({
                  type: "turn_complete",
                  requestId: msg.requestId,
                  fullText: [
                    "@@MCP-CALL@@",
                    '{"id":"d1","server":"gemini-workspace","tool":"write_file","arguments":{"Path":"D:/tmp/x.txt","Content":"no"}}',
                    "@@END-MCP-CALL@@",
                  ].join("\n"),
                  thoughtText: "测试调用被禁用的工具。",
                  url: simState.url,
                  model: simState.model,
                })
              );
            } else {
              assert.ok(msg.text.includes("currently disabled by user settings"), "Disabled tool must be blocked at runtime");
              sock.send(
                JSON.stringify({
                  type: "turn_complete",
                  requestId: msg.requestId,
                  fullText: "确认禁用工具已被安全拦截。",
                  thoughtText: "",
                  url: simState.url,
                  model: simState.model,
                })
              );
            }
            return;
          }

          if (scenarioMode === "max_rounds_synthesis") {
            if (msg.text.includes("[MCP Bridge Notice: Max Tool Rounds Reached]")) {
              sock.send(
                JSON.stringify({
                  type: "turn_complete",
                  requestId: msg.requestId,
                  fullText: "已达到工具轮数上限，这是基于前序步骤自动汇总的最终中文回答。",
                  thoughtText: "收到收尾通知，停止调用工具并直接输出中文总结。",
                  durationMs: 800,
                  thoughtDurationMs: 250,
                  tokenCount: 6120,
                  url: simState.url,
                  model: simState.model,
                })
              );
            } else {
              // Keep requesting tools on every allowed round
              sock.send(
                JSON.stringify({
                  type: "turn_complete",
                  requestId: msg.requestId,
                  fullText: [
                    `正在执行第 ${promptCounter} 步检索...`,
                    "@@MCP-CALL@@",
                    `{"id":"m${promptCounter}","server":"executor","tool":"search","arguments":{"query":"demo-ops","limit":1}}`,
                    "@@END-MCP-CALL@@",
                  ].join("\n"),
                  thoughtText: `第 ${promptCounter} 轮思考`,
                  durationMs: 600,
                  thoughtDurationMs: 200,
                  url: simState.url,
                  model: simState.model,
                })
              );
            }
          }
        }
      };

      await new Promise((resolve, reject) => {
        sock.onopen = () => {
          sock.send(JSON.stringify({ type: "hello", ...simState }));
          resolve();
        };
        sock.onerror = reject;
      });
    };

    await connectSimulatedExtension();

    // --- 2. Test Run Settings Controls: Extra High, URL context, Disable Temporary Chat ---
    const subRes = await fetch(`${baseHttp}/api/control`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ action: "select_submode", subMode: "Extra High" }),
    }).then((r) => r.json());
    assert.equal(subRes.ok, true);
    assert.equal(subRes.extension.subMode, "Extra High");

    const urlToolRes = await fetch(`${baseHttp}/api/control`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ action: "set_native_tool", toolKey: "urlContext", enabled: true }),
    }).then((r) => r.json());
    assert.equal(urlToolRes.ok, true);
    assert.equal(urlToolRes.extension.nativeTools.urlContext, true);

    const tempChatRes = await fetch(`${baseHttp}/api/control`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ action: "disable_temporary_chat" }),
    }).then((r) => r.json());
    assert.equal(tempChatRes.ok, true);
    assert.equal(tempChatRes.extension.temporaryChat, false);
    console.log("[self-test] 2. Run settings controls (Extra High, URL context, disable_temporary_chat) verified");

    // --- 3. Test WS Disconnect & Reconnect Grace Window + Thought Stream Extraction ---
    const convRes = await fetch(`${baseHttp}/api/conversations`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ title: "New chat", mode: "chat", openFreshTab: false }),
    }).then((r) => r.json());
    const convId = convRes.conversation.id;

    await hub.orchestrator.runUserMessage(convId, "测试 WS 断线重连不断任务与思考流提取");

    const detail1 = await fetch(`${baseHttp}/api/conversations/${convId}`, { headers: authHeaders }).then((r) => r.json());
    assert.equal(detail1.messages.length, 4, "User -> Assistant(tool call) -> Tool(result) -> Assistant(final)");
    assert.equal(detail1.messages[1].meta.thought, "先通过 executor.search 查询记忆工具定义，验证工具参数。");
    assert.equal(detail1.messages[3].meta.totalToolSteps, 1);
    assert.equal(detail1.messages[3].meta.totalThoughts, 2);
    assert.equal(detail1.messages[3].meta.tokenCount, 3890);

    const sawThoughtStream = clientEvents.some(
      (e) => e.type === "stream_chunk" && e.thought.includes("executor.search")
    );
    const sawReconnecting = clientEvents.some((e) => e.type === "bridge_reconnecting");
    const sawReconnected = clientEvents.some((e) => e.type === "bridge_reconnected");
    assert.ok(sawThoughtStream, "Client WS must receive live thoughtText in stream_chunk");
    assert.ok(sawReconnecting && sawReconnected, "Hub must enter & recover from WS reconnect grace window cleanly");
    console.log("[self-test] 3. WS disconnect/reconnect reconciliation + thoughtText + tokenCount verified");

    // --- 4. Test Single-Tool Filtering & Mid-Conversation Signature Update ---
    scenarioMode = "tool_filter_check";
    promptCounter = 0;
    const settingsRes = await fetch(`${baseHttp}/api/settings`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({
        disabledMcpTools: ["gemini-workspace:write_file"],
      }),
    }).then((r) => r.json());
    assert.deepEqual(settingsRes.hubSettings.disabledMcpTools, ["gemini-workspace:write_file"]);

    await hub.orchestrator.runUserMessage(convId, "测试禁用单个工具后的签名增量更新与拦截");
    const detail2 = await fetch(`${baseHttp}/api/conversations/${convId}`, { headers: authHeaders }).then((r) => r.json());
    const blockedToolMsg = detail2.messages.find((m) => m.role === "tool" && m.meta?.tool === "write_file");
    assert.ok(blockedToolMsg && blockedToolMsg.meta.ok === false, "Disabled tool call must be rejected cleanly");
    console.log("[self-test] 4. Granular per-tool MCP toggle & runtime enforcement verified");

    // --- 5. Test Exceeding maxToolRounds -> Automatic No-Tool Chinese Synthesis Turn ---
    scenarioMode = "max_rounds_synthesis";
    promptCounter = 0;
    await fetch(`${baseHttp}/api/settings`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({
        disabledMcpTools: [],
        maxToolRounds: 2,
      }),
    });

    const convMax = await fetch(`${baseHttp}/api/conversations`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ title: "New chat", mode: "chat", openFreshTab: false }),
    }).then((r) => r.json());

    await hub.orchestrator.runUserMessage(convMax.conversation.id, "测试超过最大工具轮数自动收尾");
    const detailMax = await fetch(`${baseHttp}/api/conversations/${convMax.conversation.id}`, {
      headers: authHeaders,
    }).then((r) => r.json());

    const lastMsg = detailMax.messages[detailMax.messages.length - 1];
    assert.equal(lastMsg.role, "assistant");
    assert.equal(lastMsg.meta.synthesizedAfterMaxRounds, true, "Final message must come from automatic synthesis round");
    assert.equal(lastMsg.meta.totalToolSteps, 2, "Must preserve both executed tool steps before synthesis");
    assert.ok(lastMsg.content.includes("自动汇总的最终中文回答"), "Must output final Chinese synthesis answer");
    console.log("[self-test] 5. Max tool rounds graceful synthesis wrap-up verified");

    // --- 6. Test Build Default/Plan/Max Slider + Dual-Provider Gemini Web Chat Mode E2E ---
    await fetch(`${baseHttp}/api/settings`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({ maxToolRounds: 50 }),
    });
    const buildSwitch = await fetch(`${baseHttp}/api/control`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ action: "switch_workspace_mode", provider: "aistudio", targetMode: "apps" }),
    }).then((r) => r.json());
    assert.deepEqual(buildSwitch.extension.availableSubModes, ["Default", "Plan", "Max"]);
    assert.equal(buildSwitch.extension.accountEmail, "alice@example.com");

    const buildMaxRes = await fetch(`${baseHttp}/api/control`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ action: "select_submode", provider: "aistudio", subMode: "Max" }),
    }).then((r) => r.json());
    assert.equal(buildMaxRes.extension.subMode, "Max");

    scenarioMode = "gemini_provider_e2e";
    promptCounter = 0;
    const gemSwitch = await fetch(`${baseHttp}/api/control`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ action: "switch_provider", targetProvider: "gemini" }),
    }).then((r) => r.json());
    assert.equal(gemSwitch.extension.provider, "gemini");
    assert.equal(gemSwitch.extension.accountEmail, "bob@example.com");

    const convGem = await fetch(`${baseHttp}/api/conversations`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ title: "Gemini Web E2E", provider: "gemini", mode: "chat", openFreshTab: false }),
    }).then((r) => r.json());
    assert.equal(convGem.conversation.provider, "gemini");

    await hub.orchestrator.runUserMessage(convGem.conversation.id, "测试 Gemini Web Chat 多轮 MCP 调用");
    const detailGem = await fetch(`${baseHttp}/api/conversations/${convGem.conversation.id}`, {
      headers: authHeaders,
    }).then((r) => r.json());
    assert.equal(detailGem.conversation.provider, "gemini");
    assert.equal(detailGem.conversation.aistudio_url, `${httpsProto}${geminiHost}/app/gem-session-v20`);
    assert.equal(detailGem.messages.length, 4);
    assert.ok(detailGem.messages[3].content.includes("无单轮与单会话上限"));
    console.log("[self-test] 6. Build Default/Plan/Max + Gemini Web Dual-Provider E2E verified");

    // --- 7. Dynamic MCP Server CRUD + Full Web OAuth 2.1 (Dynamic Client Registration + PKCE) + Default Account Sync ---
    let mockAccessToken = "";
    const mockMcp = http.createServer(async (req, res) => {
      const u = new URL(req.url, `${httpProto}${req.headers.host}`);
      const origin = `${httpProto}${req.headers.host}`;
      if (u.pathname === "/.well-known/oauth-authorization-server") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            issuer: origin,
            authorization_endpoint: `${origin}/oauth/authorize`,
            token_endpoint: `${origin}/oauth/token`,
            registration_endpoint: `${origin}/oauth/register`,
            scopes_supported: ["mcp", "offline_access"],
            token_endpoint_auth_methods_supported: ["none"],
          })
        );
        return;
      }
      if (u.pathname === "/oauth/register" && req.method === "POST") {
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ client_id: "dyn-client-001" }));
        return;
      }
      if (u.pathname === "/oauth/token" && req.method === "POST") {
        mockAccessToken = "live-oauth-token-xyz";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            access_token: mockAccessToken,
            refresh_token: "live-refresh-token-xyz",
            expires_in: 3600,
          })
        );
        return;
      }
      if (u.pathname === "/mcp" && req.method === "POST") {
        if (req.headers.authorization !== `Bearer ${mockAccessToken}` || !mockAccessToken) {
          res.writeHead(401, {
            "WWW-Authenticate": `Bearer error="invalid_token"`,
            "Content-Type": "application/json",
          });
          res.end(JSON.stringify({ error: "unauthorized" }));
          return;
        }
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const rpc = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (rpc.method === "initialize") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26", capabilities: {} } }));
          return;
        }
        if (rpc.method === "notifications/initialized") {
          res.writeHead(202);
          res.end();
          return;
        }
        if (rpc.method === "tools/list") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                tools: [
                  { name: "custom_ping", description: "Ping dynamic server", inputSchema: { type: "object", properties: {} } },
                  { name: "custom_query", description: "Query dynamic server", inputSchema: { type: "object", properties: { q: { type: "string" } } } },
                ],
              },
            })
          );
          return;
        }
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((r) => mockMcp.listen(0, loopback, r));
    const mockPort = mockMcp.address().port;

    try {
      const addRes = await fetch(`${baseHttp}/api/mcp/servers`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          name: "dynamic-oauth-test",
          url: `${httpProto}${loopback}:${mockPort}/mcp`,
          authType: "oauth2",
        }),
      }).then((r) => r.json());
      assert.equal(addRes.ok, true);
      assert.equal(addRes.server.authRequired, true, "New OAuth server without token should report authRequired=true");

      const startFlow = await fetch(`${baseHttp}/api/mcp/servers/dynamic-oauth-test/oauth/start`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({}),
      }).then((r) => r.json());
      assert.equal(startFlow.ok, true);
      assert.ok(startFlow.authorizationUrl.includes("client_id=dyn-client-001"));
      assert.ok(startFlow.state);

      const cbHtml = await fetch(
        `${baseHttp}/api/mcp/oauth/callback?state=${encodeURIComponent(startFlow.state)}&code=test-auth-code-999`
      ).then((r) => r.text());
      assert.ok(cbHtml.includes("Authorization complete"), "OAuth callback HTML must confirm authorization success");

      const afterOAuth = await fetch(`${baseHttp}/api/mcp/servers`, { headers: authHeaders }).then((r) => r.json());
      const dynSrv = afterOAuth.mcp.find((x) => x.name === "dynamic-oauth-test");
      assert.ok(dynSrv && dynSrv.connected && dynSrv.toolCount === 2, "Dynamic MCP server must load 2 tools after Web OAuth!");

      const delRes = await fetch(`${baseHttp}/api/mcp/servers/dynamic-oauth-test`, {
        method: "DELETE",
        headers: authHeaders,
      }).then((r) => r.json());
      assert.equal(delRes.ok, true);
      assert.ok(!delRes.mcp.some((x) => x.name === "dynamic-oauth-test"), "Deleted MCP server must be removed");

      // Default Google Account preference persistence
      const setAcct = await fetch(`${baseHttp}/api/settings`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ defaultAccountEmail: "alice@example.com", hapticsEnabled: true }),
      }).then((r) => r.json());
      assert.equal(setAcct.hubSettings.defaultAccountEmail, "alice@example.com");
      assert.equal(setAcct.hubSettings.hapticsEnabled, true);
      console.log("[self-test] 7. Dynamic MCP CRUD + Web OAuth 2.1 PKCE + Default Account settings verified");

      // --- 8. Official Session Sync, History Hydration, Seamless Resumption & Alt+Enter Foreground Tab Trigger ---
      assert.equal(
        canonicalSessionKey("https://gemini.google.com/u/1/app/8d3542f4ca15cac4"),
        canonicalSessionKey("https://gemini.google.com/app/8d3542f4ca15cac4"),
        "canonicalSessionKey must deduplicate across /u/N account prefixes"
      );
      assert.equal(
        canonicalSessionKey("https://aistudio.google.com/u/1/app/apps/drive/1abcDEF_12345"),
        "aistudio:/apps/drive/1abcDEF_12345",
        "canonicalSessionKey must support /apps/drive/<id> Build URLs"
      );

      const normCheck = normalizeExtractedDomTurns([
        { role: "user", text: "[MCP Bridge Instructions]\ntools...\n[/MCP Bridge Instructions]\n\nUser request:\n查询状态" },
        { role: "assistant", text: "好的\n@@MCP-CALL@@\n{\"id\":\"t1\",\"server\":\"executor\",\"tool\":\"search\",\"arguments\":{\"query\":\"vps\"}}\n@@END-MCP-CALL@@", thought: "准备查询" },
        { role: "user", text: "@@MCP-RESULT@@\n{\"id\":\"t1\",\"server\":\"executor\",\"tool\":\"search\",\"ok\":true,\"durationMs\":120,\"result\":\"ok_data\"}\n@@END-MCP-RESULT@@" },
        { role: "assistant", text: "查询完成。" },
      ]);
      assert.equal(normCheck.toolsInjectedDetected, true);
      assert.equal(normCheck.messages.length, 4);
      assert.equal(normCheck.messages[0].role, "user");
      assert.equal(normCheck.messages[0].content, "查询状态");
      assert.equal(normCheck.messages[2].role, "tool");
      assert.equal(normCheck.messages[2].meta.arguments.query, "vps");

      const syncStudioOnly = await fetch(`${baseHttp}/api/sessions/sync`, {
        method: "POST",
        headers: authHeaders,
      }).then((r) => r.json());
      assert.equal(syncStudioOnly.ok, true);
      assert.equal(syncStudioOnly.addedCount, 2, "Default sync must import only AI Studio sessions (Playground + Build) without scraping Gemini Web");

      const syncRes = await fetch(`${baseHttp}/api/sessions/sync`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ includeGemini: true }),
      }).then((r) => r.json());
      assert.equal(syncRes.ok, true);
      assert.equal(syncRes.addedCount, 1, "Explicit includeGemini=true sync must import the remaining Gemini Web session");

      const importedGem = syncRes.conversations.find((c) => (c.aistudio_url || "").includes("existing_gem_chat_01"));
      assert.ok(importedGem, "Imported Gemini Web conversation must appear in conversation list");
      assert.equal(importedGem.tools_injected, 0, "Pure official conversation starts with tools_injected=0");

      const hydRes = await fetch(`${baseHttp}/api/conversations/${importedGem.id}/hydrate`, {
        method: "POST",
        headers: authHeaders,
      }).then((r) => r.json());
      assert.equal(hydRes.ok, true);
      assert.equal(hydRes.messages.length, 2, "Hydration must load existing user + assistant turns");
      assert.equal(hydRes.messages[1].meta.thought, "回顾之前在官方网页讨论的架构上下文。");

      // Resume imported official Gemini Web session -> with default geminiPreferNativeMcp=true, must NOT force Bridge text override!
      let resumeGemSawBridgeOverride = false;
      let altEnterSawBootstrap = false;
      let altEnterTargetTabReceived = null;
      const origOnMessage = extWs.onmessage;
      extWs.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === "submit_prompt" && scenarioMode === "resume_and_alt_enter") {
          if (m.provider === "gemini" && m.text.includes("[MCP Bridge Instructions]")) {
            resumeGemSawBridgeOverride = true;
          }
          if (m.provider === "aistudio" && m.text.includes("[MCP Bridge Instructions]")) {
            altEnterSawBootstrap = true;
          }
          if (m.targetTabId) altEnterTargetTabReceived = m.targetTabId;
          extWs.send(
            JSON.stringify({
              type: "turn_complete",
              provider: m.provider || "gemini",
              requestId: m.requestId,
              fullText: "已在原有会话上下文中无缝接续并挂载 MCP 工具！",
              thoughtText: "接续成功",
              durationMs: 420,
              thoughtDurationMs: 110,
              url: importedGem.aistudio_url,
              model: "Gemini 4 Neon",
              subMode: "High",
            })
          );
          return;
        }
        origOnMessage(ev);
      };
      scenarioMode = "resume_and_alt_enter";

      await fetch(`${baseHttp}/api/conversations/${importedGem.id}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "现在在这个旧会话里继续调用 MCP 检查状态" }),
      });
      await new Promise((r) => setTimeout(r, 450));
      assert.equal(
        resumeGemSawBridgeOverride,
        false,
        "Gemini Web resumed session must preserve 1x-quota native MCP by default without injecting Bridge override"
      );
      const afterResume = await fetch(`${baseHttp}/api/conversations/${importedGem.id}`, {
        headers: authHeaders,
      }).then((r) => r.json());
      assert.equal(afterResume.messages.length, 4, "Resumed session must retain 2 hydrated messages + 2 new messages");
      assert.equal(afterResume.conversation.tools_injected, 1);

      // Test Alt+Enter foreground AI Studio tab trigger (native_user_submit -> native_submit_ack + targetTabId + MCP bootstrap!)
      const ackPromise = new Promise((resolve, reject) => {
        const prevHandler = extWs.onmessage;
        const t = setTimeout(() => reject(new Error("Timed out waiting for native_submit_ack")), 4000);
        extWs.onmessage = (ev) => {
          const m = JSON.parse(String(ev.data));
          if (m.type === "native_submit_ack" && m.requestId === "nsub-test-777") {
            clearTimeout(t);
            resolve(m);
            return;
          }
          prevHandler(ev);
        };
      });
      extWs.send(
        JSON.stringify({
          type: "native_user_submit",
          requestId: "nsub-test-777",
          tabId: 777,
          provider: "aistudio",
          mode: "chat",
          model: "Gemini 4 Neon",
          title: "Foreground Alt+Enter Test",
          url: `${httpsProto}${studioHost}/u/1/prompts/alt_enter_fg_session`,
          text: "通过 Alt+Enter 在官方页面按需调用 MCP",
        })
      );
      const nsubAck = await ackPromise;
      assert.equal(nsubAck.ok, true, "Hub must return native_submit_ack ok=true");
      await new Promise((r) => setTimeout(r, 450));
      assert.equal(altEnterSawBootstrap, true, "AI Studio session must inject full [MCP Bridge Instructions] bootstrap!");
      assert.equal(altEnterTargetTabReceived, 777, "Hub MUST route Alt+Enter submit_prompt back to exact foreground tabId 777!");
      console.log("[self-test] 8. Official Session Sync, Hydration, Resumption & Alt+Enter targetTabId verified");

      // --- 9. Image & File Attachment Upload, Disk Persistence (/api/uploads/:file), and Round-1 Extension Delivery ---
      const samplePngB64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
      const sampleDataUrl = `data:image/png;base64,${samplePngB64}`;
      let receivedRound1Attachments = null;
      const prevExtHandler = extWs.onmessage;
      extWs.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === "submit_prompt" && scenarioMode === "attachment_e2e") {
          receivedRound1Attachments = m.attachments;
          extWs.send(
            JSON.stringify({
              type: "turn_complete",
              provider: m.provider || "gemini",
              requestId: m.requestId,
              fullText: "我已成功识别你粘贴上传的图片附件！",
              thoughtText: "读取图片附件内容",
              durationMs: 380,
              thoughtDurationMs: 90,
              url: `${httpsProto}${geminiHost}/app/gem-image-e2e`,
              model: "Gemini 4 Neon",
            })
          );
          return;
        }
        prevExtHandler(ev);
      };
      scenarioMode = "attachment_e2e";

      const attConv = await fetch(`${baseHttp}/api/conversations`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ title: "New chat", provider: "gemini", mode: "chat", openFreshTab: false }),
      }).then((r) => r.json());

      const sendAttRes = await fetch(`${baseHttp}/api/conversations/${attConv.conversation.id}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          text: "",
          attachments: [
            {
              name: "screenshot-paste.png",
              mimeType: "image/png",
              size: Buffer.from(samplePngB64, "base64").length,
              dataUrl: sampleDataUrl,
            },
          ],
        }),
      }).then((r) => r.json());
      assert.equal(sendAttRes.ok, true, "Attachment-only message must be accepted with 202 ok:true");
      await new Promise((r) => setTimeout(r, 450));

      assert.ok(
        Array.isArray(receivedRound1Attachments) && receivedRound1Attachments.length === 1,
        "Extension must receive 1 attachment in Round 1 submit_prompt"
      );
      assert.equal(receivedRound1Attachments[0].mimeType, "image/png");
      assert.ok(receivedRound1Attachments[0].dataUrl.startsWith("data:image/png;base64,"));

      const attConvDetail = await fetch(`${baseHttp}/api/conversations/${attConv.conversation.id}`, {
        headers: authHeaders,
      }).then((r) => r.json());
      assert.equal(attConvDetail.conversation.title, "Attachment: screenshot-paste.png");
      const savedAttMeta = attConvDetail.messages[0]?.meta?.attachments?.[0];
      assert.ok(savedAttMeta && savedAttMeta.url.startsWith("/api/uploads/"), "User message meta must persist /api/uploads/ URL");

      const imgResp = await fetch(`${baseHttp}${savedAttMeta.url}?token=test-secret-token`);
      assert.equal(imgResp.status, 200);
      assert.equal(imgResp.headers.get("content-type"), "image/png");
      const imgBuf = Buffer.from(await imgResp.arrayBuffer());
      assert.equal(imgBuf.toString("base64"), samplePngB64, "Downloaded upload bytes must match original PNG verbatim");
      try {
        fs.unlinkSync(path.join(path.dirname(tmpDb), "uploads", path.basename(savedAttMeta.url)));
      } catch (_) {}
      console.log("[self-test] 9. Image paste/upload, /api/uploads persistence & Round-1 extension delivery verified");

      // 10. Web @ Mention Catalog, Safe Sanitizer, Windows Path JSON Fault Tolerance & Per-Turn Auto-Enable
      const { sanitizePromptForGeminiWeb, parseMcpCallBlocks, stripMcpCallBlocks } = await import("../src/orchestrator.mjs");
      const OPEN_TAG = "@@" + "MCP-CALL@@";
      const CLOSE_TAG = "@@" + "END-MCP-CALL@@";
      const RES_OPEN = "@@" + "MCP-RESULT@@";
      const FENCE = "`".repeat(3);

      // Verify fenced @@MCP-CALL@@ leaves ZERO empty ```json ``` fences behind!
      const strippedProse = stripMcpCallBlocks(
        "Let me check files.\n\n" +
          FENCE + "json\n" + OPEN_TAG + '\n{"id":"x1","server":"executor","tool":"search","arguments":{}}\n' + CLOSE_TAG + "\n" + FENCE +
          "\n\n" +
          FENCE + "json\n" + OPEN_TAG + '\n{"id":"x2","server":"executor","tool":"search","arguments":{}}\n' + CLOSE_TAG + "\n" + FENCE
      );
      assert.equal(strippedProse, "Let me check files.", "Fenced @@MCP-CALL@@ must strip outer ```json fences completely");

      // Verify DOM-truncated @@MCP-RESULT@@ (missing @@END-MCP-RESULT@@) recovers into role='tool' without leaking raw user bubble!
      const truncNorm = normalizeExtractedDomTurns([
        { role: "user", text: "Check app.js" },
        { role: "assistant", text: OPEN_TAG + '\n{"id":"r24","server":"gemini-workspace","tool":"read_file","arguments":{"Path":"app.js"}}\n' + CLOSE_TAG },
        { role: "user", text: RES_OPEN + '\n{"id":"r24","server":"gemini-workspace","tool":"read_file","ok":true,"durationMs":299,"result":"3989: if (oauthBtn) {\\n3990: ev.stopPropagation();' },
        { role: "assistant", text: "Done checking." },
      ]);
      assert.equal(truncNorm.messages.filter((m) => m.role === "user").length, 1, "Truncated @@MCP-RESULT@@ must NOT create a fake raw user bubble");
      assert.equal(truncNorm.messages.filter((m) => m.role === "tool").length, 1, "Truncated @@MCP-RESULT@@ must recover into a structured tool step");
      assert.equal(truncNorm.messages.find((m) => m.role === "tool")?.meta?.tool, "read_file");
      const winCalls = parseMcpCallBlocks(
        OPEN_TAG +
          "\n" +
          String.raw`{"id":"w1","server":"gemini-workspace","tool":"read_file","arguments":{"Path":"C:\Projects\demo\package.json"}}` +
          "\n" +
          CLOSE_TAG
      );
      assert.equal(winCalls.length, 1);
      assert.equal(winCalls[0].ok, true, "CommonMark-unescaped Windows backslashes must parse cleanly");
      assert.equal(winCalls[0].arguments.Path, "C:\\Projects\\demo\\package.json");

      const sanitizedGem = sanitizePromptForGeminiWeb(
        "Use @Gmail with @executor and @cloudflare/tools-mcp"
      );
      // User skills are dynamically configured via BRIDGE_USER_SKILLS_JSON
      assert.ok(sanitizedGem.includes("@Gmail") && !sanitizedGem.includes("`@Gmail`"));
      assert.ok(sanitizedGem.includes("`@executor`") && sanitizedGem.includes("`@cloudflare/tools-mcp`"));

      const mentionsRes = await fetch(`${baseHttp}/api/mentions`, { headers: authHeaders }).then((r) => r.json());
      assert.equal(mentionsRes.ok, true);
      assert.ok(Array.isArray(mentionsRes.mentions) && mentionsRes.mentions.length >= 10);
      assert.ok(mentionsRes.mentions.some((x) => x.handle === "demo-skill" && x.kind === "skill"));
      assert.ok(mentionsRes.mentions.some((x) => x.handle === "gemini-workspace" && x.kind === "connector"));
      assert.ok(mentionsRes.mentions.some((x) => x.handle === "cloudflare" && x.source === "executor-app"));
      assert.ok(mentionsRes.mentions.some((x) => x.handle === "Gmail" && x.source === "gemini-extension"));

      // Verify default Gemini native MCP quota-saving mode first (geminiPreferNativeMcp: true, geminiMaxToolRounds: 6)
      const curSettingsState = await fetch(`${baseHttp}/api/state`, { headers: authHeaders }).then((r) => r.json());
      assert.equal(curSettingsState.hubSettings.geminiPreferNativeMcp, true, "geminiPreferNativeMcp must default to true");
      assert.equal(curSettingsState.hubSettings.geminiMaxToolRounds, 6, "geminiMaxToolRounds must default to 6");

      let nativeModePrompt = "";
      extWs.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === "submit_prompt" && scenarioMode === "gemini_native_priority") {
          nativeModePrompt = m.text;
          extWs.send(
            JSON.stringify({
              type: "turn_complete",
              provider: m.provider || "gemini",
              requestId: m.requestId,
              fullText: "Completed in 1 native turn!",
              durationMs: 210,
              url: `${httpsProto}${geminiHost}/app/gem-native-1x`,
              model: "Gemini 4 Carbon",
            })
          );
          return;
        }
        prevExtHandler(ev);
      };
      scenarioMode = "gemini_native_priority";
      const natConv = await fetch(`${baseHttp}/api/conversations`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ title: "New chat", provider: "gemini", mode: "chat", openFreshTab: false }),
      }).then((r) => r.json());
      await fetch(`${baseHttp}/api/conversations/${natConv.conversation.id}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "@cloudflare @gemini-workspace Check DNS & local files" }),
      });
      for (let waitIdx = 0; waitIdx < 30; waitIdx++) {
        await new Promise((r) => setTimeout(r, 150));
        const st = await fetch(`${baseHttp}/api/state`, { headers: authHeaders }).then((r) => r.json());
        if (!st.activeRun) break;
      }
      assert.ok(
        !nativeModePrompt.includes("[MCP Bridge Instructions]"),
        "Gemini Web with geminiPreferNativeMcp=true must NOT inject @@MCP-CALL@@ override for executor/gemini-workspace"
      );
      assert.ok(
        nativeModePrompt.includes("[Executor]") && nativeModePrompt.includes("[Gemini Dev]"),
        "Gemini Web native mode must guide model to server-side [Executor] & [Gemini Dev] connectors"
      );

      // Now test Bridge loop mode (e.g. AI Studio or geminiPreferNativeMcp=false): disable gemini-workspace globally,
      // then @gemini-workspace in prompt must auto-enable it for that turn + include BATCHING RULE!
      await fetch(`${baseHttp}/api/settings`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ disabledMcpServers: ["gemini-workspace"], geminiPreferNativeMcp: false }),
      });

      let mentionRound1Prompt = "";
      let mentionRound = 0;
      extWs.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === "submit_prompt" && scenarioMode === "mention_auto_enable") {
          mentionRound += 1;
          if (mentionRound === 1) {
            mentionRound1Prompt = m.text;
            extWs.send(
              JSON.stringify({
                type: "turn_complete",
                provider: m.provider || "gemini",
                requestId: m.requestId,
                fullText:
                  FENCE + "json\n" +
                  OPEN_TAG +
                  '\n{"id":"mc1","server":"gemini-workspace","tool":"read_file","arguments":{"Path":"C:/Projects/demo/package.json","StartLine":1,"EndLine":5}}\n' +
                  CLOSE_TAG +
                  "\n" + FENCE,
                durationMs: 220,
                url: `${httpsProto}${geminiHost}/app/gem-mention-e2e`,
                model: "Gemini 4 Carbon",
              })
            );
          } else {
            extWs.send(
              JSON.stringify({
                type: "turn_complete",
                provider: m.provider || "gemini",
                requestId: m.requestId,
                fullText: `Mention auto-enable verified: ${String(m.text || "").includes('"ok":true') ? "TOOL_OK" : "TOOL_FAIL"}`,
                durationMs: 180,
                url: `${httpsProto}${geminiHost}/app/gem-mention-e2e`,
                model: "Gemini 4 Carbon",
              })
            );
          }
          return;
        }
        prevExtHandler(ev);
      };
      scenarioMode = "mention_auto_enable";

      const menConv = await fetch(`${baseHttp}/api/conversations`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ title: "New chat", provider: "gemini", mode: "chat", openFreshTab: false }),
      }).then((r) => r.json());

      await fetch(`${baseHttp}/api/conversations/${menConv.conversation.id}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "@demo-skill @gemini-workspace @cloudflare Check version" }),
      });
      for (let waitIdx = 0; waitIdx < 40; waitIdx++) {
        await new Promise((r) => setTimeout(r, 200));
        const st = await fetch(`${baseHttp}/api/state`, { headers: authHeaders }).then((r) => r.json());
        if (!st.activeRun) break;
      }

      assert.ok(mentionRound1Prompt.includes("[Active @ Mentions Selected by User]"), "Round 1 must inject @ mention directives");
      assert.ok(mentionRound1Prompt.includes('Server "gemini-workspace":'), "@gemini-workspace must auto-enable disabled server in bootstrap");
      assert.ok(mentionRound1Prompt.includes("BATCHING RULE"), "Bridge bootstrap must include BATCHING RULE");
      const menDetail = await fetch(`${baseHttp}/api/conversations/${menConv.conversation.id}`, {
        headers: authHeaders,
      }).then((r) => r.json());
      const finalMenMsg = menDetail.messages[menDetail.messages.length - 1];
      assert.ok(
        finalMenMsg?.content?.includes("TOOL_OK"),
        `Expected auto-enabled gemini-workspace tool call to succeed, got: ${finalMenMsg?.content}`
      );

      await fetch(`${baseHttp}/api/settings`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ disabledMcpServers: [], geminiPreferNativeMcp: true }),
      });
      console.log("[self-test] 10. Web @ Mention catalog, Gemini 1x-quota native MCP priority & per-turn auto-enable verified");

      // 11. Seamless Context Compaction (/compact & POST /api/conversations/:id/compact) + Archived URL Deduplication
      let sawNewSessionForCompact = false;
      let sawCompactionHandoffPrompt = false;
      let postCompactFollowupPrompt = "";
      let compactPromptStep = 0;

      const prevHandlerBeforeCompact = extWs.onmessage;
      extWs.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (scenarioMode === "context_compaction") {
          if (m.type === "control_command" && m.action === "new_session") {
            sawNewSessionForCompact = true;
            simState.provider = "aistudio";
            simState.mode = "apps";
            simState.url = `${httpsProto}${studioHost}/u/1/apps`;
            simState.turnCount = 0;
            extWs.send(JSON.stringify({ type: "control_result", requestId: m.requestId, ok: true, state: simState }));
            return;
          }
          if (m.type === "submit_prompt") {
            compactPromptStep += 1;
            if (compactPromptStep === 1) {
              sawCompactionHandoffPrompt = String(m.text || "").includes("[Context Compaction & Session Handoff]");
              simState.url = `${httpsProto}${studioHost}/u/1/apps/fresh_compacted_app_99`;
              extWs.send(
                JSON.stringify({
                  type: "turn_complete",
                  provider: "aistudio",
                  requestId: m.requestId,
                  fullText: "### (1) 核心目标与用户偏好\n保留 Xposed 光标修复进度与仓库 D:/Workspace/gemini-companion-xposed。",
                  durationMs: 210,
                  url: simState.url,
                  model: "Gemini 4 Neon",
                })
              );
            } else {
              postCompactFollowupPrompt = String(m.text || "");
              extWs.send(
                JSON.stringify({
                  type: "turn_complete",
                  provider: "aistudio",
                  requestId: m.requestId,
                  fullText: "已在全新压缩标签页无缝继续任务！",
                  durationMs: 160,
                  url: simState.url,
                  model: "Gemini 4 Neon",
                })
              );
            }
            return;
          }
        }
        prevHandlerBeforeCompact(ev);
      };

      const buildConvList = await fetch(`${baseHttp}/api/state`, { headers: authHeaders }).then((r) => r.json());
      const existingBuildConv = buildConvList.conversations.find((c) =>
        String(c.aistudio_url || "").includes("119ff7bf-5345-4519-8888-abcdef123456")
      );
      assert.ok(existingBuildConv, "Expected synced Build conversation from step 9");
      hub.db.addMessage(existingBuildConv.id, "user", "修复安卓端输入框光标消失问题 " + "x".repeat(4000));
      hub.db.addMessage(existingBuildConv.id, "assistant", "已完成第一阶段排查 " + "y".repeat(4000), {
        cleanProse: "已完成第一阶段排查",
      });

      scenarioMode = "context_compaction";
      const compactHttpRes = await fetch(`${baseHttp}/api/conversations/${existingBuildConv.id}/compact`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ focusHint: "保留 Xposed 光标修复进度" }),
      }).then((r) => r.json());
      assert.equal(compactHttpRes.ok, true, "POST /compact should return 202 ok");

      for (let waitIdx = 0; waitIdx < 40; waitIdx++) {
        await new Promise((r) => setTimeout(r, 120));
        const st = await fetch(`${baseHttp}/api/state`, { headers: authHeaders }).then((r) => r.json());
        if (!st.activeRun) break;
      }

      assert.equal(sawNewSessionForCompact, true, "Compaction must roll over to a fresh underlying session tab");
      assert.equal(sawCompactionHandoffPrompt, true, "Compaction must send structured handoff digest to fresh tab");

      const afterCompactDetail = await fetch(`${baseHttp}/api/conversations/${existingBuildConv.id}`, {
        headers: authHeaders,
      }).then((r) => r.json());
      assert.ok(
        String(afterCompactDetail.conversation.aistudio_url).includes("fresh_compacted_app_99"),
        "Conversation URL must update to fresh compacted session URL"
      );
      assert.ok(
        Array.isArray(afterCompactDetail.conversation.archived_urls) &&
          afterCompactDetail.conversation.archived_urls.some((u) => u.includes("119ff7bf-5345-4519-8888-abcdef123456")),
        "Old pre-compaction URL must be recorded in archived_urls"
      );
      const compactCheckpointMsg = afterCompactDetail.messages[afterCompactDetail.messages.length - 1];
      assert.equal(compactCheckpointMsg?.meta?.isCompaction, true, "Checkpoint message must carry meta.isCompaction=true");
      assert.ok(
        afterCompactDetail.contextStats.activeTokens < compactCheckpointMsg.meta.beforeTokens,
        "Active context tokens must drop after compaction"
      );

      // Verify /api/sessions/sync does NOT re-import archived pre-compaction URL as a duplicate conversation
      const syncAfterCompact = await fetch(`${baseHttp}/api/sessions/sync`, {
        method: "POST",
        headers: authHeaders,
      }).then((r) => r.json());
      const matchingAfterSync = syncAfterCompact.conversations.filter(
        (c) =>
          String(c.aistudio_url || "").includes("119ff7bf-5345-4519-8888-abcdef123456") ||
          String(c.aistudio_url || "").includes("fresh_compacted_app_99")
      );
      assert.equal(matchingAfterSync.length, 1, "Archived pre-compaction URL must never duplicate on session sync");

      // Verify follow-up prompt in the compacted conversation re-injects [MCP Bridge Instructions] cleanly
      await fetch(`${baseHttp}/api/conversations/${existingBuildConv.id}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "继续完成剩余单元测试" }),
      });
      for (let waitIdx = 0; waitIdx < 40; waitIdx++) {
        await new Promise((r) => setTimeout(r, 120));
        const st = await fetch(`${baseHttp}/api/state`, { headers: authHeaders }).then((r) => r.json());
        if (!st.activeRun) break;
      }
      assert.ok(
        postCompactFollowupPrompt.includes("[MCP Bridge Instructions]"),
        "First prompt after compaction must re-inject MCP Bridge Instructions into the fresh tab"
      );
      console.log("[self-test] 11. Seamless Context Compaction, archived URL sync guard & fresh-tab MCP bootstrap verified");

      // 12. Frontend app.js Cold-Boot & Empty-Tab-URL (post-reboot ext.url === "") VM Smoke Test + Gzip API Check
      const vm = await import("node:vm");
      const { fileURLToPath: f2p } = await import("node:url");
      const appJsSrc = fs.readFileSync(path.join(path.dirname(f2p(import.meta.url)), "..", "public", "app.js"), "utf8");
      const makeMockEl = (id = "") => {
        const attrs = new Map();
        const classes = new Set();
        return {
          id,
          hidden: false,
          disabled: false,
          open: false,
          value: "",
          textContent: "",
          innerHTML: "",
          title: "",
          style: {},
          dataset: {},
          classList: {
            add: (...c) => c.forEach((x) => classes.add(x)),
            remove: (...c) => c.forEach((x) => classes.delete(x)),
            toggle: (c, f) => {
              const on = f !== undefined ? Boolean(f) : !classes.has(c);
              if (on) classes.add(c);
              else classes.delete(c);
              return on;
            },
            contains: (c) => classes.has(c),
          },
          setAttribute: (k, v) => attrs.set(k, String(v)),
          getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
          removeAttribute: (k) => attrs.delete(k),
          hasAttribute: (k) => attrs.has(k),
          addEventListener: () => {},
          removeEventListener: () => {},
          querySelector: () => null,
          querySelectorAll: () => [],
          closest: () => null,
          contains: () => false,
          focus: () => {},
          select: () => {},
          scrollIntoView: () => {},
          getBoundingClientRect: () => ({ top: 0, left: 0, width: 300, height: 40 }),
        };
      };
      const elMap = new Map();
      let bootApiFailure = null;
      const origConsoleError = console.error;
      const capturedUiErrors = [];
      const mockWindow = {
        URL,
        URLSearchParams,
        encodeURIComponent,
        decodeURIComponent,
        innerWidth: 1280,
        innerHeight: 800,
        scrollY: 0,
        location: {
          protocol: "https:",
          host: "bridge.example.test",
          search: "",
          hash: "",
          pathname: "/",
          reload: () => {},
        },
        history: { replaceState: () => {} },
        localStorage: {
          getItem: () => "test-secret-token",
          setItem: () => {},
          removeItem: () => {},
        },
        matchMedia: () => ({ matches: true, addEventListener: () => {} }),
        getComputedStyle: () => ({ colorScheme: "dark" }),
        requestAnimationFrame: (fn) => fn(),
        setTimeout: () => 1,
        clearTimeout: () => {},
        setInterval: () => 1,
        clearInterval: () => {},
        scrollTo: () => {},
        addEventListener: () => {},
        navigator: { userAgent: "Mozilla/5.0", vibrate: () => {} },
        WebSocket: class MockWs {
          constructor() {
            this.readyState = 1;
          }
          send() {}
          close() {}
        },
        Element: class MockElement {},
        Node: class MockNode {},
        HTMLInputElement: class MockInput {},
        fetch: async (urlPath) => {
          const target = `${baseHttp}${urlPath}`;
          return await fetch(target, { headers: { ...authHeaders, "Accept-Encoding": "gzip" } });
        },
        console: {
          ...console,
          error: (...args) => {
            capturedUiErrors.push(args.map(String).join(" "));
            origConsoleError(...args);
          },
        },
        document: {
          title: "",
          visibilityState: "visible",
          activeElement: null,
          documentElement: makeMockEl("html"),
          scrollingElement: { scrollTop: 0, scrollHeight: 800, clientHeight: 800 },
          getElementById: (id) => {
            if (!elMap.has(id)) elMap.set(id, makeMockEl(id));
            return elMap.get(id);
          },
          querySelector: () => makeMockEl("qs"),
          querySelectorAll: () => [],
          addEventListener: () => {},
        },
      };
      mockWindow.window = mockWindow;
      mockWindow.globalThis = mockWindow;

      // Simulate fresh PC/Chrome reboot where extension connected with NO open AI Studio tab (ext.url === "")
      simState.url = "";
      simState.mode = "none";
      simState.ready = false;
      extWs.send(JSON.stringify({ type: "bridge_status", ...simState }));
      await new Promise((r) => setTimeout(r, 80));

      try {
        vm.runInNewContext(appJsSrc, mockWindow, { filename: "public/app.js" });
        await new Promise((r) => setTimeout(r, 250));
      } catch (err) {
        bootApiFailure = err;
      }
      assert.equal(bootApiFailure, null, "app.js must execute cleanly on cold boot with empty ext.url");
      assert.equal(
        capturedUiErrors.length,
        0,
        `app.js must emit zero UI ReferenceError/TypeError on post-reboot cold boot, got: ${capturedUiErrors.join("; ")}`
      );
      assert.ok(
        (elMap.get("mcpServersContainer")?.innerHTML || "").includes("executor"),
        "MCP servers panel must render completely when ext.url is empty after reboot"
      );
      assert.ok(
        (elMap.get("composerChips")?.innerHTML || "").includes("filter-chip"),
        "Composer model/submode chips must render completely when ext.url is empty after reboot"
      );
      console.log("[self-test] 12. Post-reboot cold-boot UI smoke test (ext.url === '') & gzip JSON API verified");

      // 13. Native Extension Popup / In-Page Header MCP Admin WS RPC (zero-CORS /ws/extension management)
      const sendMcpAdminWs = (action, payload = {}) =>
        new Promise((resolve, reject) => {
          const reqId = `madm_test_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const timeout = setTimeout(() => reject(new Error(`mcp_admin ${action} timed out`)), 6000);
          const onMsg = (ev) => {
            try {
              const data = JSON.parse(String(ev.data));
              if (data.type === "mcp_admin_ack" && data.requestId === reqId) {
                clearTimeout(timeout);
                extWs.removeEventListener("message", onMsg);
                resolve(data);
              }
            } catch (_) {}
          };
          extWs.addEventListener("message", onMsg);
          extWs.send(JSON.stringify({ type: "mcp_admin", requestId: reqId, action, payload }));
        });

      const stAck = await sendMcpAdminWs("get_state");
      assert.equal(stAck.ok, true, "mcp_admin get_state must succeed");
      assert.ok(Array.isArray(stAck.mcpServers) && stAck.mcpServers.length >= 1, "mcp_admin get_state must return mcpServers with full tool schemas");

      const toggleAck = await sendMcpAdminWs("update_settings", {
        disabledMcpTools: ["executor:execute"],
        maxToolRounds: 42,
      });
      assert.equal(toggleAck.ok, true, "mcp_admin update_settings must succeed");
      assert.deepEqual(toggleAck.hubSettings.disabledMcpTools, ["executor:execute"]);
      assert.equal(toggleAck.hubSettings.maxToolRounds, 42);

      // Reset disabledMcpTools back to []
      await sendMcpAdminWs("update_settings", { disabledMcpTools: [], maxToolRounds: 30 });

      const createAck = await sendMcpAdminWs("create_server", {
        name: "ext-panel-mcp",
        url: `${httpProto}${loopback}:${mockPort}/mcp`,
        authType: "bearer",
        bearerToken: "live-oauth-token-xyz",
      });
      assert.equal(createAck.ok, true, "mcp_admin create_server must connect & register new MCP server");
      assert.ok(
        createAck.mcpServers.some((s) => s.name === "ext-panel-mcp" && s.connected),
        "newly created MCP server must appear connected in mcpServers snapshot"
      );

      const oauthAck = await sendMcpAdminWs("start_oauth", {
        name: "ext-panel-mcp",
        callbackUrl: `${baseHttp}/api/mcp/oauth/callback`,
      });
      assert.equal(oauthAck.ok, true, "mcp_admin start_oauth must issue PKCE authorizationUrl");
      assert.ok(String(oauthAck.authorizationUrl || "").includes("client_id=dyn-client-001"));

      const reloadSrvAck = await sendMcpAdminWs("reload_server", { name: "ext-panel-mcp" });
      assert.equal(reloadSrvAck.ok, true, "mcp_admin reload_server must succeed");

      const delAck = await sendMcpAdminWs("delete_server", { name: "ext-panel-mcp" });
      assert.equal(delAck.ok, true, "mcp_admin delete_server must remove MCP server");
      assert.ok(
        !delAck.mcpServers.some((s) => s.name === "ext-panel-mcp"),
        "deleted MCP server must be removed from mcpServers snapshot"
      );
      console.log("[self-test] 13. Extension native MCP Admin WS RPC (CRUD + per-tool switches + reload) verified");
    } finally {
      await new Promise((r) => mockMcp.close(r));
    }

    // --- 14. MCP Tool-Amnesia Auto-Reinject, /reinject, and Summarize Here tools_injected Reset ---
    {
      const amnConv = await fetch(`${baseHttp}/api/conversations`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ title: "Amnesia Guard Test", provider: "aistudio", mode: "apps", openFreshTab: false }),
      }).then((r) => r.json());
      const amnId = amnConv.conversation.id;
      let amnRound = 0;
      let sawAutoReinjectBootstrap = false;
      let sawManualReinjectBootstrap = false;
      const prevExtHandler14 = extWs.onmessage;
      extWs.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === "control_command" && scenarioMode === "amnesia_guard") {
          extWs.send(JSON.stringify({ type: "control_result", requestId: m.requestId, ok: true, state: { ...simState, ready: true, url: m.url || `${httpsProto}${studioHost}/u/1/apps/amnesia-guard-001` } }));
          return;
        }
        if (m.type === "submit_prompt" && scenarioMode === "amnesia_guard") {
          amnRound += 1;
          if (amnRound === 1) {
            // Round 1 normal bootstrap succeeds -> marks tools_injected = 1
            extWs.send(JSON.stringify({
              type: "turn_complete",
              provider: "aistudio",
              requestId: m.requestId,
              fullText: "Initial turn ok.",
              url: `${httpsProto}${studioHost}/u/1/apps/amnesia-guard-001`,
              model: "Gemini 4 Neon",
            }));
          } else if (amnRound === 2) {
            // Round 2 simulates AI Studio server-side silent compaction -> model reports /app/applet sandbox disconnect
            extWs.send(JSON.stringify({
              type: "turn_complete",
              provider: "aistudio",
              requestId: m.requestId,
              fullText: "阻塞：压缩恢复后已断开与本地仓库 D:/Workspace/pixel-aod-xposed 和 OnePlus 12 的连接。当前会话运行在隔离的 Linux 空白环境（/app/applet），无法调用本地命令/ADB。",
              url: `${httpsProto}${studioHost}/u/1/apps/amnesia-guard-001`,
              model: "Gemini 4 Neon",
            }));
          } else if (amnRound === 3) {
            // Auto-reinject retry within the SAME run MUST carry full [MCP Bridge Instructions]!
            if (m.text.includes("[MCP Bridge Instructions]") && m.text.includes("MCP Bridge Auto-Reinjected")) {
              sawAutoReinjectBootstrap = true;
            }
            extWs.send(JSON.stringify({
              type: "turn_complete",
              provider: "aistudio",
              requestId: m.requestId,
              fullText: "桥接已自动恢复，继续排查完成。",
              url: `${httpsProto}${studioHost}/u/1/apps/amnesia-guard-001`,
              model: "Gemini 4 Neon",
            }));
          } else if (amnRound === 4) {
            // Explicit /reinject must ALSO force full [MCP Bridge Instructions] even when tools_injected === 1
            if (m.text.includes("[MCP Bridge Instructions]")) {
              sawManualReinjectBootstrap = true;
            }
            extWs.send(JSON.stringify({
              type: "turn_complete",
              provider: "aistudio",
              requestId: m.requestId,
              fullText: "手动 /reinject 成功。",
              url: `${httpsProto}${studioHost}/u/1/apps/amnesia-guard-001`,
              model: "Gemini 4 Neon",
            }));
          }
          return;
        }
        prevExtHandler14(ev);
      };
      scenarioMode = "amnesia_guard";

      // Turn 1: establishes tools_injected = 1
      await fetch(`${baseHttp}/api/conversations/${amnId}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "hello" }),
      });
      await new Promise((r) => setTimeout(r, 350));

      // Turn 2: model hits amnesia -> orchestrator MUST auto-reinject & retry in the same run (amnRound 2 -> 3)
      await fetch(`${baseHttp}/api/conversations/${amnId}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "重试" }),
      });
      await new Promise((r) => setTimeout(r, 550));
      assert.equal(sawAutoReinjectBootstrap, true, "Orchestrator must auto-reinject MCP bootstrap in-run when model reports tool amnesia");

      // Turn 3: explicit /reinject must force full bootstrap even while tools_injected === 1
      await fetch(`${baseHttp}/api/conversations/${amnId}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "/reinject 继续检查" }),
      });
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(sawManualReinjectBootstrap, true, "/reinject must force full [MCP Bridge Instructions] bootstrap");
      console.log("[self-test] 14. MCP tool-amnesia auto-reinject & /reinject verified");

      // 15. In-Place Compaction ("Summarize Here") Hard No-Tools Guard
      const sumConv = await fetch(`${baseHttp}/api/conversations`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ title: "In-Place Compact No-Tools Test", provider: "aistudio", mode: "apps" }),
      }).then((r) => r.json());
      const sumId = sumConv.conversation.id;
      let sumRoundCount = 0;
      let sumPromptHadBootstrap = false;
      let postSumFollowupHadBootstrap = false;
      const prevExtHandler15 = extWs.onmessage;
      extWs.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === "control_command" && scenarioMode === "inplace_compact_guard") {
          extWs.send(JSON.stringify({
            type: "control_result",
            requestId: m.requestId,
            ok: true,
            state: { ...simState, ready: true, url: m.url || `${httpsProto}${studioHost}/u/1/apps/inplace-compact-001` },
          }));
          return;
        }
        if (scenarioMode === "inplace_compact_guard" && m.type === "submit_prompt") {
          sumRoundCount += 1;
          if (sumRoundCount === 1) {
            if (String(m.text || "").includes("[MCP Bridge Instructions]")) {
              sumPromptHadBootstrap = true;
            }
            // Simulate a misbehaving model that writes a handoff brief AND tries to emit @@MCP-CALL@@!
            extWs.send(JSON.stringify({
              type: "turn_complete",
              provider: "aistudio",
              requestId: m.requestId,
              fullText:
                "1. TASK: 测试交接单\n10. PENDING NEXT STEP: 安装 APK\n\n@@MCP-CALL@@\n{\"id\":\"rogue1\",\"server\":\"executor\",\"tool\":\"echo\",\"arguments\":{\"msg\":\"SHOULD_NOT_RUN\"}}\n@@END-MCP-CALL@@",
              url: `${httpsProto}${studioHost}/u/1/apps/inplace-compact-001`,
              model: "Gemini 4 Neon",
            }));
          } else if (sumRoundCount === 2) {
            if (String(m.text || "").includes("[MCP Bridge Instructions]")) {
              postSumFollowupHadBootstrap = true;
            }
            extWs.send(JSON.stringify({
              type: "turn_complete",
              provider: "aistudio",
              requestId: m.requestId,
              fullText: "收到，工具已重新注入，开始执行。",
              url: `${httpsProto}${studioHost}/u/1/apps/inplace-compact-001`,
              model: "Gemini 4 Neon",
            }));
          }
          return;
        }
        prevExtHandler15(ev);
      };
      scenarioMode = "inplace_compact_guard";

      // Send in-place Chinese Summarize Here prompt
      await fetch(`${baseHttp}/api/conversations/${sumId}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          text: "[Context Compaction — Summary Only, No Tools]\n我们正在压缩当前会话，请仅输出纯文本交接单。",
        }),
      });
      await new Promise((r) => setTimeout(r, 450));
      assert.equal(sumPromptHadBootstrap, false, "In-place compaction turn must NOT inject MCP bootstrap");
      assert.equal(sumRoundCount, 1, "In-place compaction turn must NOT execute rogue @@MCP-CALL@@ or enter round 2");
      const sumDetail = await fetch(`${baseHttp}/api/conversations/${sumId}`, { headers: authHeaders }).then((r) => r.json());
      const sumLastMsg = sumDetail.messages[sumDetail.messages.length - 1];
      assert.ok(
        sumLastMsg?.role === "assistant" &&
          sumLastMsg?.content?.includes("测试交接单") &&
          !sumLastMsg?.content?.includes("@@MCP-CALL@@"),
        `In-place compaction reply must preserve handoff prose and strip rogue @@MCP-CALL@@, got: ${sumLastMsg?.content}`
      );
      assert.equal(
        sumDetail.messages.filter((m) => m.role === "tool").length,
        0,
        "Zero MCP tools may execute during an in-place compaction turn"
      );

      // Subsequent normal user turn must cleanly re-inject MCP bootstrap
      await fetch(`${baseHttp}/api/conversations/${sumId}/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "开始执行下一步" }),
      });
      await new Promise((r) => setTimeout(r, 350));
      assert.equal(postSumFollowupHadBootstrap, true, "Next turn after in-place compaction must re-inject MCP bootstrap");
      console.log("[self-test] 15. In-place compaction hard no-tools guard & post-summary tool reinjection verified");

      // --- 16. v3.19.0 True Out-of-Band Sandbox Hybrid Tunnel & Mechanical Tool Gating ---
      {
        const sbTok = hub.orchestrator.sandboxToken;
        assert.ok(sbTok && sbTok.length >= 20, "Hub must mint & persist dedicated sandboxToken");

        // Unauthenticated wsync.cjs request must be rejected with 401
        const unauthWsync = await fetch(`${baseHttp}/api/sandbox/wsync.cjs?t=invalid`);
        assert.equal(unauthWsync.status, 401, "Invalid sandbox token must return 401");

        const hybConvRes = await fetch(`${baseHttp}/api/conversations`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ title: "ColorOS Native 通知闪烁测试", provider: "aistudio", mode: "apps", openFreshTab: false }),
        }).then((r) => r.json());
        const hybConvId = hybConvRes.conversation.id;

        const wsyncRes = await fetch(`${baseHttp}/api/sandbox/wsync.cjs?t=${encodeURIComponent(sbTok)}&c=${encodeURIComponent(hybConvId)}`);
        assert.equal(wsyncRes.status, 200);
        const wsyncCode = await wsyncRes.text();
        assert.ok(wsyncCode.includes(hybConvId) && wsyncCode.includes("/api/sandbox/pull"), "wsync.cjs must embed convId and pull endpoint");

        // Unminted stage slot PUT must return 404 (prevents unauthenticated memory exhaustion)
        const unmintedPut = await fetch(`${baseHttp}/api/sandbox/stage/unminted_random_stage_id_123456`, {
          method: "PUT",
          body: Buffer.from("nope"),
        });
        assert.equal(unmintedPut.status, 404);

        // Test mechanical gating of per-file workspace tools in Build mode (both @@MCP-CALL@@ and /api/sandbox/mcp)
        let hybPromptSeen = "";
        let hybRound = 0;
        const prevExtHandler16 = extWs.onmessage;
        extWs.onmessage = (ev) => {
          const m = JSON.parse(String(ev.data));
          if (m.type === "control_command" && scenarioMode === "hybrid_gate_test") {
            extWs.send(JSON.stringify({
              type: "control_result",
              requestId: m.requestId,
              ok: true,
              tabId: 777,
              state: { ...simState, mode: "apps", ready: true, url: `${httpsProto}${studioHost}/u/1/apps/hyb-gate-777` },
            }));
            return;
          }
          if (m.type === "submit_prompt" && scenarioMode === "hybrid_gate_test") {
            hybRound += 1;
            if (hybRound === 1) {
              hybPromptSeen = m.text;
              // Simulate model stubbornly trying to call gated gemini-workspace.read_file via @@MCP-CALL@@
              extWs.send(JSON.stringify({
                type: "turn_complete",
                provider: "aistudio",
                requestId: m.requestId,
                fullText: '@@MCP-CALL@@\n{"id":"g1","server":"gemini-workspace","tool":"read_file","arguments":{"Path":"D:/Workspace/ColorOSNative/build.gradle.kts"}}\n@@END-MCP-CALL@@',
                url: `${httpsProto}${studioHost}/u/1/apps/hyb-gate-777`,
                model: "Gemini Flash Latest",
              }));
            } else {
              assert.ok(
                String(m.text || "").includes("MECHANICALLY BLOCKED IN BUILD SANDBOX HYBRID") &&
                  String(m.text || "").includes("D:\\\\Workspace\\\\ColorOSNative"),
                `Gated tool result must redirect model to wsync.cjs with inferred ColorOSNative workdir, got: ${m.text}`
              );
              extWs.send(JSON.stringify({
                type: "turn_complete",
                provider: "aistudio",
                requestId: m.requestId,
                fullText: "已改用 /tmp/wsync.cjs 同步并在沙盒内完成修复，全部 30fps 真机回归测试均已通过且无残影闪烁。",
                url: `${httpsProto}${studioHost}/u/1/apps/hyb-gate-777`,
                model: "Gemini Flash Latest",
              }));
            }
            return;
          }
          prevExtHandler16(ev);
        };
        scenarioMode = "hybrid_gate_test";

        await hub.orchestrator.runUserMessage(hybConvId, "检查 ColorOSNative 构建脚本");
        assert.ok(
          !hybPromptSeen.includes("read_file(") &&
            !hybPromptSeen.includes("edit_file(") &&
            hybPromptSeen.includes("run_command(") &&
            hybPromptSeen.includes('node /tmp/wsync.cjs pull "D:\\Workspace\\ColorOSNative"'),
          "Build Sandbox Hybrid bootstrap must strip per-file tools while keeping run_command and inferred workdir"
        );

        // Verify /api/sandbox/mcp ALSO blocks read_file while allowing run_command & posting progress
        const gatedOob = await fetch(`${baseHttp}/api/sandbox/mcp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${sbTok}` },
          body: JSON.stringify({ convId: hybConvId, server: "gemini-workspace", tool: "read_file", arguments: { Path: "a.kt" } }),
        });
        assert.equal(gatedOob.status, 400);
        const gatedOobJson = await gatedOob.json();
        assert.ok(String(gatedOobJson.error || "").includes("MECHANICALLY BLOCKED"));

        const allowedOob = await fetch(`${baseHttp}/api/sandbox/mcp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${sbTok}` },
          body: JSON.stringify({ convId: hybConvId, server: "gemini-workspace", tool: "run_command", arguments: { CommandLine: "adb devices" } }),
        });
        assert.equal(allowedOob.status, 200);
        const allowedOobJson = await allowedOob.json();
        assert.equal(allowedOobJson.ok, true);

        const progOob = await fetch(`${baseHttp}/api/sandbox/progress`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${sbTok}` },
          body: JSON.stringify({ convId: hybConvId, summary: "已在 /app/applet/ws/ColorOSNative 完成补丁自测，准备推送 CI。" }),
        });
        assert.equal(progOob.status, 200);

        const hybDetail = await fetch(`${baseHttp}/api/conversations/${hybConvId}`, { headers: authHeaders }).then((r) => r.json());
        assert.ok(
          hybDetail.messages.some((m) => m.meta?.outOfBandSandbox && m.meta?.tool === "run_command" && m.meta?.ok === true),
          "Out-of-band wsync mcp calls must record live tool telemetry in conversation worklog"
        );
        assert.ok(
          hybDetail.messages.some((m) => m.meta?.outOfBandSandbox && m.meta?.isProgressUpdate === true),
          "Out-of-band wsync progress calls must post live progress bubbles"
        );
        console.log("[self-test] 16. v3.19.0 Out-of-Band Sandbox Tunnel + Mechanical Tool Gating verified");

        // --- 17. v3.20.6 Concrete-Session Hydration Metadata + Stale Historical Echo Auto-Recovery ---
        let echoAttemptCount = 0;
        let sawExpectedHasHistory = false;
        let sawLastAssistantHead = "";
        extWs.onmessage = (ev) => {
          const m = JSON.parse(String(ev.data));
          if (m.type === "control_command" && scenarioMode === "echo_guard_test") {
            extWs.send(JSON.stringify({
              type: "control_result",
              requestId: m.requestId,
              ok: true,
              tabId: 777,
              state: { ...simState, mode: "apps", ready: true, url: `${httpsProto}${studioHost}/u/1/apps/hyb-gate-777` },
            }));
            return;
          }
          if (m.type === "submit_prompt" && scenarioMode === "echo_guard_test") {
            echoAttemptCount += 1;
            sawExpectedHasHistory = Boolean(m.expectedHasHistory);
            sawLastAssistantHead = String(m.lastAssistantHead || "");
            if (echoAttemptCount === 1) {
              // Simulate pre-v3.20.6 stale historical DOM echo returning the previous turn's exact 40+ char prose in 2.1s
              extWs.send(JSON.stringify({
                type: "turn_complete",
                provider: "aistudio",
                requestId: m.requestId,
                durationMs: 2100,
                fullText: "已改用 /tmp/wsync.cjs 同步并在沙盒内完成修复，全部 30fps 真机回归测试均已通过且无残影闪烁。",
                url: `${httpsProto}${studioHost}/u/1/apps/hyb-gate-777`,
                model: "Gemini Flash Latest",
              }));
            } else {
              extWs.send(JSON.stringify({
                type: "turn_complete",
                provider: "aistudio",
                requestId: m.requestId,
                durationMs: 12400,
                fullText: "收到你的发版确认问题：当前核心 P0/P1 已修复，建议真机再跑一轮即可发 release。",
                url: `${httpsProto}${studioHost}/u/1/apps/hyb-gate-777`,
                model: "Gemini Flash Latest",
              }));
            }
            return;
          }
          prevExtHandler16(ev);
        };
        scenarioMode = "echo_guard_test";
        await hub.orchestrator.runUserMessage(hybConvId, "你确定都修复完了吗？可以发 release 了吗？");
        assert.equal(sawExpectedHasHistory, true, "submit_prompt on existing concrete session must include expectedHasHistory=true");
        assert.ok(
          sawLastAssistantHead.startsWith("已改用 /tmp/wsync.cjs 同步并在沙盒内完成修复"),
          `lastAssistantHead must match real assistant turn (ignoring isProgressUpdate bubbles), got: ${sawLastAssistantHead}`
        );
        assert.equal(echoAttemptCount, 2, "Hub Anti-Echo Guard must reject fast stale historical echo and re-dispatch prompt once");
        const postEchoDetail = await fetch(`${baseHttp}/api/conversations/${hybConvId}`, { headers: authHeaders }).then((r) => r.json());
        const finalNonProgressAsst = [...postEchoDetail.messages]
          .reverse()
          .find((m) => m.role === "assistant" && !m.meta?.isProgressUpdate);
        assert.ok(
          String(finalNonProgressAsst?.content || "").includes("收到你的发版确认问题"),
          "Final recorded assistant reply must be the fresh answer rather than the stale echoed copy"
        );
        console.log("[self-test] 17. v3.20.6 Concrete-Session Hydration Metadata + Stale Historical Echo Auto-Recovery verified");
      }
    }

    for (const s of Array.from(openSockets)) {
      try {
        s.close();
      } catch (_) {}
    }
    console.log(`[self-test] ALL v${HUB_VERSION} END-TO-END CHECKS PASSED!`);
  } finally {
    for (const s of Array.from(openSockets)) {
      try {
        s.close();
      } catch (_) {}
    }
    await hub.close();
    await new Promise((r) => mockExecServer.close(r));
    await new Promise((r) => mockGwServer.close(r));
    for (const f of [tmpDb, tmpDb + "-shm", tmpDb + "-wal", tmpTokens]) {
      try {
        fs.unlinkSync(f);
      } catch (_) {}
    }
  }
}

run().catch((err) => {
  console.error("[self-test] FAILED:", err);
  process.exit(1);
});
