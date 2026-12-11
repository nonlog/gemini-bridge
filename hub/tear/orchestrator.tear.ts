import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { BridgeDb } from "../src/db.mjs";
import { BridgeOrchestrator } from "../src/orchestrator.mjs";

const CALL_OPEN = "@@MCP-" + "CALL@@";
const CALL_CLOSE = "@@END-MCP-" + "CALL@@";

type Act =
  | { op: "startRun"; convKey: "aistudio" | "gemini"; fromNativeTab: boolean }
  | { op: "extCompleteTools" }
  | { op: "extCompleteFinal" }
  | { op: "extTimeoutAfterDomToolCall" }
  | { op: "resumeContinue" }
  | { op: "enqueueQueue"; convKey: "aistudio" | "gemini" }
  | { op: "enqueueSteer"; convKey: "aistudio" | "gemini" }
  | { op: "cancelRun" }
  | { op: "wsDrop" }
  | { op: "wsReconnect" };

interface OrchHarness {
  bug: string | null;
  db: any;
  orch: any;
  convs: { aistudio: string; gemini: string };
  extConnected: boolean;
  inFlightSubmits: {
    requestId: string;
    provider: string;
    targetTabId: number | null;
    text: string;
  }[];
  reconcileFrames: {
    requestId: string;
    provider?: string;
    targetTabId?: number | null;
  }[];
  domTurnsByProvider: Record<
    string,
    { role: "user" | "assistant"; text: string; thought?: string }[]
  >;
  unexecutedDomCallId: string | null;
  unexecutedDomConvId: string | null;
  executedMcpCallIds: string[];
  cancelledRequestIds: Set<string>;
  backgroundPromises: Promise<unknown>[];
}

interface OrchSnap {
  hasActiveRun: boolean;
  inFlightCount: number;
  queuedCount: number;
  steerCount: number;
  extConnected: boolean;
  hasUnexecutedDomCall: boolean;
  missingProviderOnReconcile: boolean;
  orphanedQueueWhenIdle: boolean;
  queueLostFromCheckpoint: boolean;
  continueDroppedDomToolCall: boolean;
}

const flushAsync = async (ms = 220) => {
  await new Promise((r) => setTimeout(r, ms));
};

