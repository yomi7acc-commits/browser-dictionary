// 未回答のクイズがある間、ページ中央に表示し続ける。
// 今日のクイズが終わっていなければ、制限対象のサイトも覆う。
// 状態は storage の quiz だけが持ち、どのタブで答えても全タブに反映される。
(() => {
  const HOST = 'click-wordbook-quiz';
  document.querySelectorAll(HOST).forEach((e) => e.remove()); // 更新前の拡張機能の残り

  let quiz = null;
  let locked = false;
  let ui = null;

  const CSS = `
    :host { all: initial; }
    dialog {
      box-sizing: border-box; width: min(560px, calc(100vw - 24px)); max-height: calc(100vh - 24px); overflow: auto;
      margin: auto; padding: 24px 28px; border: 0; border-radius: 14px;
      background: #fff; color: #1c2733; box-shadow: 0 20px 60px rgb(10 20 35 / .45);
      font: 15px/1.6 "Yu Gothic UI", "Meiryo", sans-serif;
    }
    dialog:focus { outline: none; }
    dialog::backdrop { background: rgb(15 25 40 / .72); }
    .progress { color: #5b6b7b; font-size: 13px; }
    h2 { margin: 2px 0 0; font-size: 32px; line-height: 1.3; overflow-wrap: anywhere; }
    .lead { margin: 12px 0 0; }
    h2.lock { font-size: 24px; }
    .pron { color: #5b6b7b; min-height: 1.6em; }
    fieldset { margin: 16px 0 0; padding: 0; border: 0; min-width: 0; }
    legend { padding: 0; margin-bottom: 6px; font-weight: 700; }
    .meanings { display: grid; gap: 8px; }
    .pos { display: flex; flex-wrap: wrap; gap: 8px; }
    label {
      display: flex; align-items: center; gap: 8px; padding: 8px 12px; cursor: pointer;
      border: 1px solid #b9c5d1; border-radius: 8px; overflow-wrap: anywhere;
    }
    .pos label { padding: 4px 12px; }
    label:hover { background: #eef3f8; }
    label:has(:checked) { border-color: #1d4f91; background: #e6eef8; }
    label:has(:focus-visible) { outline: 2px solid #1d4f91; outline-offset: 2px; }
    label.right { border-color: #17694a; background: #e2f3ea; }
    label.wrong { border-color: #b3372c; background: #fbe9e7; }
    input { margin: 0; flex: none; accent-color: #1d4f91; }
    :disabled, label:has(:disabled) { cursor: default; }
    .mark { margin-left: auto; font-size: 13px; font-weight: 700; white-space: nowrap; }
    footer { display: flex; align-items: center; gap: 16px; margin-top: 20px; }
    .result { flex: 1; font-weight: 700; }
    .result.ok { color: #17694a; }
    .result.ng { color: #b3372c; }
    button {
      font: inherit; font-weight: 700; padding: 8px 24px; border: 0; border-radius: 8px;
      background: #1d4f91; color: #fff; cursor: pointer; margin-left: auto; white-space: nowrap;
    }
    button:disabled { background: #d5dce3; color: #5b6b7b; }
    button:focus-visible { outline: 2px solid #1d4f91; outline-offset: 2px; }
  `;

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  async function send(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      stop(); // 拡張機能が更新・停止された。残すと誰も閉じられない
    }
  }

  function mount() {
    const host = document.createElement(HOST);
    host.style.setProperty('display', 'block', 'important');
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
    const dialog = el('dialog', { tabIndex: -1, ariaLabel: '単語クイズ' });
    root.append(dialog);
    ui = { host, dialog };

    dialog.addEventListener('cancel', (e) => e.preventDefault());
    // Esc の連打などでブラウザが強制的に閉じても、未回答なら開き直す
    dialog.addEventListener('close', () => ui && keepOpen());
    dialog.addEventListener('wheel', (e) => {
      if (dialog.scrollHeight <= dialog.clientHeight) e.preventDefault();
    }, { passive: false });
    // ページ側のショートカットキーを動かさない
    for (const type of ['keydown', 'keyup', 'keypress']) {
      dialog.addEventListener(type, (e) => {
        if (e.key === 'Escape') e.preventDefault();
        e.stopPropagation();
      });
    }
    keepOpen();
    observer.observe(document.documentElement, { childList: true });
  }

  function keepOpen() {
    if (!ui.host.isConnected) document.documentElement.append(ui.host);
    if (!ui.dialog.open) ui.dialog.showModal();
  }

  // ページの処理で要素が取り除かれたら戻す
  const observer = new MutationObserver(() => ui && keepOpen());

  function unmount() {
    observer.disconnect();
    const host = ui?.host;
    ui = null;
    host?.remove();
  }

  function stop() {
    locked = false;
    unmount();
    document.removeEventListener('visibilitychange', update);
    clearInterval(timer);
  }

  function choices(name, legend, options, className, answer, chosen) {
    return el('fieldset', { disabled: chosen !== undefined },
      el('legend', { textContent: legend }),
      el('div', { className }, ...options.map((value) => {
        const input = el('input', { type: 'radio', name, value, checked: value === chosen });
        const label = el('label', {}, input, el('span', { textContent: value }));
        if (chosen !== undefined && value === answer) {
          label.className = 'right';
          label.append(el('span', { className: 'mark', textContent: '正解' }));
        } else if (chosen !== undefined && value === chosen) {
          label.className = 'wrong';
          label.append(el('span', { className: 'mark', textContent: 'あなたの回答' }));
        }
        return label;
      })));
  }

  function render() {
    const { id: quizId, index, questions, answers } = quiz;
    const question = questions[index];
    const answered = answers[index];
    const askPos = question.posOptions.length > 0;
    const last = index + 1 === questions.length;
    const old = question.ageDays >= 7 ? `　${question.ageDays}日前に登録した単語` : '';

    const result = el('div', { className: 'result', role: 'status' });
    const button = el('button', { type: 'submit' });
    if (answered) {
      result.classList.add(answered.correct ? 'ok' : 'ng');
      result.textContent = answered.correct ? '正解です'
        : !answered.meaningOk && !answered.posOk ? '意味も品詞も違います'
          : answered.meaningOk ? '意味は正解、品詞が違います' : askPos ? '品詞は正解、意味が違います' : '意味が違います';
      if (last) result.textContent += `（${questions.length}問中${answers.filter((a) => a.correct).length}問正解）`;
      button.textContent = last ? '終了する' : '次の問題へ';
    } else {
      button.textContent = '回答する';
      button.disabled = true;
    }

    const form = el('form', {},
      el('div', { className: 'progress', textContent: `単語クイズ　${index + 1} / ${questions.length}${old}` }),
      el('h2', { lang: 'en', textContent: question.word }),
      el('div', { className: 'pron', textContent: question.pron ? `/${question.pron}/` : '' }),
      choices('meaning', '意味は？', question.options, 'meanings', question.answer, answered?.meaning),
      ...(askPos
        ? [choices('pos', 'その意味のときの品詞は？', question.posOptions, 'pos', question.pos, answered?.pos)]
        : []),
      el('footer', {}, result, button));

    const picked = () => {
      const data = new FormData(form);
      return { meaning: data.get('meaning'), pos: data.get('pos') };
    };
    form.addEventListener('change', () => {
      const { meaning, pos } = picked();
      button.disabled = meaning === null || (askPos && pos === null);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (button.disabled) return;
      const values = picked(); // 無効化した欄は FormData に入らないので、先に読む
      button.disabled = true;
      send(answered ? { type: 'next', quizId, index } : { type: 'answer', quizId, index, ...values });
    });

    ui.dialog.replaceChildren(form);
    if (answered) button.focus();
    else ui.dialog.focus();
    ui.dialog.scrollTop = answered ? ui.dialog.scrollHeight : 0;
  }

  function renderLock() {
    const button = el('button', { type: 'button', textContent: 'クイズを始める' });
    button.addEventListener('click', async () => {
      button.disabled = true;
      const result = await send({ type: 'startQuiz' });
      if (result && !result.ok) stop(); // 出題できない状態で閉じ込めない
    });
    ui.dialog.replaceChildren(
      el('h2', { className: 'lock', textContent: '今日のクイズがまだです' }),
      el('p', { className: 'lead', textContent: 'クイズを1回終えると、このサイトを開けます。' }),
      el('footer', {}, button));
    ui.dialog.focus();
  }

  async function checkLock() {
    const { settings, unlockedUntil = 0 } = await chrome.storage.local.get(['settings', 'unlockedUntil']);
    if (!settings || location.protocol === 'chrome-extension:' || Date.now() < unlockedUntil) return false;
    const { restriction, sites = [] } = settings;
    const host = location.hostname;
    const target = restriction === 'all' ||
      (restriction === 'sites' && sites.some((s) => host === s || host.endsWith(`.${s}`)));
    if (!target) return false;
    const { words = {} } = await chrome.storage.local.get('words');
    return Object.keys(words).length > 0;
  }

  // 覆っている間は、裏で動画や音声を再生させない
  function pauseMedia() {
    if (!locked) return;
    for (const media of document.querySelectorAll('video, audio')) media.pause();
  }
  document.addEventListener('play', pauseMedia, true);

  async function refreshLock() {
    if (!chrome.runtime?.id) return stop();
    locked = await checkLock();
    pauseMedia();
    update();
  }

  function update() {
    if (!chrome.runtime?.id) return stop();
    if (!quiz && !locked) return unmount();
    if (document.visibilityState !== 'visible') return;
    const key = quiz ? `${quiz.id}/${quiz.index}/${Boolean(quiz.answers[quiz.index])}` : 'lock';
    if (!ui) mount();
    // 同じ問題に戻ってきたときは、選びかけの回答を消さない
    if (ui.key !== key) {
      ui.key = key;
      if (quiz) render();
      else renderLock();
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.quiz) {
      quiz = changes.quiz.newValue ?? null;
      update();
    }
    if (changes.settings || changes.unlockedUntil || changes.words) refreshLock();
  });
  document.addEventListener('visibilitychange', update);
  // 開いたままのページでも、日付が変わったら制限する
  const timer = setInterval(refreshLock, 60_000);
  chrome.storage.local.get('quiz').then((stored) => {
    quiz = stored.quiz ?? null;
    update();
    refreshLock();
  });
})();
