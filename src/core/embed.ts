/** Address of the player for a film on YouTube or Vimeo, or an empty string. Shared by the editor, the site and imports. */
export function embedSource(address: string): string {
  const youtube = address.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&(?:amp;)?)?v=|shorts\/|embed\/|v\/)|youtu\.be\/)([\w-]{11})/)?.[1];
  const vimeo = address.match(/vimeo\.com\/(?:video\/)?(\d+)/)?.[1];
  return youtube ? `https://www.youtube-nocookie.com/embed/${youtube}` : vimeo ? `https://player.vimeo.com/video/${vimeo}` : '';
}
