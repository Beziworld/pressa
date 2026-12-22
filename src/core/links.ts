/** An address people may follow, or an empty string for schemes that could run code. */
export const safeUrl = (value: string): string => (/^(https?:|mailto:|tel:|\/(?!\/)|#|\?)/i.test(value.trim()) ? value.trim() : '');
export const escapeHtml = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
