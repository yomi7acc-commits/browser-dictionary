// EJDict-hand の検索と整形。ブラウザAPIには依存しない。

export const POS = [
  '名詞', '動詞', '形容詞', '副詞', '前置詞', '接続詞', '代名詞', '助動詞',
  '冠詞', '間投詞', '接頭辞', '接尾辞', '短縮形', '略語', 'その他',
];

const TAG_TO_POS = {
  名: '名詞', C: '名詞', U: '名詞', 固: '名詞',
  動: '動詞', 自: '動詞', 他: '動詞',
  形: '形容詞', 副: '副詞', 前: '前置詞', 接: '接続詞', 代: '代名詞',
  助: '助動詞', 冠: '冠詞', 間: '間投詞', 接頭: '接頭辞', 接尾: '接尾辞', 縮: '短縮形',
};

const MAX_MEANINGS = 6;

/** 辞書記号を取り除いて、読める日本語にする */
export function cleanText(text) {
  return text
    .replace(/【[^】]*】/g, '')
    .replace(/《[^》]*》/g, '')
    .replace(/[『』]/g, '')
    .replace(/\((?=[^()]*[A-Za-z])[\x20-\x27\x2a-\x7e…]*\)/g, '') // 英語だけの括弧（類義語）
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;]+|[\s,;]+$/g, '');
}

function readPronunciation(raw, word) {
  // 綴りごとに読みが違う見出しは "afterward ǽf… | 英…; afterwards …" の形
  const parts = raw.split('; ');
  const own = parts.find((p) => p.startsWith(`${word} `));
  return (own ? own.slice(word.length + 1) : parts[0]).split(' | ')[0].trim();
}

