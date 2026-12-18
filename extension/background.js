const WS_URL = 'ws://127.0.0.1:18923/ws/extension';
const EXT_VERSION = chrome.runtime.getManifest().version;

let ws = null;
let reconnectTimer = null;
let reconnectDelayMs = 2000;
const attachedDebuggers = new Set();

let settings = {
  paused: false,
  showIndicator: true,
  blockedDomains: [],
};

async function loadSettings() {
  const stored = await chrome.storage.local.get(['paused', 'showIndicator', 'blockedDomains']);
  settings = {
    paused: Boolean(stored.paused),
    showIndicator: stored.showIndicator !== false,
    blockedDomains: Array.isArray(stored.blockedDomains) ? stored.blockedDomains : [],
  };
  await updateBadge();
}

async function saveSettings(partial) {
  settings = { ...settings, ...partial };
  await chrome.storage.local.set(settings);
  await updateBadge();
  sendWs({
    type: 'state',
    paused: settings.paused,
    showIndicator: settings.showIndicator,
  });
}

async function updateBadge() {
  try {
    if (settings.paused) {
      await chrome.action.setBadgeText({ text: 'PAUS' });
      await chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
    } else if (ws && ws.readyState === WebSocket.OPEN) {
      await chrome.action.setBadgeText({ text: 'ON' });
      await chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch {
    // Ignore badge errors
  }
}

function sendWs(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send error
    }
  }
}

async function ensureOffscreen() {
  try {
    if (chrome.runtime.getContexts) {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
      });
      if (contexts.length > 0) return;
    }
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Keep local Antigravity MCP WebSocket bridge responsive',
    });
  } catch {
    // Ignore if offscreen document already exists
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWs();
  }, reconnectDelayMs);
  reconnectDelayMs = Math.min(5000, reconnectDelayMs + 500);
}

function connectWs(force = false) {
  if (ws) {
    if (!force && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    try {
      ws.close();
    } catch {
      // Ignore
    }
    ws = null;
  }

  try {
    ws = new WebSocket(WS_URL);
  } catch {
    scheduleReconnect();
    return;
  }

  ws.addEventListener('open', async () => {
    reconnectDelayMs = 2000;
    await loadSettings();
    sendWs({
      type: 'hello',
      extensionId: chrome.runtime.id,
      version: EXT_VERSION,
      paused: settings.paused,
      showIndicator: settings.showIndicator,
      userAgent: navigator.userAgent,
    });
    await updateBadge();
  });

  ws.addEventListener('message', async (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ping') {
      sendWs({ type: 'pong', ts: Date.now() });
      return;
    }

    if (msg.type === 'command' && msg.id && msg.action) {
      try {
        const result = await handleCommand(msg.action, msg.params || {});
        sendWs({ id: msg.id, type: 'response', ok: true, result });
      } catch (err) {
        sendWs({
          id: msg.id,
          type: 'response',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });

  ws.addEventListener('close', async () => {
    ws = null;
    await updateBadge();
    scheduleReconnect();
  });

  ws.addEventListener('error', async () => {
    await updateBadge();
  });
}

chrome.debugger.onDetach.addListener((source) => {
  if (source && typeof source.tabId === 'number') {
    attachedDebuggers.delete(source.tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  attachedDebuggers.delete(tabId);
});

async function detachAllDebuggers() {
  const ids = Array.from(attachedDebuggers);
  for (const tabId of ids) {
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      // Already detached
    }
    attachedDebuggers.delete(tabId);
  }
}

async function ensureDebugger(tabId) {
  if (attachedDebuggers.has(tabId)) {
    return false;
  }
  await chrome.debugger.attach({ tabId }, '1.3');
  attachedDebuggers.add(tabId);
  return true;
}

async function detachDebuggerIfTemporary(tabId, attachedHere) {
  if (!attachedHere) return;
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    // Ignore
  }
  attachedDebuggers.delete(tabId);
}

async function resolveTab(tabId) {
  if (typeof tabId === 'number') {
    const tab = await chrome.tabs.get(tabId);
    if (!tab) throw new Error(`Tab ${tabId} not found`);
    return tab;
  }
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (activeTab) return activeTab;
  const [anyActive] = await chrome.tabs.query({ active: true });
  if (anyActive) return anyActive;
  throw new Error('No active Chrome tab found');
}

function isRestrictedBrowserUrl(url) {
  if (!url) return true;
  return (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('devtools://') ||
    url.startsWith('https://chromewebstore.google.com') ||
    url.startsWith('https://chrome.google.com/webstore')
  );
}

function matchesBlockedDomain(url) {
  if (!url || !settings.blockedDomains.length) return null;
  let hostname = '';
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const raw of settings.blockedDomains) {
    const domain = String(raw || '').trim().toLowerCase().replace(/^\.+/, '');
    if (!domain) continue;
    if (hostname === domain || hostname.endsWith(`.${domain}`)) {
      return domain;
    }
  }
  return null;
}

function assertTabScriptable(tab) {
  if (isRestrictedBrowserUrl(tab.url)) {
    throw new Error(
      `Cannot inspect or script restricted browser page (${tab.url}). Navigate to an http(s) page first.`
    );
  }
  const blocked = matchesBlockedDomain(tab.url);
  if (blocked) {
    throw new Error(`Domain "${blocked}" is in the Antigravity Chrome Bridge blocked list.`);
  }
}

function assertUrlAllowed(url) {
  const blocked = matchesBlockedDomain(url);
  if (blocked) {
    throw new Error(`Navigation blocked: domain "${blocked}" is in the blocked domains list.`);
  }
}

function waitForTabLoad(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = async () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      try {
        const tab = await chrome.tabs.get(tabId);
        resolve(tab);
      } catch {
        resolve(null);
      }
    };

    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        finish();
      }
    };

    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);

    chrome.tabs.get(tabId).then((t) => {
      if (t && t.status === 'complete' && t.url && t.url !== 'about:blank') {
        finish();
      }
    }).catch(() => finish());
  });
}

