<div align="center">
  <img src="plugin/assets/logo.svg" width="64" alt="Antigravity Chrome Bridge" />
  <h1>Antigravity Chrome Bridge</h1>
  <p><strong>Управление живым Google Chrome из Antigravity без окон подтверждения и жёлтой плашки отладчика — как Claude in Chrome.</strong></p>
  <p>
    <a href="https://github.com/catii-am/agy-chrome-bridge/actions/workflows/ci.yml"><img src="https://github.com/catii-am/agy-chrome-bridge/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/catii-am/agy-chrome-bridge/releases"><img src="https://img.shields.io/github/v/release/catii-am/agy-chrome-bridge?color=10b981" alt="Release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-38bdf8" alt="MIT License" /></a>
  </p>
</div>

---

## Зачем это нужно

В Google Chrome 136+/144+ внешнее подключение к вашему основному профилю через `chrome://inspect/#remote-debugging` (`--autoConnect` в `chrome-devtools-mcp`) защищено модальным окном подтверждения на каждую новую сессию.

**Antigravity Chrome Bridge** решает это так же, как **Claude in Chrome**:
- **Ноль апрувов в Chrome** — расширение работает изнутри браузера через Extension API и локальный WebSocket-хаб.
- **Без жёлтой плашки отладчика** — 95% операций (DOM-снапшоты, клики, ввод текста, скролл, `captureVisibleTab`-скриншоты, консоль/сеть, `chrome.cookies`) работают через `chrome.scripting` и `chrome.tabs` без `chrome.debugger`.
- **Мульти-чатность** — локальный синглтон-хаб на `127.0.0.1:18923` мультиплексирует команды от нескольких параллельных сессий/субагентов Antigravity в один браузер.
- **Контроль прямо на странице** — мягкая бирюзовая рамка-индикатор с кнопкой **Стоп** и список исключённых доменов в popup расширения.

---

## Архитектура

```mermaid
flowchart LR
    A[Antigravity Agent] -->|stdio MCP| M[server/mcp.js]
    M -->|HTTP + Bearer .hub-token| D[Singleton Hub 127.0.0.1:18923]
    D <-->|WebSocket + Origin check| E[MV3 Extension background.js]
    E -->|chrome.scripting / tabs / cookies| P[Active Chrome Tabs]
    E -.->|on demand: trustedCdp / CSP / cdp| C[chrome.debugger]
```

---

## Установка (Быстрый старт)

> Требуется **Node.js >= 20** и **Google Chrome**.

1. **Клонируйте репозиторий и установите зависимости:**
   ```bash
   git clone https://github.com/catii-am/agy-chrome-bridge.git
   cd agy-chrome-bridge
   npm install
   ```
2. **Установите плагин в Antigravity (`~/.gemini/config/plugins/agy-chrome-bridge`):**
   ```bash
   npm run install-plugin
   ```
3. **Загрузите расширение в Google Chrome:**
   - Откройте `chrome://extensions`
   - Включите **Режим разработчика** (справа сверху)
   - Нажмите **Загрузить распакованное расширение** и выберите папку `extension/` из клонированного репозитория (или распакуйте `agy-chrome-bridge-extension-v*.zip` из [Releases](https://github.com/catii-am/agy-chrome-bridge/releases)).

После запуска любого инструмента `agy-chrome` в Antigravity иконка расширения загорится зелёным бейджем `ON`.

---

## English Quick Start

Zero-approval Chrome MV3 extension + local WebSocket singleton hub (`127.0.0.1:18923`) + 18-tool stdio MCP server for Google Antigravity.

```bash
git clone https://github.com/catii-am/agy-chrome-bridge.git
cd agy-chrome-bridge
npm install
npm run install-plugin
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `extension/` folder.

---

## Инструменты MCP (`agy-chrome`)

| Инструмент | Описание |
| --- | --- |
| `chrome_status` | Статус хаба, подключения расширения, активной вкладки и паузы |
| `chrome_list_tabs` | Список всех открытых вкладок (`tabId`, `title`, `url`, `groupId`, `debuggerAttached`) |
| `chrome_open_tab` | Открыть вкладку (по умолчанию в бирюзовой группе `Antigravity`) и дождаться загрузки |
| `chrome_navigate` | Перейти по URL, `back`, `forward` или `reload` |
| `chrome_activate_tab` | Сфокусировать вкладку и её окно |
| `chrome_close_tab` | Закрыть вкладку |
| `chrome_snapshot` | Компактное дерево интерактивных элементов с ref-метками `[e1]`, `[e2]` (включая open Shadow DOM и same-origin iframe) |
| `chrome_click` | Клик по `ref`, CSS-селектору или `(x, y)` (опционально `trustedCdp: true` для `isTrusted`) |
| `chrome_fill` | Ввод в `<input>`, `<textarea>`, `<select>` и `[contenteditable]` (совместимо с React/Vue/Angular) |
| `chrome_press_key` | Отправка клавиш (`Enter`, `Tab`, `Escape` и т.д., опционально `trustedCdp: true`) |
| `chrome_scroll` | Скролл страницы или конкретного контейнера |
| `chrome_wait_for` | Ожидание текста, селектора, подстроки URL или паузы |
| `chrome_get_text` | Получение `innerText` или `innerHTML` со страницы/элемента |
| `chrome_evaluate` | Выполнение JS в `MAIN`-мире страницы (авто-фолбэк на CDP при жёстком CSP) |
| `chrome_screenshot` | Скриншот без баннера (`captureVisibleTab`), скрывает оверлей на время кадра |
| `chrome_console_and_network` | Логи консоли, uncaught-ошибки, `fetch`/`XHR` и `performance` ресурсы без `chrome.debugger` |
| `chrome_cookies` | Чтение/установка/удаление cookies (включая `HttpOnly`) через `chrome.cookies` |
| `chrome_cdp` | Прямой вызов любой команды Chrome DevTools Protocol (`detach: true` сразу убирает жёлтую плашку) |

---

## Безопасность

- Хаб слушает строго `127.0.0.1:18923` (порт настраивается через `AGY_CHROME_PORT`).
- HTTP-запросы к хабу принимаются только при отсутствии браузерного `Origin` или с `Origin: chrome-extension://*`, а команды `/api/command` и `/api/shutdown` требуют `Authorization: Bearer <token>` из локального `.hub-token`.
- WebSocket `/ws/extension` отклоняет любые сторонние `Origin` (`403 Forbidden`).
- В popup расширения можно мгновенно поставить автопилот на паузу, принудительно отцепить отладчик от всех вкладок и задать список исключённых доменов.

---

## Тестирование

```bash
npm test
```

Лицензия: [MIT](LICENSE).
