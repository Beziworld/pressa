const texts: Record<string, string> = JSON.parse(document.getElementById('texts')?.textContent || '{}');

/** Browser counterpart of the translation helper; the page carries only the texts these scripts use. */
export const t = (text: string, values: Record<string, string | number> = {}): string =>
  (texts[text] ?? text).replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
