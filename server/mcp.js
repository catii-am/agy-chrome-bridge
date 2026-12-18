import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DAEMON_PATH = path.join(__dirname, 'daemon.js');
const TOKEN_PATH = path.join(ROOT_DIR, '.hub-token');

const HOST = '127.0.0.1';
const PORT = Number.parseInt(process.env.AGY_CHROME_PORT || '18923', 10);
const BASE_URL = `http://${HOST}:${PORT}`;
const HUB_VERSION = '1.0.0';

function readToken() {
  try {
    return fs.readFileSync(TOKEN_PATH, 'utf8').trim();
  } catch {
    return '';
  }
}

async function fetchHealth(timeoutMs = 1000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE_URL}/health`, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function requestShutdown() {
  const token = readToken();
  if (!token) return;
  try {
    await fetch(`${BASE_URL}/api/shutdown`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    // Ignore
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da - db;
  }
  return 0;
}

async function ensureDaemon() {
  let health = await fetchHealth(800);
  if (health && health.ok && compareVersions(health.version, HUB_VERSION) >= 0) {
    return health;
  }

  if (health && compareVersions(health.version, HUB_VERSION) < 0) {
    console.error(`[agy-chrome-mcp] restarting stale daemon version ${health.version} -> ${HUB_VERSION}`);
    await requestShutdown();
    await sleep(300);
  }

  const child = spawn(process.execPath, [DAEMON_PATH], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      AGY_CHROME_PORT: String(PORT),
    },
  });
  child.unref();

  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    await sleep(120);
    health = await fetchHealth(500);
    if (health && health.ok && compareVersions(health.version, HUB_VERSION) >= 0) {
      return health;
    }
  }

  throw new Error(`Failed to start agy-chrome daemon on ${BASE_URL}`);
}

async function callExtension(action, params = {}, timeoutMs = 30000) {
  await ensureDaemon();
  const token = readToken();
  if (!token) {
    throw new Error(`Missing hub token at ${TOKEN_PATH}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs + 2000);

  try {
    const res = await fetch(`${BASE_URL}/api/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action, params, timeoutMs }),
      signal: controller.signal,
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Hub error HTTP ${res.status}`);
    }
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

function textResult(data) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: 'text', text }],
  };
}

function errorResult(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text', text: msg }],
  };
}

const server = new McpServer({
  name: 'agy-chrome',
  version: HUB_VERSION,
});

