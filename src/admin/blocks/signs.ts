import { t } from '../t';

/** Characters that are hard to find on a keyboard. Each group is one string of characters separated by spaces. */
const GROUPS = (): [string, string][] => [
  [t('Pisownia'), `\u201E \u201D \u201C \u00AB \u00BB \u2019 \u2013 \u2014 \u2026 \u00B7 \u2022 \u00A7 \u00B6 \u2020`],
  [t('Znaki i waluty'), '© ® ™ ° № ‰ € £ $ ¥ ¢ ✓ ✗ ★ ☆ ♥ ☎ ✉'],
  [t('Liczby i działania'), '× ÷ ± − ≈ ≠ ≤ ≥ ∞ √ ½ ⅓ ¼ ¾ ¹ ² ³ µ Ω π'],
  [t('Strzałki'), '← → ↑ ↓ ↔ ↗ ↘ ⇒ ⇐ ⇔'],
  [t('Litery'), 'á à â ä å æ ç č ď é è ê ë ě í î ï ñ ň ö ô ø œ ř š ß ť ü ú û ů ý ž'],
  [t('Buźki i gesty'), '😀 😃 😊 😉 😍 😂 🤣 😅 😎 🤔 🙄 😢 😭 😡 😱 🥳 🙏 👍 👎 👏 👋 💪 👉 👇 ✌️ 🤝 ❤️ 💛 💚 💙'],
  [
    t('Rzeczy i miejsca'),
    '⭐ 🔥 ✨ 🎉 🎁 🎂 ☕ 🍕 🍎 🌍 🌱 🌞 🌧️ ❄️ 🏠 🏢 🚗 🚲 ✈️ 📍 📅 ⏰ 📞 📧 📷 🎬 🎵 📚 💡 🔒 🔑 🛒 💳 📦 🔧 📈 ✅ ❌ ⚠️ ❓ ❗ ➡️ ⬇️',
  ],
];
const KEY = 'pressa:signs';
const recent = (): string[] => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown[])
      .filter((item): item is string => typeof item === 'string')
      .slice(0, 12);
  } catch {
    return [];
  }
};
/** Rows of buttons, the ones used last on top. */
export function signs(pick: (sign: string) => void): HTMLElement[] {
  const choose = (sign: string): void => {
    try {
      localStorage.setItem(KEY, JSON.stringify([sign, ...recent().filter((item) => item !== sign)].slice(0, 12)));
    } catch {
      /* storage is full or disabled */
    }
    pick(sign);
  };
  const used = recent();
  const box = Object.assign(document.createElement('div'), { className: 'ed-signs' });
  for (const [label, list] of [...(used.length ? [[t('Ostatnio używane'), used.join(' ')] as [string, string]] : []), ...GROUPS()]) {
    const group = document.createElement('div');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    group.append(
      ...list
        .split(' ')
        .map((sign) => Object.assign(document.createElement('button'), { type: 'button', textContent: sign, onclick: () => choose(sign) })),
    );
    box.append(Object.assign(document.createElement('b'), { textContent: label }), group);
  }
  return [box];
}
