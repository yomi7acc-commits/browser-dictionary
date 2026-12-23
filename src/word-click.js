// ページ上の英単語のクリック・右クリックを検知し、登録結果をカードで表示する。
(() => {
  const HOST = 'click-wordbook-card';
  const WORD = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
  const INTERACTIVE =
    'a[href], button, input, textarea, select, option, label, summary, audio, video, ' +
    '[role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], ' +
    '[role="checkbox"], [role="switch"], [role="textbox"], [onclick]';
  const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, td, th, dd, dt, blockquote, figcaption, pre, div, section, article, body';

  document.querySelectorAll(HOST).forEach((e) => e.remove()); // 更新前の拡張機能の残り

  let enabled = true;
  let card = null;
  let requestNo = 0;
  let menuHit = null;

  chrome.storage.local.get('settings').then(({ settings }) => {
    enabled = settings?.clickEnabled ?? true;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      enabled = changes.settings.newValue?.clickEnabled ?? true;
      if (!enabled) closeCard();
    }
  });

  const CSS = `
    :host { all: initial; }
    .card {
      position: fixed; z-index: 2147483647; box-sizing: border-box;
      width: 320px; max-width: calc(100vw - 16px); max-height: min(420px, calc(100vh - 16px)); overflow: auto;
      padding: 14px 16px; border-radius: 10px; border: 1px solid #c9d2dc;
      background: #fff; color: #1c2733; box-shadow: 0 8px 28px rgb(20 35 55 / .22);
      font: 14px/1.6 "Yu Gothic UI", "Meiryo", sans-serif;
    }
    header { display: flex; align-items: baseline; gap: 8px; }
    .word { font-size: 20px; font-weight: 700; overflow-wrap: anywhere; }
    .pron { color: #5b6b7b; }
    .status { margin: 2px 0 8px; color: #17694a; font-size: 13px; }
    .status.muted { color: #5b6b7b; }
    .group { padding: 8px 0; border-top: 1px solid #e3e8ed; }
    .row { display: flex; justify-content: space-between; align-items: center; }
    .pos { font-weight: 700; color: #1d4f91; }
    ol { margin: 4px 0 0; padding-left: 20px; }
    button {
      font: inherit; font-size: 13px; cursor: pointer; padding: 2px 10px; border-radius: 6px;
      border: 1px solid #9fb0c2; background: #fff; color: #1c2733;
    }
    button:hover { background: #eef3f8; }
    button:focus-visible { outline: 2px solid #1d4f91; outline-offset: 1px; }
    .close { margin-left: auto; border: 0; padding: 0 6px; font-size: 18px; line-height: 1.2; }
    .others { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding-top: 8px; border-top: 1px solid #e3e8ed; font-size: 13px; }
  `;

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function closeCard() {
    requestNo++;
    card?.host.remove();
    card = null;
  }

  function openCard(rect) {
    closeCard();
    const host = document.createElement(HOST);
    host.style.setProperty('display', 'block', 'important');
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
    const box = el('div', { className: 'card', role: 'dialog', ariaLabel: '単語帳' });
    root.append(box);
    document.documentElement.append(host);
    card = { host, box, rect };
  }

  function place() {
    const { box, rect } = card;
    const { width, height } = box.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, innerWidth - width - 8));
    const below = rect.bottom + 8;
    const top = below + height <= innerHeight - 8 ? below : Math.max(8, rect.top - height - 8);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
  }

  async function send(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      closeCard(); // 拡張機能が更新・停止された
      return null;
    }
  }

  function render(entries, index, status) {
    const entry = entries[index];
    const pron = entry.groups.find((g) => g.pron)?.pron;
    const anySaved = entry.groups.some((g) => g.saved);
    const groups = entry.groups.map((group) => {
      const toggle = el('button', {
        type: 'button',
        textContent: group.saved ? '外す' : '登録',
        ariaLabel: `${group.pos}を${group.saved ? '外す' : '登録'}`,
      });
      toggle.onclick = async () => {
        const item = { word: entry.word, pos: group.pos, pron: group.pron, meanings: group.meanings };
        const res = await send(
          group.saved ? { type: 'remove', items: [item] } : { type: 'save', item },
        );
        if (!res || !card) return;
        if (res.ok) group.saved = !group.saved;
        render(entries, index, res.ok ? null : res.reason);
      };
      return el('div', { className: 'group' },
        el('div', { className: 'row' }, el('span', { className: 'pos', textContent: group.pos }), toggle),
        el('ol', {}, ...group.meanings.slice(0, 3).map((m) => el('li', { textContent: m }))));
    });

    const others = entries
      .map((e, i) => [e, i])
      .filter(([, i]) => i !== index)
      .map(([e, i]) => el('button', {
        type: 'button', textContent: e.word, onclick: () => render(entries, i, null),
      }));

    card.box.replaceChildren(
      el('header', {},
        el('span', { className: 'word', lang: 'en', textContent: entry.word }),
        el('span', { className: 'pron', textContent: pron ? `/${pron}/` : '' }),
        closeButton()),
      el('div', {
        className: anySaved ? 'status' : 'status muted',
        role: 'status',
        textContent: status ?? (anySaved ? '単語帳に登録済み' : '単語帳に未登録'),
      }),
      ...groups,
      ...(others.length ? [el('div', { className: 'others' }, '別の候補:', ...others)] : []),
    );
    place();
  }

  function closeButton() {
    return el('button', { type: 'button', className: 'close', textContent: '×', ariaLabel: '閉じる', onclick: closeCard });
  }

  function renderNotFound(word) {
    card.box.replaceChildren(
      el('header', {}, el('span', { className: 'word', lang: 'en', textContent: word }), closeButton()),
      el('div', { className: 'status muted', role: 'status', textContent: '辞書に見つかりませんでした。' }),
      el('button', {
        type: 'button', textContent: '意味を入力して登録',
        onclick: () => { send({ type: 'openWordbook', word }); closeCard(); },
      }),
    );
    place();
  }

  function renderMessage(text) {
    card.box.replaceChildren(
      el('header', {}, el('span', { role: 'status', textContent: text }), closeButton()));
    place();
  }

  /** 座標の下にある英単語。文字の上を外れたクリックは無視する */
  function wordAt(x, y, target) {
    const root = target.getRootNode();
    const caret = document.caretPositionFromPoint(x, y, {
      shadowRoots: root instanceof ShadowRoot ? [root] : [],
    });
    const node = caret?.offsetNode;
    if (node?.nodeType !== Node.TEXT_NODE) return null;
    for (const match of node.data.matchAll(WORD)) {
      const start = match.index;
      const end = start + match[0].length;
      if (caret.offset < start || caret.offset > end) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      const rect = [...range.getClientRects()].find(
        (r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1,
      );
      if (!rect) return null;

      // ハイフン付きの語が辞書にないときに備え、クリックした部分も渡す
      const parts = [...match[0].matchAll(/[A-Za-z]+/g)];
      const at = caret.offset - start;
      const part = parts.find((p) => at >= p.index && at <= p.index + p[0].length);

      const before = document.createRange();
      before.setStart(node.parentElement?.closest(BLOCK) ?? node, 0);
      before.setEnd(node, start);
      const text = before.toString().replace(/[\s"'“‘(]+$/, '');
      return {
        surface: match[0],
        part: part?.[0] ?? match[0],
        sentenceStart: text === '' || /[.!?:]$/.test(text),
        rect,
      };
    }
    return null;
  }

  async function onClick(event) {
    if (!chrome.runtime?.id) {
      removeEventListener('click', onClick, true);
      closeCard();
      return;
    }
    const target = event.composedPath()[0];
    if (card && event.composedPath().includes(card.host)) return;
    closeCard();
    if (!enabled || !event.isTrusted || event.button !== 0) return;
    if (event.ctrlKey || event.shiftKey || event.metaKey) return;
    if (!(target instanceof Element) || target.isContentEditable) return;
    if (event.composedPath().some((n) => n.localName === 'click-wordbook-quiz')) return;
    if (!getSelection().isCollapsed) return; // 文章の選択中

    const interactive = event.composedPath().some((n) => n instanceof Element && n.matches(INTERACTIVE));
    // リンクやボタンは本来の動作を優先し、Altキーを押したときだけ単語として扱う
    if (interactive && !event.altKey) return;
    const hit = wordAt(event.clientX, event.clientY, target);
    if (!hit) return;
    if (interactive) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }

    register(hit);
  }

  async function register({ rect, ...query }) {
    const no = ++requestNo;
    const result = await send({ type: 'register', ...query });
    if (!result?.entries || no !== requestNo) return;
    openCard(rect);
    if (result.entries.length) {
      render(result.entries, 0, result.added ? '単語帳に登録しました' : null);
    } else {
      renderNotFound(query.surface);
    }
  }

  /** 1語だけ選択されているときの、その単語 */
  function selectedWord() {
    const selection = getSelection();
    const word = selection.toString().trim();
    if (!selection.rangeCount || word.match(WORD)?.[0] !== word) return null;
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    return { surface: word, part: word, sentenceStart: false, rect };
  }

  function onContextMenu(event) {
    menuHit = null;
    const path = event.composedPath();
    if (card && path.includes(card.host)) return;
    closeCard();
    const { clientX: x, clientY: y } = event;
    menuHit = {
      word: (path[0] instanceof Element && wordAt(x, y, path[0])) || selectedWord(),
      rect: new DOMRect(x, y, 0, 0),
    };
  }

  // 右クリックは明示的な操作なので、「左クリックで単語を登録」がオフでも受け付ける
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'registerFromMenu' || !menuHit) return;
    if (menuHit.word) {
      register(menuHit.word);
    } else {
      openCard(menuHit.rect);
      renderMessage('英単語の上で右クリックしてください。');
    }
  });

  addEventListener('contextmenu', onContextMenu, true);
  addEventListener('click', onClick, true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCard(); }, true);
})();