const orchHost = host<OrchHarness, Act, unknown, OrchSnap>({
  open: (ctx) => {
    const db = new BridgeDb(":memory:");
    const cStudio = db.createConversation({
      title: "Studio Build",
      provider: "aistudio",
      mode: "apps",
      aistudio_url: "https://aistudio.google.com/u/1/apps/d2a65b3b-3934-4912-847c-4b9b78cf5b5b",
    });
    const cGemini = db.createConversation({
      title: "Gemini Chat",
      provider: "gemini",
      mode: "chat",
      aistudio_url: "https://gemini.google.com/u/1/app/abc123def456",
    });

    const mcpPool = {
      getAllToolsByServer: () => [
        {
          name: "executor",
          tools: [
            {
              name: "ping",
              description: "Ping check",
              inputSchema: { type: "object", properties: { tag: { type: "string" } } },
            },
          ],
        },
      ],
      getMentionCatalog: () => [],
      callTool: async (_srv: string, _tool: string, args: any) => {
        if (args?.callTag) {
          app.executedMcpCallIds.push(String(args.callTag));
        }
        return { content: [{ type: "text", text: JSON.stringify({ pong: true, args }) }] };
      },
    };

    const app: OrchHarness = {
      bug: ctx?.bug ?? null,
      db,
      orch: null,
      convs: { aistudio: cStudio.id, gemini: cGemini.id },
      extConnected: true,
      inFlightSubmits: [],
      reconcileFrames: [],
      domTurnsByProvider: { aistudio: [], gemini: [] },
      unexecutedDomCallId: null,
      unexecutedDomConvId: null,
      executedMcpCallIds: [],
      cancelledRequestIds: new Set(),
      backgroundPromises: [],
    };

    const orch = new BridgeOrchestrator({
      db,
      mcpPool,
      reconnectGraceMs: 60_000,
      queueDrainDelayMs: 5,
      autoHealDelayMs: 6,
      maxAutoHealAttempts: 2,
      getExtensionState: () => ({
        connected: app.extConnected,
        provider: "aistudio",
        ready: true,
        url: "https://aistudio.google.com/u/1/apps/d2a65b3b-3934-4912-847c-4b9b78cf5b5b",
        mode: "apps",
        providers: {
          aistudio: {
            provider: "aistudio",
            tabId: 101,
            ready: true,
            mode: "apps",
            url: "https://aistudio.google.com/u/1/apps/d2a65b3b-3934-4912-847c-4b9b78cf5b5b",
          },
          gemini: {
            provider: "gemini",
            tabId: 202,
            ready: true,
            mode: "chat",
            url: "https://gemini.google.com/u/1/app/abc123def456",
          },
        },
      }),
      broadcastToClients: () => {},
      sendToExtension: (frame: any) => {
        if (!app.extConnected) return false;
        if (frame.type === "submit_prompt") {
          const prov = frame.provider || "aistudio";
          if (app.unexecutedDomConvId && app.convs[prov as "aistudio" | "gemini"] === app.unexecutedDomConvId) {
            app.unexecutedDomCallId = null;
            app.unexecutedDomConvId = null;
          }
          app.domTurnsByProvider[prov].push({ role: "user", text: String(frame.text || "") });
          app.inFlightSubmits.push({
            requestId: frame.requestId,
            provider: prov,
            targetTabId: typeof frame.targetTabId === "number" ? frame.targetTabId : null,
            text: String(frame.text || ""),
          });
          return true;
        }
        if (frame.type === "reconcile_request") {
          const recorded =
            app.bug === "drop-reconcile-provider"
              ? { requestId: frame.requestId }
              : {
                  requestId: frame.requestId,
                  provider: frame.provider,
                  targetTabId: frame.targetTabId ?? null,
                };
          app.reconcileFrames.push(recorded);
          return true;
        }
        if (frame.type === "cancel_turn") {
          if (frame.requestId) app.cancelledRequestIds.add(String(frame.requestId));
          app.inFlightSubmits = app.inFlightSubmits.filter((x) => x.requestId !== frame.requestId);
          return true;
        }
        if (frame.type === "control_command") {
          const prov = frame.provider || "aistudio";
          setTimeout(() => {
            if (frame.action === "extract_session_history") {
              orch.onControlResult({
                requestId: frame.requestId,
                ok: true,
                provider: prov,
                turns: [...(app.domTurnsByProvider[prov] || [])],
              });
            } else {
              orch.onControlResult({ requestId: frame.requestId, ok: true });
            }
          }, 2);
          return true;
        }
        return true;
      },
    });

    app.orch = orch;
    return app;
  },
  act: async (app, a) => {
    const { orch } = app;
    if (a.op === "startRun") {
      const convId = app.convs[a.convKey];
      const opts = a.fromNativeTab
        ? { fromNativeTab: true, targetTabId: a.convKey === "gemini" ? 777 : 555 }
        : {};
      if (orch.getActiveRun()) {
        return { rejectedBusy: true };
      }
      const p = orch.runUserMessage(convId, "Run check", opts).catch(() => {});
      app.backgroundPromises.push(p);
      await flushAsync(20);
      return { started: true };
    }

    if (a.op === "extCompleteTools") {
      const sub = app.inFlightSubmits.shift();
      if (!sub) return { noop: true };
      const tag = `tool_${sub.requestId.slice(-6)}`;
      const fullText = `${CALL_OPEN}\n${JSON.stringify({
        id: "c1",
        server: "executor",
        tool: "ping",
        arguments: { callTag: tag },
      })}\n${CALL_CLOSE}`;
      app.domTurnsByProvider[sub.provider].push({ role: "assistant", text: fullText });
      orch.onExtensionComplete({
        requestId: sub.requestId,
        provider: sub.provider,
        fullText,
        thoughtText: "",
        durationMs: 120,
      });
      await flushAsync(25);
      return { completedTools: tag };
    }

    if (a.op === "extCompleteFinal") {
      const sub = app.inFlightSubmits.shift();
      if (!sub) return { noop: true };
      const fullText = "All checks passed cleanly.";
      app.domTurnsByProvider[sub.provider].push({ role: "assistant", text: fullText });
      orch.onExtensionComplete({
        requestId: sub.requestId,
        provider: sub.provider,
        fullText,
        thoughtText: "Done",
        durationMs: 90,
      });
      await flushAsync(25);
      return { completedFinal: true };
    }

    if (a.op === "extTimeoutAfterDomToolCall") {
      const sub = app.inFlightSubmits.shift();
      if (!sub) return { noop: true };
      const isSynthesisTurn = sub.text.includes("[MCP Bridge Notice: Max Tool Rounds Reached]");
      const convId = app.convs[sub.provider as "aistudio" | "gemini"];
      // AI Studio DOM already finished emitting @@MCP-CALL@@ (or synthesis prose) while turn_error fired:
      // v3.12.3 BridgeOrchestrator must autonomously adopt & recover without stopping or requiring manual "继续"!
      const domCallTag = `dom_unexec_${sub.requestId.slice(-6)}`;
      const fullText = isSynthesisTurn
        ? `Final synthesis summary (${domCallTag})`
        : `${CALL_OPEN}\n${JSON.stringify({
            id: "c_dom",
            server: "executor",
            tool: "ping",
            arguments: { callTag: domCallTag },
          })}\n${CALL_CLOSE}`;
      app.domTurnsByProvider[sub.provider].push({ role: "assistant", text: fullText });
      orch.onExtensionError({
        requestId: sub.requestId,
        provider: sub.provider,
        error: "AI Studio finished with an empty response (possible transient hiccup or rate limit).",
      });
      await flushAsync(85);
      if (!app.extConnected) {
        return { deferredWhileOffline: true };
      }
      if (app.cancelledRequestIds.has(sub.requestId)) {
        return { cancelledConcurrently: true };
      }
      if (isSynthesisTurn) {
        const msgs = app.db.getMessages(convId);
        const lastMsg = msgs[msgs.length - 1];
        const autoHealed = Boolean(
          lastMsg && !lastMsg.meta?.isError && String(lastMsg.content || "").includes(domCallTag)
        );
        return { timedOutWithDomCall: domCallTag, isSynthesisTurn: true, autoHealed };
      }
      const autoHealed = app.executedMcpCallIds.includes(domCallTag);
      return { timedOutWithDomCall: domCallTag, autoHealed };
    }

    if (a.op === "resumeContinue") {
      const convId = app.unexecutedDomConvId;
      if (!convId || orch.getActiveRun() || !app.extConnected) return { noop: true };
      const expectedTag = app.unexecutedDomCallId;
      const p = orch.runUserMessage(convId, "继续").catch(() => {});
      app.backgroundPromises.push(p);
      await flushAsync(60);
      if (!app.extConnected) {
        // Concurrent wsDrop in the same round paused the control/turn inside reconnect grace window
        return { noop: true };
      }
      // If the orchestrator recovered and executed the pending DOM tool call, it now submits @@MCP-RESULT@@
      const recovered = Boolean(expectedTag && app.executedMcpCallIds.includes(expectedTag));
      if (!recovered) {
        return { recovered: false, expectedTag };
      }
      app.unexecutedDomCallId = null;
      app.unexecutedDomConvId = null;
      return { recovered: true, expectedTag };
    }

    if (a.op === "enqueueQueue") {
      const res = orch.enqueueMidRunMessage(app.convs[a.convKey], "Queued follow-up", "queue");
      // If idle when enqueued or right after, allow queue drain
      if (!orch.getActiveRun()) {
        orch._drainNextQueuedRun();
      }
      await flushAsync(20);
      return { queuedId: res.id };
    }

    if (a.op === "enqueueSteer") {
      const res = orch.enqueueMidRunMessage(app.convs[a.convKey], "Steer hint", "steer");
      await flushAsync(10);
      return { mode: res.mode };
    }

    if (a.op === "cancelRun") {
      const activeReqId = orch.getActiveRun()?.requestId;
      if (activeReqId) app.cancelledRequestIds.add(String(activeReqId));
      const cancelled = orch.cancelActiveRun();
      await flushAsync(25);
      return { cancelled };
    }

    if (a.op === "wsDrop") {
      if (!app.extConnected) return { noop: true };
      app.extConnected = false;
      orch.onExtensionSocketClosed(60_000);
      await flushAsync(10);
      return { dropped: true };
    }

    if (a.op === "wsReconnect") {
      app.extConnected = true;
      orch.onExtensionReconnected({ connected: true });
      await flushAsync(20);
      return { reconnected: true };
    }

    return {};
  },
  observe: (app) => {
    const active = app.orch.getActiveRun();
    const q = app.orch.getQueueSnapshot();
    const cp = app.db.getActiveRunCheckpoint?.() || null;

    // Check 1: Every reconcile_request must carry provider (and targetTabId when the pending submit had one)
    let missingProviderOnReconcile = false;
    for (const rf of app.reconcileFrames) {
      const matchingSubmit = app.inFlightSubmits.find((s) => s.requestId === rf.requestId);
      if (!rf.provider) {
        missingProviderOnReconcile = true;
      } else if (matchingSubmit && matchingSubmit.targetTabId && rf.targetTabId !== matchingSubmit.targetTabId) {
        missingProviderOnReconcile = true;
      }
    }

    // Check 2: If no activeRun is running and extension is connected, queued messages must NEVER stay stranded!
    const orphanedQueueWhenIdle = !active && app.extConnected && q.queued.length > 0;

    // Check 3: If items remain in pendingQueue when activeRun is null, checkpoint must not have wiped them to null
    const queueLostFromCheckpoint =
      !active && q.queued.length > 0 && (!cp || !Array.isArray(cp.pendingQueue) || cp.pendingQueue.length === 0);

    return {
      hasActiveRun: Boolean(active),
      inFlightCount: app.inFlightSubmits.length,
      queuedCount: q.queued.length,
      steerCount: q.steers.length,
      extConnected: app.extConnected,
      hasUnexecutedDomCall: Boolean(app.unexecutedDomCallId && !active && app.extConnected),
      missingProviderOnReconcile,
      orphanedQueueWhenIdle,
      queueLostFromCheckpoint,
      continueDroppedDomToolCall: false,
    };
  },
  close: async (app) => {
    app.orch.cancelActiveRun();
    app.inFlightSubmits = [];
    await flushAsync(30);
    app.db.close?.();
  },
});

