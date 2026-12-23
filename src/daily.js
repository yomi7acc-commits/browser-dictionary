// 1日1回のクイズと、終えるまでのサイト制限。ブラウザAPIには依存しない。

/** 日付の区切り。夜更かし中に0時でロックされないよう、朝4時にする */
const DAY_START_HOUR = 4;

export const DEFAULT_SITES = [
  'youtube.com', 'x.com', 'twitter.com', 'instagram.com', 'tiktok.com',
  'facebook.com', 'netflix.com', 'twitch.tv', 'nicovideo.jp', 'reddit.com',
];

/** 次に日付が切り替わる時刻 */
export function nextDayStart(now = Date.now()) {
  const next = new Date(now);
  next.setHours(DAY_START_HOUR, 0, 0, 0);
  if (next.getTime() <= now) next.setDate(next.getDate() + 1);
  return next.getTime();
}

/** 入力されたURLやドメインを、比較に使うドメインの一覧に揃える */
export function normalizeSites(lines) {
  const hosts = lines.map((line) => {
    const text = line.trim();
    if (!text) return '';
    try {
      return new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  });
  return [...new Set(hosts.filter(Boolean))];
}
