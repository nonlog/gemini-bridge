import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { Window } from "happy-dom";

const CONTENT_JS_PATH = path.resolve(import.meta.dir, "../../extension/content.js");
const CONTENT_JS_SRC = fs.readFileSync(CONTENT_JS_PATH, "utf8");
const CONTENT_SCRIPT = new vm.Script(CONTENT_JS_SRC, { filename: "extension/content.js" });

const BRIDGE_HDR_OPEN = "[MCP Bridge " + "Instructions]";
const BRIDGE_HDR_CLOSE = "[/MCP Bridge " + "Instructions]";
const CALL_OPEN = "@@MCP-" + "CALL@@";
const CALL_CLOSE = "@@END-MCP-" + "CALL@@";
const RES_OPEN = "@@MCP-" + "RESULT@@";
const RES_CLOSE = "@@END-MCP-" + "RESULT@@";

type Act =
  | { op: "submitPrompt"; withBootstrap: boolean }
  | { op: "thinkLongInMaxMode" }
  | { op: "finishTurnHiddenTabFrozenLoader" }
  | { op: "probeWithFrozenMatSelectOverlay" }
  | { op: "toggleBridgeUi"; enabled: boolean };

interface TimerRec {
  id: number;
  fn: () => void;
  dueAt: number;
  intervalMs: number | null;
}

interface ContentHarness {
  bug: string | null;
  win: Window;
  nowMs: number;
  nextTimerId: number;
  timers: Map<number, TimerRec>;
  listeners: ((msg: any, sender: any, sendResponse: (r: any) => void) => any)[];
  emitted: any[];
  inFlightReqId: string | null;
  currentModelTurn: any;
  advanceClock: (deltaMs: number) => Promise<void>;
  sendToContent: (msg: any) => Promise<any>;
  setStopButtonActive: (active: boolean) => void;
}

interface ContentSnap {
  inFlight: boolean;
  lastError: string;
  completedCount: number;
  probedModel: string;
  probedBusyWhenIdle: boolean;
  stageHasLeakedMarkers: boolean;
  stageCountedAsRawModelTurn: boolean;
}

