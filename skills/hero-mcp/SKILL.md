---
name: hero-mcp
description: Control and inspect Hero Browser tabs using Hero's built-in MCP Actor tools and Chrome DevTools Protocol (CDP) tools.
---

# Hero Browser MCP

Use Hero Browser's MCP tools to inspect pages, drive UI interactions, and run Chrome DevTools Protocol (CDP) commands.

## Choosing the Right Tool Layer

### 1. Actor Tools (UI Automation & Visual Observation)
Prefer Actor tools for everyday browsing, clicking, typing, and reading page structure:
- `list_tabs` — list open tabs (`tabId`, `title`, `url`, `active`).
- `observe_page` — capture an annotated text snapshot (interactive elements prefixed with `[nodeId]`) and a screenshot.
- `navigate`, `click`, `type`, `scroll`, `select`, `back`, `forward`, `wait`, `close_tab` — act on a tab (`nodeId` from the latest observation or `x`/`y` coordinates).

### 2. CDP Tools (DevTools, JS Evaluation, Network & DOM)
Available on Desktop and Android for low-level DevTools access:
- `list_targets` — list open page targets (`targetId`, `title`, `url`, `attached`).
- `new_target` — open a new tab at a URL and return its `targetId`.
- `attach_target` — attach to a `targetId` and obtain a `sessionId`.
- `detach_target` — detach a `sessionId` when done.
- `cdp_command` — run any CDP method (`method`, `params?`, `sessionId?`), e.g.:
  - `Runtime.evaluate` (with `sessionId`) to run JavaScript in the page
  - `Page.captureScreenshot` (with `sessionId`) for custom screenshots
  - `Network.enable` / `Console.enable` (with `sessionId`)
  - Browser-level `Target.*` / `Browser.*` methods omit `sessionId`.

Note: Hero refuses CDP attachment to internal targets (`chrome://`, `chrome-extension://`, `devtools://`, `file://`, and WebUI pages).

## Troubleshooting Connection

If only `hero_connect` appears or tool calls report Hero is unreachable:
1. Ensure Hero Browser is running and **Allow AI Agents** is enabled in the Hero MCP / AI Connector dashboard.
2. By default the proxy probes `http://127.0.0.1:9800/mcp` through `9803/mcp` with a 400 ms timeout per port.
3. If Hero is using a custom/ephemeral port or running on Android/iOS, configure `HERO_MCP_URL` (and `HERO_MCP_TOKEN` on mobile) and call `hero_connect`.