server.registerTool(
  'chrome_status',
  {
    description:
      'Get Antigravity Chrome Bridge hub status, extension connection state, active tab, and pause state.',
    inputSchema: {},
  },
  async () => {
    try {
      const health = await ensureDaemon();
      if (!health.extensionConnected) {
        return textResult({
          hub: health,
          extensionConnected: false,
          hint: `Load unpacked extension from ${path.join(ROOT_DIR, 'extension')} in chrome://extensions`,
        });
      }
      const extStatus = await callExtension('status', {});
      return textResult({
        hub: health,
        extensionConnected: true,
        ...extStatus,
      });
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_list_tabs',
  {
    description: 'List all open Chrome tabs with tabId, title, url, active state, groupId, and debuggerAttached flag.',
    inputSchema: {},
  },
  async () => {
    try {
      const res = await callExtension('list_tabs', {});
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_open_tab',
  {
    description: 'Open a new tab in Chrome, optionally grouping it into the cyan "Antigravity" tab group.',
    inputSchema: {
      url: z.string().describe('URL to open (e.g. https://example.com or http://localhost:3000)'),
      active: z.boolean().optional().default(true).describe('Whether to focus the new tab'),
      useAgentGroup: z.boolean().optional().default(true).describe('Add tab to the Antigravity tab group'),
      waitUntilLoad: z.boolean().optional().default(true).describe('Wait until tab finishes loading (up to 15s)'),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('open_tab', args, 25000);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_navigate',
  {
    description: 'Navigate a Chrome tab to a URL or go back, forward, or reload.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      url: z.string().optional().describe('Destination URL when action is "goto"'),
      action: z.enum(['goto', 'back', 'forward', 'reload']).optional().default('goto'),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('navigate', args, 25000);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_activate_tab',
  {
    description: 'Focus a specific Chrome tab and bring its window to the front.',
    inputSchema: {
      tabId: z.number().int().describe('Tab ID to activate'),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('activate_tab', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_close_tab',
  {
    description: 'Close a Chrome tab by tabId.',
    inputSchema: {
      tabId: z.number().int().describe('Tab ID to close'),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('close_tab', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_snapshot',
  {
    description:
      'Capture a compact interactive DOM snapshot with [e1], [e2] refs (traversing open Shadow DOM and same-origin iframes) without attaching chrome.debugger.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      selector: z.string().optional().describe('Optional CSS selector to scope snapshot'),
      includeText: z.boolean().optional().default(true).describe('Include visible page text summary'),
      maxElements: z.number().int().min(1).max(1000).optional().default(300),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('snapshot', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_click',
  {
    description:
      'Click an element by snapshot ref (e.g. "e12"), CSS selector, or viewport coordinates (x, y). Use trustedCdp: true only when isTrusted browser events are required.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      ref: z.string().optional().describe('Element ref from chrome_snapshot (e.g. "e5")'),
      selector: z.string().optional().describe('CSS selector'),
      x: z.number().optional().describe('Viewport X coordinate in CSS pixels'),
      y: z.number().optional().describe('Viewport Y coordinate in CSS pixels'),
      button: z.enum(['left', 'right', 'middle']).optional().default('left'),
      doubleClick: z.boolean().optional().default(false),
      trustedCdp: z.boolean().optional().default(false),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('click', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_fill',
  {
    description:
      'Fill an input, textarea, select, or contenteditable element by ref or CSS selector, updating React/Vue/Angular state.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      ref: z.string().optional().describe('Element ref from chrome_snapshot'),
      selector: z.string().optional().describe('CSS selector'),
      value: z.string().describe('Value or option text to enter'),
      clear: z.boolean().optional().default(true).describe('Clear existing value before filling'),
      pressEnter: z.boolean().optional().default(false).describe('Submit / press Enter after filling'),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('fill', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_press_key',
  {
    description: 'Send a keyboard key press (Enter, Tab, Escape, ArrowDown, etc.) to the active or targeted element.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      key: z.string().describe('KeyboardEvent.key name, e.g. "Enter", "Escape", "Tab", "ArrowDown"'),
      ref: z.string().optional().describe('Optional element ref to focus first'),
      selector: z.string().optional().describe('Optional CSS selector to focus first'),
      trustedCdp: z.boolean().optional().default(false).describe('Use CDP Input.dispatchKeyEvent'),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('press_key', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_scroll',
  {
    description: 'Scroll the page or a specific element.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      direction: z.enum(['down', 'up', 'left', 'right', 'top', 'bottom']).optional().default('down'),
      amount: z.number().optional().default(600).describe('Pixels to scroll for directional scroll'),
      ref: z.string().optional().describe('Scroll this ref element into view or scroll inside it'),
      selector: z.string().optional().describe('Scroll this CSS selector into view or scroll inside it'),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('scroll', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_wait_for',
  {
    description: 'Wait until text appears, a CSS selector exists, URL contains a substring, or a delay elapses.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      text: z.string().optional().describe('Wait for visible text substring'),
      selector: z.string().optional().describe('Wait for CSS selector to appear'),
      urlIncludes: z.string().optional().describe('Wait for tab URL to contain substring'),
      sleepMs: z.number().int().min(0).max(30000).optional().describe('Fixed wait in milliseconds'),
      timeoutMs: z.number().int().min(100).max(60000).optional().default(10000),
    },
  },
  async (args) => {
    try {
      const timeout = (args.timeoutMs || 10000) + 5000;
      const res = await callExtension('wait_for', args, timeout);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_get_text',
  {
    description: 'Extract visible text or innerHTML from the page or a specific element.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      selector: z.string().optional().describe('CSS selector (defaults to document.body)'),
      ref: z.string().optional().describe('Element ref from chrome_snapshot'),
      format: z.enum(['text', 'html']).optional().default('text'),
      maxLength: z.number().int().min(100).max(200000).optional().default(20000),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('get_text', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_evaluate',
  {
    description:
      'Evaluate a JavaScript expression in the page MAIN world (automatically falls back to CDP Runtime.evaluate if CSP blocks eval/Function or useDebugger is true).',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      expression: z.string().describe('JavaScript expression or async IIFE to evaluate'),
      useDebugger: z.boolean().optional().default(false),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('evaluate', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_screenshot',
  {
    description:
      'Take a screenshot of the Chrome tab (hiding the Antigravity indicator overlay during capture). Uses captureVisibleTab when activeTab is true (zero debugger banner).',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      format: z.enum(['jpeg', 'png']).optional().default('jpeg'),
      quality: z.number().int().min(10).max(100).optional().default(82),
      savePath: z.string().optional().describe('Optional absolute file path to save the screenshot'),
      activateTab: z.boolean().optional().default(true).describe('Focus tab for bannerless captureVisibleTab'),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('screenshot', args);
      const { base64, mimeType, ...meta } = res;
      if (args.savePath && base64) {
        fs.mkdirSync(path.dirname(args.savePath), { recursive: true });
        fs.writeFileSync(args.savePath, Buffer.from(base64, 'base64'));
        meta.savedTo = args.savePath;
      }
      const content = [{ type: 'text', text: JSON.stringify(meta, null, 2) }];
      if (base64) {
        content.push({
          type: 'image',
          data: base64,
          mimeType: mimeType || `image/${args.format === 'png' ? 'png' : 'jpeg'}`,
        });
      }
      return { content };
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_console_and_network',
  {
    description:
      'Read console logs, uncaught errors, fetch/XHR requests, and resource performance entries from a tab without attaching chrome.debugger.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      action: z.enum(['read', 'enable_hook', 'clear']).optional().default('read'),
      limit: z.number().int().min(1).max(200).optional().default(50),
      errorsOnly: z.boolean().optional().default(false),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('console_and_network', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_cookies',
  {
    description: 'Read, set, or delete browser cookies (including HttpOnly) via chrome.cookies without debugger.',
    inputSchema: {
      action: z.enum(['list', 'get', 'set', 'delete']),
      url: z.string().describe('Target URL for cookie scope'),
      name: z.string().optional(),
      value: z.string().optional(),
      domain: z.string().optional(),
      path: z.string().optional(),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('cookies', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

server.registerTool(
  'chrome_cdp',
  {
    description:
      'Execute a raw Chrome DevTools Protocol command via chrome.debugger. Pass detach: true to detach and clear the yellow debugging banner.',
    inputSchema: {
      tabId: z.number().int().optional().describe('Target tabId (defaults to active tab)'),
      method: z.string().optional().describe('CDP method name, e.g. "Network.enable" or "DOM.getDocument"'),
      params: z.record(z.any()).optional().describe('CDP command parameters'),
      detach: z.boolean().optional().default(false).describe('Detach chrome.debugger after command (or alone)'),
    },
  },
  async (args) => {
    try {
      const res = await callExtension('cdp', args);
      return textResult(res);
    } catch (err) {
      return errorResult(err);
    }
  }
);

async function main() {
  ensureDaemon().catch((e) => console.error('[agy-chrome-mcp] daemon warmup:', e.message));
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[agy-chrome-mcp] stdio server ready');
}

main().catch((err) => {
  console.error('[agy-chrome-mcp] fatal:', err);
  process.exit(1);
});
