import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const BG_JS_PATH = path.resolve(import.meta.dir, "../../extension/background.js");
const BG_JS_SRC = fs.readFileSync(BG_JS_PATH, "utf8");
const BG_SCRIPT = new vm.Script(BG_JS_SRC, { filename: "extension/background.js" });

const SHARED_APP_URL =
  "https://aistudio.google.com/u/1/apps/d2a65b3b-3934-4912-847c-4b9b78cf5b5b?showPreview=true&showAssistant=true";
const GEMINI_CHAT_URL = "https://gemini.google.com/u/1/app/abc123def456";

type Act =
  | { op: "hubSubmit"; provider: "aistudio" | "gemini"; targetTabId?: number }
  | { op: "hubReconcileRunning" }
  | { op: "hubExtractHistory"; includeUrl: boolean; explicitTargetTabId?: number };

interface TabSim {
  id: number;
  windowId: number;
  active: boolean;
  status: "complete";
  url: string;
  title: string;
  turnCount: number;
  model: string;
  inFlightReqId: string | null;
}

interface BgHarness {
  bug: string | null;
  tabs: Map<number, TabSim>;
  hubInbound: any[];
  tickCountByTab: Map<number, number>;
  lastInFlightReq: { requestId: string; provider: "aistudio" | "gemini"; tabId: number } | null;
  unhandledErrors: string[];
  sendFromHub: (frame: any) => Promise<void>;
  cleanup: () => void;
}

interface BgSnap {
  hasInFlight: boolean;
  unhandledErrorCount: number;
  firstUnhandledError: string;
}

