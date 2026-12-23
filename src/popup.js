const $ = (id) => document.getElementById(id);
const send = (message) => chrome.runtime.sendMessage(message);

async function refresh() {
  const { settings, wordCount, quizPending, nextQuizAt } = await send({ type: 'status' });
  $('clickEnabled').checked = settings.clickEnabled;
  $('intervalMinutes').value = settings.intervalMinutes;
  $('questionCount').value = settings.questionCount;
  $('start').disabled = quizPending;
  const next = quizPending ? '未回答のクイズがあります'
    : nextQuizAt
      ? `次のクイズ ${new Date(nextQuizAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
      : '定期クイズは停止中';
  $('summary').textContent = `${wordCount}件登録・${next}`;
}

for (const id of ['clickEnabled', 'intervalMinutes', 'questionCount']) {
  $(id).addEventListener('change', async ({ target }) => {
    const value = target.type === 'checkbox' ? target.checked : Number(target.value);
    await send({ type: 'updateSettings', settings: { [id]: value } });
    await refresh();
  });
}

$('open').addEventListener('click', async () => {
  await send({ type: 'openWordbook' });
  close();
});

$('start').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const result = await send({ type: 'startQuiz' });
  if (!result.ok) {
    $('error').textContent = result.reason;
    return;
  }
  // 新しいタブや edge:// など、クイズを重ねられないページでは単語帳を開いて表示する
  const wordbook = chrome.runtime.getURL('src/wordbook.html');
  const reachable = tab?.url?.startsWith(wordbook) ||
    (await chrome.scripting
      .executeScript({ target: { tabId: tab.id }, func: () => true })
      .then(() => true, () => false));
  if (!reachable) await send({ type: 'openWordbook' });
  close();
});

refresh();