function createContentHarness(bug: string | null): ContentHarness {
  const win = new Window({
    url: "https://aistudio.google.com/u/1/apps/d2a65b3b-3934-4912-847c-4b9b78cf5b5b?showPreview=true&showAssistant=true",
    width: 1280,
    height: 800,
  });
  const doc = win.document;

  // Build real Google AI Studio Build (/apps/<id>) DOM:
  // Note how <textarea> lives inside .input-wrapper (0 buttons!), while buttons live in sibling .actions-bar!
  doc.body.innerHTML = `
    <div class="page-header">
      <div class="title">Untitled</div>
      <button aria-label="Share">Share</button>
      <button aria-label="Publish">Publish</button>
    </div>
    <ms-code-assistant-chat>
      <div class="turn-container">
        <div class="turn input"><div class="bubble user">Initial setup</div></div>
        <div class="turn">
          <div class="turn-header"><span class="model-name">Gemini 4 Neon</span><span>Ran for <span class="duration">3s</span></span></div>
          <div class="bubble"><div class="v4-prose-markdown"><p>Ready.</p></div></div>
        </div>
      </div>
      <ms-applet-generator-form>
        <div class="prompt-box">
          <div class="input-wrapper">
            <textarea placeholder="Make changes, add new features, ask for anything"></textarea>
          </div>
          <div class="actions-bar">
            <button class="add-media-menu-button" aria-label="Insert files">+</button>
            <mat-select aria-label="Model" aria-expanded="false">
              <div class="mat-mdc-select-value-text"><span class="model-name-text">Gemini 4 Carbon</span></div>
            </mat-select>
            <button class="mode-selector-button" aria-label="Select mode">Max</button>
            <button class="composer-mic-button" aria-label="Voice input">
              <span class="mic-swap-layer" style="opacity: 0">
                <svg><rect width="10" height="10"></rect></svg>
              </span>
            </button>
            <button class="send-button" aria-disabled="true">
              <svg><path d="M12 4l-8 8h16z"></path></svg>
            </button>
          </div>
        </div>
      </ms-applet-generator-form>
    </ms-code-assistant-chat>
  `;

  const timers = new Map<number, TimerRec>();
  const listeners: ((msg: any, sender: any, sendResponse: (r: any) => void) => any)[] = [];
  const emitted: any[] = [];

  const harness: ContentHarness = {
    bug,
    win,
    nowMs: 1_800_000_000_000,
    nextTimerId: 1,
    timers,
    listeners,
    emitted,
    inFlightReqId: null,
    currentModelTurn: null,
    setStopButtonActive: (active: boolean) => {
      const sendBtn = doc.querySelector("button.send-button") as any;
      if (!sendBtn) return;
      if (active) {
        sendBtn.removeAttribute("disabled");
        sendBtn.setAttribute("aria-disabled", "false");
        sendBtn.innerHTML = `<span class="running-spinner"></span><div class="stop-square" style="width:10px;height:10px;opacity:1"></div>`;
      } else {
        const ta = doc.querySelector("textarea:not(#gb-bridge-user-input)") as any;
        const hasDraft = Boolean((ta?.value || "").trim());
        sendBtn.setAttribute("aria-disabled", hasDraft ? "false" : "true");
        sendBtn.innerHTML = `<svg><path d="M12 4l-8 8h16z"></path></svg>`;
      }
    },
    advanceClock: async (deltaMs: number) => {
      const target = harness.nowMs + deltaMs;
      while (harness.nowMs < target) {
        let earliest: TimerRec | null = null;
        for (const t of timers.values()) {
          if (t.dueAt <= target && (!earliest || t.dueAt < earliest.dueAt || (t.dueAt === earliest.dueAt && t.id < earliest.id))) {
            earliest = t;
          }
        }
        if (!earliest) {
          harness.nowMs = target;
          break;
        }
        harness.nowMs = earliest.dueAt;
        if (earliest.intervalMs !== null) {
          earliest.dueAt = harness.nowMs + earliest.intervalMs;
        } else {
          timers.delete(earliest.id);
        }
        try {
          earliest.fn();
        } catch (_) {}
        await Promise.resolve();
        await Promise.resolve();
      }
    },
    sendToContent: async (msg: any) => {
      let responseVal: any = undefined;
      let responded = false;
      for (const fn of listeners) {
        fn(msg, {}, (res: any) => {
          responseVal = res;
          responded = true;
        });
      }
      for (let m = 0; m < 6; m++) {
        await Promise.resolve();
      }
      for (let i = 0; i < 12 && !responded; i++) {
        await harness.advanceClock(100);
      }
      return responseVal;
    },
  };

  // Wire realistic AI Studio Build textarea + Send button behavior
  const textarea = doc.querySelector("textarea") as any;
  const sendBtn = doc.querySelector("button.send-button") as any;
  const acceptSubmission = () => {
    const val = String(textarea.value || "").trim();
    if (!val) return;
    textarea.value = "";
    const tc = doc.querySelector(".turn-container") as any;
    const stage = doc.getElementById("gb-bridge-chat-stage");

    const userGroup = doc.createElement("div");
    userGroup.className = "turn-group";
    const userDiv = doc.createElement("div");
    userDiv.className = "turn input";
    const ub = doc.createElement("div");
    ub.className = "bubble user";
    ub.textContent = val;
    userDiv.appendChild(ub);
    userGroup.appendChild(userDiv);

    const modelGroup = doc.createElement("div");
    modelGroup.className = "turn-group";
    const modelDiv = doc.createElement("div");
    modelDiv.className = "turn";
    // During initial Gemini 4 Carbon Max thinking, AI Studio mounts .turn-header with placeholder "Ran for 0s" + loading trace!
    modelDiv.innerHTML = `<div class="turn-header"><span class="model-name">Gemini 4 Carbon</span><span>Ran for <span class="duration">0s</span></span></div><div class="loading-line-container"><span class="loading-text">Noodling</span></div>`;
    modelGroup.appendChild(modelDiv);

    if (stage && stage.parentElement === tc) {
      tc.insertBefore(userGroup, stage);
      tc.insertBefore(modelGroup, stage);
    } else {
      tc.appendChild(userGroup);
      tc.appendChild(modelGroup);
    }
    harness.currentModelTurn = modelDiv;
    harness.setStopButtonActive(true);
  };

  textarea.addEventListener("input", () => {
    if (!harness.inFlightReqId || !sendBtn.querySelector(".stop-square")) {
      sendBtn.setAttribute("aria-disabled", String(textarea.value || "").trim() ? "false" : "true");
    }
  });
  sendBtn.addEventListener("click", () => {
    if (sendBtn.querySelector(".stop-square")) {
      harness.setStopButtonActive(false);
      return;
    }
    acceptSubmission();
  });
  textarea.addEventListener("keydown", (ev: any) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      acceptSubmission();
    }
  });

  const fakeDate = Object.assign(
    function (...args: any[]) {
      return args.length === 0 ? new Date(harness.nowMs) : new (Date as any)(...args);
    },
    {
      now: () => harness.nowMs,
      parse: Date.parse,
      UTC: Date.UTC,
    }
  );
  fakeDate.prototype = Date.prototype;

  const setTimer = (fn: any, ms = 0, interval = false) => {
    const id = harness.nextTimerId++;
    const delay = Math.max(1, Number(ms) || 1);
    timers.set(id, {
      id,
      fn: typeof fn === "function" ? fn : () => {},
      dueAt: harness.nowMs + delay,
      intervalMs: interval ? delay : null,
    });
    return id;
  };
  const clearTimer = (id: any) => {
    timers.delete(Number(id));
  };

  const storageData: Record<string, any> = {
    cachedAppsModel: "Gemini 4 Carbon",
    wideBuildChat: true,
    bridgeChatUi: true,
  };

  const chromeMock = {
    runtime: {
      id: "test-extension-id",
      lastError: null,
      onMessage: {
        addListener: (fn: any) => listeners.push(fn),
        removeListener: (fn: any) => {
          const idx = listeners.indexOf(fn);
          if (idx >= 0) listeners.splice(idx, 1);
        },
      },
      sendMessage: (payload: any, cb?: (r: any) => void) => {
        if (payload?.type === "turn_complete" || payload?.type === "turn_error") {
          if (harness.inFlightReqId === payload.requestId) {
            harness.inFlightReqId = null;
          }
        }
        emitted.push(payload);
        if (payload?.type === "mcp_admin_request" && typeof cb === "function") {
          cb({
            ok: true,
            mcpServers: [
              {
                name: "executor",
                url: "https://mcp.example.test/mcp",
                authType: "oauth2",
                hasOAuthToken: true,
                hasBearerToken: false,
                connected: true,
                authRequired: false,
                toolCount: 2,
                error: "",
                tools: [
                  { name: "call", description: "Call executor tool" },
                  { name: "search", description: "Search executor tools" },
                ],
              },
              {
                name: "unauthed-srv",
                url: "https://oauth.example.test/mcp",
                authType: "oauth2",
                hasOAuthToken: false,
                hasBearerToken: false,
                connected: false,
                authRequired: true,
                toolCount: 0,
                error: "OAuth 2.1 login required",
                tools: [],
              },
            ],
            hubSettings: {
              disabledMcpServers: [],
              disabledMcpTools: [],
              maxToolRounds: 30,
            },
          });
          return;
        }
        if (typeof cb === "function") cb({ ok: true });
      },
    },
    storage: {
      local: {
        get: (keys: string[], cb: (r: any) => void) => {
          const out: Record<string, any> = {};
          for (const k of keys) if (k in storageData) out[k] = storageData[k];
          cb(out);
        },
        set: (patch: Record<string, any>) => {
          Object.assign(storageData, patch);
          return Promise.resolve();
        },
      },
    },
  };

  const sandbox: Record<string, any> = {
    window: win,
    document: doc,
    location: win.location,
    navigator: win.navigator,
    Node: win.Node,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    MutationObserver: win.MutationObserver,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    InputEvent: win.InputEvent,
    KeyboardEvent: win.KeyboardEvent,
    MouseEvent: win.MouseEvent,
    PointerEvent: (win as any).PointerEvent || win.MouseEvent,
    CSS: (win as any).CSS || { escape: (s: string) => s },
    Date: fakeDate,
    setTimeout: (fn: any, ms?: number) => setTimer(fn, ms, false),
    clearTimeout: clearTimer,
    setInterval: (fn: any, ms?: number) => setTimer(fn, ms, true),
    clearInterval: clearTimer,
    requestAnimationFrame: (fn: any) => setTimer(fn, 16, false),
    cancelAnimationFrame: clearTimer,
    chrome: chromeMock,
    console,
  };
  Object.assign(win as any, {
    Date: fakeDate,
    setTimeout: sandbox.setTimeout,
    clearTimeout: sandbox.clearTimeout,
    setInterval: sandbox.setInterval,
    clearInterval: sandbox.clearInterval,
    chrome: chromeMock,
  });

  CONTENT_SCRIPT.runInNewContext(sandbox);
  return harness;
}

