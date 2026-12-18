---
name: agy-chrome
description: Use the agy-chrome MCP server to inspect and control the user's live Google Chrome browser without remote-debugging approval dialogs.
---

# Antigravity Chrome Bridge (`agy-chrome`)

Use `agy-chrome` tools (`chrome_*`) whenever you need to work with the user's running Google Chrome browser, active cookies/sessions, or open tabs without triggering Chrome's remote-debugging approval modal.

## Standard Workflow

1. **Check status / tabs**: Call `chrome_status` or `chrome_list_tabs` to see open tabs and verify the extension is connected.
   - If `extensionConnected` is `false`, guide the user to load the unpacked extension at `{{EXTENSION_DIR}}` in `chrome://extensions` (Developer mode ON).
2. **Open or focus a tab**: Use `chrome_open_tab` (places the tab in the cyan `Antigravity` tab group by default) or `chrome_navigate` / `chrome_activate_tab`.
3. **Inspect DOM**: Call `chrome_snapshot` to get compact `[e1]`, `[e2]` element refs, visible text, viewport, and scroll state (zero debugger banner).
4. **Interact**:
   - `chrome_click` with `ref` (e.g. `"e5"`), `selector`, or `(x, y)`.
   - `chrome_fill` with `ref` / `selector` and `value` (supports `<input>`, `<textarea>`, `<select>`, `[contenteditable]`, React/Vue controlled inputs).
   - `chrome_press_key`, `chrome_scroll`, `chrome_wait_for`, `chrome_get_text`.
   - Pass `trustedCdp: true` on `chrome_click` / `chrome_press_key` only if the site requires native `isTrusted: true` events.
5. **Visual & Telemetry Checks**:
   - `chrome_screenshot` hides the Antigravity indicator overlay during capture and uses `captureVisibleTab` by default (zero debugger banner).
   - `chrome_console_and_network` reads console logs, uncaught errors, fetch/XHR calls, and `performance` resource entries.
   - `chrome_cookies` reads/sets/deletes cookies (including `HttpOnly`).
   - `chrome_evaluate` runs JS in the page `MAIN` world (auto-falls back to CDP if page CSP blocks `eval`/`Function`).
   - `chrome_cdp` is available for raw CDP commands; pass `detach: true` to clear the yellow debugging infobar immediately afterward.
