/** Folder of a site installed in a subfolder, as the server marks it on the page; empty at the root. */
export const base = document.documentElement.dataset.base ?? '';

/** Adds the folder to a root-relative address that does not carry it yet. */
export function at(address: string): string {
  if (!base || !address.startsWith('/') || address.startsWith('//')) return address;
  const path = address.split(/[?#]/)[0];
  return path === base || path.startsWith(`${base}/`) ? address : base + address;
}

/**
 * Keeps addresses in markup that scripts add later, such as media pickers and previews, inside
 * the folder. The editing surface is left out: the editor shows its images through `at` and
 * stores addresses without the folder.
 */
export function watchAddresses(): void {
  if (!base) return;
  const names = ['src', 'href', 'action', 'poster'];
  const fix = (element: Element): void => {
    for (const name of names) {
      const value = element.getAttribute(name);
      if (value && at(value) !== value) element.setAttribute(name, at(value));
    }
  };
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element) || node.closest('[contenteditable]')) continue;
        fix(node);
        node.querySelectorAll('[src], [href], [action], [poster]').forEach(fix);
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
}
