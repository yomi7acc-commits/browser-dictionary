import { DEFAULT_SITES, nextDayStart, normalizeSites } from './daily.js';
import { POS, createDictionary } from './dictionary.js';
import { buildQuiz, grade, review, wordId } from './quiz.js';

const ALARM = 'quiz';
const MENU = 'register-word';
const DEFAULTS = {
  clickEnabled: true,
  intervalMinutes: 60,
  questionCount: 5,
  restriction: 'sites', // 今日のクイズを終えるまでの制限: 'sites' | 'all' | 'off'
  sites: DEFAULT_SITES,
};

const dictionary = createDictionary(async (letter) => {
  const res = await fetch(chrome.runtime.getURL(`data/${letter}.txt`));
  return res.text();
});

const get = async (key, fallback) => (await chrome.storage.local.get(key))[key] ?? fallback;
const getSettings = async () => ({ ...DEFAULTS, ...(await get('settings', {})) });

// 読み込み→書き込みの途中に別の処理が割り込まないよう、1件ずつ順に実行する
let queue = Promise.resolve();
function serial(task) {
  const run = queue.then(() => task());
  queue = run.catch(() => {});
  return run;
}

/** 今日のクイズが未完了か。単語がないうちは解けないので未完了に数えない */
async function isDailyPending() {
  return Date.now() >= (await get('unlockedUntil', 0)) && Object.keys(await get('words', {})).length > 0;
}

async function scheduleQuiz({ restart = false } = {}) {
  const { intervalMinutes } = await getSettings();
  if (!intervalMinutes) return void (await chrome.alarms.clear(ALARM));
  if (!restart && (await chrome.alarms.get(ALARM))) return;
  await chrome.alarms.create(ALARM, {
    delayInMinutes: intervalMinutes,
    periodInMinutes: intervalMinutes,
  });
}

function newItem({ word, pos, pron = '', meanings }) {
  const now = Date.now();
  return { word, pos, pron, meanings, addedAt: now, dueAt: now, streak: 0, right: 0, wrong: 0 };
}

/** quiz を保存すると、開いている各ページの quiz-overlay.js が検知して表示する */
async function startQuiz() {
  if (await get('quiz')) return { ok: true };
  const items = Object.values(await get('words', {}));
  if (!items.length) return { ok: false, reason: '単語帳が空です。先に単語を登録してください。' };
  const { questionCount } = await getSettings();
  const fillers = (await dictionary.randomEntries(12)).map((e) => ({ word: e.word, ...e.groups[0] }));
  const quiz = buildQuiz(items, fillers, { count: questionCount });
  if (!quiz.questions.length) return { ok: false, reason: '出題できる意味が登録されていません。' };
  await chrome.storage.local.set({ quiz });
  return { ok: true };
}