export default test<Act, Record<string, never>, { orch: typeof orchHost }>({
  id: "bridge-orchestrator",
  bug: "drop-reconcile-provider",
  maxSteps: 10,
  concurrency: 2,
  hosts: { orch: orchHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.orch;
    const out: Choice<Act>[] = [
      choice<Act>({ op: "startRun", convKey: "aistudio", fromNativeTab: false }, 2),
      choice<Act>({ op: "startRun", convKey: "gemini", fromNativeTab: true }, 2),
      choice<Act>({ op: "enqueueQueue", convKey: "aistudio" }),
      choice<Act>({ op: "enqueueSteer", convKey: "aistudio" }),
    ];
    if (s.inFlightCount > 0) {
      out.push(
        choice<Act>({ op: "extCompleteTools" }, 2),
        choice<Act>({ op: "extCompleteFinal" }, 2),
        choice<Act>({ op: "extTimeoutAfterDomToolCall" }, 2)
      );
    }
    if (s.hasActiveRun) {
      out.push(choice<Act>({ op: "cancelRun" }, 2));
    }
    if (s.hasUnexecutedDomCall) {
      out.push(choice<Act>({ op: "resumeContinue" }, 4));
    }
    if (s.extConnected) {
      out.push(choice<Act>({ op: "wsDrop" }));
    } else {
      out.push(choice<Act>({ op: "wsReconnect" }, 3));
    }
    return out;
  },
  act(w, a) {
    w.hosts.orch.send(a);
  },
  reply(_w, sent, rawReply) {
    if (sent.action.op === "extTimeoutAfterDomToolCall") {
      const r = rawReply as {
        noop?: boolean;
        deferredWhileOffline?: boolean;
        cancelledConcurrently?: boolean;
        autoHealed?: boolean;
        timedOutWithDomCall?: string;
      };
      if (!r.noop && !r.deferredWhileOffline && !r.cancelledConcurrently) {
        assert(
          Boolean(r.autoHealed),
          "auto-heals-dom-tool-call-without-manual-continue",
          `Orchestrator stopped instead of auto-healing DOM tool call ${r.timedOutWithDomCall}`
        );
      }
    }
    if (sent.action.op === "resumeContinue") {
      const r = rawReply as { noop?: boolean; recovered?: boolean; expectedTag?: string };
      if (!r.noop) {
        assert(
          Boolean(r.recovered),
          "continue-recovers-unexecuted-dom-tool-call",
          `Sending "继续" after timeout did not recover unexecuted DOM tool call ${r.expectedTag}`
        );
      }
    }
  },
  check(w) {
    const s = w.snapshots.orch;
    assert(!s.missingProviderOnReconcile, "reconcile-preserves-provider-and-tab");
    assert(!s.orphanedQueueWhenIdle, "queue-never-orphaned-when-idle");
    assert(!s.queueLostFromCheckpoint, "checkpoint-preserves-queue");
  },
});
