import type { Editor } from '@tiptap/core';
import { t } from '../t';
import { h } from './dom';
import { joinHtml, type openLive } from './live';
import type { Tools } from './setup';

export type Mode = 'visual' | 'html' | 'markdown';
export type Modes = ReturnType<typeof startModes>;
/** Writing in plain text: HTML, or Markdown for those who do not want blocks. */
export function startModes(
  editor: Editor,
  area: HTMLTextAreaElement,
  {
    tools,
    live,
    mount,
    left,
    output,
    wrote,
    waiting,
    refresh,
  }: {
    tools: Tools;
    live: Awaited<ReturnType<typeof openLive>>;
    mount: HTMLElement;
    left: HTMLElement;
    output: () => string;
    /** Tells that the text as it is now has been handed over. */
    wrote: () => void;
    /** Whether suggestions are on or wait for a decision. */
    waiting: () => boolean;
    refresh: () => void;
  },
) {
  let writing: Mode = 'visual';
  /** Whether others changed the text while it was written here as plain HTML or Markdown, and what it looked like before. */
  let passed = false;
  let base = '';
  const REMEMBERED = 'pressa:editor';
  const notes = h('textarea', {
    className: 'ed-markdown',
    hidden: true,
    spellcheck: true,
    'aria-label': t('Treść w Markdown'),
    placeholder: t('Pisz zwykłym tekstem. ## nagłówek, - lista, **pogrubienie**, [odnośnik](adres).'),
  });
  area.after(notes);
  let converter: typeof import('./markdown') | null = null;
  notes.addEventListener('input', () => {
    area.value = converter!.fromMarkdown(notes.value);
    tools.touch();
  });
  const remember = (mode: Mode): void => {
    try {
      localStorage.setItem(REMEMBERED, mode);
    } catch {
      /* storage is disabled */
    }
  };
  /** Brings text written by hand into the editor, together with what others changed there in the meantime. */
  async function takeBack(): Promise<void> {
    for (;;) {
      const [mine, theirs] = [area.value, output()];
      const joined = live && passed ? await joinHtml(tools.live!.post, base, mine, theirs) : mine;
      // Both sides may have gone on writing while the answer was on its way.
      if (area.value !== mine || output() !== theirs) continue;
      editor.commands.setContent(joined);
      break;
    }
    [base, passed] = [output(), false];
    area.value = base;
  }
  live?.onChange(({ remote }) => {
    if (remote && writing !== 'visual') passed = true;
  });
  async function write(mode: Mode): Promise<void> {
    // Text written by hand comes back as a whole, so nothing could tell which part of it is a suggestion.
    if (mode !== 'visual' && waiting()) return tools.toast(t('Najpierw wyłącz sugerowanie i zdecyduj o sugestiach, które czekają.'));
    if (mode === 'markdown') converter ??= await import('./markdown');
    // Going through the editor brings the HTML of the other modes to one form.
    if (writing !== 'visual') await takeBack();
    writing = mode;
    [base, passed] = [output(), false];
    wrote();
    // The tools of blocks work on the visual editor, which rests while the text is written by hand.
    if (mode !== 'visual') left.hidden = true;
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-left]')) {
      button.disabled = mode !== 'visual';
      button.setAttribute('aria-pressed', 'false');
    }
    mount.hidden = mode !== 'visual';
    area.hidden = mode !== 'html';
    notes.hidden = mode !== 'markdown';
    if (mode === 'html') area.rows = Math.max(18, area.value.split('\n').length + 4);
    if (mode === 'markdown') {
      notes.value = converter!.toMarkdown(output());
      notes.rows = Math.max(18, notes.value.split('\n').length + 4);
    }
    remember(mode === 'markdown' ? mode : 'visual');
    refresh();
  }
  area.addEventListener('pressa:load', () => {
    editor.commands.setContent(area.value);
    if (writing === 'markdown') notes.value = converter!.toMarkdown(output());
  });
  const start = (): void => {
    if (localStorage.getItem(REMEMBERED) === 'markdown') void write('markdown');
  };
  return {
    now: () => writing,
    write,
    start,
    remembered: () => localStorage.getItem(REMEMBERED),
    source: () => (writing === 'visual' ? output() : writing === 'html' ? area.value : notes.value),
    /** Brings a text written by hand back; tells whether others have changed it again in the meantime. */
    async bring(sent: () => Promise<string>): Promise<string | null> {
      // Others may write while the text is brought back, and the state has to describe exactly the text that is sent.
      for (let attempt = 0; attempt < 5; attempt++) {
        await takeBack();
        if (writing === 'markdown') notes.value = converter!.toMarkdown(area.value);
        const source = await sent();
        if (!passed) return source || null;
      }
      return null;
    },
  };
}
