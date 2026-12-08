# Gemini Bridge

Self-hosted remote MCP Hub, Material 3 PWA, and Chrome MV3 Extension for **Google AI Studio** (Playground & Build) and **Gemini Web**.

Use your existing Google AI Studio / Gemini Web browser session from desktop or mobile—with zero third-party API keys, zero reverse-engineered 2API risk, and full multi-round **Model Context Protocol (MCP)** tool orchestration.

## Key Features

- **AI Studio First + Gemini Web Support**: Seamlessly switch between **Playground (Chat)**, **Build (Apps)**, and **Gemini Web** with automatic multi-account `/u/<index>` routing and default account pinning.
- **Dynamic Remote MCP Management**: Add, edit, toggle, or remove remote MCP servers directly from **Run settings** with built-in **OAuth 2.1 PKCE**, Bearer token, or custom HTTP header authentication, plus per-tool granular switches.
- **Resilient Tool-Loop Orchestrator**:
  - 120s WebSocket disconnect grace window with page-level `reconcile_request` recovery.
  - Fault-tolerant `@@MCP-CALL@@` JSON parser (handles trailing commas, nested fences, multi-object blocks, and unescaped quotes/backslashes).
  - Configurable max tool rounds with automatic synthesis wrap-up.
  - Optional **Gemini Web native MCP priority** (`GEMINI_NATIVE_MCP_SERVERS`) so native server-side connectors consume 1x prompt quota.
- **Google Material 3 + Folded Worklog UI**:
  - Adaptive Light/Dark theme (follows system preference by default), mobile-friendly responsive drawers, and interactive turn timeline.
  - Collapsible 3-layer worklog (`Worked for … · N steps · M thoughts`) with live thought streaming and grouped tool steps.
  - Upward-anchored `@` mention autocomplete menu (`All | Skills | Connectors`) with touch scrolling and per-turn MCP auto-enable.
  - Image & file attachment upload (`+`, clipboard paste, drag & drop) forwarded directly into the active browser composer.
- **Zero Build Dependencies**:
  - `hub/` runs on built-in **Node.js 22.5+** APIs (`node:http`, `node:sqlite`, `node:crypto`, native `fetch`) with zero npm runtime dependencies.
  - `extension/` is plain ES2022 Chrome MV3 JavaScript—load unpacked directly without bundlers.

## Architecture

```
Mobile / Desktop Browser (M3 PWA)
        │  HTTPS + WebSocket (/ws/client)
        ▼
  Gemini Bridge Hub (Node.js + SQLite) ──► Remote MCP Servers (OAuth 2.1 / Bearer / Headers)
        ▲  Outbound WebSocket (/ws/extension, 120s reconnect grace)
        │
Chrome MV3 Extension (Desktop Chrome) ──► Google AI Studio & Gemini Web Tabs
```

## Quick Start

### 1. Start the Hub

Requires **Node.js >= 22.5.0** (for built-in `node:sqlite`).

```bash
cd hub
cp .env.example .env
# Edit .env (recommended: set BRIDGE_TOKEN for public deployments)
npm start
```

Open `http://127.0.0.1:8787` in your browser.

### 2. Load the Chrome Extension

1. Open `chrome://extensions/` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` directory.
3. Click the **Gemini Bridge** extension icon, enter your Hub WebSocket URL (e.g. `ws://127.0.0.1:8787/ws/extension` or `wss://your-domain.example.com/ws/extension`) and matching `BRIDGE_TOKEN`, then click **Save & Reconnect**.
4. Open **Run settings** in the Web UI and click `+` under **MCP servers** to connect any remote MCP server.

### 3. Deploy to a VPS (Optional)

Run `node --no-warnings src/server.mjs` behind a reverse proxy (Caddy, Nginx, or Cloudflare Tunnel) with WebSocket upgrade enabled, set `DATA_DIR` for persistent SQLite/uploads storage, and set `BRIDGE_TOKEN` in your environment file.

## Verification

Run syntax checks and the self-contained offline end-to-end test suite:

```bash
cd hub
npm test
```

## License

[MIT](LICENSE)
