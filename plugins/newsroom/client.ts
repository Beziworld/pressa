/** Brings new notes of a live report. They wait behind a button while somebody is reading further down. */
export {};
const EVERY = 20_000;
const base = document.documentElement.dataset.base ?? '';
for (const box of document.querySelectorAll<HTMLElement>('[data-nr-live]')) {
  const list = box.querySelector('ol')!;
  const button = box.querySelector<HTMLButtonElement>('.nr-state button');
  let last = box.dataset.last || new Date(0).toISOString();
  const waiting = new Map<string, HTMLElement>();
  const make = (html: string): HTMLElement => {
    const holder = document.createElement('template');
    holder.innerHTML = html.trim();
    return holder.content.firstElementChild as HTMLElement;
  };
  const show = (): void => {
    for (const [, note] of waiting) {
      note.classList.add('is-new');
      list.prepend(note);
    }
    waiting.clear();
    if (button) button.hidden = true;
  };
  button?.addEventListener('click', () => {
    show();
    box.scrollIntoView({ block: 'start' });
  });
  const ask = async (): Promise<void> => {
    if (document.hidden) return;
    const answer = await fetch(
      `${base}/pressa/newsroom/live?post=${box.dataset.nrLive}&since=${encodeURIComponent(last)}&language=${document.documentElement.lang}`,
    ).catch(() => null);
    if (!answer?.ok) return;
    const {
      last: next,
      notes,
      gone,
      more,
    } = (await answer.json()) as { last: string; notes: { id: number; html: string }[]; gone: number[]; more: string };
    last = next;
    for (const id of gone) {
      list.querySelector(`[data-live="${id}"]`)?.remove();
      waiting.delete(String(id));
    }
    for (const note of notes) {
      const fresh = make(note.html);
      const old = list.querySelector(`[data-live="${note.id}"]`);
      if (old) old.replaceWith(fresh);
      else waiting.set(String(note.id), fresh);
    }
    if (!waiting.size) return;
    // Text that moves while it is being read is worse than text a minute old.
    if (list.getBoundingClientRect().top > 0) show();
    else if (button) {
      button.textContent = more.replace('{count}', String(waiting.size));
      button.hidden = false;
    }
  };
  if ('going' in box.dataset) {
    setInterval(() => void ask(), EVERY);
    document.addEventListener('visibilitychange', () => void ask());
  }
  box.querySelector<HTMLButtonElement>('[data-nr-more]')?.addEventListener('click', async (event) => {
    const more = event.currentTarget as HTMLButtonElement;
    const before = list.querySelector('li:last-child time')?.getAttribute('datetime') ?? '';
    more.disabled = true;
    const answer = await fetch(
      `${base}/pressa/newsroom/live?post=${box.dataset.nrLive}&before=${encodeURIComponent(before)}&language=${document.documentElement.lang}`,
    ).catch(() => null);
    const { notes = [] } = answer?.ok ? ((await answer.json()) as { notes: { html: string }[] }) : {};
    for (const note of notes) list.append(make(note.html));
    more.disabled = false;
    if (notes.length < 50) more.remove();
  });
}
