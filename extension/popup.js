const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const reconnectBtn = document.getElementById('reconnectBtn');
const autopilotToggle = document.getElementById('autopilotToggle');
const indicatorToggle = document.getElementById('indicatorToggle');
const detachBtn = document.getElementById('detachBtn');
const blockedDomainsEl = document.getElementById('blockedDomains');
const saveNote = document.getElementById('saveNote');
const versionBadge = document.getElementById('versionBadge');
const reloadExtBtn = document.getElementById('reloadExtBtn');

try {
  const manifest = chrome.runtime.getManifest();
  if (manifest && manifest.version && versionBadge) {
    versionBadge.textContent = 'v' + manifest.version;
  }
} catch {
  // Ignore outside extension context
}

function renderState(state) {
  if (!state) return;
  autopilotToggle.checked = !state.paused;
  indicatorToggle.checked = state.showIndicator !== false;
  blockedDomainsEl.value = (state.blockedDomains || []).join('\n');

  statusDot.className = 'dot';
  if (state.paused) {
    statusDot.classList.add('paused');
    statusText.textContent = 'На паузе (нажмите Автопилот)';
  } else if (state.connected) {
    statusDot.classList.add('ok');
    statusText.textContent = 'Подключено к Antigravity (:18923)';
  } else {
    statusText.textContent = 'Ожидание запуска MCP...';
  }

  detachBtn.textContent =
    state.attachedCount > 0
      ? `Отключить отладчик (${state.attachedCount} вкл.)`
      : 'Отключить отладчик (убрать жёлтую плашку)';
}

function loadState() {
  chrome.runtime.sendMessage({ type: 'agy-popup-get-state' }, (resp) => {
    if (!chrome.runtime.lastError && resp) {
      renderState(resp);
    }
  });
}

autopilotToggle.addEventListener('change', () => {
  chrome.runtime.sendMessage(
    { type: 'agy-popup-set-state', paused: !autopilotToggle.checked },
    () => loadState()
  );
});

indicatorToggle.addEventListener('change', () => {
  chrome.runtime.sendMessage(
    { type: 'agy-popup-set-state', showIndicator: indicatorToggle.checked },
    () => loadState()
  );
});

let domainSaveTimer = null;
blockedDomainsEl.addEventListener('input', () => {
  if (domainSaveTimer) clearTimeout(domainSaveTimer);
  saveNote.textContent = '...';
  domainSaveTimer = setTimeout(() => {
    const domains = blockedDomainsEl.value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    chrome.runtime.sendMessage(
      { type: 'agy-popup-set-state', blockedDomains: domains },
      () => {
        saveNote.textContent = 'Сохранено';
        setTimeout(() => {
          saveNote.textContent = '';
        }, 1200);
      }
    );
  }, 300);
});

reconnectBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'agy-popup-reconnect' }, () => {
    setTimeout(loadState, 350);
  });
});

detachBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'agy-popup-detach-all' }, () => {
    loadState();
  });
});

if (reloadExtBtn) {
  reloadExtBtn.addEventListener('click', () => {
    chrome.runtime.reload();
  });
}

loadState();
setInterval(loadState, 2000);