function createBgHarness(bug: string | null): BgHarness {
  const tabs = new Map<number, TabSim>([
    // Tab 10: Older stale foreground/background tab open at the SAME URL with only 45 turns (Gemini 4 Neon)
    [
      10,
      {
        id: 10,
        windowId: 1,
        active: false,
        status: "complete",
        url: SHARED_APP_URL,
        title: "Untitled | Google AI Studio",
        turnCount: 45,
        model: "Gemini 4 Neon",
        inFlightReqId: null,
      },
    ],
    // Tab 20: Dedicated background worker tab open at the SAME URL with 60 turns (Gemini 4 Carbon)
    [
      20,
      {
        id: 20,
        windowId: 1,
        active: false,
        status: "complete",
        url: SHARED_APP_URL,
        title: "Untitled | Google AI Studio",
        turnCount: 60,
        model: "Gemini 4 Carbon",
        inFlightReqId: null,
      },
    ],
    // Tab 30: Gemini Web tab
    [
      30,
      {
        id: 30,
        windowId: 1,
        active: true,
        status: "complete",
        url: GEMINI_CHAT_URL,
        title: "Google Gemini",
        turnCount: 4,
        model: "Gemini 3.1 Pro",
        inFlightReqId: null,
      },
    ],
  ]);

  const hubInbound: any[] = [];
  const tickCountByTab = new Map<number, number>();
  const unhandledErrors: string[] = [];
  let activeSocket: FakeWebSocket | null = null;
  const intervalIds = new Set<any>();
  const timeoutIds = new Set<any>();

  class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = 1;
    url: string;
    onopen: any = null;
    onmessage: any = null;
    onclose: any = null;
    onerror: any = null;
    constructor(url: string) {
      this.url = url;
      activeSocket = this;
      setTimeout(() => {
        if (typeof this.onopen === "function") this.onopen({});
      }, 1);
    }
    send(raw: string) {
      try {
        hubInbound.push(JSON.parse(raw));
      } catch (_) {}
    }
    close() {
      this.readyState = 3;
    }
  }

  const storageLocal: Record<string, any> = {
    hubWsUrl: "ws://127.0.0.1:8787/ws/extension",
    bridgeToken: "test-token",
    enabled: true,
    directIntercept: true,
    wideBuildChat: true,
    bridgeChatUi: true,
    activeProvider: "aistudio",
    dedicatedTabIds: { aistudio: 20, gemini: 30 },
    purgedDeadWorldsV33: true,
    migratedDirectInterceptV312: true,
  };

  const respondFromTab = (tabId: number, msg: any): any => {
    const t = tabs.get(tabId);
    if (!t) return null;
    if (msg.type === "bridge_tick") {
      tickCountByTab.set(tabId, (tickCountByTab.get(tabId) || 0) + 1);
      return { ok: true };
    }
    if (msg.type === "probe_status") {
      return {
        ok: true,
        provider: t.url.includes("gemini.google.com") ? "gemini" : "aistudio",
        url: t.url,
        title: t.title,
        ready: true,
        busy: Boolean(t.inFlightReqId),
        mode: t.url.includes("gemini.google.com") ? "chat" : "apps",
        model: t.model,
        subMode: "Max",
        turnCount: t.turnCount,
        accountPrefix: "/u/1",
        accountEmail: "dogefotp@gmail.com",
      };
    }
    if (msg.type === "submit_prompt") {
      t.inFlightReqId = msg.requestId;
      return { ok: true };
    }
    if (msg.type === "reconcile_request") {
      if (t.inFlightReqId === msg.requestId) {
        return { ok: true, status: "running" };
      }
      return { ok: true, status: "unknown" };
    }
    if (msg.type === "extract_page_history") {
      const pickedTurnCount = bug === "pick-first-duplicate-tab" ? 45 : t.turnCount;
      return {
        ok: true,
        provider: t.url.includes("gemini.google.com") ? "gemini" : "aistudio",
        url: t.url,
        model: t.model,
        turnCount: pickedTurnCount,
        turns: Array.from({ length: pickedTurnCount }, (_, i) => ({
          role: "assistant",
          text: `turn_${i + 1}_from_tab_${tabId}`,
        })),
      };
    }
    return { ok: true };
  };

  const chromeMock = {
    action: {
      setBadgeText: () => {},
      setBadgeBackgroundColor: () => {},
      setBadgeTextColor: () => {},
      setTitle: () => {},
    },
    alarms: {
      create: () => {},
      onAlarm: { addListener: () => {} },
    },
    storage: {
      local: {
        get: async (keys?: any) => {
          if (!keys) return { ...storageLocal };
          const list = Array.isArray(keys) ? keys : Object.keys(keys);
          const out: Record<string, any> = {};
          for (const k of list) if (k in storageLocal) out[k] = storageLocal[k];
          return out;
        },
        set: async (patch: Record<string, any>) => {
          Object.assign(storageLocal, patch);
        },
      },
      session: {
        get: async () => ({ dedicatedTabIds: storageLocal.dedicatedTabIds }),
        set: async (patch: Record<string, any>) => {
          if (patch.dedicatedTabIds) storageLocal.dedicatedTabIds = patch.dedicatedTabIds;
        },
      },
    },
    tabs: {
      query: async (q: any) => {
        const all = Array.from(tabs.values());
        if (q?.active) return all.filter((t) => t.active);
        return all;
      },
      get: async (id: number) => {
        const t = tabs.get(Number(id));
        if (!t) throw new Error("No tab");
        return { ...t };
      },
      sendMessage: async (tabId: number, msg: any) => respondFromTab(Number(tabId), msg),
      create: async (opts: any) => {
        const id = 100 + tabs.size;
        const t: TabSim = {
          id,
          windowId: 1,
          active: Boolean(opts?.active),
          status: "complete",
          url: opts?.url || SHARED_APP_URL,
          title: "New",
          turnCount: 0,
          model: "Gemini 4 Carbon",
          inFlightReqId: null,
        };
        tabs.set(id, t);
        return t;
      },
      update: async (id: number, patch: any) => {
        const t = tabs.get(Number(id));
        if (t && patch?.url) t.url = patch.url;
        return t;
      },
      reload: async () => {},
      remove: async (id: number) => {
        tabs.delete(Number(id));
      },
      onUpdated: { addListener: () => {} },
      onRemoved: { addListener: () => {} },
      onActivated: { addListener: () => {} },
    },
    windows: {
      onFocusChanged: { addListener: () => {} },
      WINDOW_ID_NONE: -1,
    },
    scripting: {
      executeScript: async () => [{ result: { safeReload: false } }],
    },
    runtime: {
      id: "bg-test-ext",
      reload: () => {},
      getContexts: async () => [],
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: () => {} },
    },
  };

  const sandbox: Record<string, any> = {
    self: {},
    chrome: chromeMock,
    WebSocket: FakeWebSocket,
    URL,
    Date,
    Math,
    JSON,
    Promise,
    Error,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    parseInt,
    parseFloat,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    console,
    importScripts: () => {},
    setTimeout: (fn: any, ms?: number) => {
      const id = setTimeout(fn, Math.min(Number(ms) || 1, 20));
      (id as any)?.unref?.();
      timeoutIds.add(id);
      return id;
    },
    clearTimeout: (id: any) => {
      timeoutIds.delete(id);
      clearTimeout(id);
    },
    setInterval: (fn: any, ms?: number) => {
      const id = setInterval(fn, Math.min(Number(ms) || 15, 25));
      (id as any)?.unref?.();
      intervalIds.add(id);
      return id;
    },
    clearInterval: (id: any) => {
      intervalIds.delete(id);
      clearInterval(id);
    },
  };
  sandbox.self = sandbox;

  BG_SCRIPT.runInNewContext(sandbox);

  const harness: BgHarness = {
    bug,
    tabs,
    hubInbound,
    tickCountByTab,
    lastInFlightReq: null,
    unhandledErrors,
    sendFromHub: async (frame: any) => {
      if (!activeSocket || typeof activeSocket.onmessage !== "function") return;
      try {
        await activeSocket.onmessage({ data: JSON.stringify(frame) });
      } catch (err: any) {
        unhandledErrors.push(err instanceof Error ? err.message : String(err));
      }
      await new Promise((r) => setTimeout(r, 35));
    },
    cleanup: () => {
      for (const id of intervalIds) clearInterval(id);
      for (const id of timeoutIds) clearTimeout(id);
      intervalIds.clear();
      timeoutIds.clear();
    },
  };

  return harness;
}