const contentHost = host<ContentHarness, Act, unknown, ContentSnap>({
  open: async (ctx) => {
    const h = createContentHarness(ctx?.bug ?? null);
    await h.advanceClock(350);
    return h;
  },
  act: async (h, a) => {
    const doc = h.win.document;

    if (a.op === "submitPrompt") {
      if (h.inFlightReqId) return { skippedBusy: true };
      const reqId = `req_${h.emitted.length + 1}`;
      h.inFlightReqId = reqId;
      const nativeTa = doc.querySelector("textarea:not(#gb-bridge-user-input)") as any;
      const userTa = doc.getElementById("gb-bridge-user-input") as any;
      const halfTypedChinese = "正在输入一半的中文 prompt 绝不能被 tool result 冲掉";

      if (a.withBootstrap) {
        // Simulate user typing into isolated composer & pressing Enter/Send:
        // Verify optimistic user bubble does NOT vanish during the 400ms gap between native_submit_ack and Hub's submit_prompt!
        await h.sendToContent({ type: "set_bridge_ui", enabled: true });
        await h.advanceClock(220);
        const freshUserTa = doc.getElementById("gb-bridge-user-input") as any;
        if (freshUserTa) {
          freshUserTa.value = "Run Tear audit";
          await h.sendToContent({ type: "trigger_mcp_from_popup" });
          // native_user_submit acked synchronously in chromeMock (nativeDispatchPending is already false!),
          // now advance 350ms BEFORE Hub sends submit_prompt and verify optimistic bubble is still visible on stage!
          await h.advanceClock(350);
        } else if (nativeTa) {
          nativeTa.value = "Run Tear audit";
        }
      } else if (userTa) {
        // User is actively typing & focused in isolated #gb-bridge-user-input right as Hub injects @@MCP-RESULT@@!
        userTa.value = halfTypedChinese;
        userTa.focus?.();
      }
      const text = a.withBootstrap
        ? `${BRIDGE_HDR_OPEN}\nTools\n${BRIDGE_HDR_CLOSE}\n\nUser request:\nRun Tear audit`
        : `${RES_OPEN}\n{"id":"c1","ok":true,"result":{"pong":true}}\n${RES_CLOSE}`;
      const stageBeforeHubSubmit = doc.getElementById("gb-bridge-chat-stage");
      const optimisticBubblePersistedBeforeHubSubmit = a.withBootstrap
        ? Boolean(String(stageBeforeHubSubmit?.textContent || "").includes("Run Tear audit"))
        : true;
      const mcpBtn = doc.getElementById("gb-header-mcp-btn") as any;
      const headerMcpBtnMounted = Boolean(mcpBtn);
      let mcpPopoverLightThemeOk = true;
      let mcpPopoverZeroEmojiAndCleanAuthOk = true;
      if (mcpBtn && a.withBootstrap) {
        doc.body.classList.add("light-theme");
        doc.body.style.backgroundColor = "rgb(255, 255, 255)";
        mcpBtn.click();
        await h.advanceClock(40);
        const pop = doc.getElementById("gb-mcp-popover") as any;
        mcpPopoverLightThemeOk = Boolean(pop && pop.getAttribute("data-gb-theme") === "light");
        const popText = String(pop?.textContent || "");
        const hasBannedEmoji = /[🔑🗑✎↻＋🔒⚠️⚡🔌🗜]/u.test(popText);
        const cards = Array.from(pop?.querySelectorAll?.(".gb-mp-card") || []) as any[];
        const execCard = cards.find((c) => String(c.textContent || "").includes("executor"));
        const unauthCard = cards.find((c) => String(c.textContent || "").includes("unauthed-srv"));
        const execText = String(execCard?.textContent || "");
        const unauthText = String(unauthCard?.textContent || "");
        const hasM3Switches = Boolean(pop?.querySelector?.("button.gb-m3-switch[role='switch']"));
        const noRawCheckboxes = !pop?.querySelector?.("input[type='checkbox']");
        mcpPopoverZeroEmojiAndCleanAuthOk = Boolean(
          !hasBannedEmoji &&
            hasM3Switches &&
            noRawCheckboxes &&
            (execText.includes("OAuth 已授权") || execText.includes("OAuth authorized")) &&
            !execText.includes("去授权") &&
            !execText.includes("Sign in") &&
            (unauthText.includes("去授权") || unauthText.includes("Sign in"))
        );
        // Close popover cleanly
        mcpBtn.click();
      }
      const ack = await h.sendToContent({
        type: "submit_prompt",
        requestId: reqId,
        text,
        attachments: [],
      });
      await h.advanceClock(600);
      const leftoverNative = String(nativeTa?.value || "").trim();
      const userBubbles = Array.from(doc.querySelectorAll(".turn-container .bubble.user")) as any[];
      const latestSubmittedText = String(userBubbles[userBubbles.length - 1]?.textContent || "");
      const userDraftIntact = a.withBootstrap || !userTa ? true : userTa.value === halfTypedChinese;
      const userFocusPreserved = a.withBootstrap || !userTa ? true : doc.activeElement === userTa;
      const toolResultUncorrupted = a.withBootstrap
        ? true
        : latestSubmittedText.includes(RES_OPEN) && !latestSubmittedText.includes(halfTypedChinese);
      if (!a.withBootstrap && userTa) {
        userTa.value = "";
      }
      return {
        reqId,
        ackOk: Boolean(ack?.ok),
        composerClearedAfterSubmit: leftoverNative === "",
        isolatedUserInputMounted: Boolean(userTa),
        userDraftIntact,
        userFocusPreserved,
        toolResultUncorrupted,
        optimisticBubblePersistedBeforeHubSubmit,
        headerMcpBtnMounted,
        mcpPopoverLightThemeOk,
        mcpPopoverZeroEmojiAndCleanAuthOk,
      };
    }

    if (a.op === "thinkLongInMaxMode") {
      if (!h.inFlightReqId) return { noop: true };
      let busyWhileDraftSwappedStopBtn = true;
      let spinnerNodePreservedAcrossStream = true;
      if (h.bug === "buttonless-composer-scope") {
        // Simulate old premature 7s empty-response cutoff when Stop button in .actions-bar was missed
        h.setStopButtonActive(false);
        if (h.currentModelTurn) {
          h.currentModelTurn.innerHTML = `<div class="turn-header"><span class="duration">1s</span></div>`;
        }
      } else {
        // 1) Verify persistent GPU spinner DOM element across live streaming turn re-renders
        await h.sendToContent({ type: "set_bridge_ui", enabled: true });
        await h.advanceClock(250);
        const stage = doc.getElementById("gb-bridge-chat-stage");
        const spinnerBefore = stage?.querySelector(".gb-live-thinking-row .gb-gemini-spinner") || null;
        if (spinnerBefore && h.currentModelTurn) {
          h.currentModelTurn.innerHTML = `<div class="turn-header"><span class="model-name">Gemini 4 Carbon</span><span>Running for 4s</span></div><div class="loading-line-container"><span class="loading-text">Editing App.tsx</span></div>`;
          await h.sendToContent({ type: "probe_status", wsConnected: true, directIntercept: true });
          await h.advanceClock(250);
          const spinnerAfter = stage?.querySelector(".gb-live-thinking-row .gb-gemini-spinner") || null;
          const arcAfter = spinnerAfter?.querySelector("circle.gb-gemini-spinner-arc") || null;
          spinnerNodePreservedAcrossStream = Boolean(spinnerAfter && spinnerAfter === spinnerBefore && arcAfter);
        }

        // 2) Simulate AI Studio Build swapping ⏹ Stop button -> ↑ Queue button when native composer has text mid-generation
        const nativeTa = doc.querySelector("textarea:not(#gb-bridge-user-input)") as any;
        if (nativeTa) nativeTa.value = "下一条草稿";
        h.setStopButtonActive(false);
        const stMid = await h.sendToContent({ type: "probe_status", wsConnected: true, directIntercept: true });
        busyWhileDraftSwappedStopBtn = Boolean(stMid?.busy);
        if (nativeTa) nativeTa.value = "";
        h.setStopButtonActive(true);

        // 3) Simulate 10m+ Build Max run with unfinished Todo checklist ("In progress" / "Not started") + "Working through steps"
        //    and a 4s (>1.8s) transient Stop-button unmount flicker: must NEVER prematurely fire turn_complete!
        if (h.currentModelTurn) {
          h.currentModelTurn.innerHTML = `
            <div class="turn-header"><span class="model-name">Gemini 4 Carbon</span><span>Running for <span class="duration">10m 42s</span></span></div>
            <ms-expandable-turn><button class="header-trigger">psychology Working through steps keyboard_arrow_down</button></ms-expandable-turn>
            <div class="bubble"><div class="v4-prose-markdown"><p>1. 定位三项锁屏与控制中心问题根因In progress\n2. 实现三项修复并补充单元测试Not started</p></div></div>
          `;
          await h.advanceClock(1000);
          const hdrDur = h.currentModelTurn.querySelector(".turn-header .duration");
          if (hdrDur) hdrDur.textContent = "10m 43s";
          h.setStopButtonActive(false);
          await h.advanceClock(4200);
          h.setStopButtonActive(true);
        }
      }
      const curReqId = h.inFlightReqId;
      // Model prefills 150+ turns & thinks for 75 seconds (> old 65s empty-response cutoff!) with "Ran for 0s" placeholder or Todo checklist!
      await h.advanceClock(75000);
      const prematureErr = h.emitted.find(
        (e) => e.requestId === curReqId && e.type === "turn_error" && String(e.error || "").includes("empty response")
      );
      const prematureTodoComplete = h.emitted.find(
        (e) => e.requestId === curReqId && e.type === "turn_complete" && String(e.fullText || "").includes("Not started")
      );
      return {
        stillRunning: Boolean(h.inFlightReqId) && !prematureTodoComplete,
        prematureError: prematureErr?.error || (prematureTodoComplete ? "Premature turn_complete on unfinished Build Todo" : ""),
        busyWhileDraftSwappedStopBtn,
        spinnerNodePreservedAcrossStream,
      };
    }

    if (a.op === "finishTurnHiddenTabFrozenLoader") {
      if (!h.inFlightReqId || !h.currentModelTurn) return { noop: true };
      const reqId = h.inFlightReqId;
      Object.defineProperty(doc, "hidden", { value: true, configurable: true });
      // Model finishes in 6s with 0 thoughts, 1 closed @@MCP-CALL@@, and .turn-header .duration = "6s",
      // while Chromium hidden-tab keeps .loading-line-container frozen in DOM!
      const existingHdr = h.currentModelTurn.querySelector(".turn-header");
      if (existingHdr) {
        existingHdr.innerHTML = `<span class="model-name">Gemini 4 Carbon</span><span>Ran for <span class="duration">6s</span></span>`;
      } else {
        const headerDiv = doc.createElement("div");
        headerDiv.className = "turn-header";
        headerDiv.innerHTML = `<span class="model-name">Gemini 4 Carbon</span><span>Ran for <span class="duration">6s</span></span>`;
        h.currentModelTurn.insertBefore(headerDiv, h.currentModelTurn.firstChild);
      }
      const bubbleDiv = doc.createElement("div");
      bubbleDiv.className = "bubble";
      bubbleDiv.innerHTML = `<div class="v4-prose-markdown"><pre><code>${CALL_OPEN}\n{"id":"c1","server":"executor","tool":"ping","arguments":{}}\n${CALL_CLOSE}</code></pre></div>`;
      h.currentModelTurn.appendChild(bubbleDiv);
      h.setStopButtonActive(false);

      await h.advanceClock(2600);
      const done = h.emitted.find((e) => e.type === "turn_complete" && e.requestId === reqId);

      // Verify Bridge UI does NOT flash false-alarm "本轮工具调用尚未执行完成" while Hub is executing MCP tools
      Object.defineProperty(doc, "hidden", { value: false, configurable: true });
      await h.sendToContent({ type: "set_bridge_ui", enabled: true });
      await h.sendToContent({
        type: "hub_run_state",
        wsConnected: true,
        hubActiveRun: {
          conversationId: "conv-tear",
          provider: "aistudio",
          requestId: reqId,
          round: 1,
          phase: "tool",
          activeTools: [{ id: "c1", server: "executor", tool: "ping" }],
          startedAt: Date.now() - 4000,
        },
        hubPendingItems: [
          {
            id: "steer-1",
            mode: "steer",
            conversationId: "conv-tear",
            text: "同步调整一下闹钟功能",
            createdAt: Date.now(),
          },
        ],
      });
      await h.advanceClock(300);
      const stageDuringTool = doc.getElementById("gb-bridge-chat-stage");
      const lastTurnDuringToolText = String(stageDuringTool?.lastElementChild?.textContent || "");
      const falseWarningDuringTool =
        lastTurnDuringToolText.includes("本轮工具调用已中断") ||
        lastTurnDuringToolText.includes("本轮工具调用尚未执行完成") ||
        lastTurnDuringToolText.includes("tool call was interrupted");
      const showsRunningTools =
        lastTurnDuringToolText.includes("Running tools") || lastTurnDuringToolText.includes("正在执行工具");
      const pqBar = doc.getElementById("gb-pending-queue-bar");
      const pqBarText = String(pqBar?.textContent || "");
      const showsPendingSteerBar =
        pqBarText.includes("Steer") &&
        pqBarText.includes("同步调整一下闹钟功能") &&
        (pqBarText.includes("取消") || pqBarText.includes("Cancel"));

      // Clear Hub active run and confirm the interrupted warning appears once Hub is truly idle
      await h.sendToContent({ type: "hub_run_state", wsConnected: true, hubActiveRun: null, hubPendingItems: [] });
      await h.advanceClock(5000);
      const stageAfterIdle = doc.getElementById("gb-bridge-chat-stage");
      const idleText = String(stageAfterIdle?.lastElementChild?.textContent || "");
      const showsWarningAfterIdle = idleText.includes("Hub 当前空闲") || idleText.includes("Hub is idle");
      const clearsPendingSteerBar = !doc.getElementById("gb-pending-queue-bar");

      return {
        completedPromptly: Boolean(done),
        fullText: done?.fullText || "",
        falseWarningDuringTool,
        showsRunningTools,
        showsWarningAfterIdle,
        showsPendingSteerBar,
        clearsPendingSteerBar,
      };
    }

    if (a.op === "probeWithFrozenMatSelectOverlay") {
      // Simulate hidden-tab frozen .cdk-overlay-pane while mat-select aria-expanded remains "true"
      const sel = doc.querySelector("mat-select") as any;
      if (sel) sel.setAttribute("aria-expanded", "true");
      let ov = doc.querySelector(".cdk-overlay-container") as any;
      if (!ov) {
        ov = doc.createElement("div");
        ov.className = "cdk-overlay-container";
        ov.innerHTML = `<div class="cdk-overlay-pane">
          <mat-option><span class="model-name-text">Gemini 4 Carbon</span></mat-option>
          <mat-option><span class="model-name-text">Gemini 4 Neon</span></mat-option>
          <mat-option><span class="model-name-text">Gemini 4 Hydrogen</span></mat-option>
        </div>`;
        doc.body.appendChild(ov);
      }
      const st = await h.sendToContent({ type: "probe_status", wsConnected: true, directIntercept: true });
      return { model: st?.model || "", busy: Boolean(st?.busy) };
    }

    if (a.op === "toggleBridgeUi") {
      await h.sendToContent({ type: "set_bridge_ui", enabled: a.enabled });
      await h.advanceClock(350);
      return { enabled: a.enabled };
    }

    return {};
  },
  observe: async (h) => {
    const doc = h.win.document;
    const st = await h.sendToContent({ type: "probe_status", wsConnected: true, directIntercept: true });
    const hist = await h.sendToContent({ type: "extract_page_history", allowScroll: false });
    const lastErrEvt = [...h.emitted].reverse().find((e) => e.type === "turn_error");
    const completedCount = h.emitted.filter((e) => e.type === "turn_complete").length;

    const stage = doc.getElementById("gb-bridge-chat-stage");
    let stageHasLeakedMarkers = false;
    if (stage && !stage.hidden) {
      const userBubbles = Array.from(stage.querySelectorAll(".gb-turn-user-bubble")) as any[];
      const proseBlocks = Array.from(stage.querySelectorAll(".gb-prose")) as any[];
      for (const n of [...userBubbles, ...proseBlocks]) {
        const t = String(n.textContent || "");
        if (t.includes(BRIDGE_HDR_OPEN) || t.includes(CALL_OPEN)) {
          stageHasLeakedMarkers = true;
        }
      }
    }

    const extractedTurns = Array.isArray(hist?.turns) ? hist.turns : [];
    const stageCountedAsRawModelTurn = extractedTurns.some((t: any) =>
      String(t?.text || "").includes("worked for")
    );

    return {
      inFlight: Boolean(h.inFlightReqId),
      lastError: String(lastErrEvt?.error || ""),
      completedCount,
      probedModel: String(st?.model || ""),
      probedBusyWhenIdle: !h.inFlightReqId && Boolean(st?.busy),
      stageHasLeakedMarkers,
      stageCountedAsRawModelTurn,
    };
  },
  close: async (h) => {
    h.timers.clear();
    await h.win.happyDOM.close();
  },
});

