/** Where a pasted text comes from, when it needs more than the editor does by itself. */
export function sourceOf(html: string, text = ''): 'office' | 'wordpress' | null {
  if (/<!--\s*wp:[\w/-]+/.test(html) || /^\s*<!--\s*wp:[\w/-]+/.test(text)) return 'wordpress';
  return /docs-internal-guid|urn:schemas-microsoft-com|class="?Mso|mso-[a-z-]+:|content="?(?:Word\.Document|LibreOffice|OpenOffice)/i.test(
    html,
  )
    ? 'office'
    : null;
}
