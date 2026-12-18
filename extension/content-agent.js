(() => {
  if (window.__AGY_AGENT__) {
    return;
  }

  const refs = new Map();
  let refCounter = 0;
  let hideTimer = null;
  let chipTimer = null;
  let targetTimer = null;
  let hiddenForScreenshot = false;
  let cursorX = null;
  let cursorY = null;
  let overlayHost = null;
  let overlayGlow = null;
  let overlayPill = null;
  let targetBoxEl = null;
  let cursorWrapEl = null;
  let cursorSvgEl = null;
  let cursorChipEl = null;
  let pulseEl = null;

  function loadCursorPos() {
    if (typeof cursorX === 'number' && typeof cursorY === 'number') {
      return { x: cursorX, y: cursorY };
    }
    try {
      const raw = sessionStorage.getItem('__agy_cursor_pos');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          cursorX = Math.max(8, Math.min(window.innerWidth - 8, parsed.x));
          cursorY = Math.max(8, Math.min(window.innerHeight - 8, parsed.y));
          return { x: cursorX, y: cursorY };
        }
      }
    } catch {
      // Ignore sessionStorage restrictions
    }
    cursorX = Math.round(window.innerWidth * 0.5);
    cursorY = Math.round(window.innerHeight * 0.35);
    return { x: cursorX, y: cursorY };
  }

  function saveCursorPos(x, y) {
    cursorX = x;
    cursorY = y;
    try {
      sessionStorage.setItem('__agy_cursor_pos', JSON.stringify({ x: Math.round(x), y: Math.round(y) }));
    } catch {
      // Ignore
    }
  }

  function ensureOverlay() {
    if (overlayHost && overlayHost.isConnected) {
      return;
    }
    overlayHost = document.createElement('div');
    overlayHost.id = 'agy-agent-overlay';
    overlayHost.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:none;';

    const shadow = overlayHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .glow {
        position: fixed;
        inset: 0;
        pointer-events: none;
        box-shadow: inset 0 0 0 2px rgba(56, 189, 248, 0.78), inset 0 0 18px rgba(56, 189, 248, 0.22);
        transition: opacity 0.18s ease;
      }
      .pill {
        position: fixed;
        right: 14px;
        bottom: 14px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 6px 10px 6px 12px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(56, 189, 248, 0.45);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
        color: #f8fafc;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 12px;
        font-weight: 500;
        pointer-events: auto;
        backdrop-filter: blur(8px);
        user-select: none;
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #10b981;
        box-shadow: 0 0 8px #10b981;
      }
      .stop-btn {
        border: none;
        border-radius: 999px;
        padding: 3px 9px;
        background: rgba(239, 68, 68, 0.18);
        color: #fca5a5;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.15s ease;
      }
      .stop-btn:hover {
        background: rgba(239, 68, 68, 0.35);
        color: #ffffff;
      }
      .target-box {
        position: fixed;
        pointer-events: none;
        border: 2px solid rgba(56, 189, 248, 0.88);
        background: rgba(56, 189, 248, 0.08);
        border-radius: 6px;
        opacity: 0;
        transition: opacity 0.18s ease, left 0.16s ease, top 0.16s ease, width 0.16s ease, height 0.16s ease;
      }
      .target-box.visible {
        opacity: 1;
      }
      .cursor-wrap {
        position: fixed;
        left: 0;
        top: 0;
        pointer-events: none;
        will-change: transform;
        transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .cursor-svg {
        display: block;
        width: 22px;
        height: 22px;
        filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.48));
        transform-origin: 3px 2px;
        transition: transform 0.09s ease;
      }
      .cursor-svg.pressing {
        transform: scale(0.86);
      }
      .cursor-chip {
        position: absolute;
        left: 17px;
        top: 15px;
        white-space: nowrap;
        padding: 2px 8px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(56, 189, 248, 0.55);
        color: #e2e8f0;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.01em;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.32);
      }
      .pulse {
        position: fixed;
        width: 24px;
        height: 24px;
        margin-left: -12px;
        margin-top: -12px;
        border-radius: 50%;
        border: 2px solid #38bdf8;
        background: rgba(56, 189, 248, 0.25);
        pointer-events: none;
        opacity: 0;
        transform: scale(0.4);
      }
      .pulse.active {
        animation: agy-pulse 0.42s ease-out forwards;
      }
      @keyframes agy-pulse {
        0% { opacity: 0.95; transform: scale(0.4); }
        100% { opacity: 0; transform: scale(1.8); }
      }
    `;

    overlayGlow = document.createElement('div');
    overlayGlow.className = 'glow';

    overlayPill = document.createElement('div');
    overlayPill.className = 'pill';
    overlayPill.innerHTML = `<span class="dot"></span><span>Antigravity</span><button class="stop-btn" type="button">Стоп</button>`;

    const stopBtn = overlayPill.querySelector('.stop-btn');
    stopBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideOverlay();
      try {
        chrome.runtime.sendMessage({ type: 'agy-user-stop' }, () => void chrome.runtime.lastError);
      } catch {
        // Ignore
      }
    });

    targetBoxEl = document.createElement('div');
    targetBoxEl.className = 'target-box';

    cursorWrapEl = document.createElement('div');
    cursorWrapEl.className = 'cursor-wrap';
    cursorWrapEl.innerHTML = `
      <svg class="cursor-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="agyCursorGrad" x1="2" y1="2" x2="20" y2="20" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#38bdf8"/>
            <stop offset="100%" stop-color="#10b981"/>
          </linearGradient>
        </defs>
        <path d="M4 2.5L19.5 11.2L12.6 13.4L9.8 20.5L4 2.5Z" fill="url(#agyCursorGrad)" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>
      </svg>
      <span class="cursor-chip">Antigravity</span>
    `;
    cursorSvgEl = cursorWrapEl.querySelector('.cursor-svg');
    cursorChipEl = cursorWrapEl.querySelector('.cursor-chip');

    const startPos = loadCursorPos();
    cursorWrapEl.style.transform = `translate3d(${startPos.x}px, ${startPos.y}px, 0)`;

    pulseEl = document.createElement('div');
    pulseEl.className = 'pulse';

    shadow.append(style, overlayGlow, targetBoxEl, pulseEl, cursorWrapEl, overlayPill);
    (document.documentElement || document.body).appendChild(overlayHost);
  }

  function showOverlay(enabled = true) {
    if (!enabled) {
      hideOverlay();
      return;
    }
    ensureOverlay();
    overlayHost.style.display = 'block';
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideOverlay();
    }, 18000);
  }

  function hideOverlay() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (overlayHost) {
      overlayHost.style.display = 'none';
    }
  }

  function highlightTarget(el, showIndicator = true) {
    if (!showIndicator || !el || typeof el.getBoundingClientRect !== 'function') return;
    showOverlay(true);
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return;
    targetBoxEl.style.left = `${Math.max(0, rect.left - 3)}px`;
    targetBoxEl.style.top = `${Math.max(0, rect.top - 3)}px`;
    targetBoxEl.style.width = `${rect.width + 6}px`;
    targetBoxEl.style.height = `${rect.height + 6}px`;
    targetBoxEl.classList.add('visible');
    if (targetTimer) clearTimeout(targetTimer);
    targetTimer = setTimeout(() => {
      if (targetBoxEl) targetBoxEl.classList.remove('visible');
    }, 1300);
  }

  function moveCursor(x, y, actionLabel = '', showIndicator = true) {
    if (!showIndicator) return;
    showOverlay(true);
    const clampedX = Math.max(4, Math.min(window.innerWidth - 16, x));
    const clampedY = Math.max(4, Math.min(window.innerHeight - 16, y));
    saveCursorPos(clampedX, clampedY);

    if (cursorChipEl) {
      cursorChipEl.textContent = actionLabel ? `Antigravity · ${actionLabel}` : 'Antigravity';
      if (chipTimer) clearTimeout(chipTimer);
      if (actionLabel) {
        chipTimer = setTimeout(() => {
          if (cursorChipEl) cursorChipEl.textContent = 'Antigravity';
        }, 1200);
      }
    }

    if (cursorWrapEl) {
      cursorWrapEl.style.transform = `translate3d(${Math.round(clampedX)}px, ${Math.round(clampedY)}px, 0)`;
    }
  }

  function triggerPulse(x, y) {
    if (!overlayHost || overlayHost.style.display === 'none' || !pulseEl) {
      return;
    }
    pulseEl.style.left = `${x}px`;
    pulseEl.style.top = `${y}px`;
    pulseEl.classList.remove('active');
    void pulseEl.offsetWidth;
    pulseEl.classList.add('active');
  }

  function pressCursor(x, y) {
    triggerPulse(x, y);
    if (!cursorSvgEl) return;
    cursorSvgEl.classList.add('pressing');
    setTimeout(() => {
      if (cursorSvgEl) cursorSvgEl.classList.remove('pressing');
    }, 90);
  }

  function normalizeRef(ref) {
    if (!ref) return '';
    return String(ref).trim().replace(/^\[|\]$/g, '').replace(/^@/, '');
  }

  function queryDeep(selector, root = document) {
    if (!selector) return null;
    try {
      const direct = root.querySelector(selector);
      if (direct) return direct;
    } catch {
      return null;
    }
    const queue = [root];
    while (queue.length > 0) {
      const node = queue.shift();
      const children = node.querySelectorAll ? node.querySelectorAll('*') : [];
      for (const el of children) {
        if (el.shadowRoot) {
          try {
            const found = el.shadowRoot.querySelector(selector);
            if (found) return found;
          } catch {
            // Ignore invalid selector in shadowRoot
          }
          queue.push(el.shadowRoot);
        }
        if (el.tagName === 'IFRAME') {
          try {
            if (el.contentDocument) {
              const found = el.contentDocument.querySelector(selector);
              if (found) return found;
              queue.push(el.contentDocument);
            }
          } catch {
            // Cross-origin iframe
          }
        }
      }
    }
    return null;
  }

  function resolveElement(ref, selector) {
    if (ref) {
      const key = normalizeRef(ref);
      const entry = refs.get(key);
      if (entry && entry.isConnected) {
        return entry;
      }
      throw new Error(`Element ref "${ref}" not found or detached. Run chrome_snapshot again.`);
    }
    if (selector) {
      const el = queryDeep(selector);
      if (el) return el;
      throw new Error(`Element not found for selector "${selector}"`);
    }
    throw new Error('Either "ref" or "selector" is required');
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.tagName === 'OPTION') return true;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  }

  function isInteractiveOrLandmark(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === 'agy-agent-overlay') return false;
    const tag = el.tagName.toLowerCase();
    if (['a', 'button', 'input', 'textarea', 'select', 'summary', 'details'].includes(tag)) {
      if (tag === 'input' && el.type === 'hidden') return false;
      return true;
    }
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (
      [
        'button',
        'link',
        'tab',
        'menuitem',
        'menuitemcheckbox',
        'menuitemradio',
        'checkbox',
        'radio',
        'switch',
        'textbox',
        'combobox',
        'listbox',
        'option',
        'searchbox',
        'slider',
        'dialog',
      ].includes(role)
    ) {
      return true;
    }
    if (el.isContentEditable) return true;
    if (el.hasAttribute('onclick')) return true;
    const tabIdx = el.getAttribute('tabindex');
    if (tabIdx !== null && tabIdx !== '-1') return true;
    if (['h1', 'h2', 'h3'].includes(tag)) return true;
    return false;
  }

  function cleanText(str, maxLen = 90) {
    if (!str) return '';
    const s = String(str).replace(/\s+/g, ' ').trim();
    return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
  }

  function describeElement(refId, el, inFrame = false) {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role');
    const type = el.getAttribute('type');
    const name = el.getAttribute('name');
    const aria = el.getAttribute('aria-label');
    const placeholder = el.getAttribute('placeholder');
    const href = el.getAttribute('href');
    const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true';

    let label = aria || '';
    if (!label && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
      if (el.id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) label = lbl.innerText;
      }
      if (!label) {
        const parentLbl = el.closest('label');
        if (parentLbl) label = parentLbl.innerText;
      }
    }
    if (!label) {
      label = el.innerText || el.textContent || el.getAttribute('title') || '';
    }

    let head = tag;
    if (tag === 'input' && type) head += `[${type}]`;
    else if (role && role !== tag) head += `[role=${role}]`;

    const parts = [`[${refId}]`, head];
    const cleanLbl = cleanText(label, 80);
    if (cleanLbl) parts.push(`"${cleanLbl}"`);
    if (name) parts.push(`name="${cleanText(name, 40)}"`);
    if (placeholder) parts.push(`placeholder="${cleanText(placeholder, 40)}"`);

    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
      parts.push(`checked=${Boolean(el.checked)}`);
    } else if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      if (type === 'password') {
        parts.push(`value=${el.value ? '"***"' : '""'}`);
      } else if (el.value) {
        parts.push(`value="${cleanText(el.value, 60)}"`);
      }
    }
    if (href) parts.push(`href="${cleanText(href, 60)}"`);
    if (disabled) parts.push('disabled');
    if (inFrame) parts.push('(iframe)');

    const rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      parts.push(`(${Math.round(rect.left + rect.width / 2)},${Math.round(rect.top + rect.height / 2)})`);
    }
    return parts.join(' ');
  }

  function snapshot({ selector, includeText = true, maxElements = 300, showIndicator = true } = {}) {
    showOverlay(showIndicator);
    refs.clear();
    refCounter = 0;

    const root = selector ? queryDeep(selector) : document.body || document.documentElement;
    if (!root) {
      throw new Error(`Snapshot root not found: ${selector || 'document'}`);
    }

    const lines = [];
    const seen = new Set();

    function walk(node, inFrame = false) {
      if (!node || lines.length >= maxElements) return;

      if (node.nodeType === 1) {
        if (node.id === 'agy-agent-overlay') return;
        if (!seen.has(node) && isInteractiveOrLandmark(node) && isVisible(node)) {
          seen.add(node);
          refCounter += 1;
          const refId = `e${refCounter}`;
          refs.set(refId, node);
          lines.push(describeElement(refId, node, inFrame));
        }
        if (node.shadowRoot) {
          for (const child of node.shadowRoot.children) {
            walk(child, inFrame);
            if (lines.length >= maxElements) return;
          }
        }
        if (node.tagName === 'IFRAME') {
          try {
            if (node.contentDocument && node.contentDocument.body) {
              walk(node.contentDocument.body, true);
            }
          } catch {
            // Cross-origin iframe skipped
          }
        }
      }

      const children = node.children || [];
      for (const child of children) {
        walk(child, inFrame);
        if (lines.length >= maxElements) return;
      }
    }

    walk(root, false);

    const docEl = document.documentElement;
    const result = {
      title: document.title,
      url: location.href,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scroll: {
        x: Math.round(window.scrollX),
        y: Math.round(window.scrollY),
        maxX: Math.max(0, (docEl?.scrollWidth || 0) - window.innerWidth),
        maxY: Math.max(0, (docEl?.scrollHeight || 0) - window.innerHeight),
      },
      elementCount: lines.length,
      elements: lines.join('\n'),
    };

    if (includeText) {
      const rawText = (root.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
      result.text = rawText.length > 4000 ? `${rawText.slice(0, 4000)}\n...[truncated]` : rawText;
    }

    return result;
  }

  async function click({ ref, selector, x, y, button = 'left', doubleClick = false, showIndicator = true } = {}) {
    showOverlay(showIndicator);
    let target = null;
    let cx = x;
    let cy = y;

    if (ref || selector) {
      target = resolveElement(ref, selector);
      target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const rect = target.getBoundingClientRect();
      cx = rect.left + rect.width / 2;
      cy = rect.top + rect.height / 2;
      highlightTarget(target, showIndicator);
    } else if (typeof x === 'number' && typeof y === 'number') {
      target = document.elementFromPoint(x, y);
      if (target) highlightTarget(target, showIndicator);
    } else {
      throw new Error('Provide ref, selector, or (x, y) coordinates');
    }

    if (!target) {
      throw new Error(`No element at (${cx}, ${cy})`);
    }

    if (showIndicator) {
      moveCursor(cx, cy, 'клик', true);
      await new Promise((r) => setTimeout(r, 220));
      pressCursor(cx, cy);
    }

    const btnCode = button === 'right' ? 2 : button === 'middle' ? 1 : 0;
    const eventOpts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: cx,
      clientY: cy,
      button: btnCode,
      buttons: btnCode === 0 ? 1 : btnCode === 2 ? 2 : 4,
    };

    target.dispatchEvent(new PointerEvent('pointerover', eventOpts));
    target.dispatchEvent(new MouseEvent('mouseover', eventOpts));
    target.dispatchEvent(new PointerEvent('pointerdown', eventOpts));
    target.dispatchEvent(new MouseEvent('mousedown', eventOpts));
    if (typeof target.focus === 'function') {
      try {
        target.focus({ preventScroll: true });
      } catch {
        // Ignore
      }
    }
    target.dispatchEvent(new PointerEvent('pointerup', eventOpts));
    target.dispatchEvent(new MouseEvent('mouseup', eventOpts));

    if (button === 'right') {
      target.dispatchEvent(new MouseEvent('contextmenu', eventOpts));
    } else if (button === 'left') {
      target.dispatchEvent(new MouseEvent('click', eventOpts));
      if (doubleClick) {
        target.dispatchEvent(new MouseEvent('dblclick', eventOpts));
      }
    }

    return {
      clicked: cleanText(target.tagName.toLowerCase() + (target.innerText ? ` "${target.innerText}"` : ''), 80),
      x: Math.round(cx),
      y: Math.round(cy),
    };
  }

  function setNativeValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : el instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  function dispatchKeyEvents(target, key) {
    const keyCodeMap = {
      Enter: 13,
      Tab: 9,
      Escape: 27,
      Backspace: 8,
      ArrowDown: 40,
      ArrowUp: 38,
      ArrowLeft: 37,
      ArrowRight: 39,
      Space: 32,
      ' ': 32,
    };
    const keyCode = keyCodeMap[key] || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    const opts = {
      key,
      code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    const notCancelled = target.dispatchEvent(new KeyboardEvent('keydown', opts));
    target.dispatchEvent(new KeyboardEvent('keypress', opts));
    target.dispatchEvent(new KeyboardEvent('keyup', opts));

    if (key === 'Enter' && notCancelled) {
      const form = target.closest && target.closest('form');
      if (form) {
        if (typeof form.requestSubmit === 'function') {
          form.requestSubmit();
        } else {
          form.submit();
        }
      }
    }
  }

  async function fill({ ref, selector, value, clear = true, pressEnter = false, showIndicator = true } = {}) {
    showOverlay(showIndicator);
    const target = resolveElement(ref, selector);
    target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const rect = target.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    highlightTarget(target, showIndicator);
    if (showIndicator) {
      moveCursor(cx, cy, 'ввод', true);
      await new Promise((r) => setTimeout(r, 220));
      pressCursor(cx, cy);
    }

    if (typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
    }

    const tag = target.tagName.toLowerCase();
    if (tag === 'select') {
      const options = Array.from(target.options);
      const match =
        options.find((o) => o.value === value) ||
        options.find((o) => o.text.trim().toLowerCase() === String(value).trim().toLowerCase());
      if (!match) {
        throw new Error(`Option "${value}" not found in <select>`);
      }
      setNativeValue(target, match.value);
      target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    } else if (target.isContentEditable) {
      if (clear) {
        target.textContent = '';
      }
      target.textContent = clear ? value : `${target.textContent || ''}${value}`;
      target.dispatchEvent(
        new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value })
      );
    } else if (tag === 'input' || tag === 'textarea') {
      const nextVal = clear ? value : `${target.value || ''}${value}`;
      setNativeValue(target, nextVal);
      target.dispatchEvent(
        new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value })
      );
      target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    } else {
      throw new Error(`Element <${tag}> is not fillable`);
    }

    if (pressEnter) {
      dispatchKeyEvents(target, 'Enter');
    }

    return {
      filled: tag,
      valueLength: String(value).length,
    };
  }

  function pressKey({ key, ref, selector, showIndicator = true } = {}) {
    showOverlay(showIndicator);
    let target = document.activeElement || document.body;
    if (ref || selector) {
      target = resolveElement(ref, selector);
      if (typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
    }
    if (showIndicator && target && typeof target.getBoundingClientRect === 'function') {
      const rect = target.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        highlightTarget(target, true);
        moveCursor(rect.left + rect.width / 2, rect.top + rect.height / 2, 'клавиша', true);
      } else {
        const pos = loadCursorPos();
        moveCursor(pos.x, pos.y, 'клавиша', true);
      }
    }
    dispatchKeyEvents(target, key);
    return { key, target: target.tagName ? target.tagName.toLowerCase() : 'document' };
  }

  function scroll({ direction = 'down', amount = 600, ref, selector, showIndicator = true } = {}) {
    showOverlay(showIndicator);
    if (ref || selector) {
      const el = resolveElement(ref, selector);
      if (el.scrollHeight > el.clientHeight + 4 && (direction === 'down' || direction === 'up')) {
        el.scrollBy({ top: direction === 'down' ? amount : -amount, behavior: 'instant' });
      } else {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      }
      if (showIndicator) {
        const rect = el.getBoundingClientRect();
        highlightTarget(el, true);
        moveCursor(rect.left + rect.width / 2, rect.top + rect.height / 2, 'скролл', true);
      }
    } else {
      if (direction === 'top') {
        window.scrollTo({ top: 0, behavior: 'instant' });
      } else if (direction === 'bottom') {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      } else {
        const dx = direction === 'right' ? amount : direction === 'left' ? -amount : 0;
        const dy = direction === 'down' ? amount : direction === 'up' ? -amount : 0;
        window.scrollBy({ left: dx, top: dy, behavior: 'instant' });
      }
      if (showIndicator) {
        moveCursor(Math.round(window.innerWidth * 0.5), Math.round(window.innerHeight * 0.5), 'скролл', true);
      }
    }
    return {
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
    };
  }

  function getText({ ref, selector, format = 'text', maxLength = 20000, showIndicator = true } = {}) {
    showOverlay(showIndicator);
    const el = ref || selector ? resolveElement(ref, selector) : document.body || document.documentElement;
    const raw = format === 'html' ? el.innerHTML || '' : el.innerText || el.textContent || '';
    const trimmed = raw.trim();
    return {
      length: trimmed.length,
      truncated: trimmed.length > maxLength,
      content: trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed,
    };
  }

  function checkWait({ text, selector } = {}) {
    if (selector && !queryDeep(selector)) {
      return false;
    }
    if (text) {
      const bodyText = (document.body && document.body.innerText) || '';
      if (!bodyText.includes(text)) {
        return false;
      }
    }
    return true;
  }

  function getTargetCoords({ ref, selector, x, y } = {}) {
    if (typeof x === 'number' && typeof y === 'number') {
      return { x, y };
    }
    const el = resolveElement(ref, selector);
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const rect = el.getBoundingClientRect();
    return {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
    };
  }

  window.__AGY_AGENT__ = {
    snapshot,
    click,
    fill,
    pressKey,
    scroll,
    getText,
    checkWait,
    getTargetCoords,
    async setOverlayVisible(arg) {
      let visible;
      if (typeof arg === 'boolean') {
        visible = arg;
      } else if (arg && typeof arg === 'object' && 'visible' in arg) {
        visible = Boolean(arg.visible);
      } else {
        visible = hiddenForScreenshot;
      }
      if (!visible) {
        hiddenForScreenshot = true;
        hideOverlay();
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 40)));
      } else {
        hiddenForScreenshot = false;
        showOverlay(true);
      }
    },
  };
})();