const bgHost = host<BgHarness, Act, unknown, BgSnap>({
  open: async (ctx) => {
    const h = createBgHarness(ctx?.bug ?? null);
    await new Promise((r) => setTimeout(r, 40));
    await h.sendFromHub({ type: "probe" });
    return h;
  },
  act: async (h, a) => {
    if (a.op === "hubSubmit") {
      const reqId = `req_${h.hubInbound.length + 1}`;
      const expectedTabId = a.targetTabId ?? (a.provider === "gemini" ? 30 : 20);
      await h.sendFromHub({
        type: "submit_prompt",
        requestId: reqId,
        provider: a.provider,
        ...(a.targetTabId ? { targetTabId: a.targetTabId } : {}),
        text: "Hello",
      });
      h.lastInFlightReq = { requestId: reqId, provider: a.provider, tabId: expectedTabId };
      return { reqId, tabInFlight: h.tabs.get(expectedTabId)?.inFlightReqId === reqId };
    }

    if (a.op === "hubReconcileRunning") {
      if (!h.lastInFlightReq) return { noop: true };
      const beforeInbound = h.hubInbound.length;
      const beforeTicks = h.tickCountByTab.get(h.lastInFlightReq.tabId) || 0;
      await h.sendFromHub({
        type: "reconcile_request",
        requestId: h.lastInFlightReq.requestId,
        provider: h.lastInFlightReq.provider,
        targetTabId: h.lastInFlightReq.tabId,
      });
      await new Promise((r) => setTimeout(r, 65));
      const newFrames = h.hubInbound.slice(beforeInbound);
      const bogusMissing = newFrames.some(
        (f) => f.type === "reconcile_missing" && f.requestId === h.lastInFlightReq?.requestId
      );
      const afterTicks = h.tickCountByTab.get(h.lastInFlightReq.tabId) || 0;
      return {
        bogusMissing,
        tickerResumed: afterTicks > beforeTicks,
        unhandledErrors: [...h.unhandledErrors],
      };
    }

    if (a.op === "hubExtractHistory") {
      const ctlId = `ctl_${h.hubInbound.length + 1}`;
      await h.sendFromHub({
        type: "control_command",
        requestId: ctlId,
        action: "extract_session_history",
        provider: "aistudio",
        ...(a.includeUrl ? { url: SHARED_APP_URL } : {}),
        ...(a.explicitTargetTabId ? { targetTabId: a.explicitTargetTabId } : {}),
      });
      const res = h.hubInbound.find((f) => f.type === "control_result" && f.requestId === ctlId);
      return {
        ok: Boolean(res?.ok),
        error: res?.error || "",
        turnCount: Array.isArray(res?.turns) ? res.turns.length : 0,
        model: res?.model || "",
      };
    }

    return {};
  },
  observe: (h) => ({
    hasInFlight: Boolean(h.lastInFlightReq),
    unhandledErrorCount: h.unhandledErrors.length,
    firstUnhandledError: h.unhandledErrors[0] || "",
  }),
  close: (h) => {
    h.cleanup();
  },
});

