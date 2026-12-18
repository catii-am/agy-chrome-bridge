import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MCP_PATH = path.join(__dirname, 'mcp.js');
const TOKEN_PATH = path.join(ROOT_DIR, '.hub-token');
const PORT = Number.parseInt(process.env.AGY_CHROME_PORT || '18923', 10);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const EXPECTED_TOOLS = [
  'chrome_status',
  'chrome_list_tabs',
  'chrome_open_tab',
  'chrome_navigate',
  'chrome_activate_tab',
  'chrome_close_tab',
  'chrome_snapshot',
  'chrome_click',
  'chrome_fill',
  'chrome_press_key',
  'chrome_scroll',
  'chrome_wait_for',
  'chrome_get_text',
  'chrome_evaluate',
  'chrome_screenshot',
  'chrome_console_and_network',
  'chrome_cookies',
  'chrome_cdp',
];

async function run() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_PATH],
    env: { ...process.env },
    stderr: 'pipe',
  });

  const client = new Client(
    { name: 'agy-chrome-e2e-test', version: '1.0.0' },
    { capabilities: {} }
  );

  await client.connect(transport);
  console.log('[test] Connected to mcp.js over stdio');

  // 1. Verify all 18 tools are exposed
  const listRes = await client.listTools();
  const toolNames = listRes.tools.map((t) => t.name).sort();
  assert.deepEqual(toolNames, [...EXPECTED_TOOLS].sort(), 'Mismatch in registered MCP tools');
  console.log(`[test] Verified all ${toolNames.length} MCP tools`);

  // 2. Call chrome_status before extension connects (auto-starts daemon.js)
  const initialStatus = await client.callTool({ name: 'chrome_status', arguments: {} });
  assert.equal(initialStatus.isError, undefined);
  const initialJson = JSON.parse(initialStatus.content[0].text);
  assert.equal(initialJson.hub.ok, true);
  assert.equal(initialJson.extensionConnected, false);
  console.log(`[test] Daemon auto-started on port ${PORT} (pid ${initialJson.hub.pid})`);

  // 3. Verify security checks
  const token = fs.readFileSync(TOKEN_PATH, 'utf8').trim();
  assert.match(token, /^[a-f0-9]{64}$/i, 'Invalid .hub-token format');

  const evilHealth = await fetch(`${BASE_URL}/health`, {
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(evilHealth.status, 403, 'Expected 403 for non-extension HTTP Origin');

  const unauthCmd = await fetch(`${BASE_URL}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'list_tabs' }),
  });
  assert.equal(unauthCmd.status, 401, 'Expected 401 for unauthenticated /api/command');

  await new Promise((resolve, reject) => {
    const evilWs = new WebSocket(`ws://127.0.0.1:${PORT}/ws/extension`, {
      headers: { Origin: 'https://evil.example' },
    });
    evilWs.on('unexpected-response', (_req, res) => {
      assert.equal(res.statusCode, 403, 'Expected 403 for evil WS origin');
      resolve();
    });
    evilWs.on('open', () => {
      evilWs.close();
      reject(new Error('Evil origin WS should not have opened'));
    });
    evilWs.on('error', () => {
      // Handled by unexpected-response
    });
  });
  console.log('[test] Security checks passed (HTTP 403/401 & WS 403)');

  // 4. Connect mock extension WebSocket and run E2E MCP tool calls
  const mockWs = new WebSocket(`ws://127.0.0.1:${PORT}/ws/extension`, {
    headers: { 'x-agy-test-token': token },
  });

  await new Promise((resolve, reject) => {
    mockWs.once('open', resolve);
    mockWs.once('error', reject);
  });

  mockWs.send(
    JSON.stringify({
      type: 'hello',
      extensionId: 'mock-test-extension',
      version: '1.0.0',
      paused: false,
      showIndicator: true,
    })
  );

  mockWs.on('message', (raw) => {
    const msg = JSON.parse(raw.toString('utf8'));
    if (msg.type === 'ping') {
      mockWs.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      return;
    }
    if (msg.type === 'command') {
      if (msg.action === 'status') {
        mockWs.send(
          JSON.stringify({
            id: msg.id,
            type: 'response',
            ok: true,
            result: {
              paused: false,
              showIndicator: true,
              blockedDomains: [],
              attachedTabs: [],
              activeTab: { tabId: 101, title: 'Example', url: 'https://example.com', windowId: 1 },
            },
          })
        );
      } else if (msg.action === 'list_tabs') {
        mockWs.send(
          JSON.stringify({
            id: msg.id,
            type: 'response',
            ok: true,
            result: [
              {
                tabId: 101,
                windowId: 1,
                index: 0,
                title: 'Example',
                url: 'https://example.com',
                active: true,
                pinned: false,
                groupId: -1,
                debuggerAttached: false,
              },
            ],
          })
        );
      }
    }
  });

  await new Promise((r) => setTimeout(r, 150));

  const connectedStatus = await client.callTool({ name: 'chrome_status', arguments: {} });
  const statusJson = JSON.parse(connectedStatus.content[0].text);
  assert.equal(statusJson.extensionConnected, true);
  assert.equal(statusJson.activeTab.tabId, 101);

  const tabsRes = await client.callTool({ name: 'chrome_list_tabs', arguments: {} });
  const tabsJson = JSON.parse(tabsRes.content[0].text);
  assert.equal(tabsJson.length, 1);
  assert.equal(tabsJson[0].url, 'https://example.com');
  console.log('[test] E2E MCP -> Daemon -> WS -> Extension roundtrip passed');

  mockWs.close();
  await client.close();
  if (process.env.CI) {
    await fetch(`${BASE_URL}/api/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    console.log('[test] All checks passed! Daemon shut down cleanly (CI=true).');
  } else {
    console.log('[test] All checks passed! Daemon remains running on 127.0.0.1:' + PORT);
  }
}

run().catch((err) => {
  console.error('[test] FAILED:', err);
  process.exit(1);
});
