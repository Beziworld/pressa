import { at } from '../base';
import { t } from '../t';
import { createDocument, Editor, getHTMLFromFragment, getSchema } from '@tiptap/core';
import { Collaboration } from '@tiptap/extension-collaboration';
import { CollaborationCaret } from '@tiptap/extension-collaboration-caret';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { embedSource } from '@/core/embed';
import { escapeHtml } from '@/core/links';
import { startActions } from './actions';
import { startArrivals } from './arrivals';
import { startBar } from './bar';
import { startBubble } from './bubble';
import { startDesk } from './desk';
import { $, h } from './dom';
import { startFaults } from './faults';
import { startFinding } from './find-panel';
import { startLeft } from './left';
import { caret, FIELD, marked, openLive, sendMoment } from './live';
import { Blocks } from './many';
import { startMentions } from './mention';
import { startMenu } from './menu';
import { startModes, type Modes } from './modes';
import { sourceOf as sourceOfPaste } from './paste-source';
import { startPatterns } from './patterns';
import { startPeople } from './people';
import { startRemarks } from './remarks';
import { setUp, type Tools } from './setup';
import { headingsOf, startSheet } from './sheet';
import { startSide } from './side';
import { startSlash } from './slash';
import { startStock } from './stock';
import { startSuggesting } from './suggest-panel';
import { tidy } from './tidy';
import { joinTogether, keepTogether } from './together';
import { units } from './units';
import { startVoice } from './voice';
import { startWriting } from './writing';

