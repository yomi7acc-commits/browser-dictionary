import { POS } from './dictionary.js';

const $ = (id) => document.getElementById(id);
let items = [];
let filter = null;
let editing = null;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function row(item) {
  const total = item.right + item.wrong;
  return el('div', { className: 'word' },
    el('div', {},
      el('b', { lang: 'en', textContent: item.word }),
      el('span', { className: 'sub', textContent: item.pron ? `/${item.pron}/` : '' })),
    el('div', {},
      el('ol', {}, ...item.meanings.map((m) => el('li', { textContent: m }))),
      el('span', { className: 'sub', textContent: total ? `正解 ${item.right} / ${total}回` : '未出題' })),
    el('div', { className: 'buttons' },
      el('button', { textContent: '編集', ariaLabel: `${item.word}を編集`, onclick: () => openEditor(item) }),
      el('button', {
        textContent: '削除',
        ariaLabel: `${item.word}を削除`,
        onclick: () => {
          if (confirm(`「${item.word}」（${item.pos}）を単語帳から削除しますか？`)) {
            chrome.runtime.sendMessage({ type: 'remove', items: [item] });
          }
        },
      })));
}

function render() {
  const counts = new Map(POS.map((pos) => [pos, items.filter((i) => i.pos === pos).length]));
  if (filter && !counts.get(filter)) filter = null;
  const tab = (label, pos, count) => {
    const button = el('button', {
      textContent: `${label} ${count}`,
      onclick: () => { filter = pos; render(); },
    });
    button.setAttribute('aria-pressed', filter === pos);
    return button;
  };
  $('filter').replaceChildren(
    tab('すべて', null, items.length),
    ...POS.filter((pos) => counts.get(pos)).map((pos) => tab(pos, pos, counts.get(pos))));

  const query = $('search').value.trim().toLowerCase();
  const shown = items.filter((i) =>
    (!filter || i.pos === filter) &&
    (i.word.toLowerCase().includes(query) || i.meanings.some((m) => m.toLowerCase().includes(query))));
  const sections = POS.flatMap((pos) => {
    const list = shown.filter((i) => i.pos === pos).sort((a, b) => a.word.localeCompare(b.word, 'en'));
    if (!list.length) return [];
    return [el('section', {},
      el('h2', {}, `${pos} `, el('small', { textContent: `${list.length}件` })),
      ...list.map(row))];
  });
  if (!sections.length) {
    sections.push(el('p', {
      className: 'empty',
      textContent: items.length
        ? '条件に合う単語はありません。'
        : 'まだ単語がありません。Webページの英単語をクリックすると、ここに品詞別で登録されます。',
    }));
  }
  $('list').replaceChildren(...sections);
}

function openEditor(item, word = '') {
  editing = item;
  const { elements } = $('form');
  $('editorTitle').textContent = item ? '単語を編集' : '単語を追加';
  elements.word.value = item?.word ?? word;
  elements.pos.value = item?.pos ?? '名詞';
  elements.meanings.value = item?.meanings.join('\n') ?? '';
  $('editorError').textContent = '';
  $('editor').showModal();
}

$('form').elements.pos.append(...POS.map((pos) => el('option', { textContent: pos })));
$('add').addEventListener('click', () => openEditor(null));
$('cancel').addEventListener('click', () => $('editor').close());
$('search').addEventListener('input', render);
$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const { word, pos, meanings } = $('form').elements;
  const result = await chrome.runtime.sendMessage({
    type: 'save',
    previous: editing && { word: editing.word, pos: editing.pos },
    item: {
      word: word.value,
      pos: pos.value,
      // 綴りを変えたら、元の単語の発音は残さない
      pron: editing?.word === word.value.trim() ? editing.pron : '',
      meanings: meanings.value.split('\n'),
    },
  });
  if (result.ok) $('editor').close();
  else $('editorError').textContent = result.reason;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.words) return;
  items = Object.values(changes.words.newValue ?? {});
  render();
});

const { words = {} } = await chrome.storage.local.get('words');
items = Object.values(words);
render();

const add = new URLSearchParams(location.search).get('add');
if (add) {
  history.replaceState(null, '', location.pathname);
  openEditor(null, add);
}
