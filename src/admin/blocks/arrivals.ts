import type { Editor } from '@tiptap/core';
import { escapeHtml } from '@/core/links';
import { at } from '../base';
import { isHeic } from '../heic';
import { t } from '../t';
import { sendFile } from '../upload';
import type { Pasted } from './paste';
import type { Tools } from './setup';
import { DIRECT } from './suggest';

/** What comes from outside: texts of other programs with their pictures, and pictures dropped or pasted alone. */
export function startArrivals(editor: Editor, tools: Pick<Tools, 'toast'>, insert: (html: string) => void) {
  /** Loaded beside the editor, because it is large and most visits paste nothing. */
  let cleaner: typeof import('./paste') | null = null;
  void import('./paste').then(
    (module) => {
      cleaner = module;
    },
    () => undefined,
  );
  /**
   * Puts in cleaned text from another program at once. Its pictures hold a place there and are
   * filled in one by one as they reach the library, wherever that place has moved to by then.
   */
  function pasteFrom(source: 'office' | 'wordpress', html: string, text: string, files: File[]): boolean {
    // Until the cleaner is here, the editor pastes by its own rules.
    if (!cleaner) return false;
    const { cleanOffice, fromWordPress } = cleaner;
    let clean: Pasted;
    try {
      clean =
        source === 'office'
          ? cleanOffice(html)
          : fromWordPress(/<!--\s*wp:/.test(text) ? text : html.replace(/<meta[^>]*>|<\/?(?:html|body)[^>]*>/gi, ''));
    } catch (error) {
      console.error('[paste]', error);
      return false;
    }
    const readable = (address: string): boolean => /^(https?:|data:image\/(png|jpe?g|gif|webp);)/i.test(address);
    const mute = clean.pictures.filter((address) => !readable(address));
    const turn = Math.random().toString(36).slice(2, 8);
    const waiting = clean.pictures.map((address, index) => ({
      address,
      place: `#pasted-${turn}-${index}`,
      file: readable(address) || mute.length !== files.length ? undefined : files[mute.indexOf(address)],
    }));
    let ready = clean.html;
    for (const { address, place } of waiting) ready = ready.replaceAll(`src="${escapeHtml(address)}"`, `src="${place}"`);
    editor.view.pasteHTML(ready);
    if (waiting.length) void bringPictures(waiting);
    return true;
  }
  async function bringPictures(waiting: { address: string; place: string; file?: File }[]): Promise<void> {
    tools.toast(t('Przenoszę obrazy: {count}', { count: waiting.length }), true);
    let lost = 0;
    const queue = [...waiting];
    const work = async (): Promise<void> => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        let url = '';
        try {
          const file =
            item.file ??
            (/^(https?|data):/i.test(item.address)
              ? await (
                  await fetch(item.address, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20_000) })
                ).blob()
              : null);
          const kind = /^image\/(png|jpe?g|gif|webp|avif)$/.exec(file?.type ?? '')?.[1];
          if (file && kind) {
            const body = new FormData();
            body.append(
              'file',
              new File([file], `${t('obraz')}-${item.place.split('-').pop()}.${kind.replace('jpeg', 'jpg')}`, { type: file.type }),
            );
            const response = await fetch(at('/admin/api/media'), { method: 'POST', body });
            if (response.ok) url = (await response.json()).url;
          }
        } catch {
          /* counted below */
        }
        if (!url) lost++;
        fillPicture(item.place, url);
      }
    };
    await Promise.all([work(), work(), work()]);
    if (lost) tools.toast(t('Nie udało się przenieść obrazów: {count}. Zapisz je na dysku i przeciągnij do treści.', { count: lost }));
  }
  /** Gives a waiting picture its address, or takes its place away when there is none. */
  function fillPicture(place: string, url: string): void {
    const tr = editor.state.tr.setMeta(DIRECT, true);
    editor.state.doc.descendants((node, position) => {
      const at = tr.mapping.map(position);
      if (node.attrs.src === place) {
        if (url) tr.setNodeAttribute(at, 'src', url);
        else if (node.type.name === 'image' && !node.content.size) tr.delete(at, at + node.nodeSize);
        else tr.setNodeAttribute(at, 'src', null);
      } else if (Array.isArray(node.attrs.images) && node.attrs.images.some((image: { src: string }) => image.src === place))
        tr.setNodeAttribute(
          at,
          'images',
          node.attrs.images.flatMap((image: { src: string }) => (image.src !== place ? [image] : url ? [{ ...image, src: url }] : [])),
        );
    });
    if (tr.docChanged) editor.view.dispatch(tr);
  }
  function upload(files: File[]): boolean {
    const images = files.filter((file) => file.type.startsWith('image/') || isHeic(file));
    if (!images.length) return false;
    void (async () => {
      for (const file of images) {
        const data = await sendFile<{ url: string }>(file, '').catch((error: Error) => {
          tools.toast(error.message);
          return null;
        });
        if (data) insert(`<figure class="block-image"><img src="${encodeURI(data.url)}"><figcaption></figcaption></figure>`);
      }
    })();
    return true;
  }
  return { pasteFrom, upload };
}
