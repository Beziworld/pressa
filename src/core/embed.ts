/** Address of the player for a film on YouTube or Vimeo, or an empty string. Shared by the editor, the site and imports. */
export function embedSource(address: string): string {
  let url: URL;
  try { url = new URL(address.trim().replace(/&amp;/g, '&').replace(/^(?:https?:)?(?:\/\/)?/i, 'https://')); } catch { return ''; }
  const host = url.hostname.replace(/^(www|m)\./, '');
  const youtube = host === 'youtu.be' ? url.pathname.slice(1) : host === 'youtube.com' || host === 'youtube-nocookie.com' ? (url.searchParams.get('v') ?? /^\/(?:shorts|embed|v|live)\/([^/]+)/.exec(url.pathname)?.[1] ?? '') : '';
  if (/^[\w-]{11}$/.test(youtube)) return `https://www.youtube-nocookie.com/embed/${youtube}`;
  const vimeo = host === 'vimeo.com' || host === 'player.vimeo.com' ? /^\/(?:video\/)?(\d+)/.exec(url.pathname)?.[1] : '';
  return vimeo ? `https://player.vimeo.com/video/${vimeo}` : '';
}
