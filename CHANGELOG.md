# Changelog

All notable changes to this project will be documented in this file.

## [1.0.0] - 2026-12-18

### Added
- **MV3 Chrome Extension (`extension/`)**: persistent WebSocket bridge via `offscreen.js` + `chrome.alarms`, DOM snapshot/interaction engine (`content-agent.js`) with open Shadow DOM and same-origin iframe traversal, React/Vue/Angular controlled input support, visual glow indicator with on-page **Стоп** button, and popup settings (Autopilot toggle, indicator toggle, debugger detach, domain blocklist).
- **Local Singleton Hub (`server/daemon.js`)**: `127.0.0.1:18923` HTTP + WebSocket hub with `chrome-extension://` Origin enforcement, `.hub-token` Bearer authentication, concurrent request multiplexing across multiple agent chats, and 6s cold-start reconnect grace wait.
- **MCP Stdio Server (`server/mcp.js`)**: exposes 18 `chrome_*` tools (`chrome_status`, `chrome_list_tabs`, `chrome_open_tab`, `chrome_navigate`, `chrome_activate_tab`, `chrome_close_tab`, `chrome_snapshot`, `chrome_click`, `chrome_fill`, `chrome_press_key`, `chrome_scroll`, `chrome_wait_for`, `chrome_get_text`, `chrome_evaluate`, `chrome_screenshot`, `chrome_console_and_network`, `chrome_cookies`, `chrome_cdp`) with automatic daemon warmup and version-safe upgrades.
- **Antigravity Plugin Bundle (`plugin/` + `scripts/install-plugin.js`)**: one-command installer into `~/.gemini/config/plugins/agy-chrome-bridge` with skill, always-on routing rule, SVG logo, and `mcp_config.json`.
- **Automated E2E Test Suite (`server/cli-test.js`)** & GitHub Actions CI/Release workflows.
