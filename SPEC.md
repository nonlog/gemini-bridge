# AI Studio Remote Bridge — Architecture & Wire Contract (SPEC v1.1.0)

## 1. Goal & Boundaries
Use Google AI Studio web models (both **Playground/Chat** `/prompts/...` and **Build/Apps** `/apps/...`) from any desktop or mobile browser (Google AI Studio Material 3 shell + `tern`/`tagents` 3-layer worklog UI) — OR directly inside `aistudio.google.com` — while connecting **server-side** on US VPS to remote MCP servers (`executor` and `gemini-workspace`):
- **Zero 2API protocol reverse-engineering** (uses a real logged-in Chrome tab on home PC `Log`, preserving `/u/<index>` Google account routing and Google AI Ultra quota).
- **Zero local `npx` / `mcp-remote` proxy** (Hub speaks MCP Streamable HTTP + OAuth2/Bearer directly).
- **Lossless Long-Task Reliability** (120s WebSocket reconnect grace window, `reconcile_request` turn recovery, zero-drop SQLite `activeRun` checkpoint across Hub/extension restarts, mid-run `Steer` & `Queue`, fault-tolerant `parseMcpCallBlocks`, configurable `maxToolRounds = 50` with automatic final synthesis turn).
- **Authentic UI & Native DOM Masking** (Material 3 light/dark Studio shell, `tagents`-style collapsible `turn-work` / `thoughtPreview` / `step-group` / `usageFooter`, and non-destructive `MutationObserver` DOM masking + Temporary chat / legacy plugin detection on `aistudio.google.com`).

## 2. WebSocket Wire Protocol (`/ws/extension` & `/ws/client`)

### 2.1 Extension <-> Hub (`/ws/extension?token=<BRIDGE_TOKEN>`)
- **Extension -> Hub**
  - `hello` / `bridge_status`:
    ```json
    {
      "type": "bridge_status",
      "tabId": 123,
      "url": "https://aistudio.google.com/u/2/prompts/abc123",
      "title": "Google AI Studio",
      "accountPrefix": "/u/2",
      "mode": "chat",
      "model": "Gemini 4 Neon",
      "availableModels": ["Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Hydrogen", "Gemini 4 Argon", "Gemini 3.8 Flash"],
      "subMode": "Extra High",
      "availableSubModes": ["Extra High", "High", "Medium", "Low"],
      "nativeTools": { "googleSearch": true, "urlContext": false, "codeExecution": false },
      "temporaryChat": false,
      "legacyMcpDetected": false,
      "tokenCount": 14230,
      "tokenText": "14,230 / 1,048,576",
      "turnCount": 4,
      "directIntercept": true,
      "ready": true,
      "busy": false
    }
    ```
  - `ping`: `{ "type": "ping", "ts": 1765000000000 }` (every 20s)
  - `turn_stream`: `{ "type": "turn_stream", "requestId": "req-...", "phase": "thinking"|"streaming", "fullText": "...", "thoughtText": "...", "tokenCount": 14230, "tokenText": "...", "url": "..." }`
  - `turn_complete`: `{ "type": "turn_complete", "requestId": "req-...", "fullText": "...", "thoughtText": "...", "durationMs": 4200, "thoughtDurationMs": 1800, "tokenCount": 14230, "tokenText": "...", "url": "...", "model": "...", "subMode": "...", "nativeTools": {...}, "temporaryChat": false, "legacyMcpDetected": false, "turnCount": 5 }`
  - `turn_error`: `{ "type": "turn_error", "requestId": "req-...", "error": "..." }`
  - `reconcile_missing`: `{ "type": "reconcile_missing", "requestId": "req-..." }`
  - `control_result`: `{ "type": "control_result", "requestId": "ctl-...", "ok": true, "state": { ... }, "error": null }`
  - `native_user_submit`: `{ "type": "native_user_submit", "text": "...", "url": "...", "mode": "chat", "model": "..." }`
- **Hub -> Extension**
  - `pong`: `{ "type": "pong", "ts": 1765000000000 }`
  - `submit_prompt`: `{ "type": "submit_prompt", "requestId": "req-...", "text": "..." }`
  - `reconcile_request`: `{ "type": "reconcile_request", "requestId": "req-..." }`
  - `cancel_turn`: `{ "type": "cancel_turn", "requestId": "req-..." }`
  - `control_command`:
    - `switch_workspace_mode` (`targetMode: "chat"|"apps"`)
    - `new_aistudio_session` (`targetMode: "chat"|"apps"`)
    - `navigate_url` (`url`)
    - `select_model` (`model`)
    - `select_submode` (`subMode`: `"Extra High"` | `"High"` | `"Medium"` | `"Low"` in Chat; `"Max"` | `"Plan"` | `"Default"` in Build)
    - `set_native_tool` (`toolKey`: `"googleSearch"` | `"urlContext"` | `"codeExecution"`, `enabled`: boolean)
    - `disable_temporary_chat`
    - `set_direct_intercept` (`enabled`: boolean)
    - `reload_extension`
    - `probe`

### 2.2 Web/Mobile PWA <-> Hub (`/ws/client?token=<BRIDGE_TOKEN>`)
- `bridge_state` (version `1.1.0`, `extension`, `mcp`, `mcpServers`, `hubSettings`, `activeRun`)
- `hub_settings_updated` (`disabledMcpServers`, `disabledMcpTools`, `systemInstructions`, `maxToolRounds`, `foldFinishedWork`, `autoDisableTemporaryChat`)
- `bridge_reconnecting` / `bridge_reconnected`
- `conversation_updated` / `conversation_deleted`
- `run_started` / `stream_chunk` / `tool_running` / `synthesis_started` / `message_added` / `run_finished`

## 3. MCP Tool Call & Result Fences
```text
@@MCP-CALL@@
{"id":"c1","server":"my-mcp","tool":"search","arguments":{"query":"docs"}}
@@END-MCP-CALL@@
```
```text
@@MCP-RESULT@@
{"id":"c1","server":"executor","tool":"search","ok":true,"durationMs":412,"result":"..."}
@@END-MCP-RESULT@@
```
