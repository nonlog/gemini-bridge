# AGENTS.md — Gemini Bridge

## Core Invariants (Do Not Break)
1. **Keep the Wire Contract Synchronized**: Any change to WebSocket message shapes, `/api/control` actions, `reconcile_request`, or `@@MCP-CALL@@` / `@@MCP-RESULT@@` fences MUST update `SPEC.md`, `extension/`, and `hub/` together.
2. **Zero Build Step for `extension/`**: Keep `extension/` plain readable ES2022 JS so Chrome can load `extension/` directly via *Load unpacked* without bundlers. Never commit `extension/local-config.js`.
3. **Zero External NPM Runtime Dependencies for `hub/`**: Target Node.js 22.5+ / 24+ / 26+ built-ins (`node:http`, `node:crypto`, `node:sqlite`, global `fetch`).
4. **Preserve Google Account Index (`/u/<n>`)**: When navigating Chrome tabs between `/apps` and `/prompts/new_chat`, always preserve the active `/u/<n>` path prefix (cached across Service Worker restarts) so multi-account Chrome profiles stay on the user's Google AI Ultra account.
5. **90s+ WS Reconnect Grace & Turn Reconciliation**: Never abort `activeRun` on transient MV3 Service Worker or Cloudflare Tunnel WS drops. Keep at least a 90s (`DEFAULT_RECONNECT_GRACE_MS = 120000`) grace window and reconcile via `reconcile_request` + `content.js` `recentCompletedTurns`.
6. **Non-Destructive DOM Masking**: Keep Angular DOM nodes attached in place (`[data-mcp-bridge-masked-host="1"]`) and skip `[data-mcp-bridge-mask="1"]` in `serializeDomToMarkdown` so native visual pills never corrupt `extractModelTurn`.
7. **DOM Size & Loop Exhaustion Guards**: Truncate individual MCP tool outputs above 12,000 characters and run an automatic no-tool Chinese synthesis turn when `maxToolRounds` (default `25`) is reached.

## Validation Commands
```powershell
node --check extension/background.js
node --check extension/content.js
node --check extension/popup.js
node --check hub/src/server.mjs
node --check hub/src/orchestrator.mjs
node --check hub/src/db.mjs
node --check hub/src/mcp-client.mjs
node --check hub/src/ws.mjs
node --check hub/public/app.js
node hub/scripts/self-test.mjs
```
