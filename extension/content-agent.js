(() => {
  if (window.__AGY_AGENT__) {
    return;
  }

  const refs = new Map();
  let refCounter = 0;
  let hideTimer = null;
  let overlayHost = null;
  let overlayGlow = null;
  let overlayPill = null;
  let pulseEl = null;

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

    pulseEl = document.createElement('div');
    pulseEl.className = 'pulse';

    shadow.append(style, overlayGlow, overlayPill, pulseEl);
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
    }, 12000);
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

  function click({ ref, selector, x, y, button = 'left', doubleClick = false, showIndicator = true } = {}) {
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
    } else if (typeof x === 'number' && typeof y === 'number') {
      target = document.elementFromPoint(x, y);
    } else {
      throw new Error('Provide ref, selector, or (x, y) coordinates');
    }

    if (!target) {
      throw new Error(`No element at (${cx}, ${cy})`);
    }

    triggerPulse(cx, cy);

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

  function fill({ ref, selector, value, clear = true, pressEnter = false, showIndicator = true } = {}) {
    showOverlay(showIndicator);
    const target = resolveElement(ref, selector);
    target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const rect = target.getBoundingClientRect();
    triggerPulse(rect.left + rect.width / 2, rect.top + rect.height / 2);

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
    setOverlayVisible(visible) {
      if (visible) showOverlay(true);
      else hideOverlay();
    },
  };
})();