export default test<Act, Record<string, never>, { bg: typeof bgHost }>({
  id: "bridge-background-sw",
  bug: "pick-first-duplicate-tab",
  maxSteps: 8,
  hosts: { bg: bgHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.bg;
    const out: Choice<Act>[] = [
      choice<Act>({ op: "hubSubmit", provider: "aistudio" }, 2),
      choice<Act>({ op: "hubSubmit", provider: "gemini", targetTabId: 30 }, 2),
      choice<Act>({ op: "hubExtractHistory", includeUrl: true }, 2),
      choice<Act>({ op: "hubExtractHistory", includeUrl: false }, 2),
      choice<Act>({ op: "hubExtractHistory", includeUrl: false, explicitTargetTabId: 20 }),
    ];
    if (s.hasInFlight) {
      out.push(choice<Act>({ op: "hubReconcileRunning" }, 3));
    }
    return out;
  },
  act(w, a) {
    w.hosts.bg.send(a);
  },
  reply(_w, sent, rawReply) {
    if (sent.action.op === "hubReconcileRunning") {
      const r = rawReply as {
        noop?: boolean;
        bogusMissing?: boolean;
        tickerResumed?: boolean;
        unhandledErrors?: string[];
      };
      if (!r.noop) {
        assert(
          !r.unhandledErrors || r.unhandledErrors.length === 0,
          "reconcile-running-never-throws-reference-error",
          `handleReconcileRequest threw: ${(r.unhandledErrors || []).join("; ")}`
        );
        assert(!r.bogusMissing, "reconcile-running-never-emits-false-missing");
        assert(Boolean(r.tickerResumed), "reconcile-running-restarts-keepalive-ticker");
      }
    }
    if (sent.action.op === "hubExtractHistory") {
      const r = rawReply as { ok: boolean; error: string; turnCount: number; model: string };
      assert(r.ok, "extract-history-succeeds-with-or-without-url", `extract_session_history failed: ${r.error}`);
      expect(r.turnCount, "extract-history-prefers-dedicated-worker-over-stale-duplicate").toEqual(60);
      expect(r.model, "extract-history-reads-worker-tab-model").toEqual("Gemini 4 Carbon");
    }
  },
  check(w) {
    const s = w.snapshots.bg;
    expect(s.unhandledErrorCount, "zero-unhandled-sw-errors").toEqual(0);
  },
});
