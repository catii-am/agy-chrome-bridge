import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const TOKEN_PATH = path.join(ROOT_DIR, '.hub-token');
const EXTENSION_DIR = path.join(ROOT_DIR, 'extension');

const HOST = '127.0.0.1';
const PORT = Number.parseInt(process.env.AGY_CHROME_PORT || '18923', 10);
const HUB_VERSION = '1.0.0';
const DEFAULT_TIMEOUT_MS = 30000;
const PING_INTERVAL_MS = 15000;

function loadOrCreateToken() {
  try {
    const existing = fs.readFileSync(TOKEN_PATH, 'utf8').trim();
    if (/^[a-f0-9]{64}$/i.test(existing)) {
      return existing;
    }
  } catch {
    // Token file does not exist yet
  }
  const token = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(TOKEN_PATH, token + '\n', { encoding: 'utf8', mode: 0o600 });
  return token;
}

const HUB_TOKEN = loadOrCreateToken();

let activeWs = null;
let extensionInfo = null;
const pendingCommands = new Map();

function isExtensionOrigin(origin) {
  return typeof origin === 'string' && origin.startsWith('chrome-extension://');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

function rejectPendingForDisconnect(reason) {
  for (const [id, entry] of pendingCommands.entries()) {
    clearTimeout(entry.timer);
    pendingCommands.delete(id);
    entry.resolve({ ok: false, error: reason });
  }
}

async function dispatchToExtension(action, params = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (!activeWs || activeWs.readyState !== WebSocket.OPEN) {
    const waitDeadline = Date.now() + 6000;
    while ((!activeWs || activeWs.readyState !== WebSocket.OPEN) && Date.now() < waitDeadline) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  if (!activeWs || activeWs.readyState !== WebSocket.OPEN) {
    return {
      ok: false,
      error:
        `Расширение Antigravity Chrome Bridge не подключено к хабу (127.0.0.1:${PORT}). ` +
        `Откройте chrome://extensions, включите «Режим разработчика» и загрузите распакованное расширение из ${EXTENSION_DIR}.`,
    };
  }

  const id = crypto.randomUUID();
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingCommands.delete(id);
      resolve({
        ok: false,
        error: `Command "${action}" timed out after ${effectiveTimeout}ms`,
      });
    }, effectiveTimeout);

    pendingCommands.set(id, { resolve, timer, action });

    try {
      activeWs.send(
        JSON.stringify({
          id,
          type: 'command',
          action,
          params,
        })
      );
    } catch (err) {
      clearTimeout(timer);
      pendingCommands.delete(id);
      resolve({
        ok: false,
        error: `Failed to send command "${action}" over WebSocket: ${err.message}`,
      });
    }
  });
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin !== undefined && !isExtensionOrigin(origin)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (req.method === 'GET' && reqUrl.pathname === '/health') {
    const connected = Boolean(activeWs && activeWs.readyState === WebSocket.OPEN);
    sendJson(res, 200, {
      ok: true,
      version: HUB_VERSION,
      pid: process.pid,
      port: PORT,
      extensionConnected: connected,
      extensionInfo: connected ? extensionInfo : null,
    });
    return;
  }

  if (req.method === 'POST' && (reqUrl.pathname === '/api/command' || reqUrl.pathname === '/api/shutdown')) {
    const authHeader = req.headers.authorization || '';
    const expected = `Bearer ${HUB_TOKEN}`;
    if (authHeader !== expected) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }

    if (reqUrl.pathname === '/api/shutdown') {
      sendJson(res, 200, { ok: true, shuttingDown: true });
      setTimeout(() => {
        shutdownGracefully();
      }, 50);
      return;
    }

    try {
      const body = await readJsonBody(req);
      const { action, params = {}, timeoutMs = DEFAULT_TIMEOUT_MS } = body || {};
      if (!action || typeof action !== 'string') {
        sendJson(res, 400, { ok: false, error: 'Missing "action" string' });
        return;
      }
      const result = await dispatchToExtension(action, params, timeoutMs);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });

server.on('upgrade', (req, socket, head) => {
  const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  if (reqUrl.pathname !== '/ws/extension') {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  const origin = req.headers.origin;
  const testToken = req.headers['x-agy-test-token'];
  const allowedOrigin = isExtensionOrigin(origin);
  const allowedTest = typeof testToken === 'string' && testToken === HUB_TOKEN;

  if (!allowedOrigin && !allowedTest) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws, req) => {
  if (activeWs && activeWs !== ws) {
    try {
      activeWs.close(4000, 'Replaced by newer extension connection');
    } catch {
      // Ignore close error on stale socket
    }
    rejectPendingForDisconnect('Extension reconnected with a new session');
  }

  activeWs = ws;
  extensionInfo = {
    extensionId: null,
    version: null,
    paused: false,
    showIndicator: true,
    userAgent: req.headers['user-agent'] || null,
    connectedAt: new Date().toISOString(),
  };

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString('utf8'));
    } catch {
      return;
    }

    if (!msg || typeof msg !== 'object') {
      return;
    }

    if (msg.type === 'hello') {
      extensionInfo = {
        ...extensionInfo,
        extensionId: msg.extensionId || extensionInfo.extensionId,
        version: msg.version || extensionInfo.version,
        paused: Boolean(msg.paused),
        showIndicator: msg.showIndicator !== false,
        userAgent: msg.userAgent || extensionInfo.userAgent,
        lastSeenAt: new Date().toISOString(),
      };
      return;
    }

    if (msg.type === 'state') {
      if (extensionInfo) {
        if (typeof msg.paused === 'boolean') extensionInfo.paused = msg.paused;
        if (typeof msg.showIndicator === 'boolean') extensionInfo.showIndicator = msg.showIndicator;
        extensionInfo.lastSeenAt = new Date().toISOString();
      }
      return;
    }

    if (msg.type === 'pong') {
      if (extensionInfo) {
        extensionInfo.lastSeenAt = new Date().toISOString();
      }
      return;
    }

    if (msg.type === 'response' && msg.id) {
      const pending = pendingCommands.get(msg.id);
      if (pending) {
        clearTimeout(pending.timer);
        pendingCommands.delete(msg.id);
        pending.resolve(
          msg.ok
            ? { ok: true, result: msg.result }
            : { ok: false, error: msg.error || 'Unknown extension error' }
        );
      }
    }
  });

  ws.on('close', () => {
    if (activeWs === ws) {
      activeWs = null;
      extensionInfo = null;
      rejectPendingForDisconnect('Chrome extension disconnected');
    }
  });

  ws.on('error', () => {
    if (activeWs === ws) {
      activeWs = null;
      extensionInfo = null;
      rejectPendingForDisconnect('Chrome extension WebSocket error');
    }
  });
});

const pingTimer = setInterval(() => {
  if (activeWs && activeWs.readyState === WebSocket.OPEN) {
    try {
      activeWs.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
    } catch {
      // Ignore send errors; close handler will clean up
    }
  }
}, PING_INTERVAL_MS);

function shutdownGracefully() {
  clearInterval(pingTimer);
  rejectPendingForDisconnect('Daemon shutting down');
  try {
    if (activeWs) activeWs.close(1001, 'Daemon shutting down');
  } catch {
    // Ignore
  }
  wss.close(() => {
    server.close(() => {
      process.exit(0);
    });
  });
  setTimeout(() => process.exit(0), 1000).unref();
}

process.on('SIGINT', shutdownGracefully);
process.on('SIGTERM', shutdownGracefully);

server.listen(PORT, HOST, () => {
  console.error(`[agy-chrome-daemon] listening on http://${HOST}:${PORT}`);
});