async function ensureContentAgent(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content-agent.js'],
  });
}

async function runAgentMethod(tabId, method, arg = {}) {
  const tab = await resolveTab(tabId);
  assertTabScriptable(tab);
  await ensureContentAgent(tab.id);

  const payload =
    arg && typeof arg === 'object' && !Array.isArray(arg)
      ? { ...arg, showIndicator: settings.showIndicator }
      : arg;

  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (m, a) => {
      if (!window.__AGY_AGENT__ || typeof window.__AGY_AGENT__[m] !== 'function') {
        throw new Error(`Agent method ${m} not available`);
      }
      return window.__AGY_AGENT__[m](a);
    },
    args: [method, payload],
  });

  if (!results || !results.length) {
    throw new Error('No result returned from content script');
  }
  return results[0].result;
}

async function installTelemetryHook(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: () => {
      if (window.__agyTelemetryInstalled) return { alreadyInstalled: true };
      window.__agyTelemetryInstalled = true;

      const store = {
        console: [],
        network: [],
      };
      Object.defineProperty(window, '__agyTelemetry', {
        value: store,
        enumerable: false,
        configurable: false,
      });

      const pushLimited = (arr, item, max = 200) => {
        arr.push(item);
        if (arr.length > max) arr.splice(0, arr.length - max);
      };

      const safeStr = (val) => {
        if (typeof val === 'string') return val.slice(0, 1000);
        if (val instanceof Error) return val.stack || val.message;
        try {
          return JSON.stringify(val).slice(0, 1000);
        } catch {
          return String(val).slice(0, 1000);
        }
      };

      for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
        const orig = console[level].bind(console);
        console[level] = (...args) => {
          pushLimited(store.console, {
            ts: new Date().toISOString(),
            level,
            text: args.map(safeStr).join(' '),
          });
          return orig(...args);
        };
      }

      window.addEventListener('error', (ev) => {
        pushLimited(store.console, {
          ts: new Date().toISOString(),
          level: 'uncaught_error',
          text: `${ev.message} (${ev.filename}:${ev.lineno}:${ev.colno})`,
        });
      });

      window.addEventListener('unhandledrejection', (ev) => {
        pushLimited(store.console, {
          ts: new Date().toISOString(),
          level: 'unhandledrejection',
          text: safeStr(ev.reason),
        });
      });

      if (typeof window.fetch === 'function') {
        const origFetch = window.fetch.bind(window);
        window.fetch = async (...args) => {
          const startedAt = Date.now();
          const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
          const method = (args[1] && args[1].method) || (args[0] && args[0].method) || 'GET';
          try {
            const res = await origFetch(...args);
            pushLimited(store.network, {
              ts: new Date().toISOString(),
              kind: 'fetch',
              method,
              url: String(url).slice(0, 500),
              status: res.status,
              ok: res.ok,
              durationMs: Date.now() - startedAt,
            });
            return res;
          } catch (err) {
            pushLimited(store.network, {
              ts: new Date().toISOString(),
              kind: 'fetch',
              method,
              url: String(url).slice(0, 500),
              status: 0,
              ok: false,
              error: err && err.message ? err.message : String(err),
              durationMs: Date.now() - startedAt,
            });
            throw err;
          }
        };
      }

      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        this.__agyMeta = { method: String(method || 'GET'), url: String(url || '').slice(0, 500) };
        return origOpen.call(this, method, url, ...rest);
      };
      XMLHttpRequest.prototype.send = function (...args) {
        const startedAt = Date.now();
        this.addEventListener('loadend', () => {
          const meta = this.__agyMeta || { method: 'GET', url: '' };
          pushLimited(store.network, {
            ts: new Date().toISOString(),
            kind: 'xhr',
            method: meta.method,
            url: meta.url,
            status: this.status,
            ok: this.status >= 200 && this.status < 400,
            durationMs: Date.now() - startedAt,
          });
        });
        return origSend.apply(this, args);
      };

      return { installed: true };
    },
  });
}

