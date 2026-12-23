// 出題と採点。ブラウザAPIには依存しない。

const DAY = 24 * 60 * 60 * 1000;
/** 連続正解数ごとの、次に優先して出題するまでの日数 */
const REVIEW_DAYS = [0, 1, 3, 7, 14, 30];
/** 登録からこの日数がたった語を「昔の単語」として扱う */
const OLD_DAYS = 7;
/** 各問題が昔の単語の枠になる確率 */
const OLD_RATE = 0.2;

/** 品詞の選択肢として常に並べるもの。これ以外の品詞は正解のときだけ加える */
export const COMMON_POS = [
  '名詞', '動詞', '形容詞', '副詞', '前置詞', '接続詞', '代名詞', '助動詞', '冠詞', '間投詞',
];

export const wordId = (word, pos) => `${word}\t${pos}`;

function splitGloss(text) {
  const parts = [''];
  let depth = 0;
  for (const ch of text) {
    if ('([〈「'.includes(ch)) depth++;
    if (')]〉」'.includes(ch)) depth--;
    if (depth <= 0 && ',;、；'.includes(ch)) parts.push('');
    else parts[parts.length - 1] += ch;
  }
  return parts.map((p) => p.trim()).filter((p) => p && !/^\([^()]*\)$/.test(p));
}

/** 選択肢に出す短い訳。見出し語そのものは伏せる */
export function shortGloss(item) {
  const escaped = item.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const own = new RegExp(`(?<![A-Za-z])${escaped}(?![A-Za-z])`, 'gi');
  for (const meaning of item.meanings) {
    const gloss = splitGloss(meaning).slice(0, 2).join('、').replace(own, '～');
    if (gloss) return gloss;
  }
  return '';
}

const pieces = (text) => text.split('、').map((p) => p.replace(/[(〈[][^)〉\]]*[)〉\]]|…/g, '').trim());

function shuffle(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 昔の単語に割り当てる問題数。1問ごとに抽選するので、0問の回も多めの回もある */
function oldSlots(count, random) {
  return Array.from({ length: count }, random).filter((r) => r < OLD_RATE).length;
}

/**
 * 復習時期が来た語、間違えた語から順に選ぶ。
 * それだけだと覚えた語が出なくなるので、昔の単語の枠を別に取る。
 */
export function pickWords(items, count, { now = Date.now(), random = Math.random } = {}) {
  const usable = shuffle(items.filter((i) => shortGloss(i)), random);
  const lastSeen = (i) => i.lastAt ?? i.addedAt;
  const old = usable
    .filter((i) => now - i.addedAt >= OLD_DAYS * DAY)
    .sort((a, b) => lastSeen(a) - lastSeen(b));
  const slots = oldSlots(count, random);
  // しばらく出ていない半分の中から無作為に選ぶ
  const pool = old.slice(0, Math.max(slots, Math.ceil(old.length / 2)));
  const chosenOld = shuffle(pool, random).slice(0, slots);

  const picked = usable
    .filter((i) => !chosenOld.includes(i))
    .sort((a, b) => a.dueAt - b.dueAt)
    .slice(0, count - chosenOld.length);
  for (const item of chosenOld) {
    picked.splice(Math.floor(random() * (picked.length + 1)), 0, item);
  }
  return picked;
}

/**
 * @param {object[]} items 単語帳の全項目
 * @param {object[]} fillers 単語帳だけでは選択肢が足りないときに使う項目 {word, pos, meanings}
 */
export function buildQuiz(items, fillers, { count, now = Date.now(), random = Math.random }) {
  const questions = pickWords(items, count, { now, random }).map((item) => {
    const answer = shortGloss(item);
    // 同じ語の別の品詞の意味も正しい意味なので、誤答の選択肢には使わない
    const taken = new Set(
      [item, ...items.filter((i) => i.word === item.word)]
        .flatMap((i) => i.meanings)
        .flatMap((m) => pieces(splitGloss(m).join('、'))),
    );
    const options = [answer];
    for (const other of [...shuffle(items, random), ...shuffle(fillers, random)]) {
      if (options.length === 4) break;
      if (other.word === item.word) continue;
      const gloss = shortGloss(other);
      if (!gloss || pieces(gloss).some((p) => p && taken.has(p))) continue;
      options.push(gloss);
      pieces(gloss).forEach((p) => taken.add(p));
    }
    const askPos = item.pos !== 'その他';
    return {
      id: wordId(item.word, item.pos),
      word: item.word,
      pron: item.pron,
      options: shuffle(options, random),
      answer,
      pos: item.pos,
      ageDays: Math.floor((now - item.addedAt) / DAY),
      posOptions: !askPos ? []
        : COMMON_POS.includes(item.pos) ? COMMON_POS : [...COMMON_POS, item.pos],
    };
  });
  return { id: `${now}`, questions, index: 0, answers: [] };
}

export function grade(question, meaning, pos) {
  const meaningOk = meaning === question.answer;
  const posOk = question.posOptions.length === 0 || pos === question.pos;
  return { meaning, pos, meaningOk, posOk, correct: meaningOk && posOk };
}

/** 採点結果を単語の学習記録に反映する */
export function review(item, correct, now = Date.now()) {
  const streak = correct ? Math.min(item.streak + 1, REVIEW_DAYS.length - 1) : 0;
  return {
    ...item,
    streak,
    lastAt: now,
    right: item.right + (correct ? 1 : 0),
    wrong: item.wrong + (correct ? 0 : 1),
    // 間違えた語は未出題の語より先に出す
    dueAt: correct ? now + REVIEW_DAYS[streak] * DAY : 0,
  };
}
