import { assert, choice, expect, g, generated, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  normalizeExtractedDomTurns,
  normalizeToolArgumentsAgainstSchema,
  parseMcpCallBlocks,
  stripMcpCallBlocks,
} from "../src/orchestrator.mjs";

const BRIDGE_HDR_OPEN = "[MCP Bridge " + "Instructions]";
const BRIDGE_HDR_CLOSE = "[/MCP Bridge " + "Instructions]";
const CALL_OPEN = "@@MCP-" + "CALL@@";
const CALL_CLOSE = "@@END-MCP-" + "CALL@@";
const RES_OPEN = "@@MCP-" + "RESULT@@";
const RES_CLOSE = "@@END-MCP-" + "RESULT@@";

type Act =
  | {
      op: "parseCall";
      outerFence: boolean;
      innerCodeFence: boolean;
      trailingComma: boolean;
      commentNoise: boolean;
      unescapedInnerQuote: boolean;
      shorthandSep: "none" | "dot" | "colon";
      proseLead: string;
    }
  | {
      op: "parseTruncated";
      cutAt: number;
    }
  | {
      op: "appendDomExchange";
      withBootstrap: boolean;
      truncatedResult: boolean;
      hasEmbeddedFenceArg: boolean;
    }
  | {
      op: "normalizeSchemaArgs";
      kind: "read_file" | "run_command";
    };

interface ParserApp {
  bug: string | null;
  rawTurns: { role: "user" | "assistant"; text: string; thought?: string }[];
  expectedUserPrompts: string[];
  expectedToolIds: string[];
}

interface Snap {
  normalizedUserCount: number;
  normalizedToolCount: number;
  leakedHeaderInUser: boolean;
  missingLinkedArgs: number;
}