/** 辞書の訳語列を、語義の配列 {pos, pron, text, ref?, formOf?} にする */
export function parseSenses(body, word) {
  const senses = [];
  let pos = null;
  let pron = '';
  for (const segment of body.split(' / ')) {
    const lead = segment.match(/^(?:\s*(?:《[^》]*》|【[^】]*】))*/)[0];
    const tags = [...lead.matchAll(/《([^》]*)》/g)].map((m) => m[1]);
    const rawPron = lead.match(/【([^】]*)】/);
    if (rawPron) pron = readPronunciation(rawPron[1], word);

    const tag = tags.find((t) => Object.hasOwn(TAG_TO_POS, t));
    const text = cleanText(segment);
    if (!text) continue;
    if (tag) pos = TAG_TO_POS[tag];
    else if (tags.includes('略')) pos = '略語';
    else if (!/^=|[^\x00-\x7f]/.test(text)) continue; // 品詞のない英語だけの断片

    const sense = { pos: pos ?? 'その他', pron, text };
    const ref = text.match(/^=\s*([A-Za-z][A-Za-z' .-]*)/);
    const form = text.match(
      /^([A-Za-z][A-Za-z'-]*)の(?:[一二三]人称|現在分詞|複数|過去|比較級|最上級)/,
    );
    if (ref) sense.ref = ref[1].trim();
    else if (form) sense.formOf = form[1];
    senses.push(sense);
  }
  return senses;
}

/** 規則変化を戻した候補。needs は元の語が持つべき品詞 */
export function baseForms(word) {
  const out = [];
  const add = (form, needs) => {
    if (form.length >= 2 && form !== word) out.push({ form, needs });
  };
  const stems = (stem, needs) => {
    add(stem, needs);
    add(`${stem}e`, needs);
    if (/([^aeiou])\1$/.test(stem)) add(stem.slice(0, -1), needs);
    if (stem.endsWith('i')) add(`${stem.slice(0, -1)}y`, needs);
  };
  const nv = ['名詞', '動詞'];
  const v = ['動詞'];
  const a = ['形容詞', '副詞'];
  let m;
  if ((m = word.match(/^(.+)ies$/))) add(`${m[1]}y`, nv);
  if ((m = word.match(/^(.+(?:s|x|z|ch|sh|o))es$/))) add(m[1], nv);
  if ((m = word.match(/^(.+[^s])s$/))) add(m[1], nv);
  if ((m = word.match(/^(.{2,})ing$/))) stems(m[1], v);
  if ((m = word.match(/^(.{2,})ed$/))) stems(m[1], v);
  if ((m = word.match(/^(.{2,})(?:er|est)$/))) stems(m[1], a);
  return out;
}

/**
 * @param {(letter: string) => Promise<string>} loadShard 頭文字ごとの辞書テキストを返す関数
 */
export function createDictionary(loadShard) {
  const shards = new Map();

  function shard(letter) {
    if (!shards.has(letter)) {
      const loading = loadShard(letter).then((text) => {
        const index = new Map();
        for (const line of text.split(/\r?\n/)) {
          const tab = line.indexOf('\t');
          if (tab < 0) continue;
          const body = line.slice(tab + 1);
          for (const head of line.slice(0, tab).split(',')) {
            const word = head.trim();
            if (index.has(word)) index.get(word).push(body);
            else index.set(word, [body]);
          }
        }
        return index;
      });
      loading.catch(() => shards.delete(letter));
      shards.set(letter, loading);
    }
    return shards.get(letter);
  }

  async function senses(word, depth = 0) {
    const letter = word[0]?.toLowerCase();
    if (!/^[a-z]$/.test(letter ?? '')) return [];
    const bodies = (await shard(letter)).get(word) ?? [];
    const out = [];
    for (const sense of bodies.flatMap((b) => parseSenses(b, word))) {
      if (!sense.ref) out.push(sense);
      else if (depth < 2) {
        // "=ether" のような参照は、参照先の語義に置き換える
        const target = await senses(sense.ref, depth + 1);
        out.push(...target.filter((s) => !s.formOf).map((s) => ({ ...s, pron: sense.pron || s.pron })));
      }
    }
    return out;
  }

  function toEntry(word, list) {
    const groups = new Map();
    for (const { pos, pron, text } of list) {
      if (!groups.has(pos)) groups.set(pos, { pos, pron, meanings: [] });
      const { meanings } = groups.get(pos);
      if (meanings.length < MAX_MEANINGS && !meanings.includes(text)) meanings.push(text);
    }
    return { word, groups: [...groups.values()] };
  }

  async function collect(form, out) {
    const list = await senses(form);
    const own = list.filter((s) => !s.formOf);
    const bases = [...new Set(list.filter((s) => s.formOf).map((s) => s.formOf))];
    const push = (word, items) => {
      if (items.length && !out.some((e) => e.word === word)) out.push(toEntry(word, items));
    };
    const formFirst = Boolean(list[0]?.formOf);
    if (!formFirst) push(form, own);
    for (const base of bases) push(base, (await senses(base)).filter((s) => !s.formOf));
    if (formFirst) push(form, own);
    return list.length > 0;
  }

  /** クリックされた語に当てはまる見出し語を、可能性の高い順に返す */
  async function lookup(surface, { sentenceStart = false } = {}) {
    const exact = surface.replace(/’/g, "'");
    const lower = exact.toLowerCase();
    let forms = [exact];
    if (exact !== lower) {
      const allCaps = exact.length > 1 && exact === exact.toUpperCase();
      if (allCaps) forms = [exact, lower, exact[0] + lower.slice(1)];
      else forms = sentenceStart ? [lower, exact] : [exact, lower];
    }

    const out = [];
    let found = false;
    for (const form of forms) found = (await collect(form, out)) || found;

    const possessive = lower.match(/^(.+?)(?:'s|s')$/);
    if (!found && possessive) {
      return lookup(exact.slice(0, possessive[1].length), { sentenceStart });
    }
    for (const { form, needs } of baseForms(lower)) {
      // -er / -est は number → numb のような誤りが多いので、見出しがないときだけ使う
      if (found && needs.includes('形容詞')) continue;
      const list = (await senses(form)).filter((s) => !s.formOf);
      if (list.some((s) => needs.includes(s.pos)) && !out.some((e) => e.word === form)) {
        out.push(toEntry(form, list));
      }
    }
    // 文頭の "Can"（Canada の略）のような略語だけの見出しは後ろへ回す
    const minor = (e) => e.groups.every((g) => g.pos === '略語' || g.pos === 'その他');
    return [...out.filter((e) => !minor(e)), ...out.filter(minor)];
  }

  /** 選択肢の埋め合わせに使う、無作為な見出し語 */
  async function randomEntries(count, random = Math.random) {
    const out = [];
    for (let tries = 0; out.length < count && tries < count * 40; tries++) {
      const words = [...(await shard('abcdefghilmnoprstuvw'[Math.floor(random() * 20)])).keys()];
      const word = words[Math.floor(random() * words.length)];
      if (!/^[a-z]{3,9}$/.test(word)) continue;
      const own = (await senses(word)).filter((s) => !s.formOf && s.pos !== 'その他' && s.pos !== '略語');
      if (own.length) out.push(toEntry(word, own));
    }
    return out;
  }

  return { lookup, randomEntries };
}