export interface Writing {
  /** Finishes what is on its way and tells where the text of the form comes from; null when others cannot be reached. */
  settle(): Promise<string | null>;
}
/** Puts the parts of the editor together: the text itself, its tools and the panels around it. */
export async function start(area: HTMLTextAreaElement, tools: Tools): Promise<Writing> {
  const stock = startStock();
  const scroller = $('.ed-canvas');
  const mount = $('#blocks');
  /** Text as it was last handed over, to tell real changes from the housekeeping of the editor. */
  let written = '';
  let ready = false;
  let modes: Modes | undefined;
  /** Whether the text is written in the visual editor, which is so until another way is chosen. */
  const visual = (): boolean => (modes?.now() ?? 'visual') === 'visual';
  const extensions = setUp({ tools, stock, locked: $('.ed').classList.contains('is-locked'), ready: () => ready });
  const title = $<HTMLTextAreaElement>('#post-title');
  /** People let in to read, comment or suggest; without a live document there is nothing they could change. */
  const level = tools.live?.level ?? 'edit';
  const live = tools.live
    ? await openLive(tools.live.post, tools.live.build, tools.live.user, getSchema(extensions(true)), area.value, {
        edits: level === 'edit',
        refused: (reason) => tools.toast(reason),
      })
    : null;
  const stored = live
    ? tidy(getHTMLFromFragment(createDocument(area.value, getSchema(extensions(true))).content, getSchema(extensions(true))))
    : '';
  let held = -1;
  const editor = new Editor({
    element: mount,
    extensions: live
      ? [
          ...extensions(true),
          Collaboration.configure({ document: live.doc, field: FIELD }),
          CollaborationCaret.configure({ provider: { awareness: live.awareness }, user: live.me, render: caret, selectionRender: marked }),
        ]
      : extensions(false),
    ...(live ? {} : { content: area.value }),
    editorProps: {
      attributes: { 'aria-label': t('Treść'), class: 'entry-content' },
      // A second click on a chosen block would move the selection beside it and close its settings.
      handleDOMEvents: {
        mousedown: (view, event) => {
          const { selection } = view.state;
          held =
            selection instanceof NodeSelection &&
            view.nodeDOM(selection.from)?.contains(event.target as Node) &&
            selection.node.type.name === 'dynamic'
              ? selection.from
              : -1;
          return false;
        },
      },
      handleClick: (view) => {
        if (held < 0) return false;
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, held)));
        return true;
      },
      handleKeyDown: (_, event) => slash.key(event) || mentions.key(event),
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData('text/plain').trim() ?? '';
        const embed =
          /^https?:\/\/\S+$/.test(text) &&
          view.state.selection.$from.parent.type.name === 'paragraph' &&
          !view.state.selection.$from.parent.childCount
            ? embedSource(text)
            : '';
        if (embed) {
          actions.insert(`<figure class="embed"><iframe src="${embed}"></iframe></figure>`);
          return true;
        }
        const html = event.clipboardData?.getData('text/html') ?? '';
        const files = [...(event.clipboardData?.files ?? [])];
        // With Shift the person asks for the bare text, and the editor has it ready.
        const bare = (view as unknown as { input?: { shiftKey?: boolean } }).input?.shiftKey;
        const source = bare || view.state.selection.$from.parent.type.spec.code ? null : sourceOfPaste(html, text);
        if (source && text)
          return arrivals.pasteFrom(
            source,
            html,
            text,
            files.filter((file) => file.type.startsWith('image/')),
          );
        // Programs that copy a picture add its file next to the text; the text matters more.
        return (!html.trim() || !text) && !bare && arrivals.upload(files);
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved || !event.dataTransfer?.files.length) return false;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (at) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
        return arrivals.upload([...event.dataTransfer.files]);
      },
    },
    onUpdate: () => {
      if (!ready || !visual()) return;
      // The editor keeps an empty paragraph at the end for the cursor, which is not a change of the text.
      const next = output();
      if (next === written) return;
      written = next;
      area.value = next;
      tools.touch(!!live);
    },
  });

  const output = (): string => tidy(editor.getHTML());
  written = output();
  ready = true;
  if (level === 'read' || level === 'comment' || (level === 'suggest' && !live)) editor.setEditable(false);
  if (level !== 'edit' && !live) tools.toast(t('Nie udało się połączyć ze wspólnym dokumentem. Widzisz ostatnio zapisaną wersję.'));
  if (live)
    joinTogether(editor, live, {
      tools,
      level,
      title,
      output,
      unsaved: () => {
        if (written === stored) return false;
        area.value = written;
        return true;
      },
    });

  const actions = startActions(editor);
  const { insert, select } = actions;
  const arrivals = startArrivals(editor, tools, insert);
  const menu = startMenu(editor, tools.pickMedia);
  const patterns = startPatterns(editor, { tools, insert, menu, saved: () => left.renew('patterns') });
  const bar = startBar(editor, { tools, stock, actions, menu, scroller, mount, patterns });
  const remarks = tools.notes && startRemarks(editor, tools.notes, { stage: $('.ed-stage'), scroller, mount, toast: tools.toast });
  const panel = document.querySelector<HTMLElement>('[data-suggestions]');
  const helper = document.querySelector<HTMLElement>('[data-writing]');
  const writer =
    helper &&
    startWriting(editor, helper, { stage: $('.ed-stage'), toast: tools.toast, html: () => output(), author: tools.live?.user.name ?? '' });
  const suggest =
    panel &&
    startSuggesting(editor, panel, {
      stage: $('.ed-stage'),
      mount,
      toast: tools.toast,
      author: tools.live?.user.name ?? '',
      notes: tools.notes,
      decides: level === 'edit',
      only: level === 'suggest' && !!live,
    });
  const drawBubble = startBubble(editor, {
    mount,
    menu,
    bar,
    ways: writer?.ways,
    ask: remarks?.ask,
    refresh: () => refresh(),
  });
  const drawSide = startSide(editor, { tools, stock, actions });
  const spoken = (): string =>
    document.querySelector<HTMLSelectElement>('#language')?.value || $('.canvas').lang || document.documentElement.lang;
  // The dictionary of the browser follows the language of the entry.
  document.querySelector('#language')?.addEventListener('change', () => {
    $('.canvas').lang = spoken();
  });
  const left = startLeft(editor, {
    tools,
    stock,
    actions,
    patterns,
    language: spoken,
    resting: () => !visual(),
    paged: () => sheet.on(),
  });
  const voice = startVoice(editor, { language: spoken, toast: tools.toast });
  const finding = startFinding(editor, $('.ed-stage'));
  const slash = startSlash(editor, stock.infos, insert);
  const mentions = startMentions(() => editor);

  /* Keeping the interface in step with the document */
  let frame = 0;
  const refresh = (): void => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const path = units(editor.state);
      const { selection } = editor.state;
      const unit = selection instanceof Blocks ? undefined : path.at(-1);
      if (selection instanceof Blocks) bar.drawMany(selection);
      else if (unit) bar.drawBar(unit);
      bar.place();
      drawBubble();
      drawSide(unit);
      left.renew('outline');
      slash.refresh();
      mentions.refresh();
      faults.renew();
      // Drawing the line under the text again must not take the focus away from the switch in it.
      const inSwitch = document.activeElement?.matches('.ed-faults-switch');
      $('.ed-path').replaceChildren(
        h('button', { type: 'button', onclick: () => $('#post-title').focus() }, t('Dokument')),
        ...(bar.used() ? path : []).map((item) =>
          h('button', { type: 'button', onclick: () => select(item.pos) }, stock.about(item.node).label),
        ),
        ...(visual() ? [faults.button()] : []),
      );
      if (inSwitch) document.querySelector<HTMLElement>('.ed-faults-switch')?.focus();
      $<HTMLButtonElement>('[data-run=undo]').disabled = !visual() || !editor.can().undo();
      $<HTMLButtonElement>('[data-run=redo]').disabled = !visual() || !editor.can().redo();
    });
  };
  const faults = startFaults(editor, { stage: $('.ed-stage'), mount, menu, select, visual, refresh });
  editor.on('transaction', refresh);
  editor.on('blur', refresh);
  scroller.addEventListener('scroll', bar.place, { passive: true });
  new ResizeObserver(bar.place).observe($('.canvas'));
  editor.on('focus', () => {
    document.querySelector<HTMLButtonElement>('[data-tab=block]')?.click();
  });

  const faces = document.querySelector<HTMLElement>('[data-faces]');
  const people = live && faces ? startPeople(editor, live.awareness, live.here, { box: faces, scroller, mount, toast: tools.toast }) : null;
  if (people) live!.onPeople(people.changed);

  const sheet = startSheet(editor, {
    desk: $('.ed'),
    stage: $('.ed-stage'),
    scroller,
    mount,
    notes: tools.notes,
    own: $('.ed').dataset.type === 'pressa__document',
    edits: level === 'edit' || level === 'suggest',
    toast: tools.toast,
    link: (button) => bar.editLink(button),
    footnote: (button) => bar.editNote(button),
    picture: () =>
      void tools.pickMedia('image/').then(([item]) => {
        if (item?.url)
          insert(
            `<figure class="block-image"><img src="${encodeURI(item.url)}" alt="${escapeHtml(item.label)}"><figcaption></figcaption></figure>`,
          );
      }),
    ask: () => remarks?.ask(),
    pick: (id) => remarks?.show(id),
    redraw: () => left.renew('outline'),
  });
  // The contents of a long document are at hand from the start, as long as there is room for them.
  if (sheet.on() && innerWidth > 1300 && headingsOf(editor).length > 2) left.openLeft('outline');

  modes = startModes(editor, area, {
    tools,
    live,
    mount,
    left: left.left,
    output,
    wrote: () => {
      written = output();
    },
    waiting: () => !!suggest?.busy(),
    refresh,
  });
  startDesk(editor, {
    tools,
    mount,
    edits: level === 'edit',
    actions,
    menu,
    bar,
    left,
    modes,
    voice,
    finding,
    sheet,
    people,
    ask: remarks?.ask,
    suggest: suggest?.toggle,
  });
  $<HTMLElement>('.canvas').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) editor.commands.focus('end');
  });
  $<HTMLTextAreaElement>('#post-title').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      editor.commands.setTextSelection(1);
      editor.view.focus();
    }
  });
  area.addEventListener('input', () => tools.touch());
  area.hidden = true;
  refresh();
  modes.start();

  if (level !== 'edit' && modes.remembered() !== 'markdown') $('.ed').classList.add('is-guest');
  const keepName = document.querySelector<HTMLElement>('[data-moment]');
  keepName?.querySelector('button')!.addEventListener('click', async () => {
    const field = keepName.querySelector('input')!;
    if (!field.value.trim()) return field.focus();
    if (await sendMoment($('.ed').dataset.entry!, title.value, output(), field.value)) {
      field.value = '';
      tools.toast(t('Wersja zapisana w historii.'), true);
    } else tools.toast(t('Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.'));
  });
  for (const name of ['input', 'change']) keepName?.addEventListener(name, (event) => event.stopPropagation());
  if (!live) return { settle: async () => '' };
  keepTogether(editor, live, { tools, level, title, output, modes });
  const { now, bring } = modes;
  return {
    settle: async () => (now() === 'visual' ? (await live.flush()) || null : bring(live.flush)),
  };
}
