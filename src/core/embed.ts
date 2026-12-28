/** Address of the player for a film on YouTube or Vimeo, or an empty string. Shared by the editor, the site and imports. */
export function embedSource(address: string): string {
  let url: URL;
  try {
    url = new URL(
      address
        .trim()
        .replace(/&amp;/g, '&')
        .replace(/^(?:https?:)?(?:\/\/)?/i, 'https://'),
    );
  } catch {
    return '';
  }
  const host = url.hostname.replace(/^(www|m)\./, '');
  const youtube =
    host === 'youtu.be'
      ? url.pathname.slice(1)
      : host === 'youtube.com' || host === 'youtube-nocookie.com'
        ? (url.searchParams.get('v') ?? /^\/(?:shorts|embed|v|live)\/([^/]+)/.exec(url.pathname)?.[1] ?? '')
        : '';
  if (/^[\w-]{11}$/.test(youtube)) return `https://www.youtube-nocookie.com/embed/${youtube}`;
  const vimeo = host === 'vimeo.com' || host === 'player.vimeo.com' ? /^\/(?:video\/)?(\d+)/.exec(url.pathname)?.[1] : '';
  return vimeo ? `https://player.vimeo.com/video/${vimeo}` : '';
}

/** Services whose frames may stand in a text. */
export const FRAME_HOSTS = ['www.youtube.com', 'www.youtube-nocookie.com', 'player.vimeo.com', 'open.spotify.com', 'www.google.com'];
/** The address of a frame when it leads to one of those services, otherwise an empty string. */
export function frameSource(value: unknown): string {
  try {
    const url = new URL(String(value ?? ''), 'https://invalid.example');
    return url.protocol === 'https:' && FRAME_HOSTS.includes(url.hostname) ? url.href : '';
  } catch {
    return '';
  }
}