export default test<Act, Record<string, never>, { dom: typeof contentHost }>({
  id: "bridge-content-dom",
  bug: "buttonless-composer-scope",
  maxSteps: 10,
  hosts: { dom: contentHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.dom;
    const out: Choice<Act>[] = [
      choice<Act>({ op: "probeWithFrozenMatSelectOverlay" }),
      choice<Act>({ op: "toggleBridgeUi", enabled: true }),
      choice<Act>({ op: "toggleBridgeUi", enabled: false }),
    ];
    if (!s.inFlight) {
      out.push(
        choice<Act>({ op: "submitPrompt", withBootstrap: true }, 3),
        choice<Act>({ op: "submitPrompt", withBootstrap: false }, 3)
      );
    } else {
      out.push(
        choice<Act>({ op: "thinkLongInMaxMode" }, 3),
        choice<Act>({ op: "finishTurnHiddenTabFrozenLoader" }, 3)
      );
    }
    return out;
  },
  act(w, a) {
    w.hosts.dom.send(a);
  },
  reply(_w, sent, rawReply) {
    if (sent.action.op === "submitPrompt") {
      const r = rawReply as {
        skippedBusy?: boolean;
        composerClearedAfterSubmit?: boolean;
        isolatedUserInputMounted?: boolean;
        userDraftIntact?: boolean;
        userFocusPreserved?: boolean;
        toolResultUncorrupted?: boolean;
        optimisticBubblePersistedBeforeHubSubmit?: boolean;
        headerMcpBtnMounted?: boolean;
        mcpPopoverLightThemeOk?: boolean;
        mcpPopoverZeroEmojiAndCleanAuthOk?: boolean;
      };
      if (!r.skippedBusy) {
        assert(
          Boolean(r.composerClearedAfterSubmit),
          "submitted-prompt-never-restored-into-composer",
          "Submitted user prompt remained in or was restored back into composer textarea!"
        );
        assert(
          Boolean(r.isolatedUserInputMounted),
          "isolated-user-composer-mounted",
          "Dedicated #gb-bridge-user-input was not mounted when directIntercept && wsConnected!"
        );
        assert(
          Boolean(r.userDraftIntact) && Boolean(r.userFocusPreserved) && Boolean(r.toolResultUncorrupted),
          "zero-collision-between-user-typing-and-tool-result-injection",
          `Collision detected: draftIntact=${r.userDraftIntact}, focusPreserved=${r.userFocusPreserved}, toolResultUncorrupted=${r.toolResultUncorrupted}`
        );
        assert(
          Boolean(r.optimisticBubblePersistedBeforeHubSubmit),
          "optimistic-user-bubble-never-flickers-during-hub-roundtrip",
          "Optimistic user bubble disappeared between native_submit_ack and Hub submit_prompt!"
        );
        assert(
          Boolean(r.headerMcpBtnMounted),
          "header-mcp-button-mounted-in-page-header",
          "Top-bar #gb-header-mcp-btn was not mounted in AI Studio Build .page-header!"
        );
        assert(
          Boolean(r.mcpPopoverLightThemeOk) && Boolean(r.mcpPopoverZeroEmojiAndCleanAuthOk),
          "mcp-popover-light-theme-m3-switches-zero-emoji-and-clean-oauth-state",
          `MCP Popover UI invariant failed: lightTheme=${r.mcpPopoverLightThemeOk}, zeroEmojiAndCleanAuth=${r.mcpPopoverZeroEmojiAndCleanAuthOk}`
        );
      }
    }
    if (sent.action.op === "thinkLongInMaxMode") {
      const r = rawReply as {
        noop?: boolean;
        stillRunning?: boolean;
        prematureError?: string;
        busyWhileDraftSwappedStopBtn?: boolean;
        spinnerNodePreservedAcrossStream?: boolean;
      };
      if (!r.noop) {
        assert(
          Boolean(r.stillRunning) && !r.prematureError,
          "no-false-empty-response-during-max-thinking",
          `Prematurely aborted active Max thinking turn: ${r.prematureError}`
        );
        assert(
          Boolean(r.busyWhileDraftSwappedStopBtn),
          "page-stays-busy-when-draft-swaps-stop-to-queue-arrow",
          "Page falsely reported idle when composer text swapped Build ⏹ Stop button to ↑ Queue button!"
        );
        assert(
          Boolean(r.spinnerNodePreservedAcrossStream),
          "live-spinner-dom-node-never-recreated-during-streaming",
          "Live thinking spinner DOM node was destroyed/recreated during streaming re-render!"
        );
      }
    }
    if (sent.action.op === "finishTurnHiddenTabFrozenLoader") {
      const r = rawReply as {
        noop?: boolean;
        completedPromptly?: boolean;
        fullText?: string;
        falseWarningDuringTool?: boolean;
        showsRunningTools?: boolean;
        showsWarningAfterIdle?: boolean;
        showsPendingSteerBar?: boolean;
        clearsPendingSteerBar?: boolean;
      };
      if (!r.noop) {
        assert(
          Boolean(r.completedPromptly),
          "hidden-tab-frozen-loader-completes-on-duration",
          "Turn stayed stuck on frozen hidden-tab loading trace despite completed .turn-header .duration"
        );
        assert(
          String(r.fullText || "").includes(CALL_OPEN),
          "completed-turn-preserves-mcp-call"
        );
        assert(
          !r.falseWarningDuringTool && Boolean(r.showsRunningTools),
          "no-false-interrupted-warning-while-hub-executes-tools",
          `Unexpected stage state during Hub tool execution: falseWarning=${r.falseWarningDuringTool}, showsRunningTools=${r.showsRunningTools}`
        );
        assert(
          Boolean(r.showsWarningAfterIdle),
          "shows-interrupted-warning-only-after-hub-idle",
          "Expected interrupted warning once Hub cleared activeRun while @@MCP-CALL@@ remained unexecuted"
        );
        assert(
          Boolean(r.showsPendingSteerBar) && Boolean(r.clearsPendingSteerBar),
          "pending-steer-queue-bar-mounts-and-clears",
          `Expected pending Steer bar to mount & clear cleanly: mounted=${r.showsPendingSteerBar}, cleared=${r.clearsPendingSteerBar}`
        );
      }
    }
  },
  check(w) {
    const s = w.snapshots.dom;
    assert(!s.probedBusyWhenIdle, "voice-mic-swap-layer-never-triggers-false-busy");
    assert(
      !/Gemini\s+4.*Gemini\s+4/i.test(s.probedModel),
      "model-label-never-concatenates-overlay-options",
      `Concatenated model label: ${s.probedModel}`
    );
    assert(!s.stageHasLeakedMarkers, "bridge-stage-hides-raw-protocol-markers");
    assert(!s.stageCountedAsRawModelTurn, "bridge-stage-excluded-from-raw-turn-scrape");
  },
});
