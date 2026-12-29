import type { Editor } from '@tiptap/core';
import { shareForm } from '../form-share';
import { t } from '../t';
import { $, h } from './dom';
import { FIELD, joinHtml, ownText, sendMoment, shareText, tellJoined, type openLive } from './live';
import type { Modes } from './modes';
import type { Tools } from './setup';
import { lookAfter } from './words';

type Live = NonNullable<Awaited<ReturnType<typeof openLive>>>;
type Level = NonNullable<Tools['live']>['level'];
/** Joins the title and the form with the common document and tells about words that were left behind. */
export function joinTogether(
  editor: Editor,
  live: Live,
  {
    tools,
    level,
    title,
    output,
    unsaved,
  }: { tools: Tools; level: Level; title: HTMLTextAreaElement; output: () => string; unsaved: () => boolean },
): void {
  const shown = title.value;
  shareText(live.doc, 'title', title, () => tools.touch(true));
  if (level === 'edit') shareForm(live.doc, $<HTMLFormElement>('.ed'), tools.form, () => tools.touch(true));
  lookAfter(live.doc, live.doc.getXmlFragment(FIELD), (words, bringBack) => {
    const box = h(
      'div',
      { className: 'notice floating warning', role: 'alert' },
      t('Ktoś usunął blok, w którym piszesz: „{words}”.', { words: words.length > 80 ? `${words.slice(0, 80)}…` : words }),
      h(
        'button',
        {
          type: 'button',
          className: 'plain',
          onclick: () => {
            bringBack();
            box.remove();
          },
        },
        t('Przywróć'),
      ),
      h('button', { type: 'button', className: 'plain', onclick: () => box.remove() }, t('Zamknij')),
    );
    document.body.append(box);
  });
  live.onRead(output);
  for (const { base: from, html, forget } of live.left) {
    const box = h(
      'div',
      { className: 'notice floating warning', role: 'status' },
      t('W tej przeglądarce został tekst napisany bez połączenia.'),
      h(
        'button',
        {
          type: 'button',
          className: 'plain',
          onclick: async () => {
            try {
              editor.commands.setContent(await joinHtml(tools.live!.post, from, html, output()));
              forget();
              box.remove();
            } catch (error) {
              tools.toast((error as Error).message);
            }
          },
        },
        t('Dołącz do treści'),
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'plain',
          onclick: () => {
            forget();
            box.remove();
          },
        },
        t('Odrzuć'),
      ),
    );
    document.body.append(box);
  }
  // Words written together and not saved yet are what everybody sees here, so the form has to carry them as well.
  if (level === 'edit' && (unsaved() || title.value !== shown)) {
    tools.touch(true);
    offerStored(live.unsaved);
  }
  function offerStored(last: { by: string; at: string } | null): void {
    const box = h(
      'div',
      { className: 'notice floating info', role: 'status' },
      last?.by
        ? t('To wspólna kopia robocza, ostatnio zmieniona przez: {name}. Nikt jej jeszcze nie zapisał.', { name: last.by })
        : t('To wspólna kopia robocza. Nikt jej jeszcze nie zapisał.'),
      h('button', { type: 'button', className: 'plain', onclick: () => box.remove() }, t('Pisz dalej')),
      h(
        'button',
        {
          type: 'button',
          className: 'plain danger',
          onclick: () => {
            box.replaceChildren(
              t('Odrzucić zmiany wszystkich od ostatniego zapisu?'),
              h('button', { type: 'button', className: 'plain danger', onclick: () => void live.drop() }, t('Odrzuć')),
              h('button', { type: 'button', className: 'plain', onclick: () => box.remove() }, t('Anuluj')),
            );
          },
        },
        t('Wróć do zapisanej wersji'),
      ),
    );
    document.body.append(box);
  }
}
/** Keeps the history and the state of saving, and takes in what was saved outside of the editor. */
export function keepTogether(
  editor: Editor,
  live: Live,
  { tools, level, title, output, modes }: { tools: Tools; level: Level; title: HTMLTextAreaElement; output: () => string; modes: Modes },
): void {
  if (level === 'edit') {
    // The history gets a state now and then, so a long day of writing is more than its last save. The server decides whether it is time.
    let moved = false;
    live.onChange(({ remote }) => {
      if (!remote) moved = true;
    });
    setInterval(() => {
      if (moved && !document.hidden) {
        moved = false;
        void sendMoment(tools.live!.post, title.value, output());
      }
    }, 300_000);
    live.onOutside(async () => {
      if (modes.now() !== 'visual') return;
      const source = await live.flush();
      const epoch = source.split(':')[0];
      const mine = output();
      const joined = epoch ? await ownText(tools.live!.post, epoch, mine) : null;
      // Somebody has written in the meantime; the next answer of the server brings another chance.
      if (!joined || output() !== mine) return;
      editor.commands.setContent(joined.html);
      const shared = live.doc.getText('title');
      if (joined.title !== joined.baseTitle && shared.toString() === joined.baseTitle)
        live.doc.transact(() => {
          shared.delete(0, shared.length);
          shared.insert(0, joined.title);
        });
      if (shared.toString() !== title.value) title.value = shared.toString();
      await live.flush();
      await tellJoined(tools.live!.post, epoch, joined.version);
      tools.toast(t('Do dokumentu dołączyły zmiany zapisane poza edytorem.'), true);
    });
  }
  const state = $('[data-state]');
  live.onChange(({ saved, waiting, offline }) => {
    state.textContent = `- ${offline ? t('brak połączenia, zmiany czekają w tej przeglądarce') : waiting ? t('zapisuję') : saved ? t('zapisano') : t('wspólna kopia zapisana')}`;
  });
  live.onReset((own) => {
    if (!own) {
      dispatchEvent(new CustomEvent('pressa:leave'));
      location.reload();
      return;
    }
    // The words here exist nowhere else, so this window goes on alone and joins them with the stored text on its next save.
    tools.toast(t('Zapisana treść zmieniła się poza wspólnym dokumentem. Zapisz, a połączymy ją z tekstem z tego okna.'));
    tools.touch();
  });
}