const protocolHost = host<ParserApp, Act, unknown, Snap>({
  open: (ctx) => ({
    bug: ctx?.bug ?? null,
    rawTurns: [],
    expectedUserPrompts: [],
    expectedToolIds: [],
  }),
  act: (app, a) => {
    if (a.op === "parseCall") {
      let contentVal = a.innerCodeFence
        ? "# Guide\n```ts\nconst url = \"https://example.com // keep\";\n```\nDone, ok."
        : "line1 // not-a-comment /* keep */";
      if (a.unescapedInnerQuote) {
        contentVal = 'tools["demo"].search';
      }
      const id = "c1";
      const srv = "executor";
      const tool = "write_doc";
      const toolField =
        a.shorthandSep === "dot"
          ? `"tool": "${srv}.${tool}"`
          : a.shorthandSep === "colon"
          ? `"tool": "${srv}:${tool}"`
          : `"server": "${srv}", "tool": "${tool}"`;

      const jsonValueStr = a.unescapedInnerQuote
        ? `"${contentVal}"`
        : JSON.stringify(contentVal);
      const comma = a.trailingComma ? "," : "";
      const comment = a.commentNoise ? " // trailing comment\n/* block */" : "";
      let body = `{ "id": "${id}", ${toolField}, "arguments": { "text": ${jsonValueStr}${comma} }${comma} }${comment}`;
      if (app.bug === "drop-fence-escape" && a.innerCodeFence) {
        // Planted bug simulation: corrupt inner code fence stripping
        body = "const broken = true;";
      }
      if (a.outerFence) {
        body = "```json\n" + body + "\n```";
      }
      const raw = `${a.proseLead ? a.proseLead + "\n\n" : ""}${CALL_OPEN}\n${body}\n${CALL_CLOSE}`;
      const calls = parseMcpCallBlocks(raw);
      const stripped = stripMcpCallBlocks(raw);
      return { calls, stripped, expectedText: contentVal, expectedLead: a.proseLead.trim() };
    }

    if (a.op === "parseTruncated") {
      const full = `{"id":"c9","server":"executor","tool":"search","arguments":{"query":"status"}}`;
      const sliceLen = Math.max(4, Math.min(full.length - 2, a.cutAt));
      const raw = `Checking status now:\n${CALL_OPEN}\n${full.slice(0, sliceLen)}`;
      const calls = parseMcpCallBlocks(raw);
      const stripped = stripMcpCallBlocks(raw);
      return { calls, stripped };
    }

    if (a.op === "normalizeSchemaArgs") {
      if (a.kind === "read_file") {
        const schema = {
          type: "object",
          properties: { Path: { type: "string" }, StartLine: { type: "integer" }, EndLine: { type: "integer" } },
          required: ["Path"],
          additionalProperties: false,
        };
        const out = normalizeToolArgumentsAgainstSchema(
          { filePath: "D:/repo/main.rs", startLine: 10, endLine: 80, toolSummary: "Read slice" },
          schema,
          "gemini-workspace"
        );
        return { kind: "read_file", out };
      }
      const schema = {
        type: "object",
        properties: {
          CommandLine: { type: "string" },
          WaitMsBeforeAsync: { type: "integer" },
          toolSummary: { type: "string" },
        },
        required: ["CommandLine", "WaitMsBeforeAsync", "toolSummary"],
        additionalProperties: false,
      };
      const out = normalizeToolArgumentsAgainstSchema(
        { cmd: "gh run view 123", Cwd: "D:\\Workspace\\Conduit", wait_ms_before_async: 5000, summary: "Check CI" },
        schema,
        "gemini-workspace"
      );
      return { kind: "run_command", out };
    }

    // appendDomExchange
    const idx = app.expectedUserPrompts.length + 1;
    const userPrompt = `Fix issue #${idx}`;
    app.expectedUserPrompts.push(userPrompt);
    const rawUser = a.withBootstrap
      ? `${BRIDGE_HDR_OPEN}\nTools list\n${BRIDGE_HDR_CLOSE}\n\nUser request:\n${userPrompt}`
      : userPrompt;
    app.rawTurns.push({ role: "user", text: rawUser });

    const callId = `call_${idx}`;
    app.expectedToolIds.push(callId);
    const argPayload = a.hasEmbeddedFenceArg
      ? { Path: `D:/file_${idx}.md`, Content: "```js\nreturn 42;\n```" }
      : { Path: `D:/file_${idx}.txt`, Content: "hello" };
    app.rawTurns.push({
      role: "assistant",
      text: `${CALL_OPEN}\n${JSON.stringify({
        id: callId,
        server: "gemini-workspace",
        tool: "write_file",
        arguments: argPayload,
      })}\n${CALL_CLOSE}`,
      thought: `Thinking step ${idx}`,
    });

    const resultJson = JSON.stringify({
      id: callId,
      server: "gemini-workspace",
      tool: "write_file",
      ok: true,
      durationMs: 12,
      result: "Written successfully " + "x".repeat(40),
    });
    const rawRes = a.truncatedResult
      ? `${RES_OPEN}\n${resultJson.slice(0, resultJson.length - 8)}`
      : `${RES_OPEN}\n${resultJson}\n${RES_CLOSE}`;
    app.rawTurns.push({ role: "user", text: rawRes });
    app.rawTurns.push({ role: "assistant", text: `Completed #${idx}.` });
    return { callId };
  },
  observe: (app) => {
    const { messages } = normalizeExtractedDomTurns(app.rawTurns);
    const users = messages.filter((m: any) => m.role === "user");
    const tools = messages.filter((m: any) => m.role === "tool");
    const leakedHeaderInUser = users.some(
      (u: any) =>
        String(u.content).includes(BRIDGE_HDR_OPEN) ||
        String(u.content).includes(RES_OPEN) ||
        /^User request:/i.test(String(u.content))
    );
    const missingLinkedArgs = tools.filter(
      (t: any) => !t.meta?.arguments || typeof t.meta.arguments.Path !== "string"
    ).length;
    return {
      normalizedUserCount: users.length,
      normalizedToolCount: tools.length,
      leakedHeaderInUser,
      missingLinkedArgs,
    };
  },
});