const handlers = {
  /** クリックされた単語を引き、最有力の見出し語を品詞ごとに登録する */
  async register({ surface, part, sentenceStart }) {
    let entries = await dictionary.lookup(surface, { sentenceStart });
    if (!entries.length && part !== surface) {
      entries = await dictionary.lookup(part, { sentenceStart });
    }
    const words = await get('words', {});
    const isSaved = (word, pos) => Object.hasOwn(words, wordId(word, pos));
    const [first] = entries;
    let added = false;
    // すでに一部の品詞だけ残している語には、外した品詞を勝手に戻さない
    if (first && !first.groups.some((g) => isSaved(first.word, g.pos))) {
      // a（ampere の略）のような略語は、ほかの品詞があるなら自動では登録しない
      const main = first.groups.filter((g) => g.pos !== '略語' && g.pos !== 'その他');
      for (const group of main.length ? main : first.groups) {
        words[wordId(first.word, group.pos)] = newItem({ word: first.word, ...group });
      }
      added = true;
      await chrome.storage.local.set({ words });
    }
    return {
      added,
      entries: entries.map((e) => ({
        word: e.word,
        groups: e.groups.map((g) => ({ ...g, saved: isSaved(e.word, g.pos) })),
      })),
    };
  },

  /** 追加または編集。previous は編集前の {word, pos} */
  async save({ item, previous }) {
    const word = String(item.word ?? '').trim();
    const meanings = (item.meanings ?? []).map((m) => m.trim()).filter(Boolean);
    if (!word || !meanings.length || !POS.includes(item.pos)) {
      return { ok: false, reason: '単語、品詞、意味を入力してください。' };
    }
    const words = await get('words', {});
    const id = wordId(word, item.pos);
    const oldId = previous && wordId(previous.word, previous.pos);
    if (id !== oldId && Object.hasOwn(words, id)) {
      return { ok: false, reason: `「${word}」は${item.pos}としてすでに登録されています。` };
    }
    const base = (oldId && words[oldId]) || newItem({ ...item, word, meanings });
    if (oldId) delete words[oldId];
    words[id] = { ...base, word, pos: item.pos, pron: item.pron ?? base.pron, meanings };
    await chrome.storage.local.set({ words });
    return { ok: true };
  },

  async remove({ items }) {
    const words = await get('words', {});
    for (const { word, pos } of items) delete words[wordId(word, pos)];
    await chrome.storage.local.set({ words });
    return { ok: true };
  },

  async updateSettings({ settings }) {
    const before = await getSettings();
    const after = { ...before, ...settings };
    after.sites = normalizeSites(after.sites);
    if (before.restriction !== 'off' && (await isDailyPending())) {
      // 解かずに制限だけ外せると意味がないので、終えるまで変更を受け付けない
      after.restriction = before.restriction;
      after.sites = before.sites;
    }
    await chrome.storage.local.set({ settings: after });
    if (after.intervalMinutes !== before.intervalMinutes) await scheduleQuiz({ restart: true });
    return after;
  },

  async status() {
    const alarm = await chrome.alarms.get(ALARM);
    return {
      settings: await getSettings(),
      wordCount: Object.keys(await get('words', {})).length,
      dailyPending: await isDailyPending(),
      quizPending: Boolean(await get('quiz')),
      nextQuizAt: alarm?.scheduledTime ?? null,
    };
  },

  startQuiz,

  async answer({ quizId, index, meaning, pos }) {
    const quiz = await get('quiz');
    // 別のタブで先に回答済みなら何もしない
    if (quiz?.id !== quizId || quiz.index !== index || quiz.answers[index]) return { ok: false };
    const question = quiz.questions[index];
    const result = grade(question, meaning, pos);
    quiz.answers[index] = result;
    const words = await get('words', {});
    // 出題中に削除された語の記録は作り直さない
    if (words[question.id]) words[question.id] = review(words[question.id], result.correct);
    await chrome.storage.local.set({ quiz, words });
    return { ok: true };
  },

  async next({ quizId, index }) {
    const quiz = await get('quiz');
    if (quiz?.id !== quizId || quiz.index !== index || !quiz.answers[index]) return { ok: false };
    if (index + 1 < quiz.questions.length) {
      await chrome.storage.local.set({ quiz: { ...quiz, index: index + 1 } });
    } else {
      await chrome.storage.local.set({ unlockedUntil: nextDayStart() });
      await chrome.storage.local.remove('quiz');
      await scheduleQuiz({ restart: true });
    }
    return { ok: true };
  },

  async openWordbook({ word }) {
    const query = word ? `?add=${encodeURIComponent(word)}` : '';
    await chrome.tabs.create({ url: chrome.runtime.getURL(`src/wordbook.html${query}`) });
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!Object.hasOwn(handlers, message?.type)) return false;
  serial(() => handlers[message.type](message)).then(sendResponse, (error) => {
    console.error(error);
    sendResponse({ ok: false, reason: '処理に失敗しました。' });
  });
  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) serial(startQuiz);
});

chrome.runtime.onStartup.addListener(() => serial(scheduleQuiz));

// どの単語の上で右クリックしたかはページ側の word-click.js が覚えている
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU || !tab) return;
  chrome.tabs
    .sendMessage(tab.id, { type: 'registerFromMenu' }, { frameId: info.frameId ?? 0 })
    .catch(() => {}); // ストアなど、拡張機能が入れないページ
});

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: MENU,
    title: '単語帳に登録',
    contexts: ['page', 'frame', 'selection', 'link'],
  });
  // quiz-overlay.js が制限の設定を読めるよう、初期値も保存しておく
  await serial(async () => chrome.storage.local.set({ settings: await getSettings() }));
  await serial(scheduleQuiz);
  // すでに開いているタブでも、再読み込みなしで使えるようにする
  for (const { js, all_frames: allFrames = false } of chrome.runtime.getManifest().content_scripts) {
    for (const tab of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file:///*'] })) {
      chrome.scripting
        .executeScript({ target: { tabId: tab.id, allFrames }, files: js })
        .catch(() => {}); // ストアなど、拡張機能が入れないページ
    }
  }
});