async function handleCommand(action, params) {
  if (action !== 'status' && action !== 'list_tabs' && settings.paused) {
    throw new Error(
      'Antigravity Chrome Bridge поставлен на паузу пользователем в Chrome. Включите «Автопилот» во всплывающем окне расширения.'
    );
  }

  switch (action) {
    case 'status': {
      let activeTab = null;
      try {
        const t = await resolveTab();
        activeTab = { tabId: t.id, title: t.title, url: t.url, windowId: t.windowId };
      } catch {
        // No active tab
      }
      return {
        paused: settings.paused,
        showIndicator: settings.showIndicator,
        blockedDomains: settings.blockedDomains,
        attachedTabs: Array.from(attachedDebuggers),
        activeTab,
      };
    }

    case 'list_tabs': {
      const tabs = await chrome.tabs.query({});
      return tabs.map((t) => ({
        tabId: t.id,
        windowId: t.windowId,
        index: t.index,
        title: t.title,
        url: t.url,
        active: t.active,
        pinned: t.pinned,
        groupId: t.groupId,
        debuggerAttached: attachedDebuggers.has(t.id),
      }));
    }

    case 'open_tab': {
      const { url, active = true, useAgentGroup = true, waitUntilLoad = true } = params;
      if (!url) throw new Error('Missing url');
      assertUrlAllowed(url);
      const tab = await chrome.tabs.create({ url, active });

      if (useAgentGroup && chrome.tabs.group && chrome.tabGroups) {
        try {
          const existingGroups = await chrome.tabGroups.query({
            windowId: tab.windowId,
            title: 'Antigravity',
          });
          if (existingGroups.length > 0) {
            await chrome.tabs.group({ tabIds: [tab.id], groupId: existingGroups[0].id });
          } else {
            const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
            await chrome.tabGroups.update(groupId, { title: 'Antigravity', color: 'cyan' });
          }
        } catch {
          // Grouping is best-effort
        }
      }

      const finalTab = waitUntilLoad ? (await waitForTabLoad(tab.id, 15000)) || tab : tab;
      return {
        tabId: finalTab.id,
        windowId: finalTab.windowId,
        title: finalTab.title,
        url: finalTab.url,
        status: finalTab.status,
      };
    }

    case 'navigate': {
      const { tabId, url, action: navAction = 'goto' } = params;
      const tab = await resolveTab(tabId);
      if (navAction === 'goto') {
        if (!url) throw new Error('Missing url for goto');
        assertUrlAllowed(url);
        await chrome.tabs.update(tab.id, { url });
        const finalTab = (await waitForTabLoad(tab.id, 15000)) || (await chrome.tabs.get(tab.id));
        return { tabId: finalTab.id, title: finalTab.title, url: finalTab.url };
      }
      if (navAction === 'back') {
        await chrome.tabs.goBack(tab.id);
      } else if (navAction === 'forward') {
        await chrome.tabs.goForward(tab.id);
      } else if (navAction === 'reload') {
        await chrome.tabs.reload(tab.id);
      }
      const finalTab = (await waitForTabLoad(tab.id, 15000)) || (await chrome.tabs.get(tab.id));
      return { tabId: finalTab.id, title: finalTab.title, url: finalTab.url };
    }

    case 'activate_tab': {
      const tab = await resolveTab(params.tabId);
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return { tabId: tab.id, windowId: tab.windowId, title: tab.title, url: tab.url };
    }

    case 'close_tab': {
      const tab = await resolveTab(params.tabId);
      await detachDebuggerIfTemporary(tab.id, attachedDebuggers.has(tab.id));
      await chrome.tabs.remove(tab.id);
      return { closed: tab.id };
    }

    case 'snapshot': {
      return await runAgentMethod(params.tabId, 'snapshot', params);
    }

    case 'click': {
      if (params.trustedCdp) {
        const tab = await resolveTab(params.tabId);
        assertTabScriptable(tab);
        const coords = await runAgentMethod(tab.id, 'getTargetCoords', params);
        const btn = params.button === 'right' ? 'right' : params.button === 'middle' ? 'middle' : 'left';
        const attachedHere = await ensureDebugger(tab.id);
        try {
          await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: coords.x,
            y: coords.y,
          });
          await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
            type: 'mousePressed',
            x: coords.x,
            y: coords.y,
            button: btn,
            clickCount: 1,
          });
          await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x: coords.x,
            y: coords.y,
            button: btn,
            clickCount: 1,
          });
          if (params.doubleClick) {
            await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
              type: 'mousePressed',
              x: coords.x,
              y: coords.y,
              button: btn,
              clickCount: 2,
            });
            await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
              type: 'mouseReleased',
              x: coords.x,
              y: coords.y,
              button: btn,
              clickCount: 2,
            });
          }
          return { trustedCdp: true, x: coords.x, y: coords.y };
        } finally {
          await detachDebuggerIfTemporary(tab.id, attachedHere);
        }
      }
      return await runAgentMethod(params.tabId, 'click', params);
    }

    case 'fill': {
      return await runAgentMethod(params.tabId, 'fill', params);
    }

    case 'press_key': {
      if (params.trustedCdp) {
        const tab = await resolveTab(params.tabId);
        assertTabScriptable(tab);
        if (params.ref || params.selector) {
          await runAgentMethod(tab.id, 'click', { ref: params.ref, selector: params.selector });
        }
        const attachedHere = await ensureDebugger(tab.id);
        try {
          await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: params.key,
          });
          await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: params.key,
          });
          return { trustedCdp: true, key: params.key };
        } finally {
          await detachDebuggerIfTemporary(tab.id, attachedHere);
        }
      }
      return await runAgentMethod(params.tabId, 'pressKey', params);
    }

    case 'scroll': {
      return await runAgentMethod(params.tabId, 'scroll', params);
    }

    case 'get_text': {
      return await runAgentMethod(params.tabId, 'getText', params);
    }

    case 'wait_for': {
      const { tabId, text, selector, urlIncludes, sleepMs, timeoutMs = 10000 } = params;
      if (typeof sleepMs === 'number' && sleepMs > 0) {
        await new Promise((r) => setTimeout(r, sleepMs));
        if (!text && !selector && !urlIncludes) {
          return { waitedMs: sleepMs };
        }
      }
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (settings.paused) {
          throw new Error('Stopped by user in Chrome');
        }
        const tab = await resolveTab(tabId);
        const urlMatch = !urlIncludes || (tab.url && tab.url.includes(urlIncludes));
        let domMatch = true;
        if (text || selector) {
          try {
            domMatch = await runAgentMethod(tab.id, 'checkWait', { text, selector });
          } catch {
            domMatch = false;
          }
        }
        if (urlMatch && domMatch) {
          return { matched: true, tabId: tab.id, url: tab.url };
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`wait_for timed out after ${timeoutMs}ms`);
    }

    case 'evaluate': {
      const tab = await resolveTab(params.tabId);
      assertTabScriptable(tab);
      const { expression, useDebugger = false } = params;
      if (!expression) throw new Error('Missing expression');

      if (!useDebugger) {
        try {
          const res = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'MAIN',
            func: async (expr) => {
              try {
                // eslint-disable-next-line no-new-func
                const fn = new Function(`return (${expr});`);
                const value = await fn();
                return { ok: true, value };
              } catch (e) {
                return {
                  ok: false,
                  cspBlocked: e && (e.name === 'EvalError' || /unsafe-eval|Content Security Policy/i.test(String(e.message))),
                  error: e && e.message ? e.message : String(e),
                };
              }
            },
            args: [expression],
          });
          const out = res && res[0] && res[0].result;
          if (out && out.ok) {
            return { via: 'scripting', value: out.value };
          }
          if (out && !out.cspBlocked) {
            throw new Error(out.error || 'Evaluation failed');
          }
        } catch (err) {
          // Fall through to CDP if CSP blocked
          if (!/unsafe-eval|Content Security Policy|EvalError/i.test(String(err.message))) {
            // Try CDP fallback anyway
          }
        }
      }

      const attachedHere = await ensureDebugger(tab.id);
      try {
        const evalRes = await chrome.debugger.sendCommand({ tabId: tab.id }, 'Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (evalRes.exceptionDetails) {
          throw new Error(
            evalRes.exceptionDetails.text ||
              (evalRes.exceptionDetails.exception && evalRes.exceptionDetails.exception.description) ||
              'Runtime.evaluate exception'
          );
        }
        return { via: 'cdp', value: evalRes.result ? evalRes.result.value : undefined };
      } finally {
        await detachDebuggerIfTemporary(tab.id, attachedHere);
      }
    }

    case 'screenshot': {
      const { tabId, format = 'jpeg', quality = 82, activateTab = true } = params;
      const tab = await resolveTab(tabId);
      const canScript = !isRestrictedBrowserUrl(tab.url) && !matchesBlockedDomain(tab.url);

      if (canScript) {
        try {
          await runAgentMethod(tab.id, 'setOverlayVisible', { visible: false });
        } catch {
          // Ignore if overlay wasn't injected
        }
      }

      try {
        if (activateTab) {
          await chrome.tabs.update(tab.id, { active: true });
          await chrome.windows.update(tab.windowId, { focused: true });
          await new Promise((r) => setTimeout(r, 80));
          const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
            format,
            quality: format === 'jpeg' ? quality : undefined,
          });
          const commaIdx = dataUrl.indexOf(',');
          const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
          return {
            via: 'captureVisibleTab',
            tabId: tab.id,
            url: tab.url,
            title: tab.title,
            mimeType: `image/${format === 'png' ? 'png' : 'jpeg'}`,
            base64,
          };
        }

        const attachedHere = await ensureDebugger(tab.id);
        try {
          const shot = await chrome.debugger.sendCommand({ tabId: tab.id }, 'Page.captureScreenshot', {
            format,
            quality: format === 'jpeg' ? quality : undefined,
          });
          return {
            via: 'cdp',
            tabId: tab.id,
            url: tab.url,
            title: tab.title,
            mimeType: `image/${format === 'png' ? 'png' : 'jpeg'}`,
            base64: shot.data,
          };
        } finally {
          await detachDebuggerIfTemporary(tab.id, attachedHere);
        }
      } finally {
        if (canScript && settings.showIndicator) {
          try {
            await runAgentMethod(tab.id, 'setOverlayVisible', { visible: true });
          } catch {
            // Ignore
          }
        }
      }
    }

    case 'console_and_network': {
      const { tabId, action: mode = 'read', limit = 50, errorsOnly = false } = params;
      const tab = await resolveTab(tabId);
      assertTabScriptable(tab);
      await installTelemetryHook(tab.id);

      const res = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: (m, lim, errOnly) => {
          const store = window.__agyTelemetry || { console: [], network: [] };
          if (m === 'clear') {
            store.console.length = 0;
            store.network.length = 0;
            return { cleared: true };
          }
          if (m === 'enable_hook') {
            return { hookEnabled: true };
          }

          let consoleEntries = store.console;
          let networkEntries = store.network;
          if (errOnly) {
            consoleEntries = consoleEntries.filter(
              (c) => c.level === 'error' || c.level === 'warn' || c.level === 'uncaught_error' || c.level === 'unhandledrejection'
            );
            networkEntries = networkEntries.filter((n) => !n.ok || n.status >= 400);
          }

          const perfEntries = performance
            .getEntriesByType('resource')
            .slice(-lim)
            .map((e) => ({
              name: e.name.slice(0, 300),
              initiatorType: e.initiatorType,
              durationMs: Math.round(e.duration),
              transferSize: e.transferSize,
              responseStatus: typeof e.responseStatus === 'number' ? e.responseStatus : undefined,
            }));

          return {
            url: location.href,
            console: consoleEntries.slice(-lim),
            network: networkEntries.slice(-lim),
            resources: errOnly
              ? perfEntries.filter((p) => typeof p.responseStatus === 'number' && p.responseStatus >= 400)
              : perfEntries,
          };
        },
        args: [mode, limit, errorsOnly],
      });

      return res[0].result;
    }

    case 'cookies': {
      const { action: cookieAction, url, name, value, domain, path: cookiePath } = params;
      if (!url) throw new Error('Missing url');
      assertUrlAllowed(url);
      if (cookieAction === 'list') {
        const list = await chrome.cookies.getAll({ url });
        return { count: list.length, cookies: list };
      }
      if (cookieAction === 'get') {
        if (!name) throw new Error('Missing cookie name');
        return await chrome.cookies.get({ url, name });
      }
      if (cookieAction === 'set') {
        if (!name) throw new Error('Missing cookie name');
        return await chrome.cookies.set({
          url,
          name,
          value: value ?? '',
          domain,
          path: cookiePath || '/',
        });
      }
      if (cookieAction === 'delete') {
        if (!name) throw new Error('Missing cookie name');
        return await chrome.cookies.remove({ url, name });
      }
      throw new Error(`Unknown cookies action: ${cookieAction}`);
    }

    case 'cdp': {
      const { tabId, method, params: cdpParams = {}, detach = false } = params;
      const tab = await resolveTab(tabId);
      assertTabScriptable(tab);
      if (detach && !method) {
        await detachDebuggerIfTemporary(tab.id, attachedDebuggers.has(tab.id));
        return { detached: true, tabId: tab.id };
      }
      if (!method) throw new Error('Missing CDP method');
      await ensureDebugger(tab.id);
      try {
        const result = await chrome.debugger.sendCommand({ tabId: tab.id }, method, cdpParams);
        return { tabId: tab.id, method, result };
      } finally {
        if (detach) {
          await detachDebuggerIfTemporary(tab.id, true);
        }
      }
    }

    case 'reload_extension': {
      setTimeout(() => {
        chrome.runtime.reload();
      }, 80);
      return { reloading: true };
    }

    default:
      throw new Error(`Unknown action: ${action}`);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'agy-keepalive') {
    connectWs(false);
    sendResponse({ ok: true, connected: Boolean(ws && ws.readyState === WebSocket.OPEN) });
    return false;
  }

  if (msg.type === 'agy-user-stop') {
    (async () => {
      await saveSettings({ paused: true });
      await detachAllDebuggers();
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'agy-popup-get-state') {
    (async () => {
      await loadSettings();
      sendResponse({
        connected: Boolean(ws && ws.readyState === WebSocket.OPEN),
        paused: settings.paused,
        showIndicator: settings.showIndicator,
        blockedDomains: settings.blockedDomains,
        attachedCount: attachedDebuggers.size,
      });
    })();
    return true;
  }

  if (msg.type === 'agy-popup-set-state') {
    (async () => {
      await saveSettings({
        paused: typeof msg.paused === 'boolean' ? msg.paused : settings.paused,
        showIndicator: typeof msg.showIndicator === 'boolean' ? msg.showIndicator : settings.showIndicator,
        blockedDomains: Array.isArray(msg.blockedDomains) ? msg.blockedDomains : settings.blockedDomains,
      });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'agy-popup-reconnect') {
    connectWs(true);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'agy-popup-detach-all') {
    (async () => {
      await detachAllDebuggers();
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'agy-keepalive-alarm') {
    ensureOffscreen();
    connectWs(false);
  }
});

async function init() {
  await loadSettings();
  await ensureOffscreen();
  chrome.alarms.create('agy-keepalive-alarm', { periodInMinutes: 0.5 });
  connectWs(false);
}

chrome.runtime.onInstalled.addListener(() => {
  init();
});

chrome.runtime.onStartup.addListener(() => {
  init();
});

init();