export default test<Act, Record<string, never>, { proto: typeof protocolHost }>({
  id: "bridge-parser-protocol",
  bug: "drop-fence-escape",
  maxSteps: 14,
  hosts: { proto: protocolHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      generated(
        "parseCall",
        g.object({
          op: g.constant("parseCall" as const),
          outerFence: g.bool(),
          innerCodeFence: g.bool(),
          trailingComma: g.bool(),
          commentNoise: g.bool(),
          unescapedInnerQuote: g.bool(),
          shorthandSep: g.element(["none", "dot", "colon"] as const),
          proseLead: g.element(["", "Let me update that markdown file:"] as const),
        }),
        3
      ),
      generated(
        "parseTruncated",
        g.object({
          op: g.constant("parseTruncated" as const),
          cutAt: g.int(6, 55),
        })
      ),
      generated(
        "appendDomExchange",
        g.object({
          op: g.constant("appendDomExchange" as const),
          withBootstrap: g.bool(),
          truncatedResult: g.bool(),
          hasEmbeddedFenceArg: g.bool(),
        }),
        2
      ),
      generated(
        "normalizeSchemaArgs",
        g.object({
          op: g.constant("normalizeSchemaArgs" as const),
          kind: g.element(["read_file", "run_command"] as const),
        })
      ),
    ];
  },
  act(w, a) {
    w.hosts.proto.send(a);
  },
  reply(_w, sent, rawReply) {
    if (sent.action.op === "parseCall") {
      const r = rawReply as {
        calls: any[];
        stripped: string;
        expectedText: string;
        expectedLead: string;
      };
      expect(r.calls.length, "call-count-exact").toEqual(1);
      assert(Boolean(r.calls[0]?.ok), "call-parsed-ok", JSON.stringify(r.calls[0]));
      expect(r.calls[0].server, "call-server").toEqual("executor");
      expect(r.calls[0].tool, "call-tool").toEqual("write_doc");
      expect(r.calls[0].arguments?.text, "call-arg-preserved").toEqual(r.expectedText);
      assert(!r.stripped.includes(CALL_OPEN), "strip-removes-open-marker");
      assert(!r.stripped.includes(CALL_CLOSE), "strip-removes-close-marker");
      if (r.expectedLead.length > 3) {
        expect(r.stripped, "strip-preserves-lead-prose").toEqual(r.expectedLead);
      }
    } else if (sent.action.op === "parseTruncated") {
      const r = rawReply as { calls: any[]; stripped: string };
      expect(r.calls.length, "truncated-never-silently-empty").toEqual(1);
      assert(r.calls[0].ok === false, "truncated-flagged-invalid");
      assert(!r.stripped.includes(CALL_OPEN), "truncated-stripped-from-prose");
    } else if (sent.action.op === "normalizeSchemaArgs") {
      const r = rawReply as { kind: string; out: any };
      if (r.kind === "read_file") {
        expect(r.out, "schema-remaps-read-file-aliases-and-strips-extras").toEqual({
          Path: "D:/repo/main.rs",
          StartLine: 10,
          EndLine: 80,
        });
      } else {
        expect(r.out.WaitMsBeforeAsync, "schema-remaps-wait-ms").toEqual(5000);
        expect(r.out.toolSummary, "schema-remaps-summary").toEqual("Check CI");
        assert(
          String(r.out.CommandLine || "").includes("Set-Location 'D:\\Workspace\\Conduit'; gh run view 123"),
          "schema-folds-cwd-into-commandline"
        );
        assert(!("Cwd" in r.out), "schema-strips-unallowed-cwd-key");
      }
    }
  },
  check(w) {
    const snap = w.snapshots.proto;
    const app = w.apps.proto;
    assert(!snap.leakedHeaderInUser, "no-bridge-header-leak-in-user-turns");
    expect(snap.normalizedUserCount, "synced-user-turn-count").toEqual(app.expectedUserPrompts.length);
    expect(snap.normalizedToolCount, "synced-tool-turn-count").toEqual(app.expectedToolIds.length);
    expect(snap.missingLinkedArgs, "all-synced-tools-keep-linked-arguments").toEqual(0);
  },
});
